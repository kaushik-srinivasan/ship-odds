// Forge implementation of the small client interface used by src/lib/*.
// Reads run as the person asking (asUser), so nobody sees a forecast built from issues they cannot browse.
// Writes: demo setup runs as the app after checking the person is a Jira administrator; the flag-epic-risk Rovo
// action writes one comment and one label on the epic it was asked about, as the asking user.
import api, { assumeTrustedRoute } from '@forge/api';

async function call(requester, method, path, body) {
  const res = await requester(assumeTrustedRoute(path), {
    method,
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch (e) {
    data = text;
  }
  if (!res.ok) {
    const err = new Error(`${method} ${path.split('?')[0]} -> ${res.status}: ${String(text).slice(0, 300)}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

export const userClient = () => ({ jira: (m, p, b) => call((...a) => api.asUser().requestJira(...a), m, p, b) });
export const appClient = () => ({ jira: (m, p, b) => call((...a) => api.asApp().requestJira(...a), m, p, b) });
