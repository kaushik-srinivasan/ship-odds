// Forecast check: replay the team's own finished epics and score how often Ship Odds' dates would have held.
//
// For each epic finished in the window (every child item Done; finish = the last child's Done day) we go back to the
// day half of its final scope was done and forecast it using ONLY what was known then: completions before that day
// (within the lookback), the child items that existed and were still open, and the same model as the live forecast.
// Then we check whether the real finish was on or before the 50% and 85% dates.
// `calibrate` is pure (unit-tested); `loadCalibration` reads Jira with the bulk search.
import { forecastWhen, dailyCounts, toDay, addDays } from './sim.js';
import { search, doneAt, epicModel, growthRate, DEFAULT_SETTINGS, DEFAULT_MODEL } from './history.js';

export const CHECK_WINDOW_WEEKS = 52;
export const CHECK_MAX_EPICS = 20;
export const CHECK_TRIALS = 2000;
export const CHECK_MIN_CHILDREN = 4; // fewer items than this is not much of a forecasting question
export const CHECK_MIN_EPICS = 3; // below this a hit rate means nothing
const POOL_CAP = 3000;
const EPIC_CAP = 60;

const isDone = (i) => i.fields?.status?.statusCategory?.key === 'done';

/**
 * Forecast one finished epic as of its half-done day. Returns null when the epic cannot be checked.
 * epic: { key, summary, created, children:[{created, doneAt}] } (all children done); pool: [{at, parent}] completions.
 */
export function checkEpic(epic, pool, { lookbackWeeks = DEFAULT_SETTINGS.lookbackWeeks, shareWindowDays = DEFAULT_SETTINGS.shareWindowDays, model = DEFAULT_MODEL, trials = CHECK_TRIALS } = {}) {
  const kids = epic.children.map((c) => ({ created: toDay(c.created), rawCreated: c.created, done: toDay(c.doneAt) }));
  const doneDays = kids.map((k) => k.done).sort();
  const finish = doneDays[doneDays.length - 1];
  const asOf = addDays(doneDays[Math.ceil(kids.length / 2) - 1], 1); // first day with at least half the final scope done
  if (finish < asOf) return null;
  // As of `asOf`: items that existed then and were not yet done.
  const remaining = kids.filter((k) => k.created < asOf && !(k.done < asOf)).length;
  if (remaining <= 0) return null;
  const from = addDays(asOf, -lookbackWeeks * 7);
  const completions = pool.filter((c) => c.at && toDay(c.at) >= from && toDay(c.at) < asOf);
  const daily = dailyCounts(completions.map((c) => c.at), from, asOf);
  // Same active-epic count as the live forecast (countActiveEpics in forecast.js).
  const shareFrom = addDays(asOf, -shareWindowDays);
  const activeEpics = Math.max(1, new Set(completions.filter((c) => c.parent && toDay(c.at) >= shareFrom).map((c) => c.parent)).size);
  const sh = epicModel(completions, epic.key, asOf, { windowDays: shareWindowDays, activeEpics, model });
  const known = kids.filter((k) => k.created < asOf).map((k) => ({ fields: { created: k.rawCreated } }));
  const growth = growthRate({ fields: { created: epic.created } }, known, asOf);
  const f = forecastWhen({ daily, remaining, share: sh.share, growthPerDay: growth, start: asOf, trials, ...sh.sim });
  if (!f.ok) return null;
  return {
    key: epic.key,
    summary: epic.summary || epic.key,
    asOf,
    remaining,
    scope: kids.length,
    p50: f.dates[50],
    p85: f.dates[85],
    finish,
    hit50: finish <= f.dates[50],
    hit85: finish <= f.dates[85],
  };
}

/** Plain-English one-liner for the hit rate of the 85% date. */
export function verdict(n, hits85) {
  if (n < CHECK_MIN_EPICS) return `Only ${n} finished epic${n === 1 ? '' : 's'} could be checked, too few to judge the forecasts yet.`;
  const head = `On your history, the 85% date held ${hits85} of ${n} times`;
  const rate = hits85 / n;
  if (rate >= 0.75) return `${head}. The dates have been about right for this team.`;
  if (rate >= 0.5) return `${head}: the dates ran optimistic, so leave extra slack.`;
  return `${head}: treat the dates as optimistic.`;
}

/**
 * Score Ship Odds on the team's own finished epics.
 * @param {object} o
 * @param {Array}  o.epics  [{key, summary, created, children:[{created, doneAt|null}]}] candidate epics (any state)
 * @param {Array}  o.pool   [{at, parent}] the project's completions (non-epic items moved to Done)
 * @param {string} o.today  ISO day; epics finished on/after today are ignored
 * @param {string} [o.poolFrom] earliest day the pool is complete from; epics whose lookback starts earlier are skipped
 */
export function calibrate({ epics = [], pool = [], today, poolFrom = null, settings = DEFAULT_SETTINGS, model = DEFAULT_MODEL, windowWeeks = CHECK_WINDOW_WEEKS, maxEpics = CHECK_MAX_EPICS, trials = CHECK_TRIALS, minChildren = CHECK_MIN_CHILDREN } = {}) {
  const windowFrom = addDays(today, -windowWeeks * 7);
  const skipped = {};
  const skip = (why) => (skipped[why] = (skipped[why] || 0) + 1);
  const finished = [];
  for (const e of epics) {
    const kids = (e.children || []).filter((c) => c && c.created);
    if (kids.length < minChildren) { skip(`fewer than ${minChildren} items`); continue; }
    if (kids.some((c) => !c.doneAt)) { skip('not finished'); continue; }
    const finish = kids.map((c) => toDay(c.doneAt)).sort().pop();
    if (finish < windowFrom || finish >= today) { skip('finished outside the window'); continue; }
    finished.push({ ...e, children: kids, finish });
  }
  finished.sort((a, b) => b.finish.localeCompare(a.finish) || a.key.localeCompare(b.key));
  const rows = [];
  for (const e of finished) {
    if (rows.length >= maxEpics) { skip('over the epic cap'); continue; }
    const r = checkEpic(e, pool, { lookbackWeeks: settings.lookbackWeeks, shareWindowDays: settings.shareWindowDays, model, trials });
    if (!r) { skip('nothing open at the half-way point'); continue; }
    if (poolFrom && addDays(r.asOf, -settings.lookbackWeeks * 7) < poolFrom) { skip('history before it not loaded'); continue; }
    rows.push(r);
  }
  const n = rows.length;
  const hits50 = rows.filter((r) => r.hit50).length;
  const hits85 = rows.filter((r) => r.hit85).length;
  return {
    ok: true,
    enough: n >= CHECK_MIN_EPICS,
    n,
    hits50,
    hits85,
    rate50: n ? hits50 / n : null,
    rate85: n ? hits85 / n : null,
    verdict: verdict(n, hits85),
    rows,
    skipped,
    windowWeeks,
    windowFrom,
    lookbackWeeks: settings.lookbackWeeks,
    trials,
    maxEpics,
  };
}

const q = (s) => `"${String(s).replace(/["\\]/g, '')}"`;
const CHECK_FIELDS = ['summary', 'status', 'issuetype', 'parent', 'created', 'resolutiondate', 'statuscategorychangedate'];

/**
 * Read what the forecast check needs from Jira (three bulk searches) and score it.
 * Demo project: no finished epics exist (its history is synthetic and its epics are open), so nothing is invented.
 */
export async function loadCalibration(client, projectKey, { today, settings = DEFAULT_SETTINGS, demo = null, trials = CHECK_TRIALS, maxEpics = CHECK_MAX_EPICS } = {}) {
  if (demo) {
    return { ok: true, projectKey, source: 'demo', enough: false, n: 0, rows: [], windowWeeks: CHECK_WINDOW_WEEKS, lookbackWeeks: settings.lookbackWeeks };
  }
  const windowFrom = addDays(today, -CHECK_WINDOW_WEEKS * 7);
  // Epics moved to Done in the window (finish itself is judged from the children).
  const epicIssues = await search(client, `project = ${q(projectKey)} AND issuetype = Epic AND statusCategory = Done AND statusCategoryChangedDate >= "${windowFrom}" ORDER BY statusCategoryChangedDate DESC`, CHECK_FIELDS, EPIC_CAP);
  const base = { ok: true, projectKey, source: 'jira', windowWeeks: CHECK_WINDOW_WEEKS, lookbackWeeks: settings.lookbackWeeks };
  if (!epicIssues.length) return { ...base, ...calibrate({ epics: [], today, settings, trials, maxEpics }) };
  // One search for all their children (open ones too, so unfinished epics are recognised).
  const capped = epicIssues.slice(0, EPIC_CAP);
  const ids = capped.map((e) => Number(e.id) || q(e.key));
  const children = await search(client, `parent in (${ids.join(',')})`, CHECK_FIELDS, 5000);
  const epics = capped.map((e) => ({
    key: e.key,
    summary: e.fields?.summary,
    created: e.fields?.created,
    children: children
      .filter((c) => c.fields?.parent?.key === e.key && !c.fields?.issuetype?.subtask)
      .map((c) => ({ created: c.fields?.created, doneAt: isDone(c) ? doneAt(c) : null })),
  }));
  // The team's completions from the window start minus one lookback, newest first so a cap drops the oldest.
  const poolStart = addDays(windowFrom, -settings.lookbackWeeks * 7);
  const poolIssues = await search(client, `project = ${q(projectKey)} AND statusCategory = Done AND issuetype != Epic AND statusCategoryChangedDate >= "${poolStart}" ORDER BY statusCategoryChangedDate DESC`, CHECK_FIELDS, POOL_CAP);
  const pool = poolIssues.filter((i) => !i.fields?.issuetype?.subtask).map((i) => ({ at: doneAt(i), parent: i.fields?.parent?.key || null })).filter((c) => c.at);
  // If the cap was hit, history is complete only from the oldest completion loaded.
  const truncated = poolIssues.length >= POOL_CAP;
  const poolFrom = truncated ? pool.map((c) => toDay(c.at)).sort()[0] : null;
  return { ...base, truncated, ...calibrate({ epics, pool, today, poolFrom, settings, trials, maxEpics }) };
}

/** Chat answer (Rovo). */
export function calibrationSentence(r) {
  if (r.source === 'demo') return `${r.projectKey} is the demo project: its past throughput is SYNTHETIC and none of its epics are finished, so there is no real history to check the forecasts against. Run the check on one of your own projects.`;
  if (!r.enough) return `${r.projectKey}: ${r.n} finished epic${r.n === 1 ? '' : 's'} (with at least ${CHECK_MIN_CHILDREN} items) in the last ${r.windowWeeks} weeks could be checked. Ship Odds needs at least ${CHECK_MIN_EPICS} to say how well its dates would have held.`;
  const lines = [`${r.projectKey}: ${r.verdict} The 50% date held ${r.hits50} of ${r.n} times. Each epic was re-forecast as of the day half its items were done, using only data from before that day.`];
  for (const x of r.rows.slice(0, 10)) lines.push(`- ${x.key} ${x.summary}: 85% date ${x.p85}, finished ${x.finish} (${x.hit85 ? 'held' : 'missed'}).`);
  return lines.join('\n');
}
