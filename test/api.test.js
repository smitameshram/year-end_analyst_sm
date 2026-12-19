// HTTP-level tests: the real Express app on a random port, with a fake AI model
// so we can see exactly what would have been sent to Gemini.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { loadConfig } from '../server/config.js';
import { createApp } from '../server/app.js';

const prompts = [];
const fakeGenerate = async ({ prompt }) => {
  prompts.push(prompt);
  return {
    summary: { happened: 'h', pattern: 'p', improve: 'i', watch: 'w' }, dataGaps: [], turningPoints: [], blindSpots: [],
    patterns: [
      { title: 'Real', happened: 'Worked late', why: 'Deadlines', action: 'Stop at 8', track: 'Late nights', confidence: 'high',
        evidence: [{ id: 'E1', quote: 'Overtime every night' }, { id: 'E2', quote: 'Skipped the gym' }] },
      { title: 'Invented', happened: 'Moved city', why: 'x', action: 'x', track: 'x', confidence: 'high', evidence: [{ id: 'E1', quote: 'moved to Berlin' }] },
    ],
  };
};

let server; let base; let cookie;
const items = [
  { id: 'E1', date: '2026-03-03', source: 'j', kind: 'note', text: 'Overtime every night, overwhelmed.' },
  { id: 'E2', date: '2026-03-17', source: 'j', kind: 'note', text: 'Exhausted. Skipped the gym. [private]Therapy notes here[/private]' },
  { id: 'E3', date: '2026-03-24', source: 'j', kind: 'note', text: 'Doctor said blood pressure is high', private: true },
  { id: 'E4', date: '2026-04-28', source: 'j', kind: 'note', text: 'Started running on Sundays, felt great.' },
];
const post = (path, body, headers = {}) => fetch(`${base}${path}`, {
  method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body),
});
const authed = (path, body) => post(path, body, { cookie });

before(async () => {
  const config = loadConfig({ NODE_ENV: 'test', SESSION_SECRET: 'x'.repeat(40), USER_STORE: join(tmpdir(), `yir-users-${Date.now()}.json`) });
  server = createApp(config, { generate: fakeGenerate, aiPerMinute: 6 }).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

test('health, config and security headers', async () => {
  const res = await fetch(`${base}/healthz`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-security-policy'), /default-src 'self'/);
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(res.headers.get('x-powered-by'), null);
  assert.deepEqual(await (await fetch(`${base}/api/config`)).json(), { mode: 'local' });
});

test('static assets are gzip-compressed', async () => {
  const res = await fetch(`${base}/js/views/data.js`, { headers: { 'accept-encoding': 'gzip' } });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-encoding'), 'gzip');
});

test('sign-up, sign-in and credential validation', async () => {
  assert.equal((await post('/api/auth/signup', { email: 'bad', password: 'password123' })).status, 400);
  assert.equal((await post('/api/auth/signup', { email: 'a@b.co', password: 'short' })).status, 400);
  const up = await post('/api/auth/signup', { email: 'judge@test.com', password: 'password123' });
  assert.equal(up.status, 200);
  const body = await up.json();
  assert.equal(body.token, undefined, 'token is never exposed to page scripts');
  const setCookie = up.headers.get('set-cookie');
  assert.match(setCookie, /HttpOnly/i);
  assert.match(setCookie, /SameSite=Strict/i);
  cookie = setCookie.split(';')[0];
  assert.equal((await post('/api/auth/login', { email: 'judge@test.com', password: 'wrong-pass' })).status, 401);
  assert.equal((await post('/api/auth/login', { email: 'judge@test.com', password: 'password123' })).status, 200);
});

test('AI endpoints require a valid session', async () => {
  assert.equal((await post('/api/analyze', { items })).status, 401);
  assert.equal((await post('/api/analyze', { items }, { authorization: 'Bearer forged.token.here' })).status, 401);
});

test('invalid, malformed and unknown requests are rejected cleanly', async () => {
  const bad = await authed('/api/analyze', { items: [{ id: 'X1' }] });
  assert.equal(bad.status, 400);
  assert.ok((await bad.json()).details.length > 0);
  assert.equal((await authed('/api/focus', { items, area: 'Hobbies' })).status, 400);
  assert.equal((await post('/api/analyze', '{not json', { cookie })).status, 400);
  assert.equal((await authed('/api/nope', {})).status, 404);
});

test('session cookie: /me, cross-origin block and logout', async () => {
  const me = await fetch(`${base}/api/auth/me`, { headers: { cookie } });
  assert.equal(me.status, 200);
  assert.equal((await me.json()).user.email, 'judge@test.com');
  assert.deepEqual(await (await fetch(`${base}/api/auth/me`)).json(), { user: null });
  const csrf = await post('/api/analyze', { items }, { cookie, origin: 'https://evil.example' });
  assert.equal(csrf.status, 403, 'cross-site POST is rejected even with a valid cookie');
  const out = await post('/api/auth/logout', {}, { cookie });
  assert.match(out.headers.get('set-cookie'), /yir_session=;/);
});

test('oversized bodies get 413', async () => {
  const huge = { items: [], label: 'x'.repeat(4 * 1024 * 1024) };
  assert.equal((await authed('/api/analyze', huge)).status, 413);
});

test('private content never reaches the model, and unverifiable claims are removed', async () => {
  prompts.length = 0;
  const res = await authed('/api/analyze', { items, label: '2026' });
  assert.equal(res.status, 200);
  const body = await res.json();
  const sent = prompts.join('\n');
  assert.ok(sent.includes('Overtime every night'));
  assert.ok(!sent.includes('Therapy'), 'inline [private] block stripped');
  assert.ok(!sent.includes('blood pressure'), 'locked item stripped');
  assert.deepEqual(body.patterns.map((p) => p.title), ['Real']);
  assert.deepEqual(body.removedUnverified, ['Invented']);
  assert.equal(body.patterns[0].confidence, 'medium'); // capped: only 2 verified citations
});

test('per-user AI rate limit', async () => {
  let last;
  for (let i = 0; i < 8; i++) last = await authed('/api/analyze', { items, label: `r${i}` });
  assert.equal(last.status, 429);
});

test('gzip helper sanity (compression actually shrinks JS)', () => {
  const js = 'const a = 1;\n'.repeat(500);
  assert.ok(gzipSync(js).length < js.length / 10);
});
