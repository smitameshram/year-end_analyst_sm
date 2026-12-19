import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../server/config.js';

test('production refuses to start without required secrets', () => {
  assert.throws(() => loadConfig({ NODE_ENV: 'production' }), /GEMINI_API_KEY/);
  assert.throws(() => loadConfig({ NODE_ENV: 'production', GEMINI_API_KEY: 'k', SESSION_SECRET: 'short' }), /SESSION_SECRET/);
  const ok = loadConfig({ NODE_ENV: 'production', GEMINI_API_KEY: 'k', SESSION_SECRET: 'x'.repeat(40) });
  assert.equal(ok.authMode, 'local');
});

test('development only warns, and Firebase mode needs both keys', () => {
  assert.equal(loadConfig({}).warnings.length, 2);
  assert.equal(loadConfig({ FIREBASE_PROJECT_ID: 'p' }).authMode, 'local');
  assert.equal(loadConfig({ FIREBASE_PROJECT_ID: 'p', FIREBASE_API_KEY: 'k' }).authMode, 'firebase');
});
