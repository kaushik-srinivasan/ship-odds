// Public replay: the bundled Apache Jira dataset (dates only) run through the same calibrate() as the team check.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { runReplay, expandReplay, replaySentence } from '../src/lib/replay.js';
import { calibrate } from '../src/lib/calibrate.js';
import { DEFAULT_SETTINGS } from '../src/lib/history.js';
import bundled from '../src/data/replay.js';

const TRIALS = 500; // keep tests fast; the app uses 2000
const json = JSON.parse(fs.readFileSync(new URL(`../src/data/replay-${bundled.project.toLowerCase()}.json`, import.meta.url), 'utf8'));

test('the bundled module is the generated JSON, dates and counts only', () => {
  assert.deepEqual(bundled, json);
  assert.match(json.attribution, /Apache Software Foundation/);
  const text = JSON.stringify(json);
  assert.ok(text.length < 300 * 1024, `bundle ${text.length} bytes`);
  assert.doesNotMatch(text, /"summary"|"name"|"assignee"|"reporter"|displayName|emailAddress/);
  assert.doesNotMatch(text, new RegExp(`${json.project}-\d+`)); // no real issue keys
  for (const e of json.epics) {
    assert.match(e.key, /^E\d+$/);
    for (const c of e.children) for (const d of c) assert.ok(d === null || /^\d{4}-\d{2}-\d{2}$/.test(d));
  }
});

test('replay is deterministic and equals calibrate run on the JSON directly', () => {
  const direct = calibrate({ ...expandReplay(json), today: json.today, windowWeeks: json.windowWeeks, poolFrom: json.poolFrom, settings: DEFAULT_SETTINGS, trials: TRIALS });
  const a = runReplay(json, { trials: TRIALS });
  const b = runReplay(structuredClone(json), { trials: TRIALS });
  assert.deepEqual(a.rows, direct.rows);
  assert.equal(a.n, direct.n);
  assert.equal(a.hits50, direct.hits50);
  assert.equal(a.hits85, direct.hits85);
  assert.deepEqual(b.rows, a.rows);
  assert.ok(a.n >= 8, `replay checks ${a.n} epics`);
  assert.ok(a.enough);
  assert.equal(a.source, 'public-replay');
  const s = replaySentence(a);
  assert.match(s, /not your data/);
  assert.match(s, new RegExp(`held ${a.hits85} of ${a.n}`));
});
