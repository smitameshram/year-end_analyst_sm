// Authenticated JSON calls to our own server.

let session = { getToken: async () => '', onUnauthorized: () => {} };

/** Wire the API to the signed-in user (set by auth.js). */
export function configureApi(next) { session = next; }

/**
 * POST /api/<path> with the user's token.
 * @returns {Promise<any>} parsed JSON; throws with the server's message on failure
 */
export async function api(path, body) {
  const token = await session.getToken(); // Firebase ID token; built-in login uses the httpOnly cookie instead
  const res = await fetch(`/api/${path}`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) session.onUnauthorized();
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}
