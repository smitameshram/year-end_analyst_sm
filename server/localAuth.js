// Built-in email/password auth, used when Firebase is not configured.
// Passwords: salted scrypt + timing-safe compare. Sessions: HS256 JWT (12h).

import { scrypt as scryptCb, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { SignJWT, jwtVerify } from 'jose';
import { z } from 'zod';

const scrypt = promisify(scryptCb);
const ISSUER = 'year-in-review';

export const Credentials = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(8, 'Password must be at least 8 characters').max(128),
});

export function createLocalAuth({ secret, storeFile } = {}) {
  if (!secret) console.warn('SESSION_SECRET not set: using a random secret, sessions reset on restart');
  const key = new TextEncoder().encode(secret || randomBytes(32).toString('hex'));
  const users = new Map(); // email -> { uid, salt, hash }

  if (storeFile) {
    try {
      for (const [email, u] of Object.entries(JSON.parse(readFileSync(storeFile, 'utf8')))) users.set(email, u);
    } catch { /* first run: no store yet */ }
  }
  const persist = () => {
    if (!storeFile) return;
    try {
      mkdirSync(dirname(storeFile), { recursive: true });
      writeFileSync(storeFile, JSON.stringify(Object.fromEntries(users)), { mode: 0o600 });
    } catch (err) { console.warn('Could not persist users:', err.message); }
  };

  const hash = async (password, salt) => (await scrypt(password, salt, 64)).toString('hex');
  const issue = (uid, email) =>
    new SignJWT({ email }).setProtectedHeader({ alg: 'HS256' }).setSubject(uid).setIssuer(ISSUER)
      .setIssuedAt().setExpirationTime('12h').sign(key);

  return {
    async signup({ email, password }) {
      if (users.has(email)) {
        // Same email + correct password: just sign them in instead of failing.
        const existing = await this.login({ email, password });
        return existing.error ? { error: 'An account already exists for this email and that password does not match. Use Sign in with your original password.' } : existing;
      }
      const salt = randomBytes(16).toString('hex');
      const uid = randomUUID();
      users.set(email, { uid, salt, hash: await hash(password, salt) });
      persist();
      return { token: await issue(uid, email), email };
    },
    async login({ email, password }) {
      const u = users.get(email);
      // Hash even when the user is missing so timing does not reveal which emails exist.
      const candidate = Buffer.from(await hash(password, u?.salt || 'dummy-salt-value'), 'hex');
      const ok = u && timingSafeEqual(candidate, Buffer.from(u.hash, 'hex'));
      if (!ok) return { error: 'Email or password is incorrect.' };
      return { token: await issue(u.uid, email), email };
    },
    middleware() {
      return async (req, res, next) => {
        const match = /^Bearer (.+)$/.exec(req.get('authorization') || '');
        if (!match) return res.status(401).json({ error: 'Sign in required' });
        try {
          const { payload } = await jwtVerify(match[1], key, { issuer: ISSUER, algorithms: ['HS256'] });
          req.user = { uid: payload.sub, email: payload.email };
          next();
        } catch {
          res.status(401).json({ error: 'Session expired, please sign in again' });
        }
      };
    },
  };
}
