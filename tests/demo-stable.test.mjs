// The demo project must show the same numbers every day; real projects must be untouched by the demo pinning.
import test from 'node:test';
import assert from 'node:assert/strict';
import { seedDemo, reanchorDemo, demoStore, DEMO_PROJECT_KEY } from '../src/lib/demo.js';
import { epicForecast, projectForecast } from '../src/lib/forecast.js';
import { addDays, daysBetween } from '../src/lib/sim.js';
import { fakeJira } from './fake-jira.mjs';
import { realProjectOutputs, digest, REAL_TODAY } from './real-fixture.mjs';

const SEEDED = '2026-12-06';
const DAY0 = '2026-12-07';

async function demoView(client, today) {
  const demoFor = async (k) => (k === DEMO_PROJECT_KEY ? demoStore(client).get() : null);
  const rec = await demoFor(DEMO_PROJECT_KEY);
  const v = await epicForecast(client, rec.epicKeys.vault, { today, demoFor });
  const cut = await epicForecast(client, rec.epicKeys.vault, { today, demoFor, whatIf: { removeItems: 6 } });
  const p = await projectForecast(client, DEMO_PROJECT_KEY, { today, demoFor });
  // Dates are compared as distances from the forecast's own as-of day; everything else must be equal as-is.
  const rel = (d) => (d ? daysBetween(v.today, d) : null);
  return {
    vault: v.pOnTime,
    cut6: cut.pOnTime,
    vaultDates: Object.fromEntries(Object.entries(v.dates).map(([k, d]) => [k, rel(d)])),
    vaultCurve: v.curve.map((c) => c.p),
    neverPct: v.neverPct,
    assumptions: { ...v.assumptions, due: rel(v.assumptions.due) },
    perWeek: v.perWeek,
    completedInWindow: v.completedInWindow,
    rows: p.epics.map((e) => ({ summary: e.summary, pOnTime: e.pOnTime, slipDays: e.slipDays, share: e.share, due: rel(e.due), p85: rel(e.p85) })),
    howMany: p.howMany.atLeast,
    weekly: p.weekly,
  };
}

test('demo numbers equal the published ones (25%, cut 6 -> 74%, Fraud 17%, Refunds 95%)', async () => {
  const { client } = fakeJira();
  await seedDemo(client, { today: SEEDED, accountId: 'acc' });
  const v = await demoView(client, DAY0);
  assert.equal(v.vault, 0.2473);
  assert.equal(v.cut6, 0.7439);
  const by = Object.fromEntries(v.rows.map((r) => [r.summary, r.pOnTime]));
  assert.equal(by['Fraud rules engine'], 0.1729);
  assert.equal(by['Refunds API v2'], 0.9494);
});

test('demo gives identical output on day D, D+1, D+7 and D+30, before and after the daily re-anchor', async () => {
  const { client } = fakeJira();
  await seedDemo(client, { today: SEEDED, accountId: 'acc' });
  const base = await demoView(client, DAY0);
  for (const k of [0, 1, 7, 30]) {
    const day = addDays(DAY0, k);
    // Before the daily trigger has run that day (due dates still anchored to an earlier day) ...
    assert.deepEqual(await demoView(client, day), base, `day ${day} before re-anchor`);
    // ... and after it.
    await reanchorDemo(client, { today: day });
    assert.deepEqual(await demoView(client, day), base, `day ${day} after re-anchor`);
  }
});

test('demo seeded on a different date tells the same story', async () => {
  const { client } = fakeJira();
  await seedDemo(client, { today: '2027-01-20', accountId: 'acc' });
  const a = await demoView(client, '2027-01-20');
  const b = await demoView(client, '2027-03-05');
  assert.deepEqual(a, b);
  assert.equal(a.vault, 0.2473);
});

test('real projects are byte-for-byte unaffected by the demo pinning', async () => {
  const o = await realProjectOutputs();
  assert.equal(o.vault.source, 'jira');
  assert.equal(o.vault.today, REAL_TODAY);
  // Digest of the full outputs recorded with the code before the demo pinning existed.
  assert.equal(digest(o), 'ebb04bc4464314e7febe259808ce33744de136f2e13938ecace0eb70a520e5af');
  // And a real project still moves with the calendar (it is not pinned).
  const later = await realProjectOutputs(addDays(REAL_TODAY, 1));
  assert.equal(later.vault.today, addDays(REAL_TODAY, 1));
});
