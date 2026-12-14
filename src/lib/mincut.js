// "What would it take to hit the date?": the smallest number of open items to cut so the chance of making the due
// date reaches a target (default 85%). Every candidate is scored with the same epicForecast path as the panel and
// the forecast-epic action, so the answer matches what the what-if would show. Jira reads are cached for the search.
import { epicForecast } from './forecast.js';

const pctText = (p) => (p == null ? 'n/a' : `${Math.round(p * 100)}%`);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Wrap a client so identical reads during one search hit Jira once. */
export function cachingClient(client) {
  const memo = new Map();
  return {
    jira(method, path, body) {
      const read = method === 'GET' || (method === 'POST' && /\/search/.test(path));
      if (!read) return client.jira(method, path, body);
      const k = `${method} ${path} ${body === undefined ? '' : JSON.stringify(body)}`;
      if (!memo.has(k)) memo.set(k, client.jira(method, path, body).catch((e) => { memo.delete(k); throw e; }));
      return memo.get(k);
    },
  };
}

/**
 * Binary search over removeItems in [0, remaining]. Assumes more cutting never lowers the chance (true up to
 * simulation noise; each candidate is re-checked against the target).
 * Returns { ok, reason?, epic, target, remaining, due, base, cut, result }.
 */
export async function minimumCut(client, epicKey, { today, settings, demoFor, target = 0.85, asOf = null } = {}) {
  const c = cachingClient(client);
  const run = (removeItems) => epicForecast(c, epicKey, { today, asOf, settings, demoFor, whatIf: removeItems ? { removeItems } : {} });
  const base = await run(0);
  const out = { epic: base.epic, target, source: base.source };
  if (!base.ok) return { ...out, ok: false, reason: base.reason || 'NO_FORECAST', base };
  if (base.done) return { ...out, ok: false, reason: 'DONE', base };
  const due = base.assumptions.due;
  if (!due) return { ...out, ok: false, reason: 'NO_DUE_DATE', base };
  const remaining = base.assumptions.remaining;
  const meets = (r) => r.ok && r.pOnTime != null && r.pOnTime >= target;
  if (meets(base)) return { ...out, ok: true, remaining, due, base, cut: 0, result: base };
  if (due < today) return { ...out, ok: true, remaining, due, base, cut: null, result: null, reason: 'DUE_PASSED' };
  // Largest cut that keeps at least one item; cutting everything is reported separately (nothing would be delivered).
  let lo = 0; // known not to meet the target
  let hi = remaining - 1;
  let best = null;
  const top = hi > 0 ? await run(hi) : null;
  if (!top || !meets(top)) return { ...out, ok: true, remaining, due, base, cut: null, result: top, reason: 'UNREACHABLE' };
  best = { cut: hi, r: top };
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    const r = await run(mid);
    if (meets(r)) { hi = mid; best = { cut: mid, r }; } else lo = mid;
  }
  return { ...out, ok: true, remaining, due, base, cut: best.cut, result: best.r };
}

/** Chat answer (Rovo). Numbers only from the simulation. */
export function minimumCutSentence(m) {
  const key = m.epic?.key || 'This issue';
  const t = pctText(m.target);
  const demo = m.source === 'demo' ? ' (SYNTHETIC demo history)' : '';
  if (!m.ok) {
    if (m.reason === 'NOT_EPIC') return `${key} is not an epic. Ship Odds forecasts epics.`;
    if (m.reason === 'DONE') return `${key} has no open work items left.`;
    if (m.reason === 'NO_DUE_DATE') return `${key} has no due date, so there is no date to hit. Set a due date on the epic, or ask forecast-epic about a specific target date.`;
    if (m.reason === 'NO_HISTORY') return `No work items were finished in ${m.epic?.projectKey} in the lookback window, so there is no throughput to forecast from.`;
    return `No forecast for ${key}: ${m.reason}.`;
  }
  const now = `Today: ${pctText(m.base.pOnTime)} chance of finishing ${plural(m.remaining, 'open item')} by the due date ${m.due}.`;
  if (m.reason === 'DUE_PASSED') return `${key}: the due date ${m.due} has already passed, so no cut can make it. Pick a new target date.`;
  if (m.cut === 0) return `${key}: no cut needed. ${now} That is already at or above the ${t} target${demo}.`;
  if (m.cut == null) {
    const rest = m.result ? ` Even cutting all but one item leaves only ${pctText(m.result.pOnTime)}.` : '';
    return `${key}: ${now}${rest} The ${t} target cannot be reached by cutting scope alone, short of cutting all ${plural(m.remaining, 'open item')}. Consider moving the date or putting more of the team on it${demo}.`;
  }
  const r = m.result;
  return `${key}: ${now} Smallest cut that reaches ${t}: remove ${plural(m.cut, 'item')} (leaving ${m.remaining - m.cut}), which gives ${pctText(r.pOnTime)} by ${m.due}; then 50% by ${r.dates[50]}, 85% by ${r.dates[85]}, 95% by ${r.dates[95]} (the model's dates; the forecast check shows how well such dates held on this project's own finished epics)${demo}.`;
}
