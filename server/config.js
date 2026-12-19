// Reads and validates settings once at startup, so a misconfigured deploy fails fast and clearly.

import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

/**
 * @param {NodeJS.ProcessEnv} env
 * @returns {{ port: number, production: boolean, authMode: 'firebase'|'local', firebase: object, sessionSecret?: string, userStore: string, root: string, warnings: string[] }}
 */
export function loadConfig(env = process.env) {
  const production = env.NODE_ENV === 'production';
  const authMode = env.FIREBASE_PROJECT_ID && env.FIREBASE_API_KEY ? 'firebase' : 'local';
  const warnings = [];
  const errors = [];
  if (!env.GEMINI_API_KEY) (production ? errors : warnings).push('GEMINI_API_KEY is not set: AI features will fail');
  if (authMode === 'local' && (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32)) {
    (production ? errors : warnings).push('SESSION_SECRET should be at least 32 characters (sessions reset on restart without it)');
  }
  if (errors.length) throw new Error(`Invalid configuration:\n- ${errors.join('\n- ')}`);
  return {
    port: Number(env.PORT) || 8080,
    production,
    authMode,
    firebase: { apiKey: env.FIREBASE_API_KEY, authDomain: env.FIREBASE_AUTH_DOMAIN, projectId: env.FIREBASE_PROJECT_ID },
    sessionSecret: env.SESSION_SECRET,
    userStore: env.USER_STORE || `${root}data/users.json`,
    root,
    warnings,
  };
}
