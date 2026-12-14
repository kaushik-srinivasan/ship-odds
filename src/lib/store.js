import { kvs } from '@forge/kvs';
import { DEFAULT_SETTINGS } from './history.js';
import { DEMO_PROJECT_KEY, demoStore } from './demo.js';
import { appClient } from './client.js';
import { resolveDay } from './asof.js';

export async function getSettings() {
  const s = (await kvs.get('settings')) || {};
  const lookbackWeeks = Math.min(52, Math.max(4, Number(s.lookbackWeeks) || DEFAULT_SETTINGS.lookbackWeeks));
  return { ...DEFAULT_SETTINGS, lookbackWeeks };
}

/** The synthetic history applies ONLY to the labelled demo project, never to any other project. */
export async function demoFor(projectKey) {
  if (projectKey !== DEMO_PROJECT_KEY) return null;
  return demoStore(appClient()).get();
}

/** Today's date (UTC) as an ISO day. */
export const todayIso = () => new Date().toISOString().slice(0, 10);

/** Per-project "Forecast as of" dates: { [projectKey]: 'YYYY-MM-DD' }. */
export const getAsOfMap = async () => (await kvs.get('asOf')) || {};

/** { today, asOf } for a project: its as-of date if set, else today (UTC). */
export async function dayFor(projectKey) {
  return resolveDay(await getAsOfMap(), projectKey, todayIso());
}

/** KVS-backed cache for the per-project track record. */
export const trackCache = { get: (k) => kvs.get(k), set: (k, v) => kvs.set(k, v) };
