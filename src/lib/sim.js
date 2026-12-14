// Monte Carlo delivery forecasting. Pure functions, no Forge imports, so they are unit-tested in plain Node.
//
// Model: the team's history is a list of DAILY completed-item counts (calendar days, weekends included, so
// weekends naturally contribute zeros). Each trial walks forward one day at a time, drawing a random past day
// (bootstrap) as that day's output, scaled by the share of the team's throughput this work gets and by any
// capacity change. Optional scope growth adds new items at a Poisson rate per day. A trial ends when completed
// work covers the remaining items plus anything added.

export const DEFAULT_TRIALS = 10000;
export const MAX_DAYS = 730;
export const PERCENTILES = [50, 70, 85, 95];
const DAY = 86400000;

/** Small fast seeded PRNG (mulberry32) so a forecast is reproducible for the same inputs. */
export function rng(seed = 1) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Deterministic seed from the inputs, so the same question gives the same answer. */
export function seedFrom(...parts) {
  let h = 2166136261;
  for (const ch of JSON.stringify(parts)) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function poisson(lambda, rand) {
  if (lambda <= 0) return 0;
  const l = Math.exp(-lambda);
  let k = 0;
  let p = 1;
  do {
    k += 1;
    p *= rand();
  } while (p > l && k < 1000);
  return k - 1;
}

/** Value at percentile p (0-100) of a sorted numeric array (nearest-rank). */
export function pct(sorted, p) {
  if (!sorted.length) return null;
  const i = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[i];
}

/** "1 item", "3 items". */
export const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function toDay(t) {
  return new Date(t).toISOString().slice(0, 10);
}
export function addDays(isoDay, n) {
  return toDay(Date.parse(`${isoDay}T00:00:00Z`) + n * DAY);
}
export function daysBetween(fromIso, toIso) {
  return Math.round((Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) / DAY);
}

/** Standard normal (Box-Muller) from the seeded uniform source. */
function normal(rand) {
  let u = 0;
  while (u === 0) u = rand();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rand());
}

/** Gamma(shape, 1) draw (Marsaglia-Tsang; shape < 1 via the boost u^(1/shape)). */
export function gammaDraw(shape, rand) {
  if (shape <= 0) return 0;
  if (shape < 1) {
    let u = 0;
    while (u === 0) u = rand();
    return gammaDraw(shape + 1, rand) * Math.pow(u, 1 / shape);
  }
  const d = shape - 1 / 3;
  const c = 1 / Math.sqrt(9 * d);
  for (;;) {
    let x;
    let v;
    do {
      x = normal(rand);
      v = 1 + c * x;
    } while (v <= 0);
    v = v * v * v;
    const u = rand();
    if (u < 1 - 0.0331 * x ** 4 || Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
  }
}

/** Beta(a, b) draw from two gammas. */
export function betaDraw(a, b, rand) {
  const x = gammaDraw(a, rand);
  const y = gammaDraw(b, rand);
  return x + y > 0 ? x / (x + y) : a / (a + b);
}

/**
 * Kaplan-Meier survival curve of item lifetimes. lives: [{days, done}] where done=false means still open (censored).
 * Returns {t, s}: s[i] = P(life > t[i]), t ascending.
 */
export function kaplanMeier(lives) {
  const ev = new Map();
  for (const l of lives) if (l.done) ev.set(l.days, (ev.get(l.days) || 0) + 1);
  const sortedLives = lives.map((l) => l.days).sort((a, b) => a - b);
  const t = [...ev.keys()].sort((a, b) => a - b);
  const s = [];
  let surv = 1;
  let j = 0;
  for (const ti of t) {
    while (j < sortedLives.length && sortedLives[j] < ti) j += 1;
    const atRisk = sortedLives.length - j;
    surv *= atRisk > 0 ? 1 - ev.get(ti) / atRisk : 1;
    s.push(surv);
  }
  return { t, s };
}

function survivalAt(curve, x) {
  // last index with t <= x
  let lo = 0;
  let hi = curve.t.length - 1;
  let k = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (curve.t[mid] <= x) { k = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return k < 0 ? 1 : curve.s[k];
}

/** Days until done for an item already `age` days old: draw from S(t)/S(age). MAX_DAYS if the curve never gets there. */
export function residualDraw(curve, age, rand) {
  const sAge = survivalAt(curve, age);
  if (sAge <= 0) return 1;
  const target = rand() * sAge;
  // first t > age with s <= target
  let lo = 0;
  let hi = curve.t.length - 1;
  let k = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (curve.s[mid] <= target) { k = mid; hi = mid - 1; } else lo = mid + 1;
  }
  if (k < 0) return MAX_DAYS;
  return Math.max(1, curve.t[k] - age);
}

/**
 * When will `remaining` items be done?
 * @param {object} o
 * @param {number[]} o.daily     completed items per calendar day over the lookback (oldest first)
 * @param {number}   o.remaining open items
 * @param {number}   [o.share=1] fraction of the team's throughput this work gets (0-1]
 * @param {number}   [o.capacity=1] capacity multiplier (0.8 = a fifth of the team away)
 * @param {number}   [o.growthPerDay=0] expected new items added per day (scope creep)
 * @param {string}   o.start     ISO day the forecast starts from (today)
 * @param {string}   [o.due]     ISO due date, to compute P(on time)
 * @returns {{ok:boolean, reason?:string, days:number[], dates:object, pOnTime:number|null, curve:{date:string,p:number}[], neverPct:number}}
 */
export function forecastWhen(o) {
  const { daily = [], remaining = 0, share = 1, capacity = 1, growthPerDay = 0, start, due, trials = DEFAULT_TRIALS } = o;
  // v2 options (all optional; omitted = v1 behaviour):
  //   shareBeta {a,b,floor}: draw this work's share per trial from Beta(a,b) (floored), instead of the fixed `share`.
  //   own {daily, weight}:   with probability `weight` a trial resamples the epic's OWN daily completions (share 1).
  //   blockDays (default 1): resample runs of this many consecutive days, so idle weeks and bursts are kept.
  //   tail {ages, curve}:    straggler tail. Each remaining item (current age in days) gets a residual time to done drawn
  //                          from the survival curve; a trial cannot finish before its slowest item.
  //   seedStart:             day used in the seed instead of `start` (the demo pins it so its numbers never drift).
  const { shareBeta = null, own = null, blockDays = 1, tail = null } = o;
  const seedStart = o.seedStart ?? start;
  const seed = o.seed ?? (shareBeta || own || blockDays > 1 || tail
    ? seedFrom('when2', daily, remaining, share, capacity, growthPerDay, seedStart, shareBeta, own, blockDays, tail)
    : seedFrom('when', daily, remaining, share, capacity, growthPerDay, seedStart));
  const total = daily.reduce((s, x) => s + x, 0);
  if (remaining <= 0) {
    return { ok: true, done: true, days: [], dates: Object.fromEntries(PERCENTILES.map((p) => [p, start])), pOnTime: 1, curve: [], neverPct: 0 };
  }
  if (!daily.length || total <= 0) return { ok: false, reason: 'NO_HISTORY' };
  const scale = Math.max(0, Math.min(1, share)) * Math.max(0, capacity);
  if (scale <= 0) return { ok: false, reason: 'NO_CAPACITY' };

  const rand = rng(seed);
  const n = daily.length;
  const days = new Array(trials);
  let never = 0;
  const tailOk = !!(tail && tail.ages?.length && tail.curve?.t?.length);
  const ownOk = own && own.daily?.length && own.daily.some((x) => x > 0) && own.weight > 0;
  for (let t = 0; t < trials; t += 1) {
    let done = 0;
    let target = remaining;
    let d = 0;
    let src = daily;
    let sc = scale;
    if (ownOk && rand() < own.weight) {
      src = own.daily;
      sc = Math.max(0, capacity);
    } else if (shareBeta) {
      sc = Math.max(shareBeta.floor || 0, Math.min(1, betaDraw(shareBeta.a, shareBeta.b, rand))) * Math.max(0, capacity);
    }
    const m = src.length;
    const blk = Math.max(1, Math.min(blockDays, m));
    let pos = 0;
    let left = 0;
    while (done < target && d < MAX_DAYS) {
      if (left === 0) {
        pos = Math.floor(rand() * (m - blk + 1));
        left = blk;
      }
      done += src[pos] * sc;
      pos += 1;
      left -= 1;
      if (growthPerDay > 0) target += poisson(growthPerDay, rand);
      d += 1;
    }
    if (tailOk) {
      let slow = 0;
      for (const age of tail.ages) slow = Math.max(slow, residualDraw(tail.curve, age, rand));
      if (slow > d) d = Math.min(MAX_DAYS, slow);
    }
    if (done < target || d >= MAX_DAYS) never += 1;
    days[t] = d;
  }
  days.sort((a, b) => a - b);
  const dates = Object.fromEntries(PERCENTILES.map((p) => [p, addDays(start, pct(days, p))]));
  let pOnTime = null;
  if (due) {
    const limit = daysBetween(start, due);
    let hit = 0;
    for (const x of days) if (x <= limit) hit += 1;
    pOnTime = hit / trials;
  }
  // Cumulative probability by day (for the chart), from a few days before the earliest finish until 99% or the cap.
  // days is sorted ascending, so one pointer walks it once.
  const curve = [];
  const first = days.length ? Math.max(1, Math.min(days[0], MAX_DAYS) - 3) : 1;
  let hit = 0;
  for (let limit = first; limit <= MAX_DAYS; limit += 1) {
    while (hit < days.length && days[hit] <= limit) hit += 1;
    curve.push({ date: addDays(start, limit), p: hit / trials });
    if (hit / trials >= 0.99) break;
  }
  return { ok: true, days, dates, pOnTime, curve, neverPct: never / trials };
}

/**
 * How many items will be done in the next `horizonDays` days?
 * Returns the range: "at least `atLeast[85]`" means 85% of trials finished that many or more.
 */
export function forecastHowMany(o) {
  const { daily = [], horizonDays, share = 1, capacity = 1, trials = DEFAULT_TRIALS } = o;
  const seed = o.seed ?? seedFrom('many', daily, horizonDays, share, capacity);
  if (!daily.length || daily.reduce((s, x) => s + x, 0) <= 0) return { ok: false, reason: 'NO_HISTORY' };
  const rand = rng(seed);
  const scale = Math.max(0, Math.min(1, share)) * Math.max(0, capacity);
  const out = new Array(trials);
  for (let t = 0; t < trials; t += 1) {
    let s = 0;
    for (let d = 0; d < horizonDays; d += 1) s += daily[Math.floor(rand() * daily.length)] * scale;
    out[t] = Math.floor(s);
  }
  out.sort((a, b) => a - b);
  // "at least X with p% confidence" = the (100-p)th percentile.
  const atLeast = Object.fromEntries(PERCENTILES.map((p) => [p, pct(out, 100 - p)]));
  return { ok: true, atLeast, median: pct(out, 50), max95: pct(out, 95) };
}

/** Turn completion timestamps into a daily count array covering [start, end) (both ISO days). */
export function dailyCounts(timestamps, startIso, endIso) {
  const n = Math.max(0, daysBetween(startIso, endIso));
  const arr = new Array(n).fill(0);
  for (const ts of timestamps) {
    if (!ts) continue;
    const i = daysBetween(startIso, toDay(ts));
    if (i >= 0 && i < n) arr[i] += 1;
  }
  return arr;
}

/**
 * Forecast-quality notes: the honest caveats a user should see next to the number.
 * Returns [{level:'warn'|'info', code, text}].
 */
export function qualityNotes({ daily = [], completedCount, growthPerDay = 0, share = 1 }) {
  const notes = [];
  const n = daily.length;
  const total = daily.reduce((s, x) => s + x, 0);
  const count = completedCount ?? total;
  if (count < 15) notes.push({ level: 'warn', code: 'THIN_HISTORY', text: count === 0 ? 'No items were finished in the lookback window yet, so there is nothing to forecast from.' : `Only ${count} item${count === 1 ? ' was' : 's were'} finished in the lookback window. Treat the range as rough.` });
  if (n >= 28) {
    const half = Math.floor(n / 2);
    const a = daily.slice(0, half).reduce((s, x) => s + x, 0) / half;
    const b = daily.slice(half).reduce((s, x) => s + x, 0) / (n - half);
    if (a > 0 && b / a < 0.6) notes.push({ level: 'warn', code: 'SLOWING', text: `Throughput in the recent half of the window is ${Math.round((1 - b / a) * 100)}% lower than the earlier half. If that is the new normal, the forecast is optimistic.` });
    if (a > 0 && b / a > 1.6) notes.push({ level: 'info', code: 'SPEEDING_UP', text: `Throughput rose ${Math.round((b / a - 1) * 100)}% in the recent half of the window. If that is temporary, the forecast is optimistic.` });
  }
  const perDay = n ? total / n : 0;
  if (growthPerDay > 0 && perDay * share > 0 && growthPerDay >= perDay * share * 0.5) {
    notes.push({ level: 'warn', code: 'SCOPE_CREEP', text: `Items are being added at about ${(growthPerDay * 7).toFixed(1)} a week, at least half the pace this work is being finished. Scope growth is included in the dates.` });
  }
  if (share < 1) notes.push({ level: 'info', code: 'SHARED_TEAM', text: `Assumes this work gets ${Math.round(share * 100)}% of the team's throughput, not all of it.` });
  return notes;
}

/** Traffic-light for P(on time): green >= 0.85, amber >= 0.5, red below. */
export function riskBand(p) {
  if (p == null) return 'none';
  if (p >= 0.85) return 'green';
  if (p >= 0.5) return 'amber';
  return 'red';
}
