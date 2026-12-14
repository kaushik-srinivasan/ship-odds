import test from 'node:test';
import assert from 'node:assert/strict';
import { epicShare, growthRate, summariseEpic, loadThroughput } from '../src/lib/history.js';

const today = '2027-01-11';
const issue = (key, f) => ({ key, fields: { issuetype: { name: 'Story', hierarchyLevel: 0 }, status: { statusCategory: { key: 'new' } }, ...f } });

test('epic share uses the last 28 days and floors at 10%', () => {
  const c = [
    ...Array.from({ length: 6 }, () => ({ at: '2027-01-05', parent: 'A-1' })),
    ...Array.from({ length: 14 }, () => ({ at: '2027-01-06', parent: 'A-2' })),
    { at: '2026-11-01', parent: 'A-1' },
  ];
  const s = epicShare(c, 'A-1', today);
  assert.equal(s.observed, 0.3);
  assert.match(s.basis, /6 of 20/);
  assert.equal(epicShare([{ at: '2027-01-05', parent: 'A-2' }, ...Array(30).fill({ at: '2027-01-05', parent: 'B' })], 'A-2', today).share, 0.1);
  const fresh = epicShare(c, 'A-9', today, { activeEpics: 4 });
  assert.equal(fresh.share, 0.25);
  assert.match(fresh.basis, /even split across 4/);
});

test('scope growth ignores the first week of planning', () => {
  const epic = { fields: { created: '2026-12-01T09:00:00.000+0000' } };
  const kids = [
    ...Array.from({ length: 20 }, () => issue('X', { created: '2026-12-02T10:00:00.000+0000' })),
    ...Array.from({ length: 6 }, () => issue('Y', { created: '2026-12-20T10:00:00.000+0000' })),
  ];
  // window: last 42 days from 2027-01-11 starts 2026-11-30, but planning ends 2026-12-08 -> 34 days, 6 added.
  assert.ok(Math.abs(growthRate(epic, kids, today) - 6 / 34) < 1e-9);
  assert.equal(growthRate({ fields: { created: '2027-01-08T00:00:00Z' } }, kids, today), 0);
});

test('summariseEpic counts open and done children, skipping sub-tasks', () => {
  const e = { key: 'P-1', fields: { summary: 'E', duedate: '2027-02-01', issuetype: { name: 'Epic', hierarchyLevel: 1 }, project: { key: 'P' } } };
  const kids = [issue('P-2', {}), issue('P-3', { status: { statusCategory: { key: 'done' } } }), issue('P-4', { issuetype: { subtask: true } })];
  const s = summariseEpic(e, kids);
  assert.deepEqual([s.open, s.done, s.isEpic, s.due, s.projectKey], [1, 1, true, '2027-02-01', 'P']);
});

test('real throughput uses done date, drops sub-tasks and quotes the project key in JQL', async () => {
  let jql;
  const client = {
    async jira(m, p, body) {
      jql = body.jql;
      return { issues: [
        issue('P-1', { status: { statusCategory: { key: 'done' } }, resolutiondate: '2027-01-10T12:00:00.000+0000' }),
        issue('P-2', { status: { statusCategory: { key: 'done' } }, statuscategorychangedate: '2027-01-09T12:00:00.000+0000' }),
        issue('P-3', { issuetype: { subtask: true }, statuscategorychangedate: '2027-01-09T12:00:00.000+0000' }),
        issue('P-4', { statuscategorychangedate: '2027-01-11T08:00:00.000+0000' }),
      ] };
    },
  };
  const t = await loadThroughput(client, 'P" OR 1=1', { today, lookbackWeeks: 4 });
  assert.match(jql, /^project = "P OR 1=1"/);
  assert.equal(t.daily.length, 28);
  assert.equal(t.daily.at(-1), 1);
  assert.equal(t.daily.at(-2), 1);
  assert.equal(t.completions.length, 2, 'today (in progress) and sub-tasks are excluded');
  assert.equal(t.source, 'jira');
});
