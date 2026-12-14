// flag-epic-risk: the one write action. Comment body, label add/remove, same-day idempotency, demo marker, refusals.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeJira } from './fake-jira.mjs';
import { seedDemo, demoStore, DEMO_PROJECT_KEY } from '../src/lib/demo.js';
import { epicForecast } from '../src/lib/forecast.js';
import { flagEpicRisk, flagSentence, adfText, RISK_LABEL, COMMENT_FOOTER } from '../src/lib/flag.js';

const SEEDED = '2026-12-06';
const DAY = '2026-12-07';

async function seeded() {
  const f = fakeJira();
  const { record } = await seedDemo(f.client, { today: SEEDED, accountId: 'acc' });
  const demoFor = async (k) => (k === DEMO_PROJECT_KEY ? demoStore(f.client).get() : null);
  return { ...f, record, demoFor };
}
const labelsOf = (issues, key) => issues.find((i) => i.key === key).fields.labels || [];
const writes = (client) => client.calls.filter((c) => !c.startsWith('GET') && !c.includes('/search/jql'));

test('below-85% epic (25%, Unlikely): comment with band, chance, 50/85/95 dates, open items, demo marker and footer; label added', async () => {
  const { client, issues, comments, record, demoFor } = await seeded();
  const key = record.epicKeys.vault;
  const fc = await epicForecast(client, key, { today: DAY, demoFor });
  const f = await flagEpicRisk(client, key, { day: DAY, demoFor });
  assert.equal(f.ok, true);
  assert.equal(f.forecast.pOnTime, fc.pOnTime); // same numbers as forecast-epic
  assert.equal(f.written.comment, 'added');
  assert.equal(f.written.label, 'added');
  const list = comments.get(key);
  assert.equal(list.length, 1);
  const text = adfText(list[0].body);
  assert.match(text, new RegExp(`^Ship Odds forecast, ${DAY}`));
  assert.match(text, /: Unlikely. Chance of finishing by the due date \d{4}-\d{2}-\d{2}: 25%\./);
  assert.ok(text.includes(`50% by ${fc.dates[50]}, 85% by ${fc.dates[85]}, 95% by ${fc.dates[95]}`));
  assert.ok(text.includes(`Open items: ${fc.assumptions.remaining}.`));
  assert.match(text, /Synthetic demo history/);
  assert.ok(text.trim().endsWith(COMMENT_FOOTER));
  assert.deepEqual(labelsOf(issues, key).filter((l) => l === RISK_LABEL), [RISK_LABEL]);
  const s = flagSentence(f);
  assert.match(s, new RegExp(`^Added a comment to ${key} and added the label ${RISK_LABEL}`));
  assert.ok(s.includes(text.split('\n')[1]), 'reports the exact comment text');
});

test('idempotent: a second run the same day updates the same comment and does not re-add the label', async () => {
  const { client, comments, issues, record, demoFor } = await seeded();
  const key = record.epicKeys.vault;
  await flagEpicRisk(client, key, { day: DAY, demoFor });
  const id = comments.get(key)[0].id;
  client.calls.length = 0;
  const f2 = await flagEpicRisk(client, key, { day: DAY, demoFor });
  assert.equal(f2.written.comment, 'updated');
  assert.equal(f2.written.commentId, id);
  assert.equal(f2.written.label, 'kept');
  assert.equal(comments.get(key).length, 1);
  assert.deepEqual(writes(client), [`PUT /rest/api/3/issue/${key}/comment/${id}`]);
  assert.equal(labelsOf(issues, key).filter((l) => l === RISK_LABEL).length, 1);
  assert.match(flagSentence(f2), /^Updated today's Ship Odds comment/);
  // Next day: a new comment, yesterday's left alone.
  const f3 = await flagEpicRisk(client, key, { day: '2026-12-08', today: DAY, demoFor });
  assert.equal(f3.written.comment, 'added');
  assert.equal(comments.get(key).length, 2);
});

test("someone else's Ship Odds comment that cannot be edited: adds a fresh one instead of failing", async () => {
  const { client, comments, lockedComments, record, demoFor } = await seeded();
  const key = record.epicKeys.vault;
  await flagEpicRisk(client, key, { day: DAY, demoFor });
  lockedComments.add(comments.get(key)[0].id);
  const f = await flagEpicRisk(client, key, { day: DAY, demoFor });
  assert.equal(f.written.comment, 'added');
  assert.equal(comments.get(key).length, 2);
});

test('an unrelated comment with the header but no footer is not treated as a Ship Odds comment', async () => {
  const { client, comments, record, demoFor } = await seeded();
  const key = record.epicKeys.vault;
  await client.jira('POST', `/rest/api/3/issue/${key}/comment`, { body: { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: `Ship Odds forecast, ${DAY} looks wrong to me` }] }] } });
  const f = await flagEpicRisk(client, key, { day: DAY, demoFor });
  assert.equal(f.written.comment, 'added');
  assert.equal(comments.get(key).length, 2);
});

test('likely epic (85% or more): label removed if present, never added', async () => {
  const { client, issues, comments, record, demoFor } = await seeded();
  const key = record.epicKeys.refunds;
  const f = await flagEpicRisk(client, key, { day: DAY, demoFor });
  assert.ok(f.forecast.pOnTime >= 0.85);
  assert.equal(f.written.label, 'absent');
  assert.ok(!labelsOf(issues, key).includes(RISK_LABEL));
  assert.match(adfText(comments.get(key)[0].body), /: Likely\./);
  assert.match(flagSentence(f), /did not add the label/);
  issues.find((i) => i.key === key).fields.labels = ['keep-me', RISK_LABEL];
  const g = await flagEpicRisk(client, key, { day: DAY, demoFor });
  assert.equal(g.written.label, 'removed');
  assert.deepEqual(labelsOf(issues, key), ['keep-me']);
  assert.match(flagSentence(g), new RegExp(`removed the label ${RISK_LABEL}`));
});

test('refuses, writing nothing, for a non-epic and for an epic with no due date', async () => {
  const { client, issues, comments, record, demoFor } = await seeded();
  const story = issues.find((i) => i.fields.issuetype.name !== 'Epic').key;
  client.calls.length = 0;
  const a = await flagEpicRisk(client, story, { day: DAY, demoFor });
  assert.equal(a.ok, false);
  assert.equal(a.reason, 'NOT_EPIC');
  assert.match(flagSentence(a), /^Nothing written\. .* is not an epic/);
  const b = await flagEpicRisk(client, record.epicKeys.statements, { day: DAY, demoFor });
  assert.equal(b.ok, false);
  assert.equal(b.reason, 'NO_DUE_DATE');
  assert.match(flagSentence(b), /^Nothing written\. .* has no due date/);
  assert.deepEqual(writes(client), []);
  assert.equal([...comments.values()].flat().length, 0);
});

test('real (non-demo) project: no synthetic marker in the comment', async () => {
  const { client, comments, record } = await seeded();
  const key = record.epicKeys.vault;
  // Same issues, but demoFor says "not a demo": history comes from the (fake) Jira instead.
  const f = await flagEpicRisk(client, key, { day: DAY, demoFor: async () => null });
  if (f.ok) assert.doesNotMatch(adfText(comments.get(key)[0].body), /Synthetic/);
  else assert.match(flagSentence(f), /^Nothing written/);
});
