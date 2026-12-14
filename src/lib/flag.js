// flag-epic-risk: the one Rovo action that writes. It runs the same forecast as forecast-epic, then (as the asking
// user) adds or updates one Ship Odds comment on the epic and sets or clears the ship-odds-at-risk label.
// Idempotent per calendar day: a Ship Odds comment already written today is edited, not duplicated.
import { epicForecast } from './forecast.js';

export const RISK_LABEL = 'ship-odds-at-risk';
export const COMMENT_HEADER = 'Ship Odds forecast,';
export const COMMENT_FOOTER = 'Forecast by Ship Odds; dates are estimates, not promises.';
const BAND_WORD = { green: 'Likely', amber: 'At risk', red: 'Unlikely' };
const pct = (p) => `${Math.round(p * 100)}%`;

/** The comment as plain lines (one paragraph each). `day` is the calendar day the comment is written. */
export function commentLines(r, day, asOf = null) {
  const a = r.assumptions;
  const lines = [
    `${COMMENT_HEADER} ${day}`,
    `${r.epic.key} "${r.epic.summary}": ${BAND_WORD[r.band]}. Chance of finishing by the due date ${a.due}: ${pct(r.pOnTime)}.`,
    `Likely finish dates: 50% by ${r.dates[50]}, 85% by ${r.dates[85]}, 95% by ${r.dates[95]}.`,
    `Open items: ${a.remaining}.`,
  ];
  if (asOf) lines.push(`As of ${asOf} (the project's "Forecast as of" date).`);
  if (r.source === 'demo') lines.push('Synthetic demo history: this is the Ship Odds demo project, not real team data.');
  lines.push(COMMENT_FOOTER);
  return lines;
}

const toAdf = (lines) => ({
  type: 'doc',
  version: 1,
  content: lines.map((t) => ({ type: 'paragraph', content: [{ type: 'text', text: t }] })),
});

export function adfText(node) {
  if (!node) return '';
  if (typeof node === 'string') return node;
  if (node.type === 'text') return node.text || '';
  const inner = (node.content || []).map(adfText);
  return node.type === 'doc' ? inner.join('\n') : inner.join('');
}

/** A Ship Odds comment written on `day` (newest first), or null. */
async function findTodaysComment(client, key, day) {
  const res = await client.jira('GET', `/rest/api/3/issue/${encodeURIComponent(key)}/comment?orderBy=-created&maxResults=100`);
  const mine = (res?.comments || []).filter((c) => {
    const text = adfText(c.body);
    return text.startsWith(`${COMMENT_HEADER} ${day}`) && text.includes(COMMENT_FOOTER);
  });
  mine.sort((x, y) => String(y.created || '').localeCompare(String(x.created || '')));
  return mine[0] || null;
}

/**
 * Returns { ok, reason?, written: { comment: 'added'|'updated', commentId, label: 'added'|'kept'|'removed'|'absent' },
 *           lines, forecast }. Refuses (writes nothing) for a non-epic, an epic with no due date, or no forecast.
 */
export async function flagEpicRisk(client, epicKey, { day, today = day, asOf = null, settings, demoFor } = {}) {
  const r = await epicForecast(client, epicKey, { today, asOf, settings, demoFor });
  if (r.reason === 'NOT_EPIC') return { ok: false, reason: 'NOT_EPIC', forecast: r };
  if (!r.epic?.due) return { ok: false, reason: 'NO_DUE_DATE', forecast: r };
  if (!r.ok || r.pOnTime == null) return { ok: false, reason: r.reason || 'NO_FORECAST', forecast: r };

  const key = r.epic.key;
  const lines = commentLines(r, day, asOf);
  const body = { body: toAdf(lines) };
  const existing = await findTodaysComment(client, key, day);
  let comment;
  let commentId;
  if (existing) {
    try {
      await client.jira('PUT', `/rest/api/3/issue/${encodeURIComponent(key)}/comment/${existing.id}`, body);
      comment = 'updated';
      commentId = existing.id;
    } catch (err) {
      if (err.status !== 403) throw err; // someone else's comment the user may not edit: add a fresh one instead
    }
  }
  if (!comment) {
    const made = await client.jira('POST', `/rest/api/3/issue/${encodeURIComponent(key)}/comment`, body);
    comment = 'added';
    commentId = made?.id;
  }

  const issue = await client.jira('GET', `/rest/api/3/issue/${encodeURIComponent(key)}?fields=labels`);
  const has = (issue?.fields?.labels || []).includes(RISK_LABEL);
  const atRisk = r.pOnTime < 0.85;
  let label;
  if (atRisk && !has) {
    await client.jira('PUT', `/rest/api/3/issue/${encodeURIComponent(key)}`, { update: { labels: [{ add: RISK_LABEL }] } });
    label = 'added';
  } else if (!atRisk && has) {
    await client.jira('PUT', `/rest/api/3/issue/${encodeURIComponent(key)}`, { update: { labels: [{ remove: RISK_LABEL }] } });
    label = 'removed';
  } else label = atRisk ? 'kept' : 'absent';

  return { ok: true, written: { comment, commentId, label }, lines, forecast: r };
}

/** What Rovo reports: exactly what was written, or why nothing was. */
export function flagSentence(f) {
  if (!f.ok) {
    const k = f.forecast?.epic?.key;
    if (f.reason === 'NOT_EPIC') return `Nothing written. ${k} is not an epic; Ship Odds only flags epics.`;
    if (f.reason === 'NO_DUE_DATE') return `Nothing written. ${k} has no due date, so there is no chance of making it to flag. Set a due date first.`;
    if (f.reason === 'NO_HISTORY') return `Nothing written. No work items were finished in ${f.forecast?.epic?.projectKey} recently, so there is no forecast to post.`;
    return `Nothing written. No forecast for ${k}: ${f.reason}.`;
  }
  const { comment, label } = f.written;
  const key = f.forecast.epic.key;
  const labelText = {
    added: `added the label ${RISK_LABEL}`,
    kept: `left the label ${RISK_LABEL} in place (it was already there)`,
    removed: `removed the label ${RISK_LABEL}`,
    absent: `did not add the label ${RISK_LABEL} (chance is 85% or more)`,
  }[label];
  const head = comment === 'updated' ? `Updated today's Ship Odds comment on ${key}` : `Added a comment to ${key}`;
  return `${head} and ${labelText}. The comment reads:\n${f.lines.join('\n')}`;
}
