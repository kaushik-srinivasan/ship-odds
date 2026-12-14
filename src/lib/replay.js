// Public replay: the forecast check run on REAL, public Apache Jira history bundled with the app (dates only).
// Shown when a project has no finished epics to check (the demo project, or a new one), so the track record is
// visible on any site. It runs the same calibrate() as the team's own check, with the default settings.
import { calibrate, CHECK_TRIALS } from './calibrate.js';
import { DEFAULT_SETTINGS } from './history.js';
import bundled from '../data/replay.js';

/** The compact bundled form -> calibrate() inputs. */
export function expandReplay(d) {
  return {
    epics: d.epics.map((e) => ({ key: e.key, created: e.created, children: e.children.map(([created, doneAt]) => ({ created, doneAt: doneAt || null })) })),
    pool: d.pool.map(([at, parent]) => ({ at, parent: parent || null })),
  };
}

const memo = new Map();

/** Deterministic (the simulator is seeded from its inputs), so the result is computed once per container. */
export function runReplay(d = bundled, { trials = CHECK_TRIALS } = {}) {
  const k = `${d.project}:${d.today}:${trials}`;
  if (!memo.has(k)) {
    const r = calibrate({ ...expandReplay(d), today: d.today, windowWeeks: d.windowWeeks, poolFrom: d.poolFrom, settings: DEFAULT_SETTINGS, trials });
    memo.set(k, {
      ...r,
      ok: true,
      source: 'public-replay',
      project: d.project,
      attribution: d.attribution,
      sourceUrl: d.source,
      windowFrom: r.windowFrom,
      windowTo: d.today,
      verdict: r.enough ? `On public Apache ${d.project} history, the model's 85% date held ${r.hits85} of ${r.n} times.` : r.verdict,
    });
  }
  return memo.get(k);
}

/** Chat line (Rovo) for the replay. */
export function replaySentence(r) {
  if (!r?.n) return '';
  return `For reference, on real, public Apache ${r.project} Jira history (dates only, bundled with the app, not your data), ${r.n} finished epics between ${r.windowFrom} and ${r.windowTo} were replayed the same way: the model's 85% date held ${r.hits85} of ${r.n} times and the 50% date ${r.hits50} of ${r.n}.`;
}
