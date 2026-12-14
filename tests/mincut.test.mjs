// minimum-cut action: smallest scope cut that reaches a target chance, over a fake Jira with the demo seeded.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeJira } from './fake-jira.mjs';
import { seedDemo, demoStore, DEMO_PROJECT_KEY } from '../src/lib/demo.js';
import { epicForecast } from '../src/lib/forecast.js';
import { minimumCut, minimumCutSentence, cachingClient } from '../src/lib/mincut.js';
import { addDays } from '../src/lib/sim.js';

const today = '2027-01-11';

async function seeded() {
  const { client, issues } = fakeJira();
  const { record } = await seedDemo(client, { today, accountId: 'acc' });
  const demoFor = async (k) => (k === DEMO_PROJECT_KEY ? demoStore(client).get() : null);
  return { client, issues, record, demoFor };
}

test('finds the smallest cut that reaches 85%, matching the forecast-epic what-if', async () => {
  const { client, record, demoFor } = await seeded();
  const key = record.epicKeys.vault;
  const m = await minimumCut(client, key, { today, demoFor });
  assert.equal(m.ok, true);
  assert.ok(m.cut > 0 && m.cut < m.remaining, `cut ${m.cut}`);
  assert.ok(m.result.pOnTime >= 0.85);
  const at = await epicForecast(client, key, { today, demoFor, whatIf: { removeItems: m.cut } });
  const below = await epicForecast(client, key, { today, demoFor, whatIf: m.cut > 1 ? { removeItems: m.cut - 1 } : {} });
  assert.equal(at.pOnTime, m.result.pOnTime); // same path as the what-if
  assert.ok(below.pOnTime < 0.85, 'one item less is not enough');
  const s = minimumCutSentence(m);
  assert.match(s, new RegExp(`remove ${m.cut} item`));
  assert.match(s, /SYNTHETIC demo history/);
  assert.doesNotMatch(s, /\b1 items\b|\b1 days\b/);
});

test('a lower target needs no more cutting than a higher one', async () => {
  const { client, record, demoFor } = await seeded();
  const key = record.epicKeys.vault;
  const a = await minimumCut(client, key, { today, demoFor, target: 0.5 });
  const b = await minimumCut(client, key, { today, demoFor, target: 0.85 });
  assert.ok(a.cut <= b.cut);
});

test('already on target needs no cut; a passed due date cannot be fixed by cutting', async () => {
  const { client, record, demoFor } = await seeded();
  const key = record.epicKeys.vault;
  const easy = await minimumCut(client, key, { today, demoFor, target: 0.01 });
  assert.equal(easy.cut, 0);
  assert.match(minimumCutSentence(easy), /no cut needed/);
  const late = await minimumCut(client, key, { today: addDays(today, 400), demoFor });
  assert.equal(late.cut, null);
  assert.match(minimumCutSentence(late), /already passed/);
});

test('unreachable target says so instead of inventing a cut', async () => {
  const { client, record, demoFor, issues } = await seeded();
  const key = record.epicKeys.vault;
  // Due tomorrow: even one item cannot reliably be finished in a day.
  issues.find((i) => i.key === key).fields.duedate = addDays(today, 1);
  const m = await minimumCut(client, key, { today, demoFor, target: 0.99 });
  assert.equal(m.ok, true);
  assert.equal(m.cut, null);
  assert.match(minimumCutSentence(m), /cannot be reached by cutting scope alone/);
});

test('non-epic and missing due date are explained', async () => {
  const { client, record, demoFor, issues } = await seeded();
  const story = issues.find((i) => i.fields.issuetype.name !== 'Epic');
  const m = await minimumCut(client, story.key, { today, demoFor });
  assert.equal(m.ok, false);
  assert.match(minimumCutSentence(m), /not an epic/);
  const key = record.epicKeys.vault;
  delete issues.find((i) => i.key === key).fields.duedate;
  const n = await minimumCut(client, key, { today, demoFor });
  assert.equal(n.reason, 'NO_DUE_DATE');
  assert.match(minimumCutSentence(n), /no due date/);
});

test('caching client reads each Jira resource once per search', async () => {
  const calls = [];
  const c = cachingClient({ jira: async (m, p) => { calls.push(p); return { p }; } });
  await c.jira('GET', '/a');
  await c.jira('GET', '/a');
  await c.jira('POST', '/rest/api/3/search/jql', { jql: 'x' });
  await c.jira('POST', '/rest/api/3/search/jql', { jql: 'x' });
  await c.jira('PUT', '/b', {});
  await c.jira('PUT', '/b', {});
  assert.deepEqual(calls, ['/a', '/rest/api/3/search/jql', '/b', '/b']);
});
