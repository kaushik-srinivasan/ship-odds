// Demo mode: builds a small, clearly labelled demo project so Ship Odds can be tried on an empty site in one click.
//
// Jira does not let anyone backdate when an item was finished, so a brand-new project has no history to forecast
// from. The demo therefore uses SYNTHETIC throughput history (stored on the demo project as a project property, labelled "Synthetic demo history"
// on every screen) while the epics, their open work items and due dates are real Jira issues you can edit.
// On your own projects Ship Odds reads only real completions from Jira; the synthetic history is never used there.
import { rng, addDays } from './sim.js';

export const DEMO_PROJECT_KEY = 'SHIPDEMO';
export const DEMO_PROJECT_NAME = 'Ship Odds Demo (synthetic)';
export const DEMO_LABEL = 'ship-odds-demo';
export const DEMO_PROPERTY = 'ship-odds-demo';
const HISTORY_DAYS = 84;

// Fictional payments team. dueIn = days after the seed (or the last daily re-anchor).
export const DEMO_EPICS = [
  {
    id: 'vault', summary: 'Card vault migration', dueIn: 26, share: 0.4, growthPerWeek: 0,
    items: ['Inventory stored card tokens by region', 'Dual-write tokens to the new vault', 'Backfill historical tokens', 'Token lookup latency budget', 'Vault key rotation runbook', 'Shadow-read comparison job', 'Cut over EU reads', 'Cut over US reads', 'Cut over APAC reads', 'Decommission legacy vault writes', 'Alerting on vault error rate', 'Load test at 3x peak', 'PCI scope review notes', 'Access review for vault admins', 'Rollback switch per region', 'Retry policy for vault timeouts', 'Merchant-facing status page copy', 'Data retention purge job', 'Audit log export', 'Chaos test: vault node loss', 'Update incident playbook', 'Remove legacy SDK calls', 'Final reconciliation report'],
  },
  {
    id: 'refunds', summary: 'Refunds API v2', dueIn: 24, share: 0.25, growthPerWeek: 0,
    items: ['Partial refund endpoint', 'Idempotency keys for refunds', 'Refund webhooks', 'Refund reason codes', 'Docs and examples', 'Sandbox test cards', 'Rate limits for refund calls', 'Deprecation notice for v1'],
  },
  {
    id: 'fraud', summary: 'Fraud rules engine', dueIn: 63, share: 0.25, growthPerWeek: 1.05,
    items: ['Rule DSL parser', 'Rule evaluation service', 'Velocity rules', 'Device fingerprint rules', 'Rule simulation on past traffic', 'Analyst rule editor', 'Rule versioning', 'Approval flow for rule changes', 'Shadow mode', 'Score explanation panel', 'Case queue integration', 'False-positive feedback loop', 'Merchant allow-lists', 'Country risk table', 'BIN risk table', 'Latency budget at checkout', 'Metrics dashboard', 'Rule hit-rate alerts', 'Backtest report', 'Bulk rule import', 'Audit trail', 'Access controls for analysts', 'Rule expiry dates', 'Rule conflict checker', 'On-call runbook', 'Load test', 'Fail-open policy', 'Model score input', 'Chargeback data feed', 'Launch checklist'],
  },
  {
    id: 'statements', summary: 'Statement export', dueIn: null, share: 0.1, growthPerWeek: 0,
    items: ['CSV statement export', 'PDF statement layout', 'Monthly schedule', 'Email delivery', 'Download history', 'Timezone handling', 'Large-account pagination', 'Localised number formats', 'Statement archive', 'Accessibility review', 'Export audit log', 'Docs'],
  },
];

/**
 * Synthetic completions, stored as "days before today" so the history never goes stale.
 * Weekdays ~2.6 finished items, weekends none. Each item is attributed to an epic by its share.
 */
export function syntheticHistory(epicKeys, seed = 42) {
  const r = rng(seed);
  const pois = (l) => {
    const L = Math.exp(-l);
    let k = 0;
    let p = 1;
    do {
      k += 1;
      p *= r();
    } while (p > L);
    return k - 1;
  };
  const completions = [];
  for (let daysAgo = HISTORY_DAYS; daysAgo >= 1; daysAgo -= 1) {
    const dow = (HISTORY_DAYS - daysAgo + 1) % 7;
    const n = dow === 5 || dow === 6 ? 0 : pois(2.6);
    for (let j = 0; j < n; j += 1) {
      let u = r();
      let parent = null;
      for (const e of DEMO_EPICS) {
        if (u < e.share) {
          parent = epicKeys[e.id] || null;
          break;
        }
        u -= e.share;
      }
      completions.push({ daysAgo, parent });
    }
  }
  return completions;
}

export function demoRecord(epicKeys, today) {
  return {
    projectKey: DEMO_PROJECT_KEY,
    synthetic: true,
    seededOn: today,
    anchoredOn: today,
    epicKeys,
    epicCount: DEMO_EPICS.length,
    growth: Object.fromEntries(DEMO_EPICS.map((e) => [epicKeys[e.id], e.growthPerWeek / 7])),
    completions: syntheticHistory(epicKeys),
  };
}

/**
 * The demo must show the same numbers every day (docs, screenshots and any reviewer see one consistent story).
 * - Its due dates are re-anchored once a day to `anchoredOn + dueIn`, and its history is stored as "days before".
 * - So the demo is evaluated as of the day after its last anchor, not the calendar date: every input (history, due
 *   distance) is then a fixed distance from the as-of day, also between midnight and the daily re-anchor.
 * - The simulation seed uses a fixed day instead of the as-of day, so the random draws never change either.
 * Real projects never go through here: they use the real date and the real seed.
 */
export const DEMO_SEED_DAY = '2026-12-07';
export function demoAsOf(rec, today) {
  return rec?.anchoredOn ? addDays(rec.anchoredOn, 1) : today;
}

/** The demo record lives on the demo project itself (a project property), so removing the project removes it. */
export function demoStore(client) {
  const path = `/rest/api/3/project/${DEMO_PROJECT_KEY}/properties/${DEMO_PROPERTY}`;
  return {
    async get() {
      try {
        const r = await client.jira('GET', path);
        return r?.value?.synthetic ? r.value : null;
      } catch (e) {
        if (e.status === 404) return null;
        throw e;
      }
    },
    set: (rec) => client.jira('PUT', path, rec),
  };
}

async function findProject(client) {
  try {
    return await client.jira('GET', `/rest/api/3/project/${DEMO_PROJECT_KEY}`);
  } catch (e) {
    if (e.status === 404) return null;
    throw e;
  }
}

/** Create (or rebuild) the demo project and its issues. Returns { log, record }. */
/**
 * Demo setup as small steps, each well inside a 25-second Forge invocation. The admin page calls demoStep in a loop
 * (showing progress); the terminal script and tests call seedDemo, which runs the same steps in one go.
 * state = { step, epicKeys, log }. Steps: project -> clean (repeats until no old demo issues) -> epics -> items:N -> finish.
 */
export async function demoStep(client, state = {}, { today, accountId } = {}) {
  const st = { step: 'project', epicKeys: {}, log: [], ...state };
  const store = demoStore(client);
  const next = (step, line) => ({ ...st, step, log: line ? [...st.log, line] : st.log, done: step === 'done' });

  if (st.step === 'project') {
    const project = await findProject(client);
    if (!project) {
      const lead = accountId || (await client.jira('GET', '/rest/api/3/myself')).accountId;
      await client.jira('POST', '/rest/api/3/project', {
        key: DEMO_PROJECT_KEY,
        name: DEMO_PROJECT_NAME,
        projectTypeKey: 'software',
        projectTemplateKey: 'com.pyxis.greenhopper.jira:gh-simplified-kanban-classic',
        leadAccountId: lead,
        assigneeType: 'UNASSIGNED',
        description: 'Demo project for Ship Odds. Fictional data. Past throughput in this project is SYNTHETIC.',
      });
      // Mark it as ours straight away, so a half-finished setup can still be rebuilt or removed safely.
      await store.set({ ...demoRecord({}, today), completions: [], building: true });
      return next('epics', `Created project ${DEMO_PROJECT_KEY}`);
    }
    // Never touch a project Ship Odds did not create: rebuild only when the demo marker property is present.
    if (!(await store.get())) throw new Error(`A project with key ${DEMO_PROJECT_KEY} already exists and was not created by Ship Odds. Nothing was changed.`);
    return next('clean');
  }

  if (st.step === 'clean') {
    if (!(await store.get())) throw new Error(`Refused: ${DEMO_PROJECT_KEY} lost its Ship Odds demo marker. Nothing more was changed.`);
    const page = async (jql) => (await client.jira('POST', '/rest/api/3/search/jql', { jql, fields: ['summary'], maxResults: 30 })).issues || [];
    let doomed = await page(`project = ${DEMO_PROJECT_KEY} AND labels = ${DEMO_LABEL} AND issuetype != Epic`);
    if (!doomed.length) doomed = await page(`project = ${DEMO_PROJECT_KEY} AND labels = ${DEMO_LABEL} AND issuetype = Epic`);
    if (!doomed.length) return next('epics', st.removed ? `Removed ${st.removed} old demo issues` : null);
    for (let i = 0; i < doomed.length; i += 10) {
      await Promise.all(doomed.slice(i, i + 10).map((x) => client.jira('DELETE', `/rest/api/3/issue/${x.key}?deleteSubtasks=true`).catch((e) => { if (e.status !== 404) throw e; })));
    }
    return { ...next('clean'), removed: (st.removed || 0) + doomed.length };
  }

  const project = await findProject(client);
  if (!project) throw new Error(`Project ${DEMO_PROJECT_KEY} disappeared during setup.`);
  const types = project.issueTypes || [];
  const epicType = types.find((t) => t.name === 'Epic' || t.hierarchyLevel === 1);
  const storyType = types.find((t) => t.name === 'Story') || types.find((t) => !t.subtask && (t.hierarchyLevel ?? 0) === 0);
  if (!epicType || !storyType) throw new Error('The demo project has no Epic or Story issue type.');

  if (st.step === 'epics') {
    const res = await client.jira('POST', '/rest/api/3/issue/bulk', {
      issueUpdates: DEMO_EPICS.map((e) => ({
        fields: {
          project: { key: DEMO_PROJECT_KEY },
          issuetype: { id: epicType.id },
          summary: e.summary,
          labels: [DEMO_LABEL],
          ...(e.dueIn != null ? { duedate: addDays(today, e.dueIn) } : {}),
        },
      })),
    });
    const epicKeys = {};
    (res.issues || []).forEach((iss, i) => {
      epicKeys[DEMO_EPICS[i].id] = iss.key;
    });
    if (Object.keys(epicKeys).length !== DEMO_EPICS.length) throw new Error(`Epic creation failed: ${JSON.stringify(res.errors || []).slice(0, 300)}`);
    return { ...next('items:0', `Created ${DEMO_EPICS.length} epics`), epicKeys };
  }

  if (st.step.startsWith('items:')) {
    const n = Number(st.step.split(':')[1]);
    const e = DEMO_EPICS[n];
    const res = await client.jira('POST', '/rest/api/3/issue/bulk', {
      issueUpdates: e.items.map((summary) => ({ fields: { project: { key: DEMO_PROJECT_KEY }, issuetype: { id: storyType.id }, summary, labels: [DEMO_LABEL], parent: { key: st.epicKeys[e.id] } } })),
    });
    if ((res.errors || []).length) throw new Error(`Work item creation failed: ${JSON.stringify(res.errors).slice(0, 300)}`);
    return next(n + 1 < DEMO_EPICS.length ? `items:${n + 1}` : 'finish', `Created ${(res.issues || []).length} work items for "${e.summary}"`);
  }

  if (st.step === 'finish') {
    const record = demoRecord(st.epicKeys, today);
    await store.set(record);
    return next('done', `Stored ${record.completions.length} synthetic past completions (last ${HISTORY_DAYS} days), labelled as synthetic`);
  }
  throw new Error(`Unknown demo step ${st.step}`);
}

export const DEMO_STEP_COUNT = 4 + DEMO_EPICS.length; // for a progress bar (clean may repeat)

/** Create (or rebuild) the demo project in one go. Returns { log, record }. */
export async function seedDemo(client, { today, accountId }) {
  let st = {};
  for (let guard = 0; guard < 200; guard += 1) {
    st = await demoStep(client, st, { today, accountId });
    if (st.done) return { log: st.log, record: await demoStore(client).get() };
  }
  throw new Error('Demo setup did not finish.');
}

/** Keep the demo story stable over time: move demo due dates so they stay the same distance from today. */
export async function reanchorDemo(client, { today }) {
  const store = demoStore(client);
  const rec = await store.get();
  if (!rec || rec.anchoredOn === today) return { changed: 0 };
  let changed = 0;
  for (const e of DEMO_EPICS) {
    const key = rec.epicKeys?.[e.id];
    if (!key || e.dueIn == null) continue;
    try {
      await client.jira('PUT', `/rest/api/3/issue/${key}`, { fields: { duedate: addDays(today, e.dueIn) } });
      changed += 1;
    } catch (err) {
      if (err.status !== 404) throw err;
    }
  }
  await store.set({ ...rec, anchoredOn: today });
  return { changed };
}

/**
 * Permanently deletes the demo project. Hard guard: only the project whose key is SHIPDEMO AND that carries the
 * Ship Odds synthetic-history property is ever deleted. Anything else is refused untouched.
 */
export async function removeDemo(client) {
  const rec = await demoStore(client).get();
  if (!rec || rec.synthetic !== true || rec.projectKey !== DEMO_PROJECT_KEY) {
    const err = new Error(`Refused: project ${DEMO_PROJECT_KEY} does not carry the Ship Odds demo marker, so it was not deleted.`);
    err.refused = true;
    throw err;
  }
  await client.jira('DELETE', `/rest/api/3/project/${DEMO_PROJECT_KEY}?enableUndo=false`);
  return { removed: true };
}
