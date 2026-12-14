// Track record: one line per epic saying how often the model's 85% date held on this project's own finished epics.
// It reuses the Forecast check engine (loadCalibration) and is cached per project per day.
import { loadCalibration } from './calibrate.js';
import { riskBand } from './sim.js';

export function trackRecordText(t) {
  if (t.state === 'demo') return 'Track record: none yet (demo history is synthetic). See Forecast check > Replay.';
  if (t.state === 'thin') return `Track record: not enough finished epics yet (${t.n})`;
  return `Track record: on this project's last ${t.n} finished epics, the 85% date held ${t.held85} of ${t.n}`;
}

/**
 * { state: 'demo'|'thin'|'ok', n, held85, rate85, band ('green'|'amber'|'red'|'none'), asOf, text }.
 * cache: optional { get, set } (Forge KVS); one entry per project, valid for one as-of day and lookback.
 */
export async function trackRecord(client, projectKey, { today, settings, demo = null, cache = null } = {}) {
  if (demo) {
    const t = { state: 'demo', projectKey, n: 0, held85: null, rate85: null, band: 'none', asOf: today };
    return { ...t, text: trackRecordText(t) };
  }
  const ck = `track:${projectKey}`;
  const stamp = `${today}|${settings?.lookbackWeeks}`;
  if (cache) {
    const hit = await cache.get(ck);
    if (hit && hit.stamp === stamp) return hit.value;
  }
  const r = await loadCalibration(client, projectKey, { today, settings });
  const t = r.enough
    ? { state: 'ok', projectKey, n: r.n, held85: r.hits85, rate85: r.rate85, band: riskBand(r.rate85), asOf: today }
    : { state: 'thin', projectKey, n: r.n, held85: null, rate85: null, band: 'none', asOf: today };
  const value = { ...t, text: trackRecordText(t) };
  if (cache) await cache.set(ck, { stamp, value });
  return value;
}
