import express from 'express';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { fileURLToPath } from 'node:url';
import { requireAuth } from './auth.js';
import { createLocalAuth, Credentials } from './localAuth.js';
import { generateJSON, AIError } from './gemini.js';
import * as service from './service.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const {
  PORT = 8080,
  FIREBASE_API_KEY,
  FIREBASE_AUTH_DOMAIN,
  FIREBASE_PROJECT_ID,
  SESSION_SECRET,
  USER_STORE = `${fileURLToPath(new URL('..', import.meta.url))}data/users.json`,
} = process.env;

// Firebase Auth when configured, otherwise built-in email/password auth.
const AUTH_MODE = FIREBASE_PROJECT_ID && FIREBASE_API_KEY ? 'firebase' : 'local';
const localAuth = AUTH_MODE === 'local' ? createLocalAuth({ secret: SESSION_SECRET, storeFile: USER_STORE }) : null;
console.log(`Auth mode: ${AUTH_MODE}`);

// ---------- validation schemas ----------
const Item = z.object({
  id: z.string().regex(/^E\d{1,6}$/),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  source: z.string().max(200),
  kind: z.string().max(20),
  text: z.string().max(2000),
  private: z.boolean().optional(),
  meta: z.record(z.string(), z.any()).optional(),
});
const Items = z.array(Item).max(5000);
const Evidence = z.array(z.object({ id: z.string().max(10), quote: z.string().max(400) })).max(30);
const Line = z.string().max(400).optional();
const Insight = z.object({
  id: z.string().regex(/^[A-Z]\d{1,3}$/),
  title: z.string().max(300),
  detail: z.string().max(2000),
  happened: Line, why: Line, action: Line, track: Line,
  confidence: z.enum(['low', 'medium', 'high']),
  evidence: Evidence,
});
const Label = z.string().max(80).optional();

const schemas = {
  focus: z.object({
    items: Items,
    area: z.enum(['Work', 'Health', 'Relationships', 'Money', 'Rest', 'Growth']),
    label: Label,
  }),
  extract: z.object({
    name: z.string().max(200),
    mimeType: z.enum(['image/png', 'image/jpeg', 'image/webp', 'image/heic', 'image/heif']),
    data: z.string().max(7_000_000).regex(/^[A-Za-z0-9+/=]+$/, 'Image must be base64'),
  }),
  analyze: z.object({ items: Items, label: Label }),
  ask: z.object({
    items: Items,
    question: z.string().min(3).max(500),
    history: z.array(z.object({ role: z.enum(['user', 'assistant']), text: z.string().max(3000) })).max(20).optional(),
  }),
  challenge: z.object({ items: Items, insight: Insight, feedback: z.string().min(3).max(1000) }),
  plan: z.object({ insights: z.array(Insight).min(1).max(40), label: Label }),
  story: z.object({
    insights: z.array(Insight).min(1).max(40),
    plan: z.object({ northStar: z.string().max(300) }).partial().optional(),
    label: Label,
    tone: z.enum(['warm and honest', 'playful', 'professional']).optional(),
  }),
};

// ---------- app ----------
const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1); // Cloud Run sits behind one proxy
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", 'https://www.gstatic.com', 'https://apis.google.com'],
      connectSrc: ["'self'", 'https://identitytoolkit.googleapis.com', 'https://securetoken.googleapis.com', 'https://www.googleapis.com', 'https://apis.google.com'],
      frameSrc: ["'self'", 'https://*.firebaseapp.com', 'https://accounts.google.com', 'https://apis.google.com'],
      imgSrc: ["'self'", 'data:', 'https://*.googleusercontent.com'],
      styleSrc: ["'self'"],
      upgradeInsecureRequests: null, // Cloud Run is HTTPS already; keeps local http dev working
    },
  },
  crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' }, // needed for Google sign-in popup
}));
app.use('/api/extract', express.json({ limit: '7mb' })); // images (≈5 MB) only on this route
app.use(express.json({ limit: '3mb' }));
app.use(express.static(`${root}/public`, { maxAge: 0 }) /* ETag revalidation: cheap 304s, never stale */);
app.use('/shared', express.static(`${root}/shared`, { maxAge: 0 }));
// PDF reader runs in the browser, served from our own origin (keeps the strict CSP).
app.use('/vendor/pdfjs', express.static(`${root}/node_modules/pdfjs-dist/build`, { maxAge: '7d', immutable: true }));

app.get('/healthz', (_req, res) => res.send('ok'));
app.get('/api/config', (_req, res) => {
  res.json(AUTH_MODE === 'firebase'
    ? { mode: 'firebase', firebase: { apiKey: FIREBASE_API_KEY, authDomain: FIREBASE_AUTH_DOMAIN, projectId: FIREBASE_PROJECT_ID } }
    : { mode: 'local' });
});

if (localAuth) {
  const authLimiter = rateLimit({ windowMs: 15 * 60_000, limit: 20, standardHeaders: 'draft-7', legacyHeaders: false, message: { error: 'Too many attempts, try again later.' } });
  for (const action of ['signup', 'login']) {
    app.post(`/api/auth/${action}`, authLimiter, async (req, res) => {
      const parsed = Credentials.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid email or password' });
      const result = await localAuth[action](parsed.data);
      res.status(result.error ? (action === 'login' ? 401 : 409) : 200).json(result);
    });
  }
}

const aiLimiter = rateLimit({
  windowMs: 60_000,
  limit: 20,
  keyGenerator: (req) => req.user.uid,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many requests, please wait a minute.' },
});

const api = express.Router();
api.use(localAuth ? localAuth.middleware() : requireAuth(FIREBASE_PROJECT_ID), aiLimiter);

for (const [name, schema] of Object.entries(schemas)) {
  api.post(`/${name}`, async (req, res) => {
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid request', details: parsed.error.issues.slice(0, 3).map((i) => i.message) });
    try {
      const result = await service[name](parsed.data, generateJSON);
      res.status(result?.error ? 422 : 200).json(result);
    } catch (err) {
      console.error(`/${name} failed:`, err.message);
      res.status(err instanceof AIError ? 502 : 500).json({ error: err instanceof AIError ? err.message : 'Something went wrong' });
    }
  });
}
app.use('/api', api);

app.use((err, _req, res, _next) => {
  if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Upload too large' });
  console.error(err);
  res.status(500).json({ error: 'Something went wrong' });
});

app.listen(PORT, () => console.log(`Year-in-Review Analyst listening on :${PORT}`));
