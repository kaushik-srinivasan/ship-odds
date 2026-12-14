// A non-demo project over the fake Jira: the demo issues are reused as ordinary work, some finished on real dates,
// and no demo record is passed in, so the forecast reads real completions exactly like any customer project.
import { createHash } from 'node:crypto';
import { seedDemo, DEMO_PROJECT_KEY } from '../src/lib/demo.js';
import { epicForecast, projectForecast } from '../src/lib/forecast.js';
import { addDays } from '../src/lib/sim.js';
import { fakeJira } from './fake-jira.mjs';

export const REAL_TODAY = '2027-01-11';

export async function realProjectOutputs(today = REAL_TODAY, { asOf = null } = {}) {
  const { client, issues } = fakeJira();
  const { record } = await seedDemo(client, { today: addDays(today, -3), accountId: 'acc' });
  const stories = issues.filter((i) => i.fields.issuetype.name !== 'Epic');
  // Finish every third story on a spread of past weekdays.
  stories.forEach((s, i) => {
    if (i % 2 !== 0) return;
    const at = `${addDays('2026-12-02', (i * 5) % 38)}T12:00:00.000+0000`;
    Object.assign(s.fields, { status: { statusCategory: { key: 'done' } }, resolutiondate: at, statuscategorychangedate: at });
  });
  const demoFor = async () => null; // not the demo: real completions only
  const vault = await epicForecast(client, record.epicKeys.vault, { today, asOf, demoFor });
  const cut = await epicForecast(client, record.epicKeys.vault, { today, asOf, demoFor, whatIf: { removeItems: 6 } });
  const project = await projectForecast(client, DEMO_PROJECT_KEY, { today, asOf, demoFor });
  return { vault, cut, project };
}

export const digest = (x) => createHash('sha256').update(JSON.stringify(x)).digest('hex');
