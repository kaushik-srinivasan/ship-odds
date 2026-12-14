// Ties Jira data to the simulator. Used by the issue panel, the project page and the Rovo actions, so all three
// always give the same answer for the same question.
import { forecastWhen, forecastHowMany, qualityNotes, riskBand, addDays, daysBetween, plural } from './sim.js';
import { demoAsOf, DEMO_SEED_DAY } from './demo.js';
import { loadThroughput, loadEpic, loadOpenEpics, epicModel, growthRate, summariseEpic, DEFAULT_SETTINGS, DEFAULT_MODEL } from './history.js';

const pctText = (p) => (p == null ? 'n/a' : `${Math.round(p * 100)}%`);

/** what-if: { removeItems, addItems, share (0-1), capacity (0-1.5), due } */
export async function epicForecast(client, epicKey, { today: calendarDay, settings = DEFAULT_SETTINGS, demoFor = async () => null, whatIf = {}, asOf = null } = {}) {
  const { epic, children } = await loadEpic(client, epicKey);
  const s = summariseEpic(epic, children, asOf);
  if (!s.isEpic) return { ok: false, reason: 'NOT_EPIC', epic: s };
  const demo = await demoFor(s.projectKey);
  // Demo only: a fixed virtual as-of day and seed (see demoAsOf). Real projects: today and the default seed.
  const today = demo ? demoAsOf(demo, calendarDay) : calendarDay;
  const pin = demo ? { seedStart: DEMO_SEED_DAY } : {};
  const tp = await loadThroughput(client, s.projectKey, { today, lookbackWeeks: settings.lookbackWeeks, demo });
  const openEpics = demo ? demo.epicCount || 1 : await countActiveEpics(client, s.projectKey, tp.completions, today, settings);
  const shareInfo = epicModel(tp.completions, epicKey, today, { windowDays: settings.shareWindowDays, activeEpics: openEpics, model: settings.model || DEFAULT_MODEL });
  const growth = demo ? demo.growth?.[epicKey] ?? 0 : growthRate(epic, children, today);

  const remaining = Math.max(0, s.open - (whatIf.removeItems || 0) + (whatIf.addItems || 0));
  const share = whatIf.share ?? shareInfo.share;
  const capacity = whatIf.capacity ?? 1;
  const due = whatIf.due || s.due;
  // A what-if share is the user's own number: use it as given, without the share uncertainty or own-pace mix.
  const simOpts = whatIf.share != null ? {} : shareInfo.sim;
  const f = forecastWhen({ daily: tp.daily, remaining, share, capacity, growthPerDay: growth, start: today, due, ...simOpts, ...pin });
  const notes = qualityNotes({ daily: tp.daily, completedCount: tp.completions.length, growthPerDay: growth, share });
  return {
    ok: f.ok,
    reason: f.reason,
    epic: s,
    today,
    source: tp.source,
    lookbackWeeks: settings.lookbackWeeks,
    completedInWindow: tp.completions.length,
    perWeek: (tp.daily.reduce((a, b) => a + b, 0) / Math.max(1, tp.daily.length)) * 7,
    assumptions: { remaining, share, shareBasis: shareInfo.basis, observedShare: shareInfo.observed, capacity, growthPerWeek: growth * 7, due },
    whatIf,
    dates: f.dates,
    done: f.done || false,
    pOnTime: f.pOnTime ?? null,
    band: riskBand(f.pOnTime ?? null),
    neverPct: f.neverPct ?? 0,
    curve: (f.curve || []).filter((_, i, a) => a.length <= 40 || i % Math.ceil(a.length / 40) === 0 || i === a.length - 1),
    notes,
  };
}

async function countActiveEpics(client, projectKey, completions, today, settings) {
  const from = addDays(today, -settings.shareWindowDays);
  const parents = new Set(completions.filter((c) => c.parent && c.at >= from).map((c) => c.parent));
  return Math.max(1, parents.size);
}

/** Every open epic with a due date, ranked by chance of being late. Plus the "how many by date" view. */
export async function projectForecast(client, projectKey, { today: calendarDay, settings = DEFAULT_SETTINGS, demoFor = async () => null, horizonDays = 14, asOf = null } = {}) {
  const demo = await demoFor(projectKey);
  const today = demo ? demoAsOf(demo, calendarDay) : calendarDay;
  const pin = demo ? { seedStart: DEMO_SEED_DAY } : {};
  const tp = await loadThroughput(client, projectKey, { today, lookbackWeeks: settings.lookbackWeeks, demo });
  const epics = await loadOpenEpics(client, projectKey, asOf);
  const active = demo ? demo.epicCount || epics.length : Math.max(1, new Set(tp.completions.filter((c) => c.parent).map((c) => c.parent)).size);
  const rows = epics.map((e) => {
    const sh = epicModel(tp.completions, e.key, today, { windowDays: settings.shareWindowDays, activeEpics: active, model: settings.model || DEFAULT_MODEL });
    const growth = demo ? demo.growth?.[e.key] ?? 0 : growthRate(e.epic, e.children, today);
    const f = forecastWhen({ daily: tp.daily, remaining: e.open, share: sh.share, growthPerDay: growth, start: today, due: e.due || undefined, ...sh.sim, ...pin });
    return {
      key: e.key,
      summary: e.summary,
      due: e.due,
      open: e.open,
      share: sh.share,
      growthPerWeek: growth * 7,
      ok: f.ok,
      p85: f.dates?.[85] || null,
      p50: f.dates?.[50] || null,
      pOnTime: f.pOnTime ?? null,
      band: riskBand(f.pOnTime ?? null),
      slipDays: e.due && f.dates?.[85] ? daysBetween(e.due, f.dates[85]) : null,
    };
  });
  rows.sort((a, b) => (a.pOnTime ?? 2) - (b.pOnTime ?? 2) || String(a.due || '9').localeCompare(String(b.due || '9')));
  const many = forecastHowMany({ daily: tp.daily, horizonDays });
  return {
    ok: true,
    projectKey,
    today,
    source: tp.source,
    lookbackWeeks: settings.lookbackWeeks,
    completedInWindow: tp.completions.length,
    perWeek: (tp.daily.reduce((a, b) => a + b, 0) / Math.max(1, tp.daily.length)) * 7,
    weekly: weekly(tp.daily),
    epics: rows,
    howMany: { horizonDays, until: addDays(today, horizonDays), ...many },
    notes: qualityNotes({ daily: tp.daily, completedCount: tp.completions.length }),
  };
}

function weekly(daily) {
  const out = [];
  for (let i = daily.length % 7; i < daily.length; i += 7) out.push(daily.slice(i, i + 7).reduce((a, b) => a + b, 0));
  return out;
}

/** One-paragraph answer for chat (Rovo). Numbers only from the simulation; nothing invented. */
export function epicSentence(r) {
  if (!r.ok) {
    if (r.reason === 'NOT_EPIC') return `${r.epic?.key} is not an epic. Ship Odds forecasts epics (and whole projects).`;
    if (r.reason === 'NO_HISTORY') return `No work items were finished in ${r.epic?.projectKey} in the last ${r.lookbackWeeks} weeks, so there is no throughput to forecast from.`;
    return `No forecast for ${r.epic?.key}: ${r.reason}.`;
  }
  if (r.done) return `${r.epic.key} ${r.epic.summary} has no open work items left.`;
  const a = r.assumptions;
  const parts = [
    `${r.epic.key} "${r.epic.summary}": ${plural(a.remaining, 'open item')}.`,
    `Model forecast: 50% chance by ${r.dates[50]}, 85% by ${r.dates[85]}, 95% by ${r.dates[95]}. These are the model's dates; the forecast check shows how well such dates held on this project's own finished epics.`,
  ];
  if (a.due) parts.push(`Chance of finishing by the due date ${a.due}: ${pctText(r.pOnTime)}.`);
  parts.push(`Based on ${plural(r.completedInWindow, 'item')} the team finished in the last ${r.lookbackWeeks} weeks${r.source === 'demo' ? ' (SYNTHETIC demo history)' : ''}, assuming this epic gets ${Math.round(a.share * 100)}% of that throughput (${a.shareBasis})${a.growthPerWeek > 0 ? ` and scope keeps growing by about ${a.growthPerWeek.toFixed(1)} items a week` : ''}.`);
  for (const n of r.notes.filter((x) => x.level === 'warn')) parts.push(`Caveat: ${n.text}`);
  return parts.join(' ');
}

export function projectSentence(r) {
  if (!r.epics.length) return `${r.projectKey} has no open epics.`;
  const dated = r.epics.filter((e) => e.due && e.ok);
  const atRisk = dated.filter((e) => e.band !== 'green');
  const lines = [`${r.projectKey}: ${plural(r.epics.length, 'open epic')}, ${dated.length} with a due date; ${atRisk.length} below 85% odds of making it.`];
  for (const e of dated.slice(0, 8)) lines.push(`- ${e.key} ${e.summary}: due ${e.due}, ${pctText(e.pOnTime)} chance on time, 85% forecast ${e.p85}.`);
  lines.push(`Next ${plural(r.howMany.horizonDays, 'day')} (to ${r.howMany.until}): at least ${plural(r.howMany.atLeast?.[85] ?? 0, 'item')} finished with 85% confidence${r.source === 'demo' ? ' (SYNTHETIC demo history)' : ''}.`);
  return lines.join('\n');
}
