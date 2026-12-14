// Forecast check (calibration) on synthetic fixtures: finished-epic selection, hit scoring, caps, no look-ahead, loader.
import test from 'node:test';
import assert from 'node:assert/strict';
import { calibrate, checkEpic, verdict, loadCalibration, calibrationSentence, CHECK_MIN_EPICS } from '../src/lib/calibrate.js';
import { addDays, toDay } from '../src/lib/sim.js';

const TODAY = '2026-12-01';
const TRIALS = 400; // keep tests fast; the app uses 2000

// A team finishing 2 items every weekday on background work, plus each epic's own children.
function background(from, to) {
  const out = [];
  for (let d = from; d < to; d = addDays(d, 1)) {
    const dow = new Date(`${d}T00:00:00Z`).getUTCDay();
    if (dow === 0 || dow === 6) continue;
    out.push({ at: `${d}T12:00:00.000+0000`, parent: 'BG-1' }, { at: `${d}T15:00:00.000+0000`, parent: null });
  }
  return out;
}

// An epic created at `start` with `n` children, one finished every `every` days from `firstDone`.
function epic(key, start, firstDone, n, every = 2, { openLast = false } = {}) {
  const children = [];
  for (let i = 0; i < n; i += 1) {
    const done = addDays(firstDone, i * every);
    children.push({ created: `${start}T09:00:00.000+0000`, doneAt: openLast && i === n - 1 ? null : `${done}T10:00:00.000+0000` });
  }
  return { key, summary: `Epic ${key}`, created: `${start}T08:00:00.000+0000`, children };
}

function world(epics) {
  const pool = background('2025-06-01', TODAY);
  for (const e of epics) for (const c of e.children) if (c.doneAt) pool.push({ at: c.doneAt, parent: e.key });
  pool.sort((a, b) => a.at.localeCompare(b.at));
  return pool;
}

const EPICS = [
  epic('P-1', '2026-01-05', '2026-01-12', 10),
  epic('P-2', '2026-03-02', '2026-03-09', 8, 3),
  epic('P-3', '2026-05-04', '2026-05-11', 12, 2),
  epic('P-4', '2026-07-06', '2026-07-13', 6, 4),
  epic('P-5', '2026-09-07', '2026-09-14', 10, 1),
];

test('checks only finished epics with enough items, inside the 52-week window', () => {
  const epics = [
    ...EPICS,
    epic('OPEN-1', '2026-08-03', '2026-08-10', 10, 2, { openLast: true }), // still has an open item
    epic('TINY-1', '2026-08-03', '2026-08-10', 3), // fewer than 4 items
    epic('OLD-1', '2025-07-01', '2025-07-08', 8), // finished more than 52 weeks ago
  ];
  const r = calibrate({ epics, pool: world(epics), today: TODAY, trials: TRIALS });
  assert.equal(r.n, 5);
  assert.deepEqual(r.rows.map((x) => x.key), ['P-5', 'P-4', 'P-3', 'P-2', 'P-1']); // most recent finish first
  assert.equal(r.skipped['not finished'], 1);
  assert.equal(r.skipped['fewer than 4 items'], 1);
  assert.equal(r.skipped['finished outside the window'], 1);
  assert.ok(r.enough);
  assert.equal(r.hits85, r.rows.filter((x) => x.hit85).length);
  assert.equal(r.rate85, r.hits85 / 5);
  assert.match(r.verdict, new RegExp(`held ${r.hits85} of 5 times`));
});

test('forecast is made as of the half-done day with the items still open then', () => {
  const e = epic('H-1', '2026-02-02', '2026-02-09', 10, 2);
  const r = checkEpic(e, world([e]), { trials: TRIALS });
  // 10 items: the 5th was done 2026-02-17, so the forecast is as of 2026-02-18 with 5 open; finish 2026-02-27.
  assert.equal(r.asOf, '2026-02-18');
  assert.equal(r.remaining, 5);
  assert.equal(r.finish, '2026-02-27');
  assert.equal(r.hit85, r.finish <= r.p85);
  assert.equal(r.hit50, r.finish <= r.p50);
  assert.ok(r.p50 <= r.p85);
});

test('items added after the forecast day are not counted as open then', () => {
  const e = epic('G-1', '2026-02-02', '2026-02-09', 10, 2);
  // Two of the late items were created after the half-done day.
  e.children[8].created = '2026-02-24T09:00:00.000+0000';
  e.children[9].created = '2026-02-24T09:00:00.000+0000';
  const r = checkEpic(e, world([e]), { trials: TRIALS });
  assert.equal(r.asOf, '2026-02-18');
  assert.equal(r.remaining, 3);
});

test('no look-ahead: completions after the forecast day do not change an earlier forecast', () => {
  const pool = world(EPICS);
  const full = calibrate({ epics: EPICS, pool, today: TODAY, trials: TRIALS });
  const p1 = full.rows.find((x) => x.key === 'P-1');
  // Same epic, but the pool cut off at its forecast day: identical dates.
  const cut = pool.filter((c) => toDay(c.at) < p1.asOf);
  const alone = checkEpic(EPICS[0], cut, { trials: TRIALS });
  assert.deepEqual(alone, p1);
  // And flooding the future with extra completions (a team that suddenly doubled) changes nothing for P-1.
  const flooded = [...pool, ...background(addDays(p1.asOf, 0), TODAY).map((c) => ({ ...c, parent: 'LATE-9' }))];
  const again = calibrate({ epics: EPICS, pool: flooded, today: TODAY, trials: TRIALS }).rows.find((x) => x.key === 'P-1');
  assert.deepEqual(again, p1);
});

test('a slow finish is a miss and a fast one is a hit', () => {
  // Background team is busy; epic F finishes its second half in one day (hit), epic S drags for months (miss).
  const fast = epic('F-1', '2026-04-01', '2026-04-06', 8, 1);
  fast.children[7].doneAt = fast.children[4].doneAt; // last items done the day after the half-way point
  const slow = epic('S-1', '2026-04-01', '2026-04-06', 8, 1);
  slow.children[7].doneAt = '2026-10-30T10:00:00.000+0000';
  const pool = world([fast, slow]);
  const f = checkEpic(fast, pool, { trials: TRIALS });
  const s = checkEpic(slow, pool, { trials: TRIALS });
  assert.equal(f.hit85, true);
  assert.equal(s.hit85, false);
  assert.equal(s.hit50, false);
});

test('fewer than 3 finished epics: not enough, said plainly', () => {
  const two = EPICS.slice(0, 2);
  const r = calibrate({ epics: two, pool: world(two), today: TODAY, trials: TRIALS });
  assert.equal(r.n, 2);
  assert.equal(r.enough, false);
  assert.ok(CHECK_MIN_EPICS === 3);
  assert.match(r.verdict, /too few/);
  const none = calibrate({ epics: [], pool: [], today: TODAY });
  assert.equal(none.n, 0);
  assert.equal(none.rate85, null);
});

test('caps the number of epics at the most recent ones', () => {
  const r = calibrate({ epics: EPICS, pool: world(EPICS), today: TODAY, trials: TRIALS, maxEpics: 3 });
  assert.deepEqual(r.rows.map((x) => x.key), ['P-5', 'P-4', 'P-3']);
  assert.equal(r.skipped['over the epic cap'], 2);
});

test('skips epics whose lookback reaches before the loaded history', () => {
  const r = calibrate({ epics: EPICS, pool: world(EPICS), today: TODAY, trials: TRIALS, poolFrom: '2026-04-01' });
  // Lookback is 12 weeks: only epics forecast on/after 2026-06-24 have complete history.
  assert.deepEqual(r.rows.map((x) => x.key), ['P-5', 'P-4']);
});

test('verdict wording', () => {
  assert.equal(verdict(9, 7), 'On your history, the 85% date held 7 of 9 times. The dates have been about right for this team.');
  assert.equal(verdict(9, 3), 'On your history, the 85% date held 3 of 9 times: treat the dates as optimistic.');
  assert.match(verdict(10, 6), /leave extra slack/);
  assert.match(verdict(1, 1), /Only 1 finished epic could be checked/);
});

test('loader: demo project gets the labelled empty state and makes no Jira calls', async () => {
  const client = { calls: 0, async jira() { this.calls += 1; return { issues: [] }; } };
  const r = await loadCalibration(client, 'SHIPDEMO', { today: TODAY, demo: { synthetic: true } });
  assert.equal(r.source, 'demo');
  assert.equal(r.n, 0);
  assert.equal(client.calls, 0);
  assert.match(calibrationSentence(r), /SYNTHETIC/);
});

test('loader: three bulk searches (finished epics, their children, completions) and real-data scoring', async () => {
  const pool = world(EPICS);
  const jqls = [];
  const asIssue = (key, fields) => ({ key, id: String(jqls.length * 1000 + Math.floor(Math.random() * 999)), fields });
  const epicIssues = EPICS.map((e, i) => ({ key: e.key, id: String(500 + i), fields: { summary: e.summary, created: e.created, issuetype: { name: 'Epic' }, status: { statusCategory: { key: 'done' } } } }));
  const kids = EPICS.flatMap((e) => e.children.map((c) => asIssue(`${e.key}-c`, { created: c.created, resolutiondate: c.doneAt, parent: { key: e.key }, issuetype: { name: 'Story' }, status: { statusCategory: { key: 'done' } } })));
  const done = pool.map((c) => asIssue('X-1', { resolutiondate: c.at, parent: c.parent ? { key: c.parent } : undefined, issuetype: { name: 'Story' }, status: { statusCategory: { key: 'done' } } }));
  const client = {
    async jira(method, path, body) {
      assert.equal(path, '/rest/api/3/search/jql');
      jqls.push(body.jql);
      const all = /issuetype = Epic/.test(body.jql) ? epicIssues : /^parent in/.test(body.jql) ? kids : done;
      const start = Number(body.nextPageToken || 0);
      const page = all.slice(start, start + 100);
      return { issues: page, nextPageToken: start + 100 < all.length ? String(start + 100) : undefined };
    },
  };
  const r = await loadCalibration(client, 'PAY', { today: TODAY, trials: TRIALS });
  const kinds = [...new Set(jqls.map((j) => (/issuetype = Epic/.test(j) ? 'epics' : /^parent in/.test(j) ? 'children' : 'pool')))];
  assert.deepEqual(kinds, ['epics', 'children', 'pool']);
  assert.match(jqls[0], /statusCategory = Done AND statusCategoryChangedDate >= "2025-12-02"/);
  assert.ok(jqls.some((j) => /^parent in \(500,501,502,503,504\)$/.test(j)));
  assert.equal(r.source, 'jira');
  assert.equal(r.truncated, false);
  // Same answer as the pure function on the same data.
  const direct = calibrate({ epics: EPICS, pool, today: TODAY, trials: TRIALS });
  assert.deepEqual(r.rows, direct.rows);
  assert.match(calibrationSentence(r), /PAY: On your history, the 85% date held/);
});
