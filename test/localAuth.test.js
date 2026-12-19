import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLocalAuth, Credentials } from '../server/localAuth.js';

test('signup, login, wrong password and duplicate account', async () => {
  const auth = createLocalAuth({ secret: 'test-secret' });
  const up = await auth.signup({ email: 'a@b.co', password: 'password123' });
  assert.ok(up.token);
  assert.ok((await auth.login({ email: 'a@b.co', password: 'password123' })).token);
  assert.ok((await auth.login({ email: 'a@b.co', password: 'nope-nope' })).error);
  assert.ok((await auth.login({ email: 'x@b.co', password: 'password123' })).error);
  assert.ok((await auth.signup({ email: 'a@b.co', password: 'password123' })).token, 'existing account + right password signs in');
  assert.ok((await auth.signup({ email: 'a@b.co', password: 'different99' })).error, 'existing account + wrong password is refused');
});

test('credentials are validated and normalised', () => {
  assert.equal(Credentials.safeParse({ email: 'bad', password: 'password123' }).success, false);
  assert.equal(Credentials.safeParse({ email: 'a@b.co', password: 'short' }).success, false);
  assert.equal(Credentials.parse({ email: ' A@B.co ', password: 'password123' }).email, 'a@b.co');
});
