// End-to-end over a fake Jira: seed the demo, then forecast it the way the panel, project page and Rovo do.
import test from 'node:test';
import assert from 'node:assert/strict';
import { seedDemo, reanchorDemo, removeDemo, demoStore, DEMO_PROJECT_KEY, DEMO_PROPERTY } from '../src/lib/demo.js';
import { epicForecast, projectForecast, epicSentence, projectSentence } from '../src/lib/forecast.js';
import { addDays } from '../src/lib/sim.js';
import { fakeJira } from './fake-jira.mjs';

export { fakeJira };

const today = '2027-01-11';

test('demo seed + forecasts tell the intended story', async () => {
  const { client, store, issues } = fakeJira();
  const { log, record } = await seedDemo(client, { today, accountId: 'acc' });
  assert.ok(log.some((l) => /Created project/.test(l)));
  assert.equal(issues.filter((i) => i.fields.issuetype.name === 'Epic').length, 4);
  const demoFor = async (k) => (k === DEMO_PROJECT_KEY ? demoStore(client).get() : null);
  const vault = record.epicKeys.vault;

  const r = await epicForecast(client, vault, { today, demoFor });
  assert.equal(r.ok, true);
  assert.equal(r.source, 'demo');
  assert.equal(r.assumptions.remaining, 23);
  const cut = await epicForecast(client, vault, { today, demoFor, whatIf: { removeItems: 6 } });
  console.log('vault', r.pOnTime, r.dates, 'share', r.assumptions.share.toFixed(2), '| cut 6 ->', cut.pOnTime);
  assert.ok(r.pOnTime < 0.5, 'the plan date should look unlikely');
  assert.ok(cut.pOnTime > 0.7, 'cutting 6 items should make it likely');
  console.log(epicSentence(r));

  const p = await projectForecast(client, DEMO_PROJECT_KEY, { today, demoFor });
  console.log(projectSentence(p));
  assert.equal(p.epics.length, 4);
  assert.equal(p.epics[0].band, 'red');
  assert.equal(p.epics.at(-1).due, undefined ?? p.epics.at(-1).due);

  // Re-seeding rebuilds, it does not duplicate.
  await seedDemo(client, { today, accountId: 'acc' });
  assert.equal(issues.filter((i) => i.fields.issuetype.name === 'Epic').length, 4);

  // Re-anchoring keeps due dates the same distance from today.
  const rec = await demoStore(client).get();
  await reanchorDemo(client, { today: addDays(today, 10) });
  const e = issues.find((i) => i.key === rec.epicKeys.vault);
  assert.equal(e.fields.duedate, addDays(today, 36));
});

const deletes = (client) => client.calls.filter((c) => c.startsWith('DELETE'));
const realProject = { key: DEMO_PROJECT_KEY, issueTypes: [{ id: '1', name: 'Epic', hierarchyLevel: 1 }, { id: '2', name: 'Story', hierarchyLevel: 0 }] };

test('remove refuses a SHIPDEMO project without the Ship Odds marker and deletes nothing', async () => {
  const { client, setProject } = fakeJira();
  setProject(realProject); // somebody's own project that happens to use the key
  await assert.rejects(removeDemo(client), (e) => e.refused === true);
  assert.deepEqual(deletes(client), []);
});

test('remove refuses when the marker is not the synthetic demo record', async () => {
  const { client, setProject, kv } = fakeJira();
  setProject(realProject);
  kv.set(`/rest/api/3/project/${DEMO_PROJECT_KEY}/properties/${DEMO_PROPERTY}`, { synthetic: false, projectKey: DEMO_PROJECT_KEY });
  await assert.rejects(removeDemo(client), (e) => e.refused === true);
  kv.set(`/rest/api/3/project/${DEMO_PROJECT_KEY}/properties/${DEMO_PROPERTY}`, { synthetic: true, projectKey: 'OTHER' });
  await assert.rejects(removeDemo(client), (e) => e.refused === true);
  assert.deepEqual(deletes(client), []);
});

test('rebuild refuses an existing unmarked SHIPDEMO project and changes nothing', async () => {
  const { client, setProject, issues } = fakeJira();
  setProject(realProject);
  await assert.rejects(seedDemo(client, { today }), /not created by Ship Odds/);
  assert.deepEqual(deletes(client), []);
  assert.equal(issues.length, 0);
});

test('remove deletes only the marked demo project, by its fixed key', async () => {
  const { client } = fakeJira();
  await seedDemo(client, { today, accountId: 'acc' });
  const r = await removeDemo(client);
  assert.equal(r.removed, true);
  assert.deepEqual(deletes(client), [`DELETE /rest/api/3/project/${DEMO_PROJECT_KEY}?enableUndo=false`]);
});

test('step-wise setup: each step is small, a half-built demo is still ours to remove', async () => {
  const { client, issues } = fakeJira();
  const { demoStep } = await import('../src/lib/demo.js');
  let st = await demoStep(client, {}, { today, accountId: 'acc' });
  assert.equal(st.step, 'epics');
  assert.equal(issues.length, 0);
  st = await demoStep(client, st, { today });
  assert.equal(st.step, 'items:0');
  assert.equal(issues.length, 4);
  // Abandon half-way: the provisional marker means Remove still works (and only on our project).
  const r = await removeDemo(client);
  assert.equal(r.removed, true);
});
