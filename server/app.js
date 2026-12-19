// Builds the Express app. Kept separate from server start-up so tests can run
// it on a random port with a fake AI model.

import express from 'express';
import helmet from 'helmet';
import compression from 'compression';
import { rateLimit } from 'express-rate-limit';
import { requireAuth } from './auth.js';
import { createLocalAuth, Credentials, SESSION_COOKIE, SESSION_HOURS } from './localAuth.js';
import { AIError } from './gemini.js';
import { schemas } from './schemas.js';
import * as service from './service.js';

const CSP = {
  defaultSrc: ["'self'"],
  scriptSrc: ["'self'", 'https://www.gstatic.com', 'https://apis.google.com'],
  connectSrc: ["'self'", 'https://identitytoolkit.googleapis.com', 'https://securetoken.googleapis.com', 'https://www.googleapis.com', 'https://apis.google.com'],
  frameSrc: ["'self'", 'https://*.firebaseapp.com', 'https://accounts.google.com', 'https://apis.google.com'],
  imgSrc: ["'self'", 'data:', 'https://*.googleusercontent.com'],
  styleSrc: ["'self'"],
  workerSrc: ["'self'"],
  upgradeInsecureRequests: null, // Cloud Run is HTTPS already; keeps local http dev working
};

/**
 * @param {ReturnType<import('./config.js').loadConfig>} config
 * @param {{ generate: Function, aiPerMinute?: number }} deps  generate = Gemini client (or a fake in tests)
 */
export function createApp(config, { generate, aiPerMinute = 20 }) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1); // Cloud Run sits behind one proxy
  app.use(helmet({ contentSecurityPolicy: { directives: CSP }, crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' } }));
  app.use(compression()); // gzip text responses (HTML, JS, JSON)
  // CSRF defence: state-changing API calls must come from our own origin (plus SameSite=Strict cookies).
  app.use('/api', (req, res, next) => {
    const origin = req.get('origin');
    if (req.method !== 'GET' && origin && new URL(origin).host !== req.get('host')) {
      return res.status(403).json({ error: 'Cross-origin request blocked' });
    }
    next();
  });
  app.use('/api/extract', express.json({ limit: '7mb' })); // images (≈5 MB) only on this route
  app.use(express.json({ limit: '3mb' }));

  // Static files: ETag revalidation (cheap 304s, never stale); the vendored PDF reader is immutable.
  app.use(express.static(`${config.root}public`, { maxAge: 0 }));
  app.use('/shared', express.static(`${config.root}shared`, { maxAge: 0 }));
  app.use('/vendor/pdfjs', express.static(`${config.root}node_modules/pdfjs-dist/build`, { maxAge: '7d', immutable: true }));

  app.get('/healthz', (_req, res) => res.send('ok'));
  app.get('/api/config', (_req, res) => {
    res.json(config.authMode === 'firebase' ? { mode: 'firebase', firebase: config.firebase } : { mode: 'local' });
  });

  // ---- auth ----
  let authenticate;
  if (config.authMode === 'local') {
    const localAuth = createLocalAuth({ secret: config.sessionSecret, storeFile: config.userStore });
    authenticate = localAuth.middleware();
    // Session lives in an httpOnly cookie: page scripts can never read the token.
    const cookie = { httpOnly: true, sameSite: 'strict', secure: config.production, path: '/' };
    const authLimiter = rateLimit({ windowMs: 15 * 60_000, limit: 20, standardHeaders: 'draft-7', legacyHeaders: false, message: { error: 'Too many attempts, try again later.' } });
    for (const action of ['signup', 'login']) {
      app.post(`/api/auth/${action}`, authLimiter, async (req, res) => {
        const parsed = Credentials.safeParse(req.body);
        if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid email or password' });
        const result = await localAuth[action](parsed.data);
        if (result.error) return res.status(action === 'login' ? 401 : 409).json({ error: result.error });
        res.cookie(SESSION_COOKIE, result.token, { ...cookie, maxAge: SESSION_HOURS * 3600_000 });
        res.json({ email: result.email, uid: result.uid });
      });
    }
    app.get('/api/auth/me', async (req, res) => res.set('Cache-Control', 'no-store').json({ user: await localAuth.userFrom(req) }));
    app.post('/api/auth/logout', (_req, res) => res.clearCookie(SESSION_COOKIE, cookie).json({ ok: true }));
  } else {
    authenticate = requireAuth(config.firebase.projectId);
  }

  // ---- AI endpoints: auth → per-user rate limit → validation → service ----
  const aiLimiter = rateLimit({
    windowMs: 60_000, limit: aiPerMinute, keyGenerator: (req) => req.user.uid,
    standardHeaders: 'draft-7', legacyHeaders: false, message: { error: 'Too many requests, please wait a minute.' },
  });
  const api = express.Router();
  api.use(authenticate, aiLimiter);
  for (const [name, schema] of Object.entries(schemas)) {
    api.post(`/${name}`, async (req, res) => {
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'Invalid request', details: parsed.error.issues.slice(0, 3).map((i) => `${i.path.join('.')}: ${i.message}`) });
      }
      try {
        const result = await service[name](parsed.data, generate);
        res.status(result?.error ? 422 : 200).json(result);
      } catch (err) {
        console.error(`/${name} failed:`, err.message);
        res.status(err instanceof AIError ? 502 : 500).json({ error: err instanceof AIError ? err.message : 'Something went wrong' });
      }
    });
  }
  app.use('/api', api);
  app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));

  // Express treats a 4-argument middleware as the error handler.
  app.use((err, _req, res, _next) => {
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Upload too large' });
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Malformed JSON' });
    console.error(err);
    res.status(500).json({ error: 'Something went wrong' });
  });
  return app;
}
