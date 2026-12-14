// "Forecast as of": an optional per-project date for retrospectives on archived or imported history.
// No setting means the calendar day, so projects without one behave exactly as before.
import { DEMO_PROJECT_KEY } from './demo.js';

export const isIsoDay = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;

/** The day to forecast from: the project's as-of date if one is set (never for the pinned demo), else the calendar day. */
export function resolveDay(asOfMap, projectKey, calendarDay) {
  const d = projectKey !== DEMO_PROJECT_KEY ? asOfMap?.[projectKey] : null;
  return isIsoDay(d) ? { today: d, asOf: d } : { today: calendarDay, asOf: null };
}
