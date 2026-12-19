// Verifies Firebase ID tokens using Google's public keys (no service account needed).

import { createRemoteJWKSet, jwtVerify } from 'jose';

const JWKS = createRemoteJWKSet(
  new URL('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com'),
);

export function requireAuth(projectId) {
  return async (req, res, next) => {
    const match = /^Bearer (.+)$/.exec(req.get('authorization') || '');
    if (!match) return res.status(401).json({ error: 'Sign in required' });
    try {
      const { payload } = await jwtVerify(match[1], JWKS, {
        issuer: `https://securetoken.google.com/${projectId}`,
        audience: projectId,
      });
      if (!payload.sub) throw new Error('missing subject');
      req.user = { uid: payload.sub, email: payload.email };
      next();
    } catch {
      res.status(401).json({ error: 'Session expired, please sign in again' });
    }
  };
}
