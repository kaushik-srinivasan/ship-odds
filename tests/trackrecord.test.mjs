// Track record line (Forecast check engine per project) and the per-project "Forecast as of" date.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeJira } from './fake-jira.mjs';
import { seedDemo, demoStore, DEMO_PROJECT_KEY } from '../src/lib/demo.js';
import { epicForecast, projectForecast } from '../src/lib/forecast.js';
import { trackRecord, trackRecordText } from '../src/lib/trackrecord.js';
import { resolveDay, isIsoDay } from '../src/lib/asof.js';
import { DEFAULT_SETTINGS } from '../src/lib/history.js';
import { addDays } from '../src/lib/sim.js';
import { realProjectOutputs, digest, REAL_TODAY } from './real-fixture.mjs';

const settings = DEFAULT_SETTINGS;

test('track record text and colour band for each state', () => {
  assert.equal(trackRecordText({ state: 'demo' }), 'Track record: none yet (demo history is synthetic). See Forecast check > Replay.');
  assert.equal(trackRecordText({ state: 'thin', n: 2 }), 'Track record: not enough finished epics yet (2)');
  assert.equal(trackRecordText({ state: 'ok', n: 5, held85: 3 }), "Track record: on this project's last 5 finished epics, the 85% date held 3 of 5");
});

test('demo project: the synthetic line, no Jira reads; demo forecast still 25%', async () => {
  const { client } = fakeJira();
  await seedDemo(client, { today: '2026-12-06', accountId: 'acc' });
  const demo = await demoStore(client).get();
  client.calls.length = 0;
  const t = await trackRecord(client, DEMO_PROJECT_KEY, { today: '2026-12-07', settings, demo });
  assert.equal(t.state, 'demo');
  assert.equal(t.band, 'none');
  assert.match(t.text, /demo history is synthetic/);
  assert.deepEqual(client.calls, []);
  const demoFor = async (k) => (k === DEMO_PROJECT_KEY ? demo : null);
  const v = await epicForecast(client, demo.epicKeys.vault, { today: '2026-12-07', demoFor });
  assert.equal(v.pOnTime, 0.2473);
});

// A real project whose epics all finished: three or more checkable epics.
async function finishedProject(epicCount) {
  const { client, issues } = fakeJira();
  await seedDemo(client, { today: '2026-10-01', accountId: 'acc' });
  const epics = issues.filter((i) => i.fields.issuetype.name === 'Epic').slice(0, epicCount);
  const keep = new Set(epics.map((e) => e.key));
  // Finish every story of the chosen epics on spread-out days before the check day.
  let d = 0;
  for (const s of issues.filter((i) => i.fields.issuetype.name !== 'Epic')) {
    if (!keep.has(s.fields.parent?.key)) continue;
    const at = `${addDays('2026-10-05', (d += 1) % 50)}T12:00:00.000+0000`;
    Object.assign(s.fields, { created: '2026-09-01T10:00:00.000+0000', status: { statusCategory: { key: 'done' } }, resolutiondate: at, statuscategorychangedate: at });
  }
  for (const e of epics) Object.assign(e.fields, { created: '2026-09-01T10:00:00.000+0000', status: { statusCategory: { key: 'done' } }, statuscategorychangedate: '2026-11-30T10:00:00.000+0000' });
  return { client };
}

test('real project with enough finished epics: N, held X of N, band from the 85% hit rate; cached per day', async () => {
  const { client } = await finishedProject(4);
  const kv = new Map();
  const cache = { get: async (k) => kv.get(k), set: async (k, v) => kv.set(k, v) };
  const t = await trackRecord(client, DEMO_PROJECT_KEY, { today: '2026-12-10', settings, cache });
  assert.equal(t.state, 'ok');
  assert.equal(t.n, 4);
  assert.equal(t.text, `Track record: on this project's last 4 finished epics, the 85% date held ${t.held85} of 4`);
  const rate = t.held85 / t.n;
  assert.equal(t.band, rate >= 0.85 ? 'green' : rate >= 0.5 ? 'amber' : 'red');
  const calls = client.calls.length;
  const again = await trackRecord(client, DEMO_PROJECT_KEY, { today: '2026-12-10', settings, cache });
  assert.deepEqual(again, t);
  assert.equal(client.calls.length, calls, 'second call served from the cache');
  await trackRecord(client, DEMO_PROJECT_KEY, { today: '2026-12-11', settings, cache });
  assert.ok(client.calls.length > calls, 'a new day recomputes');
});

test('real project with fewer than 3 checkable epics: "not enough finished epics yet (N)"', async () => {
  const { client } = await finishedProject(1);
  const t = await trackRecord(client, DEMO_PROJECT_KEY, { today: '2026-12-10', settings });
  assert.equal(t.state, 'thin');
  assert.ok(t.n < 3);
  assert.equal(t.text, `Track record: not enough finished epics yet (${t.n})`);
  assert.equal(t.band, 'none');
});

test('as-of: blank means today; a set date is used; the demo is never shifted; bad dates ignored', () => {
  assert.deepEqual(resolveDay({}, 'PAY', '2027-01-11'), { today: '2027-01-11', asOf: null });
  assert.deepEqual(resolveDay({ PAY: '2026-06-30' }, 'PAY', '2027-01-11'), { today: '2026-06-30', asOf: '2026-06-30' });
  assert.deepEqual(resolveDay({ PAY: '2026-06-30' }, 'OPS', '2027-01-11'), { today: '2027-01-11', asOf: null });
  assert.deepEqual(resolveDay({ [DEMO_PROJECT_KEY]: '2026-06-30' }, DEMO_PROJECT_KEY, '2027-01-11'), { today: '2027-01-11', asOf: null });
  assert.equal(isIsoDay('2026-02-30'), false);
  assert.deepEqual(resolveDay({ PAY: 'yesterday' }, 'PAY', '2027-01-11'), { today: '2027-01-11', asOf: null });
});

test('as-of: open items are counted as they stood that day (later finishes still open, later items left out)', async () => {
  const { client, issues } = fakeJira();
  const { record } = await seedDemo(client, { today: '2026-12-01', accountId: 'acc' });
  const key = record.epicKeys.vault;
  const kids = issues.filter((i) => i.fields.parent?.key === key);
  const at = '2026-12-20T12:00:00.000+0000';
  Object.assign(kids[0].fields, { status: { statusCategory: { key: 'done' } }, resolutiondate: at, statuscategorychangedate: at });
  kids[1].fields.created = '2026-12-25T10:00:00.000+0000';
  const now = await epicForecast(client, key, { today: '2027-01-05' });
  const past = await epicForecast(client, key, { today: '2026-12-10', asOf: '2026-12-10' });
  assert.equal(now.epic.open, kids.length - 1);
  assert.equal(past.epic.open, kids.length - 1); // kids[0] still open then, kids[1] did not exist yet
  assert.equal(past.today, '2026-12-10');
});

test('fingerprint: a real project with no as-of setting is byte-identical; a set date equals forecasting on that day', async () => {
  // No setting: the resolved day is the calendar day, asOf is null, and outputs match the recorded digest.
  const { today, asOf } = resolveDay({}, 'SHIPDEMO-REAL', REAL_TODAY);
  assert.equal(asOf, null);
  const o = await realProjectOutputs(today, { asOf });
  assert.equal(digest(o), 'ebb04bc4464314e7febe259808ce33744de136f2e13938ecace0eb70a520e5af');
  // As-of equal to the calendar day changes nothing either (every item in the fixture predates it).
  assert.equal(digest(await realProjectOutputs(REAL_TODAY, { asOf: REAL_TODAY })), digest(o));
  // As-of set to REAL_TODAY while the calendar is a week later: the same day is used for lookback, start and due chances.
  const r = resolveDay({ PAY: REAL_TODAY }, 'PAY', addDays(REAL_TODAY, 7));
  assert.equal(r.today, REAL_TODAY);
  assert.equal(r.asOf, REAL_TODAY);
});
