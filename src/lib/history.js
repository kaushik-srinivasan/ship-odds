// Reads what a forecast needs from Jira: the team's recent completions and an epic's open work.
// `client.jira(method, path, body)` is injected (Forge asUser/asApp in production, a fake in tests).
import { dailyCounts, toDay, addDays, daysBetween, kaplanMeier } from './sim.js';

export const DEFAULT_SETTINGS = { lookbackWeeks: 12, shareWindowDays: 42 };

// Model v2 knobs. V1_MODEL reproduces the original behaviour exactly.
//   floor: minimum share; 'half-even' = 1 / (2 x active epics); a number = fixed floor (v1 used 0.1)
//   uncertainty: draw the share per trial from a Beta over the share window instead of a point estimate
//   ownMin / ownWeight: when the epic finished >= ownMin items in the window, that fraction of trials resample its own pace
//   blockDays: resample runs of consecutive days (7 keeps idle weeks and bursts)
export const V1_MODEL = { floor: 0.1, uncertainty: false, ownMin: null, ownWeight: 0, blockDays: 1 };
export const MODELS = {
  v1: V1_MODEL,
  A: { floor: 'half-even', uncertainty: false, ownMin: null, ownWeight: 0, blockDays: 1 },
  B: { floor: 'half-even', uncertainty: true, ownMin: null, ownWeight: 0, blockDays: 1 },
  C: { floor: 'half-even', uncertainty: true, ownMin: 10, ownWeight: 0.5, blockDays: 1 },
  D: { floor: 'half-even', uncertainty: true, ownMin: 10, ownWeight: 0.5, blockDays: 7 },
  E: { floor: 'half-even', uncertainty: true, ownMin: null, ownWeight: 0, blockDays: 1, tail: true },
  E2: { floor: 'half-even', uncertainty: true, ownMin: null, ownWeight: 0, blockDays: 1, tail: true, tailEpicOnly: true },
};
// v2 = candidate B (lower share floor + per-trial Beta share), chosen on the tuning projects.
export const DEFAULT_MODEL = MODELS.B;
const floorFor = (floor, activeEpics) => (floor === 'half-even' ? 1 / (2 * Math.max(1, activeEpics)) : Number(floor) || 0);
const FIELDS = ['summary', 'status', 'issuetype', 'parent', 'created', 'duedate', 'resolutiondate', 'statuscategorychangedate'];

export async function search(client, jql, fields = FIELDS, cap = 2000) {
  const out = [];
  let nextPageToken;
  do {
    const page = await client.jira('POST', '/rest/api/3/search/jql', { jql, fields, maxResults: 100, nextPageToken });
    out.push(...(page.issues || []));
    nextPageToken = page.nextPageToken;
  } while (nextPageToken && out.length < cap);
  return out;
}

const isDone = (i) => i.fields?.status?.statusCategory?.key === 'done';
// When the item reached Done. Resolution date when the workflow sets one, else the status-category change.
export const doneAt = (i) => i.fields?.resolutiondate || i.fields?.statuscategorychangedate || null;
const q = (s) => `"${String(s).replace(/["\\]/g, '')}"`;

/**
 * The team's completions in the lookback window: real Jira data, or the synthetic demo history when the project
 * is the labelled demo project. Returns { daily, completions:[{at,parent}], source:'jira'|'demo', from, to }.
 */
export async function loadThroughput(client, projectKey, { today, lookbackWeeks = DEFAULT_SETTINGS.lookbackWeeks, demo = null } = {}) {
  const to = today; // exclusive: today is still in progress
  const from = addDays(today, -lookbackWeeks * 7);
  let completions;
  let source = 'jira';
  if (demo) {
    source = 'demo';
    // Demo history is stored as "days before today" so it never goes stale.
    completions = demo.completions.map((c) => ({ at: addDays(today, -c.daysAgo), parent: c.parent }));
  } else {
    const jql = `project = ${q(projectKey)} AND statusCategory = Done AND issuetype != Epic AND statusCategoryChangedDate >= "${from}" ORDER BY statusCategoryChangedDate ASC`;
    const issues = await search(client, jql);
    completions = issues.filter((i) => !i.fields?.issuetype?.subtask).map((i) => ({ at: doneAt(i), parent: i.fields?.parent?.key || null }));
  }
  completions = completions.filter((c) => c.at && toDay(c.at) >= from && toDay(c.at) < to);
  return { daily: dailyCounts(completions.map((c) => c.at), from, to), completions, source, from, to };
}

/** An epic and its child work items. */
export async function loadEpic(client, epicKey) {
  const epic = await client.jira('GET', `/rest/api/3/issue/${encodeURIComponent(epicKey)}?fields=${FIELDS.join(',')},project`);
  // Query by the epic's numeric id, not its key: right after a project is deleted and re-created with the same key,
  // JQL can still resolve the key to the old (deleted) issue and return nothing.
  const children = await search(client, `parent = ${Number(epic.id) || q(epicKey)}`);
  return { epic, children };
}

/**
 * Scope growth: children added to the epic after its first week, over the last `windowDays`, per day.
 * The first week is treated as initial planning, not creep.
 */
export function growthRate(epic, children, today, windowDays = 42) {
  const createdEpic = toDay(epic.fields?.created || today);
  const planningEnd = addDays(createdEpic, 7);
  const from = [addDays(today, -windowDays), planningEnd].sort().pop();
  const span = daysBetween(from, today);
  if (span < 7) return 0;
  const added = children.filter((c) => {
    const d = toDay(c.fields?.created);
    return d >= from && d < today;
  }).length;
  return added / span;
}

/**
 * This epic's share of the team's finished work over the last `windowDays`, from the completions list.
 * Returns { share, observed, basis } where basis explains the number in plain words.
 */
export function epicShare(completions, epicKey, today, { windowDays = 28, activeEpics = 1, floor = 0.1 } = {}) {
  const from = addDays(today, -windowDays);
  const recent = completions.filter((c) => toDay(c.at) >= from);
  const mine = recent.filter((c) => c.parent === epicKey).length;
  const active = Math.max(1, activeEpics);
  const minShare = floorFor(floor, active);
  if (recent.length && mine) {
    const observed = mine / recent.length;
    const share = Math.max(minShare, observed);
    return { share, observed, mine, recent: recent.length, floor: minShare, basis: `its share of the team's finished work over the last ${windowDays} days (${mine} of ${recent.length} item${recent.length === 1 ? '' : 's'})` };
  }
  const share = Math.max(minShare, 1 / active);
  return { share, observed: 0, mine: 0, recent: recent.length, floor: minShare, basis: `no finished work on it yet, so an even split across ${active} active epics` };
}

/**
 * Survival curve of the project's item lifetimes (created -> done), from items created in the `windowDays` before today.
 * Items not done before today are censored at today, so nothing after today is used.
 * items: [{created, doneAt}] (ISO strings; doneAt null when open).
 */
export function lifetimeCurve(items, today, windowDays = 730) {
  const from = addDays(today, -windowDays);
  const lives = [];
  for (const it of items) {
    const c = it.created && toDay(it.created);
    if (!c || c < from || c >= today) continue;
    const d = it.doneAt ? toDay(it.doneAt) : null;
    if (d && d < today) lives.push({ days: Math.max(0, daysBetween(c, d)), done: true });
    else lives.push({ days: daysBetween(c, today), done: false });
  }
  return kaplanMeier(lives);
}

/** Lifetime history for the straggler tail: the project's non-epic items created in the last `windowDays`. */
export async function loadLifetimes(client, projectKey, { today, windowDays = 730, cap = 5000 } = {}) {
  const from = addDays(today, -windowDays);
  const issues = await search(client, `project = ${q(projectKey)} AND issuetype != Epic AND created >= "${from}" ORDER BY created DESC`, FIELDS, cap);
  const items = issues.filter((i) => !i.fields?.issuetype?.subtask).map((i) => ({ created: i.fields?.created, doneAt: isDone(i) ? doneAt(i) : null }));
  return lifetimeCurve(items, today, windowDays);
}

/** The epic's own completions per day over the share window (oldest first). */
export function epicDaily(completions, epicKey, today, windowDays = 28) {
  const from = addDays(today, -windowDays);
  return dailyCounts(completions.filter((c) => c.parent === epicKey).map((c) => c.at), from, today);
}

/**
 * Everything the simulator needs about this epic's slice of the team, under a model (DEFAULT_MODEL unless given).
 * Returns epicShare's fields plus `sim`: extra forecastWhen options (shareBeta / own / blockDays).
 */
export function epicModel(completions, epicKey, today, { windowDays = 28, activeEpics = 1, model = DEFAULT_MODEL, openAges = null, lifetimes = null } = {}) {
  const info = epicShare(completions, epicKey, today, { windowDays, activeEpics, floor: model.floor });
  const sim = {};
  if (model.uncertainty) {
    // Weak prior centred on an even split across active epics, worth 2 pseudo-items.
    const p0 = 1 / Math.max(1, activeEpics);
    sim.shareBeta = { a: info.mine + 2 * p0, b: Math.max(0, info.recent - info.mine) + 2 * (1 - p0), floor: info.floor };
  }
  if (model.ownMin != null && info.mine >= model.ownMin && model.ownWeight > 0) {
    sim.own = { daily: epicDaily(completions, epicKey, today, windowDays), weight: model.ownWeight };
  }
  if (model.blockDays > 1) sim.blockDays = model.blockDays;
  // Straggler tail: needs the open items' ages (days) and the project's lifetime curve; skipped when either is missing.
  if (model.tail && openAges?.length && lifetimes?.t?.length) sim.tail = { ages: openAges, curve: lifetimes };
  return { ...info, sim };
}

/** asOfDay (optional, "Forecast as of"): count the epic as it stood that day: items created later are left out and
 *  items finished on or after it are still open. Without it, the current status is used. */
export function summariseEpic(epic, children, asOfDay = null) {
  const kids = asOfDay ? children.filter((c) => !c.fields?.created || toDay(c.fields.created) <= asOfDay) : children;
  const doneBy = (c) => isDone(c) && (!asOfDay || (doneAt(c) && toDay(doneAt(c)) < asOfDay));
  const open = kids.filter((c) => !doneBy(c) && !c.fields?.issuetype?.subtask);
  const done = kids.filter((c) => doneBy(c));
  return {
    key: epic.key,
    summary: epic.fields?.summary || epic.key,
    due: epic.fields?.duedate || null,
    projectKey: epic.fields?.project?.key || epic.key.split('-')[0],
    isEpic: epic.fields?.issuetype?.name === 'Epic' || epic.fields?.issuetype?.hierarchyLevel === 1,
    open: open.length,
    done: done.length,
  };
}

/** Open epics of a project with their open child counts. */
export async function loadOpenEpics(client, projectKey, asOfDay = null) {
  // As of a past day, epics closed since then were still open on it.
  const openJql = asOfDay ? `(statusCategory != Done OR statusCategoryChangedDate >= "${asOfDay}")` : 'statusCategory != Done';
  let epics = await search(client, `project = ${q(projectKey)} AND issuetype = Epic AND ${openJql} ORDER BY duedate ASC`);
  if (asOfDay) epics = epics.filter((e) => !e.fields?.created || toDay(e.fields.created) <= asOfDay);
  if (!epics.length) return [];
  const ids = epics.map((e) => Number(e.id) || q(e.key));
  const children = await search(client, `parent in (${ids.join(',')})`);
  return epics.map((e) => {
    const kids = children.filter((c) => c.fields?.parent?.key === e.key);
    return { epic: e, children: kids, ...summariseEpic(e, kids, asOfDay) };
  });
}
