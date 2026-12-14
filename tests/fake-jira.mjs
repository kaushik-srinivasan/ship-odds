// In-memory fake of the few Jira REST calls Ship Odds makes (shared by the pipeline and minimum-cut tests).
import { DEMO_PROJECT_KEY } from '../src/lib/demo.js';

export function fakeJira() {
  const issues = [];
  let project = null;
  let n = 0;
  const kv = new Map();
  const comments = new Map(); // issue key -> [{ id, body, created, author }]
  let commentSeq = 0;
  const lockedComments = new Set(); // comment ids the user may not edit (403 on PUT)
  const store = { get: async (k) => kv.get(k), set: async (k, v) => kv.set(k, v), delete: async (k) => kv.delete(k) };
  const asIssue = (i) => ({ key: i.key, id: i.id, fields: i.fields });
  const client = {
    calls: [],
    async jira(method, path, body) {
      let m0;
      this.calls.push(`${method} ${path}`);
      if (method === 'GET' && path === `/rest/api/3/project/${DEMO_PROJECT_KEY}`) {
        if (!project) throw Object.assign(new Error('404'), { status: 404 });
        return project;
      }
      if (method === 'POST' && path === '/rest/api/3/project') {
        project = { key: body.key, issueTypes: [{ id: '1', name: 'Epic', hierarchyLevel: 1 }, { id: '2', name: 'Story', hierarchyLevel: 0 }, { id: '3', name: 'Subtask', subtask: true, hierarchyLevel: -1 }] };
        return { id: '10000', key: body.key };
      }
      if (method === 'POST' && path === '/rest/api/3/issue/bulk') {
        const made = body.issueUpdates.map((u) => {
          n += 1;
          const t = project.issueTypes.find((x) => x.id === u.fields.issuetype.id);
          const i = { key: `${DEMO_PROJECT_KEY}-${n}`, id: String(10000 + n), fields: { ...u.fields, issuetype: t, project: { key: DEMO_PROJECT_KEY }, status: { statusCategory: { key: 'new' } }, created: '2026-12-01T10:00:00.000+0000', parent: u.fields.parent } };
          issues.push(i);
          return { key: i.key };
        });
        return { issues: made, errors: [] };
      }
      if (method === 'POST' && path === '/rest/api/3/search/jql') {
        const j = body.jql;
        let out = issues;
        let m;
        const byRef = (ref) => { const e = issues.find((x) => x.id === ref || x.key === ref); return e ? e.key : null; };
        if ((m = j.match(/^parent = "?([^"\s]+)"?/))) out = issues.filter((i) => i.fields.parent?.key === byRef(m[1]));
        else if ((m = j.match(/^parent in \((.+)\)/))) {
          const keys = m[1].split(',').map((s) => byRef(s.replace(/"/g, '').trim()));
          out = issues.filter((i) => keys.includes(i.fields.parent?.key));
        } else if (/issuetype = Epic/.test(j)) out = issues.filter((i) => i.fields.issuetype.name === 'Epic');
        else if (/issuetype != Epic/.test(j)) out = issues.filter((i) => i.fields.issuetype.name !== 'Epic');
        if (/statusCategory = Done/.test(j)) out = out.filter((i) => i.fields.status.statusCategory.key === 'done');
        return { issues: out.map(asIssue) };
      }
      if ((m0 = path.match(/^\/rest\/api\/3\/issue\/([^/?]+)\/comment(?:\/(\d+))?/))) {
        const key = decodeURIComponent(m0[1]);
        if (!issues.find((x) => x.key === key)) throw Object.assign(new Error('404'), { status: 404 });
        const list = comments.get(key) || [];
        comments.set(key, list);
        if (method === 'GET') return { comments: list.map((c) => ({ ...c })), total: list.length };
        if (method === 'POST') {
          commentSeq += 1;
          const c = { id: String(20000 + commentSeq), body: body.body, created: `2026-12-07T10:${String(commentSeq).padStart(2, '0')}:00.000+0000` };
          list.push(c);
          return { ...c };
        }
        if (method === 'PUT') {
          if (lockedComments.has(m0[2])) throw Object.assign(new Error('403'), { status: 403 });
          const c = list.find((x) => x.id === m0[2]);
          c.body = body.body;
          return { ...c };
        }
        if (method === 'DELETE') { list.splice(list.findIndex((x) => x.id === m0[2]), 1); return null; }
      }
      if (method === 'GET' && path.startsWith('/rest/api/3/issue/')) {
        const key = decodeURIComponent(path.split('/')[5].split('?')[0]);
        const i = issues.find((x) => x.key === key);
        if (!i) throw Object.assign(new Error('404'), { status: 404 });
        return asIssue(i);
      }
      if (method === 'PUT' && path.startsWith('/rest/api/3/issue/')) {
        const key = path.split('/')[5];
        const i = issues.find((x) => x.key === key);
        if (body.fields) Object.assign(i.fields, body.fields);
        for (const op of body.update?.labels || []) {
          const cur = i.fields.labels || [];
          if (op.add && !cur.includes(op.add)) i.fields.labels = [...cur, op.add];
          if (op.remove) i.fields.labels = cur.filter((l) => l !== op.remove);
        }
        return null;
      }
      if (method === 'DELETE' && path.startsWith('/rest/api/3/issue/')) {
        const key = path.split('/')[5].split('?')[0];
        issues.splice(issues.findIndex((x) => x.key === key), 1);
        return null;
      }
      if (method === 'DELETE' && path.startsWith('/rest/api/3/project/')) {
        project = null;
        issues.length = 0;
        kv.clear();
        return null;
      }
      if (path.includes('/properties/')) {
        if (method === 'PUT') { kv.set(path, body); return null; }
        if (method === 'GET') { if (!kv.has(path)) throw Object.assign(new Error('404'), { status: 404 }); return { value: kv.get(path) }; }
      }
      throw new Error(`unhandled ${method} ${path}`);
    },
  };
  return { client, store, issues, kv, comments, lockedComments, setProject: (p) => { project = p; } };
}
