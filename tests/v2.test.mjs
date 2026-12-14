// Tests for the model v2 additions: share floor, Beta share uncertainty, own-pace mix, block bootstrap, straggler tail.
import test from 'node:test';
import assert from 'node:assert/strict';
import { forecastWhen, betaDraw, gammaDraw, rng, kaplanMeier, residualDraw, daysBetween, MAX_DAYS } from '../src/lib/sim.js';
import { epicShare, epicModel, epicDaily, lifetimeCurve, MODELS, V1_MODEL, DEFAULT_MODEL } from '../src/lib/history.js';

const daily = [0, 3, 1, 0, 2, 5, 0, 0, 1, 4, 2, 0, 0, 3, 1, 2, 0, 0, 2, 1, 3, 0, 0, 1, 2, 2, 0, 0];
const base = { daily, remaining: 20, share: 0.3, growthPerDay: 0.1, start: '2026-01-05', due: '2026-03-01' };
const days50 = (f) => daysBetween('2026-01-05', f.dates[50]);
const days95 = (f) => daysBetween('2026-01-05', f.dates[95]);

test('without v2 options forecastWhen is identical to the shipped v1 module', async () => {
  const shipped = await import(new URL('../src/lib/sim.js', import.meta.url));
  const a = forecastWhen(base);
  const b = shipped.forecastWhen(base);
  assert.deepEqual(a.dates, b.dates);
  assert.equal(a.pOnTime, b.pOnTime);
});

test('V1_MODEL adds no simulator options, so v1 behaviour is reproducible', () => {
  const comps = [{ at: '2026-01-01', parent: 'E-1' }, { at: '2026-01-02', parent: 'E-2' }];
  const m = epicModel(comps, 'E-1', '2026-01-05', { activeEpics: 2, model: V1_MODEL });
  assert.deepEqual(m.sim, {});
  assert.equal(m.share, 0.5);
});

test('betaDraw and gammaDraw have the right means', () => {
  const r = rng(7);
  let s = 0;
  for (let i = 0; i < 20000; i += 1) s += betaDraw(2, 8, r);
  assert.ok(Math.abs(s / 20000 - 0.2) < 0.01);
  let g = 0;
  for (let i = 0; i < 20000; i += 1) g += gammaDraw(0.5, r);
  assert.ok(Math.abs(g / 20000 - 0.5) < 0.03);
});

test('share uncertainty keeps the median near the point share but widens the tail', () => {
  const point = forecastWhen({ ...base, growthPerDay: 0 });
  // Beta(3, 7): mean 0.3, as uncertain as 10 observed items.
  const unc = forecastWhen({ ...base, growthPerDay: 0, shareBeta: { a: 3, b: 7, floor: 0.05 } });
  assert.ok(Math.abs(days50(unc) - days50(point)) <= 0.25 * days50(point) + 2);
  assert.ok(days95(unc) > days95(point));
});

test('the share floor stops a near-zero draw from running every trial to the cap', () => {
  const f = forecastWhen({ ...base, shareBeta: { a: 0.01, b: 50, floor: 0.2 } });
  assert.equal(f.ok, true);
  assert.ok(f.neverPct < 0.01);
});

test('epicShare: default floor is the v1 10%, half-even floor is 1/(2 x active epics)', () => {
  const comps = Array.from({ length: 50 }, (_, i) => ({ at: '2026-01-02', parent: i === 0 ? 'E-1' : 'E-2' }));
  assert.equal(epicShare(comps, 'E-1', '2026-01-05', { activeEpics: 10 }).share, 0.1);
  assert.equal(epicShare(comps, 'E-1', '2026-01-05', { activeEpics: 10, floor: 'half-even' }).share, 0.05);
  const none = epicShare(comps, 'E-9', '2026-01-05', { activeEpics: 4, floor: 'half-even' });
  assert.equal(none.share, 0.25);
  assert.equal(none.mine, 0);
});

test('epicModel (v2 default) builds a Beta share centred near the observed share', () => {
  const comps = Array.from({ length: 40 }, (_, i) => ({ at: '2026-01-02', parent: i < 4 ? 'E-1' : 'X' }));
  const m = epicModel(comps, 'E-1', '2026-01-05', { activeEpics: 8 });
  assert.equal(DEFAULT_MODEL, MODELS.B);
  assert.ok(m.sim.shareBeta);
  const { a, b, floor } = m.sim.shareBeta;
  assert.ok(Math.abs(a / (a + b) - 0.1) < 0.02);
  assert.equal(floor, 1 / 16);
  assert.equal(m.sim.own, undefined);
});

test('own-pace mix only switches on with enough of the epic\'s own completions', () => {
  const few = Array.from({ length: 5 }, () => ({ at: '2026-01-02', parent: 'E-1' }));
  const many = Array.from({ length: 12 }, (_, i) => ({ at: `2026-01-0${1 + (i % 4)}`, parent: 'E-1' }));
  assert.equal(epicModel(few, 'E-1', '2026-01-05', { model: MODELS.C }).sim.own, undefined);
  const m = epicModel(many, 'E-1', '2026-01-05', { model: MODELS.C });
  assert.equal(m.sim.own.weight, 0.5);
  assert.equal(m.sim.own.daily.reduce((s, x) => s + x, 0), 12);
  assert.equal(epicDaily(many, 'E-1', '2026-01-05').length, 28);
  const f = forecastWhen({ ...base, ...m.sim });
  assert.equal(f.ok, true);
});

test('block bootstrap keeps the long-run pace (median close) and works with short histories', () => {
  const day = forecastWhen({ ...base, growthPerDay: 0 });
  const blk = forecastWhen({ ...base, growthPerDay: 0, blockDays: 7 });
  assert.ok(Math.abs(days50(blk) - days50(day)) <= 0.2 * days50(day) + 2);
  const short = forecastWhen({ ...base, daily: [1, 2, 0], blockDays: 7 });
  assert.equal(short.ok, true);
});

test('kaplanMeier matches a hand-worked example with censoring', () => {
  // lives: 2(done) 3(open) 4(done) 4(done) 6(open). At t=2: 5 at risk, 1 event -> 0.8. At t=4: 3 at risk, 2 events -> 0.8/3.
  const c = kaplanMeier([{ days: 2, done: true }, { days: 3, done: false }, { days: 4, done: true }, { days: 4, done: true }, { days: 6, done: false }]);
  assert.deepEqual(c.t, [2, 4]);
  assert.ok(Math.abs(c.s[0] - 0.8) < 1e-9);
  assert.ok(Math.abs(c.s[1] - 0.8 / 3) < 1e-9);
});

test('residualDraw: past the curve plateau an item can be "never"; a fully closing curve always finishes', () => {
  const r = rng(3);
  const closes = { t: [1, 5, 10], s: [0.5, 0.2, 0] };
  for (let i = 0; i < 200; i += 1) {
    const x = residualDraw(closes, 2, r);
    assert.ok(x >= 1 && x <= 8);
  }
  const plateau = { t: [1, 5], s: [0.6, 0.4] };
  let never = 0;
  for (let i = 0; i < 2000; i += 1) if (residualDraw(plateau, 6, r) === MAX_DAYS) never += 1;
  assert.equal(never, 2000);
});

test('lifetimeCurve uses nothing after today (later completions are censored)', () => {
  const items = [
    { created: '2025-12-01', doneAt: '2025-12-03' },
    { created: '2025-12-01', doneAt: '2026-02-01' }, // done after today: open as of today
  ];
  const c = lifetimeCurve(items, '2026-01-01', 730);
  assert.deepEqual(c.t, [2]);
  assert.equal(c.s[0], 0.5);
});

test('straggler tail makes a trial wait for the slowest item', () => {
  const quick = forecastWhen({ ...base, remaining: 2, share: 1, growthPerDay: 0 });
  const slow = forecastWhen({ ...base, remaining: 2, share: 1, growthPerDay: 0, tail: { ages: [3, 3], curve: { t: [40, 60], s: [0.5, 0] } } });
  assert.ok(days50(slow) >= 37);
  assert.ok(days50(slow) > days50(quick));
});
