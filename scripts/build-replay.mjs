// Builds the bundled "public replay" dataset from a local cache of Apache's public Jira (issues.apache.org/jira).
// Dates and counts only: no summaries, no names, no people, no real issue keys (epics become E1, E2, ...).
//
// Usage:
//   node scripts/build-replay.mjs --scan [PROJECT...]              list candidate windows (cache: env REPLAY_CACHE, required)
//   node scripts/build-replay.mjs PROJECT END_DAY WEEKS [CACHE_DIR]  write src/data/replay-<project>.json + src/data/replay.js
// The cache folder is required: pass CACHE_DIR or set env REPLAY_CACHE (there is no default). CACHE_DIR holds <PROJECT>/p*.json pages of /rest/api/2/search results (fields: issuetype, created, resolutiondate,
// status, customfield_12311120 (Epic Link), parent, statuscategorychangedate).
import fs from 'node:fs';
import path from 'node:path';
import { calibrate } from '../src/lib/calibrate.js';
import { doneAt, DEFAULT_SETTINGS } from '../src/lib/history.js';
import { addDays, toDay } from '../src/lib/sim.js';

const ENV_CACHE = process.env.REPLAY_CACHE; // no default: the cache folder must be given explicitly
const needCache = (dir) => {
  if (!dir) {
    console.error('A cache folder is required: set REPLAY_CACHE or pass CACHE_DIR (see usage at the top of this file).');
    process.exit(1);
  }
  return dir;
};
const EPIC_LINK = 'customfield_12311120';
const isDone = (i) => i.fields?.status?.statusCategory?.key === 'done';

function loadCached(cacheDir, proj) {
  const dir = path.join(cacheDir, proj);
  const out = [];
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json')).sort()) out.push(...JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')).issues);
  const seen = new Set();
  return out.filter((i) => (seen.has(i.key) ? false : (seen.add(i.key), true)));
}

/** Normalise a project's issues to the calibrate() inputs, with real keys still attached (anonymised later). */
function normalise(issues) {
  const items = issues.map((i) => ({
    key: i.key,
    epicType: i.fields.issuetype?.name === 'Epic',
    subtask: !!i.fields.issuetype?.subtask,
    created: toDay(i.fields.created),
    done: isDone(i) && doneAt(i) ? toDay(doneAt(i)) : null,
    epic: i.fields[EPIC_LINK] || i.fields.parent?.key || null,
  }));
  const epicKeys = new Set(items.filter((x) => x.epicType).map((x) => x.key));
  const work = items.filter((x) => !x.epicType && !x.subtask);
  const pool = work.filter((x) => x.done).map((x) => ({ at: x.done, parent: epicKeys.has(x.epic) ? x.epic : null }));
  const byEpic = new Map();
  for (const x of work) if (epicKeys.has(x.epic)) (byEpic.get(x.epic) || byEpic.set(x.epic, []).get(x.epic)).push({ created: x.created, doneAt: x.done });
  const epics = items.filter((x) => x.epicType).map((e) => ({ key: e.key, created: e.created, children: byEpic.get(e.key) || [] }));
  const poolFrom = items.map((x) => x.created).sort()[0]; // cache starts at the earliest created issue
  return { epics, pool, poolFrom };
}

const quick = (d, today, windowWeeks) => calibrate({ ...d, today, windowWeeks, trials: 300 });

if (process.argv[2] === '--scan') {
  // Cheap pre-count of finished epics per window, then the real check (calibrate, few trials) on the best windows.
  const cacheDir = needCache(ENV_CACHE);
  const wanted = process.argv.slice(3);
  const projects = wanted.length ? wanted : fs.readdirSync(cacheDir).filter((p) => fs.statSync(path.join(cacheDir, p)).isDirectory());
  for (const proj of projects) {
    const d = normalise(loadCached(cacheDir, proj));
    const finishes = d.epics.filter((e) => e.children.length >= 4 && e.children.every((c) => c.doneAt)).map((e) => e.children.map((c) => c.doneAt).sort().pop());
    const cands = [];
    for (let end = '2019-07-01'; end <= '2026-12-01'; end = addDays(end, 30)) {
      for (const w of [52, 65, 78]) {
        const from = addDays(end, -w * 7);
        cands.push({ end, w, count: finishes.filter((f) => f >= from && f < end).length });
      }
    }
    cands.sort((a, b) => b.count - a.count || a.w - b.w || b.end.localeCompare(a.end));
    for (const c of cands.slice(0, 6)) {
      const r = quick(d, c.end, c.w);
      console.log(proj, JSON.stringify({ end: c.end, w: c.w, finished: c.count, n: r.n, h50: r.hits50, h85: r.hits85 }));
    }
  }
  process.exit(0);
}

const [proj, end, weeksArg, cacheArg] = process.argv.slice(2);
if (!proj || !/^\d{4}-\d{2}-\d{2}$/.test(end || '')) {
  console.error('usage: node scripts/build-replay.mjs PROJECT END_DAY WEEKS [CACHE_DIR]');
  process.exit(1);
}
const windowWeeks = Number(weeksArg) || 52;
const d = normalise(loadCached(needCache(cacheArg || ENV_CACHE), proj));
// Keep only what the replay reads: epics finishing in the window and completions from one lookback before it.
const windowFrom = addDays(end, -windowWeeks * 7);
const finishedIn = (e) => {
  if (!e.children.length || e.children.some((c) => !c.doneAt)) return false;
  const f = e.children.map((c) => c.doneAt).sort().pop();
  return f >= windowFrom && f < end;
};
const keep = d.epics.filter(finishedIn);
// Completions from one lookback (plus a week) before the earliest day any kept epic could be re-forecast.
const earliest = [windowFrom, ...keep.flatMap((e) => e.children.map((c) => c.doneAt))].sort()[0];
const poolStart = addDays(earliest, -DEFAULT_SETTINGS.lookbackWeeks * 7 - 7);
const pool = d.pool.filter((c) => c.at >= poolStart && c.at < end).sort((a, b) => a.at.localeCompare(b.at));
// Anonymise: every epic key seen (kept epics and pool parents) becomes E1, E2, ... in order of first appearance by date.
const ids = new Map();
const anon = (k) => (k == null ? null : ids.get(k) || (ids.set(k, `E${ids.size + 1}`), ids.get(k)));
keep.sort((a, b) => a.created.localeCompare(b.created) || a.key.localeCompare(b.key)).forEach((e) => anon(e.key));
const out = {
  project: proj,
  source: `https://issues.apache.org/jira/browse/${proj}`,
  attribution: `Issue dates from the Apache Software Foundation's public Jira (issues.apache.org/jira), project ${proj}.`,
  today: end,
  windowWeeks,
  poolFrom: [d.poolFrom, poolStart].sort().pop(),
  epics: keep.map((e) => ({ key: anon(e.key), created: e.created, children: e.children.map((c) => [c.created, c.doneAt]).sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1])) })),
  // Completions as [doneDay, epicId|null].
  pool: pool.map((c) => (c.parent ? [c.at, anon(c.parent)] : [c.at])),
};
const file = path.join(HERE, '..', 'src', 'data', `replay-${proj.toLowerCase()}.json`);
fs.mkdirSync(path.dirname(file), { recursive: true });
fs.writeFileSync(file, `${JSON.stringify(out)}\n`);
// The app imports this ES module (the bundler and the tests both read plain JS); it is the same data as the JSON.
const mod = path.join(path.dirname(file), 'replay.js');
fs.writeFileSync(mod, `// Built by scripts/build-replay.mjs from replay-${proj.toLowerCase()}.json. Do not edit.\n// ${out.attribution}\nexport default ${JSON.stringify(out)};\n`);
console.log(file, fs.statSync(file).size, 'bytes;', out.epics.length, 'epics;', out.pool.length, 'completions;', mod, fs.statSync(mod).size, 'bytes');
