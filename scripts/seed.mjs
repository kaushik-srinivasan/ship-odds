// Seed (or rebuild) the demo project from a terminal, through the same code the in-app button runs.
// Usage: SITE=https://<site>.atlassian.net JIRA_EMAIL=... JIRA_TOKEN=... node scripts/seed.mjs [seed|reanchor|remove]
import { seedDemo, reanchorDemo, removeDemo } from '../src/lib/demo.js';

const site = process.env.SITE;
const email = process.env.JIRA_EMAIL || process.env.FORGE_EMAIL;
const token = process.env.JIRA_TOKEN || process.env.FORGE_API_TOKEN;
if (!site || !email || !token) throw new Error('Set SITE, JIRA_EMAIL and JIRA_TOKEN.');
const auth = `Basic ${Buffer.from(`${email}:${token}`).toString('base64')}`;
const client = {
  async jira(method, path, body) {
    const res = await fetch(site + path, { method, headers: { Authorization: auth, Accept: 'application/json', 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    if (!res.ok) throw Object.assign(new Error(`${method} ${path.split('?')[0]} -> ${res.status}: ${text.slice(0, 300)}`), { status: res.status });
    return text ? JSON.parse(text) : null;
  },
};
const today = new Date().toISOString().slice(0, 10);
const step = process.argv[2] || 'seed';
if (step === 'seed') console.log((await seedDemo(client, { today })).log.join('\n'));
else if (step === 'reanchor') console.log(await reanchorDemo(client, { today }));
else if (step === 'remove') console.log(await removeDemo(client));
