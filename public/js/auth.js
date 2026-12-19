// Two sign-in providers behind one interface: Firebase (if the server is
// configured for it) or the built-in email/password login.

import { $ } from './dom.js';
import { configureApi } from './api.js';

const SESSION_KEY = 'yir:session';

function friendlyAuthError(code = '') {
  if (/invalid-credential|wrong-password|user-not-found/.test(code)) return 'Email or password is incorrect.';
  if (code.includes('email-already-in-use')) return 'An account already exists for this email. Sign in instead.';
  if (code.includes('weak-password')) return 'Password must be at least 6 characters.';
  if (code.includes('popup')) return 'The sign-in popup was closed or blocked.';
  if (code.includes('unauthorized-domain')) return 'This domain is not authorised in Firebase Auth settings.';
  return 'Sign-in failed. Please try again.';
}

/** Decode our JWT payload client-side for uid/expiry only; the server verifies the signature. */
function localUser(token, email) {
  const payload = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
  if (payload.exp * 1000 < Date.now()) return null;
  return { uid: payload.sub, email, getIdToken: async () => token };
}

function localProvider(onUser) {
  $('google-btn').hidden = true;
  document.querySelector('.divider').hidden = true;
  $('password').minLength = 8;
  const provider = {
    async signIn(mode, email, password) {
      const res = await fetch(`/api/auth/${mode === 'signup' ? 'signup' : 'login'}`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Sign-in failed. Please try again.');
      try { localStorage.setItem(SESSION_KEY, JSON.stringify({ token: data.token, email: data.email })); } catch { /* private mode */ }
      onUser(localUser(data.token, data.email));
    },
    google() { throw new Error('Google sign-in needs Firebase to be configured.'); },
    signOut() {
      try { localStorage.removeItem(SESSION_KEY); } catch { /* ignore */ }
      onUser(null);
    },
  };
  try {
    const saved = JSON.parse(localStorage.getItem(SESSION_KEY) || 'null');
    onUser(saved && localUser(saved.token, saved.email));
  } catch { onUser(null); }
  return provider;
}

async function firebaseProvider(config, onUser) {
  const [{ initializeApp }, fa] = await Promise.all([
    import('https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js'),
    import('https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js'),
  ]);
  const auth = fa.getAuth(initializeApp(config));
  fa.onAuthStateChanged(auth, onUser);
  const wrap = (fn) => fn().catch((err) => { throw new Error(friendlyAuthError(err.code)); });
  return {
    signIn: (mode, email, password) => wrap(() => (mode === 'signup'
      ? fa.createUserWithEmailAndPassword(auth, email, password)
      : fa.signInWithEmailAndPassword(auth, email, password))),
    google: () => wrap(() => fa.signInWithPopup(auth, new fa.GoogleAuthProvider())),
    signOut: () => fa.signOut(auth),
  };
}

/**
 * Start sign-in. `onUser(user|null)` is called whenever the session changes.
 * @param {(user: {uid: string, email: string, getIdToken: () => Promise<string>} | null) => void} onUser
 */
export async function initAuth(onUser) {
  const config = await fetch('/api/config').then((r) => r.json());
  let current = null;
  const handle = (u) => { current = u; onUser(u); };
  const provider = config.mode === 'firebase' ? await firebaseProvider(config.firebase, handle) : localProvider(handle);
  configureApi({ getToken: () => current?.getIdToken() ?? '', onUnauthorized: () => provider.signOut() });

  let mode = 'signin';
  $('auth-form').addEventListener('click', (e) => { if (e.target.dataset.mode) mode = e.target.dataset.mode; });
  $('auth-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('auth-error').textContent = '';
    const email = $('email').value.trim();
    const password = $('password').value;
    const min = $('password').minLength;
    if (!email || password.length < min) {
      $('auth-error').textContent = `Enter an email and a password of at least ${min} characters.`;
      return;
    }
    try { await provider.signIn(mode, email, password); } catch (err) { $('auth-error').textContent = err.message; }
  });
  $('google-btn').addEventListener('click', async () => {
    try { await provider.google(); } catch (err) { $('auth-error').textContent = err.message; }
  });
  $('signout').addEventListener('click', () => provider.signOut());
}
