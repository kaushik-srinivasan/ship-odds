import test from 'node:test';
import assert from 'node:assert/strict';
import { forecastWhen, forecastHowMany, dailyCounts, qualityNotes, riskBand, pct, addDays, daysBetween } from '../src/lib/sim.js';

const start = '2027-01-04';

test('constant throughput gives an exact date', () => {
  const r = forecastWhen({ daily: [2, 2, 2, 2, 2, 2, 2], remaining: 20, start, trials: 500 });
  assert.equal(r.ok, true);
  for (const p of [50, 70, 85, 95]) assert.equal(r.dates[p], addDays(start, 10));
});

test('percentile dates are ordered and P(on time) is monotone in the due date', () => {
  const daily = [0, 0, 3, 1, 0, 2, 5, 0, 1, 1, 0, 0, 4, 2];
  const r = forecastWhen({ daily, remaining: 30, start, trials: 4000 });
  assert.ok(r.dates[50] <= r.dates[70] && r.dates[70] <= r.dates[85] && r.dates[85] <= r.dates[95]);
  const early = forecastWhen({ daily, remaining: 30, start, due: r.dates[50], trials: 4000 }).pOnTime;
  const late = forecastWhen({ daily, remaining: 30, start, due: r.dates[95], trials: 4000 }).pOnTime;
  assert.ok(early >= 0.45 && early <= 0.6, `p50 date should be ~50%: ${early}`);
  assert.ok(late >= 0.94, `p95 date should be >=95%: ${late}`);
});

test('same inputs give the same answer (seeded)', () => {
  const daily = [0, 1, 3, 0, 2, 0, 1];
  const a = forecastWhen({ daily, remaining: 12, start });
  const b = forecastWhen({ daily, remaining: 12, start });
  assert.deepEqual(a.dates, b.dates);
});

test('less share, less capacity and scope growth all push dates out', () => {
  const daily = [1, 2, 0, 3, 1, 0, 2, 1, 1, 0];
  const base = forecastWhen({ daily, remaining: 25, start }).dates[85];
  assert.ok(forecastWhen({ daily, remaining: 25, start, share: 0.5 }).dates[85] > base);
  assert.ok(forecastWhen({ daily, remaining: 25, start, capacity: 0.7 }).dates[85] > base);
  assert.ok(forecastWhen({ daily, remaining: 25, start, growthPerDay: 0.3 }).dates[85] > base);
});

test('mean throughput sanity: 20 items at 1/day lands near day 20', () => {
  const daily = [0, 1, 2, 0, 1, 2, 1, 1, 0, 2];
  const r = forecastWhen({ daily, remaining: 20, start, trials: 5000 });
  const d50 = daysBetween(start, r.dates[50]);
  assert.ok(d50 >= 18 && d50 <= 22, String(d50));
});

test('no history and nothing remaining are handled', () => {
  assert.equal(forecastWhen({ daily: [0, 0, 0], remaining: 5, start }).reason, 'NO_HISTORY');
  assert.equal(forecastWhen({ daily: [], remaining: 5, start }).reason, 'NO_HISTORY');
  const done = forecastWhen({ daily: [1], remaining: 0, start });
  assert.equal(done.done, true);
  assert.equal(done.pOnTime, 1);
});

test('runaway scope growth is reported as never finishing', () => {
  const r = forecastWhen({ daily: [1, 0], remaining: 10, start, growthPerDay: 2, trials: 200 });
  assert.ok(r.neverPct > 0.9);
});

test('how many: at-least numbers fall as confidence rises', () => {
  const daily = [0, 1, 3, 0, 2, 0, 1, 2, 2, 1];
  const r = forecastHowMany({ daily, horizonDays: 14 });
  assert.ok(r.atLeast[50] >= r.atLeast[85] && r.atLeast[85] >= r.atLeast[95]);
  const c = forecastHowMany({ daily: [2, 2], horizonDays: 10, trials: 50 });
  assert.equal(c.atLeast[95], 20);
});

test('dailyCounts bins timestamps by UTC day', () => {
  const arr = dailyCounts(['2027-01-01T10:00:00.000+0000', '2027-01-01T23:00:00Z', '2027-01-03T01:00:00Z', '2026-12-01T00:00:00Z'], '2027-01-01', '2027-01-04');
  assert.deepEqual(arr, [2, 0, 1]);
});

test('quality notes flag thin history, slowdown, scope creep and shared team', () => {
  const daily = [...new Array(20).fill(1), ...new Array(20).fill(0)];
  daily[39] = 1;
  const codes = qualityNotes({ daily, growthPerDay: 0.5, share: 0.4 }).map((n) => n.code);
  assert.ok(codes.includes('SLOWING'));
  assert.ok(codes.includes('SCOPE_CREEP'));
  assert.ok(codes.includes('SHARED_TEAM'));
  assert.ok(qualityNotes({ daily: [1, 1], share: 1 }).some((n) => n.code === 'THIN_HISTORY'));
});

test('risk band and percentile helper', () => {
  assert.equal(riskBand(0.9), 'green');
  assert.equal(riskBand(0.6), 'amber');
  assert.equal(riskBand(0.2), 'red');
  assert.equal(riskBand(null), 'none');
  assert.equal(pct([1, 2, 3, 4], 50), 2);
  assert.equal(pct([1, 2, 3, 4], 100), 4);
});

test('chance curve is daily, monotone, starts near 0 and agrees with the percentile dates', () => {
  const daily = [0, 0, 3, 1, 0, 2, 5, 0, 1, 1, 0, 0, 4, 2];
  const r = forecastWhen({ daily, remaining: 30, start, trials: 4000 });
  assert.ok(r.curve.length > 5);
  assert.ok(r.curve[0].p < 0.05, `curve should start near 0: ${r.curve[0].p}`);
  for (let i = 1; i < r.curve.length; i += 1) {
    assert.equal(daysBetween(r.curve[i - 1].date, r.curve[i].date), 1);
    assert.ok(r.curve[i].p >= r.curve[i - 1].p);
  }
  const at = (d) => r.curve.find((c) => c.date === d)?.p;
  assert.ok(at(r.dates[85]) >= 0.85, 'curve at the 85% date should be >= 85%');
});
