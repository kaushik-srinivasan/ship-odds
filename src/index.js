import Resolver from '@forge/resolver';
import { kvs } from '@forge/kvs';
import { userClient, appClient } from './lib/client.js';
import { getSettings, demoFor, todayIso, dayFor, getAsOfMap, trackCache } from './lib/store.js';
import { trackRecord } from './lib/trackrecord.js';
import { isIsoDay } from './lib/asof.js';
import { epicForecast, projectForecast, epicSentence, projectSentence } from './lib/forecast.js';
import { loadCalibration, calibrationSentence } from './lib/calibrate.js';
import { minimumCut, minimumCutSentence } from './lib/mincut.js';
import { flagEpicRisk, flagSentence } from './lib/flag.js';
import { runReplay, replaySentence } from './lib/replay.js';
import { demoStep, reanchorDemo, removeDemo, demoStore, DEMO_PROJECT_KEY, DEMO_PROJECT_NAME } from './lib/demo.js';

const clampWhatIf = (w = {}) => {
  const out = {};
  const int = (v, lo, hi) => Math.min(hi, Math.max(lo, Math.round(Number(v) || 0)));
  if (w.removeItems) out.removeItems = int(w.removeItems, 0, 10000);
  if (w.addItems) out.addItems = int(w.addItems, 0, 10000);
  if (w.share != null && w.share !== '') out.share = Math.min(1, Math.max(0.05, Number(w.share)));
  if (w.capacity != null && w.capacity !== '') out.capacity = Math.min(1.5, Math.max(0.1, Number(w.capacity)));
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(w.due || ''))) out.due = w.due;
  return out;
};

const friendly = (err) => {
  if (err.status === 404 || err.status === 403) return 'You do not have access to this issue or project.';
  return 'Ship Odds could not read the data it needs. Try again in a moment.';
};

async function isAdmin() {
  const res = await userClient().jira('GET', '/rest/api/3/mypermissions?permissions=ADMINISTER');
  return !!res?.permissions?.ADMINISTER?.havePermission;
}

// ---------------------------------------------------------------- issue panel + project page
const resolver = new Resolver();

const projectOfIssue = (key) => String(key || '').split('-')[0];

resolver.define('epic', async ({ payload, context }) => {
  const key = context.extension?.issue?.key;
  try {
    const { today, asOf } = await dayFor(projectOfIssue(key));
    const r = await epicForecast(userClient(), key, { today, asOf, settings: await getSettings(), demoFor, whatIf: clampWhatIf(payload?.whatIf) });
    return asOf ? { ...r, asOf } : r;
  } catch (err) {
    console.error('epic forecast failed', err.message);
    return { ok: false, reason: 'ERROR', message: friendly(err) };
  }
});

// The epic's track record: how often the 85% date held on the project's own finished epics (Forecast check engine).
resolver.define('trackRecord', async ({ context }) => {
  const projectKey = context.extension?.project?.key || projectOfIssue(context.extension?.issue?.key);
  try {
    const { today } = await dayFor(projectKey);
    return await trackRecord(userClient(), projectKey, { today, settings: await getSettings(), demo: await demoFor(projectKey), cache: trackCache });
  } catch (err) {
    console.error('track record failed', err.message);
    return null;
  }
});

resolver.define('project', async ({ payload, context }) => {
  const key = context.extension?.project?.key;
  const horizonDays = Math.min(180, Math.max(1, Math.round(Number(payload?.horizonDays) || 14)));
  try {
    const { today, asOf } = await dayFor(key);
    const r = await projectForecast(userClient(), key, { today, asOf, settings: await getSettings(), demoFor, horizonDays });
    return asOf ? { ...r, asOf } : r;
  } catch (err) {
    console.error('project forecast failed', err.message);
    return { ok: false, reason: 'ERROR', message: friendly(err) };
  }
});

// Forecast check: replay the project's own finished epics (capped at 20 epics x 2,000 trials to stay well inside 25 s).
resolver.define('calibration', async ({ context }) => {
  const key = context.extension?.project?.key;
  try {
    const { today, asOf } = await dayFor(key);
    const r = withReplay(await loadCalibration(userClient(), key, { today, settings: await getSettings(), demo: await demoFor(key) }));
    return asOf ? { ...r, asOf } : r;
  } catch (err) {
    console.error('forecast check failed', err.message);
    return { ok: false, reason: 'ERROR', message: friendly(err) };
  }
});

// Nothing (or too little) of the project's own to check: also show the same check on bundled public Apache history.
function withReplay(r) {
  if (r.ok && (r.source === 'demo' || !r.enough)) {
    try {
      return { ...r, replay: runReplay() };
    } catch (err) {
      console.error('public replay failed', err.message);
    }
  }
  return r;
}

export const handler = resolver.getDefinitions();

// ---------------------------------------------------------------- admin page
const admin = new Resolver();

admin.define('state', async () => {
  const demo = await demoStore(appClient()).get();
  return {
    admin: await isAdmin(),
    settings: await getSettings(),
    asOf: await getAsOfMap(),
    demo: demo ? { projectKey: DEMO_PROJECT_KEY, name: DEMO_PROJECT_NAME, seededOn: demo.seededOn, epicKeys: demo.epicKeys, completions: demo.completions.length } : null,
  };
});

admin.define('saveSettings', async ({ payload }) => {
  if (!(await isAdmin())) return { ok: false, message: 'Only Jira administrators can change settings.' };
  const lookbackWeeks = Math.min(52, Math.max(4, Math.round(Number(payload?.lookbackWeeks) || 12)));
  await kvs.set('settings', { lookbackWeeks });
  return { ok: true, settings: await getSettings() };
});

// "Forecast as of" for one project (blank clears it). For retrospectives on archived or imported history.
admin.define('saveAsOf', async ({ payload }) => {
  if (!(await isAdmin())) return { ok: false, message: 'Only Jira administrators can change settings.' };
  const projectKey = String(payload?.projectKey || '').trim().toUpperCase();
  const date = String(payload?.date || '').trim();
  if (!/^[A-Z][A-Z0-9_]+$/.test(projectKey)) return { ok: false, message: 'Enter a project key, for example PAY.' };
  if (projectKey === DEMO_PROJECT_KEY) return { ok: false, message: 'The demo project always forecasts from today.' };
  if (date && !isIsoDay(date)) return { ok: false, message: 'Enter the date as YYYY-MM-DD, or leave it blank for today.' };
  const map = await getAsOfMap();
  if (date) map[projectKey] = date;
  else delete map[projectKey];
  await kvs.set('asOf', map);
  return { ok: true, asOf: map };
});

// Demo setup runs as small steps (each well inside the 25-second limit); the page calls demoStep until done.
admin.define('demoStep', async ({ payload, context }) => {
  if (!(await isAdmin())) return { ok: false, message: 'Only Jira administrators can create the demo project.' };
  try {
    const st = await demoStep(appClient(), payload?.state || {}, { today: todayIso(), accountId: context.accountId });
    return { ok: true, state: st };
  } catch (err) {
    console.error('demo step failed', err.message);
    return { ok: false, message: err.message.slice(0, 400) };
  }
});

admin.define('removeDemo', async () => {
  if (!(await isAdmin())) return { ok: false, message: 'Only Jira administrators can remove the demo project.' };
  try {
    await removeDemo(appClient());
    return { ok: true, log: ['Demo project deleted'] };
  } catch (err) {
    return { ok: false, message: err.refused ? err.message : `Could not remove the demo project: ${err.message.slice(0, 300)}` };
  }
});

export const adminHandler = admin.getDefinitions();

// ---------------------------------------------------------------- daily: keep demo due dates relative to today
export async function dailyDemo() {
  try {
    await reanchorDemo(appClient(), { today: todayIso() });
  } catch (err) {
    console.error('demo re-anchor failed', err.message);
  }
}

// ---------------------------------------------------------------- Rovo actions (run as the asking user)
const keyOf = (v) => String(v || '').trim().toUpperCase().match(/[A-Z][A-Z0-9_]+-\d+/)?.[0];
const projectOf = (v) => String(v || '').trim().toUpperCase().match(/^[A-Z][A-Z0-9_]+/)?.[0];

export async function actionForecastEpic(payload) {
  const key = keyOf(payload?.epicKey);
  if (!key) return 'Please give the epic key, for example SHIPDEMO-1.';
  try {
    const project = projectOfIssue(key);
    const { today, asOf } = await dayFor(project);
    const settings = await getSettings();
    const r = await epicForecast(userClient(), key, { today, asOf, settings, demoFor, whatIf: clampWhatIf({ removeItems: payload?.removeItems, addItems: payload?.addItems, due: payload?.dueDate }) });
    const answer = `${asOf ? `As of ${asOf} (the project's "Forecast as of" date). ` : ''}${epicSentence(r)}`;
    if (!r.ok || r.done) return answer;
    let t = null;
    try {
      t = await trackRecord(userClient(), r.epic?.projectKey || project, { today, settings, demo: await demoFor(r.epic?.projectKey || project), cache: trackCache });
    } catch (err) {
      console.error('track record failed', err.message);
    }
    return { answer, trackRecord: t ? { text: t.text, state: t.state, finishedEpics: t.n, held85: t.held85 } : null };
  } catch (err) {
    return friendly(err);
  }
}

export async function actionProjectRisk(payload) {
  const key = projectOf(payload?.projectKey);
  if (!key) return 'Please give the project key, for example SHIPDEMO.';
  try {
    const { today, asOf } = await dayFor(key);
    const r = await projectForecast(userClient(), key, { today, asOf, settings: await getSettings(), demoFor, horizonDays: Math.min(180, Math.max(1, Number(payload?.horizonDays) || 14)) });
    return `${asOf ? `As of ${asOf} (the project's "Forecast as of" date). ` : ''}${projectSentence(r)}`;
  } catch (err) {
    return friendly(err);
  }
}

export async function actionForecastCheck(payload) {
  const key = projectOf(payload?.projectKey);
  if (!key) return 'Please give the project key, for example SHIPDEMO.';
  console.log(`action forecast-check project=${key}`);
  try {
    const { today, asOf } = await dayFor(key);
    const r = withReplay(await loadCalibration(userClient(), key, { today, settings: await getSettings(), demo: await demoFor(key) }));
    return [asOf ? `As of ${asOf} (the project's "Forecast as of" date).` : null, calibrationSentence(r), replaySentence(r.replay)].filter(Boolean).join('\n');
  } catch (err) {
    return friendly(err);
  }
}

export async function actionMinimumCut(payload) {
  const key = keyOf(payload?.epicKey);
  if (!key) return 'Please give the epic key, for example SHIPDEMO-1.';
  const raw = Number(payload?.targetPercent);
  const target = Number.isFinite(raw) && raw > 0 ? Math.min(99, Math.max(1, raw)) / 100 : 0.85;
  console.log(`action minimum-cut epic=${key} target=${target}`);
  try {
    const { today, asOf } = await dayFor(projectOfIssue(key));
    const m = await minimumCut(userClient(), key, { today, asOf, settings: await getSettings(), demoFor, target });
    return minimumCutSentence(m);
  } catch (err) {
    return friendly(err);
  }
}

// The only action that writes: a comment and the ship-odds-at-risk label on one epic, as the asking user.
// actionVerb UPDATE in the manifest, so it is never run by automation-triggered agents.
export async function actionFlagEpicRisk(payload) {
  const key = keyOf(payload?.epicKey);
  if (!key) return 'Please give the epic key, for example SHIPDEMO-1.';
  console.log(`action flag-epic-risk epic=${key}`);
  try {
    const { today, asOf } = await dayFor(projectOfIssue(key));
    const f = await flagEpicRisk(userClient(), key, { day: todayIso(), today, asOf, settings: await getSettings(), demoFor });
    return flagSentence(f);
  } catch (err) {
    console.error('flag-epic-risk failed', err.message);
    if (err.status === 404 || err.status === 403) return 'Nothing written: you do not have permission to read or edit this epic.';
    return 'Ship Odds could not finish writing to the epic. Check the epic for a partial update, then try again.';
  }
}
