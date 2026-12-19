// Two sign-in providers behind one interface: Firebase (if the server is
// configured for it) or the built-in email/password login.

import { $ } from './dom.js';
import { configureApi } from './api.js';

function friendlyAuthError(code = '') {
  if (/invalid-credential|wrong-password|user-not-found/.test(code)) return 'Email or password is incorrect.';
  if (code.includes('email-already-in-use')) return 'An account already exists for this email. Sign in instead.';
  if (code.includes('weak-password')) return 'Password must be at least 6 characters.';
  if (code.includes('popup')) return 'The sign-in popup was closed or blocked.';
  if (code.includes('unauthorized-domain')) return 'This domain is not authorised in Firebase Auth settings.';
  return 'Sign-in failed. Please try again.';
}

/** Built-in login: the session is an httpOnly cookie, so no token is ever stored in page-readable storage. */
async function localProvider(onUser) {
  $('google-btn').hidden = true;
  document.querySelector('.divider').hidden = true;
  $('password').minLength = 8;
  const asUser = ({ uid, email }) => ({ uid, email, getIdToken: async () => '' });
  const provider = {
    async signIn(mode, email, password) {
      const res = await fetch(`/api/auth/${mode === 'signup' ? 'signup' : 'login'}`, {
        method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Sign-in failed. Please try again.');
      onUser(asUser(data));
    },
    google() { throw new Error('Google sign-in needs Firebase to be configured.'); },
    async signOut() {
      await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' }).catch(() => {});
      onUser(null);
    },
  };
  try { localStorage.removeItem('yir:session'); } catch { /* old versions kept a token here; remove it */ }
  // Restore an existing session (cookie) on page load.
  const me = await fetch('/api/auth/me', { credentials: 'same-origin' }).then((r) => r.json()).catch(() => ({ user: null }));
  onUser(me.user ? asUser(me.user) : null);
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
  const provider = config.mode === 'firebase' ? await firebaseProvider(config.firebase, handle) : await localProvider(handle);
  configureApi({ getToken: async () => (current ? current.getIdToken() : ''), onUnauthorized: () => provider.signOut() });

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
