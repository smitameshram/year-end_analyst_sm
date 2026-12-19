import { parseFile, parseText, assignIds } from '/shared/parsers.js';
import { publicOnly, findLeaks, splitPrivate } from '/shared/privacy.js';
import { computeStats } from '/shared/stats.js';
import { DEMO_JOURNAL, DEMO_EXPENSES, DEMO_CALENDAR } from '/demo-data.js';

// ---------- tiny DOM helpers (no innerHTML with user data → no XSS) ----------
const $ = (id) => document.getElementById(id);
function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c != null && c !== false) el.append(c instanceof Node ? c : String(c));
  return el;
}
const announce = (msg) => { $('status').textContent = msg; };
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const PAGE = 100;

// ---------- state (persisted per user in this browser only) ----------
let provider, user;
let state = blankState();
let shown = PAGE;

function blankState() {
  return { items: [], analysis: null, chat: [], plan: null, story: null, excluded: {} };
}
const storeKey = () => `yir:${user.uid}`;
function save() {
  try { localStorage.setItem(storeKey(), JSON.stringify(state)); }
  catch { announce('Could not save locally (storage full?). Your work stays until you reload.'); }
}
function load() {
  try { state = { ...blankState(), ...JSON.parse(localStorage.getItem(storeKey()) || '{}') }; }
  catch { state = blankState(); }
}

// ---------- API ----------
async function api(path, body) {
  const token = await user.getIdToken();
  const res = await fetch(`/api/${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) provider.signOut();
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

/** Only non-private items ever leave the browser. */
const aiItems = () => publicOnly(state.items).map(({ id, date, source, kind, text }) => ({ id, date, source, kind, text }));
const privateIds = () => new Set(state.items.filter((i) => i.private).map((i) => i.id));
const label = () => $('label').value.trim() || 'my year';

async function busy(button, text, fn) {
  const original = button.textContent;
  button.disabled = true;
  button.setAttribute('aria-busy', 'true');
  button.textContent = text;
  announce(text);
  try { await fn(); }
  catch (err) { toastError(err.message); }
  finally {
    button.disabled = false;
    button.removeAttribute('aria-busy');
    button.textContent = original;
  }
}
function toastError(msg) {
  announce(`Error: ${msg}`);
  const t = h('div', { class: 'toast', role: 'alert' }, msg);
  document.body.append(t);
  setTimeout(() => t.remove(), 6000);
}

// ---------- auth ----------
// Two providers behind one interface: Firebase (if configured) or the built-in login.
// Both expose user = { uid, email, getIdToken() } and call setUser on change.
const SESSION_KEY = 'yir:session';

function setUser(u) {
  user = u;
  $('auth-view').hidden = !!u;
  $('app-view').hidden = !u;
  if (u) {
    $('user-email').textContent = u.email || '';
    load();
    renderAll();
  }
}

function localUser(token, email) {
  // JWT payload is base64url JSON; we only read it client-side for the uid (server verifies the signature).
  const payload = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
  if (payload.exp * 1000 < Date.now()) return null;
  return { uid: payload.sub, email, getIdToken: async () => token };
}

async function localProvider() {
  $('google-btn').hidden = true;
  document.querySelector('.divider').hidden = true;
  $('password').minLength = 8;
  try {
    const saved = JSON.parse(localStorage.getItem(SESSION_KEY) || 'null');
    setUser(saved && localUser(saved.token, saved.email));
  } catch { setUser(null); }
  return {
    async signIn(mode, email, password) {
      const res = await fetch(`/api/auth/${mode === 'signup' ? 'signup' : 'login'}`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Sign-in failed. Please try again.');
      try { localStorage.setItem(SESSION_KEY, JSON.stringify({ token: data.token, email: data.email })); } catch { /* private mode */ }
      setUser(localUser(data.token, data.email));
    },
    google() { throw new Error('Google sign-in needs Firebase to be configured.'); },
    signOut() { try { localStorage.removeItem(SESSION_KEY); } catch { /* ignore */ } setUser(null); },
  };
}

async function firebaseProvider(config) {
  const [{ initializeApp }, fa] = await Promise.all([
    import('https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js'),
    import('https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js'),
  ]);
  const auth = fa.getAuth(initializeApp(config));
  fa.onAuthStateChanged(auth, setUser);
  const wrap = (fn) => fn().catch((err) => { throw new Error(friendlyAuthError(err.code)); });
  return {
    signIn: (mode, email, password) => wrap(() => (mode === 'signup'
      ? fa.createUserWithEmailAndPassword(auth, email, password)
      : fa.signInWithEmailAndPassword(auth, email, password))),
    google: () => wrap(() => fa.signInWithPopup(auth, new fa.GoogleAuthProvider())),
    signOut: () => fa.signOut(auth),
  };
}

async function initAuth() {
  const config = await fetch('/api/config').then((r) => r.json());
  provider = config.mode === 'firebase' ? await firebaseProvider(config.firebase) : await localProvider();
  let mode = 'signin';
  $('auth-form').addEventListener('click', (e) => { if (e.target.dataset.mode) mode = e.target.dataset.mode; });
  $('auth-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('auth-error').textContent = '';
    const email = $('email').value.trim();
    const password = $('password').value;
    if (!email || password.length < $('password').minLength) {
      $('auth-error').textContent = `Enter an email and a password of at least ${$('password').minLength} characters.`;
      return;
    }
    try { await provider.signIn(mode, email, password); }
    catch (err) { $('auth-error').textContent = err.message; }
  });
  $('google-btn').addEventListener('click', async () => {
    try { await provider.google(); } catch (err) { $('auth-error').textContent = err.message; }
  });
  $('signout').addEventListener('click', () => provider.signOut());
}

function friendlyAuthError(code = '') {
  if (code.includes('invalid-credential') || code.includes('wrong-password') || code.includes('user-not-found')) return 'Email or password is incorrect.';
  if (code.includes('email-already-in-use')) return 'An account already exists for this email. Sign in instead.';
  if (code.includes('weak-password')) return 'Password must be at least 6 characters.';
  if (code.includes('popup')) return 'The sign-in popup was closed or blocked.';
  if (code.includes('unauthorized-domain')) return 'This domain is not authorised in Firebase Auth settings.';
  return 'Sign-in failed. Please try again.';
}

// ---------- data ingestion ----------
function addItems(newItems) {
  const merged = [...state.items.map(({ id, ...rest }) => rest), ...newItems];
  state.items = assignIds(merged);
  // Ids change when data changes, so earlier AI results no longer line up.
  state.analysis = null; state.plan = null; state.story = null; state.chat = []; state.excluded = {};
  save();
  renderAll();
  announce(`${newItems.length} evidence items added.`);
}

async function handleFiles(fileList) {
  const allPrivate = $('all-private').checked;
  const added = [];
  for (const file of fileList) {
    if (file.size > MAX_FILE_BYTES) { toastError(`${file.name} is larger than 2 MB.`); continue; }
    try { added.push(...parseFile(file.name, await file.text(), { allPrivate })); }
    catch (err) { toastError(`${file.name}: ${err.message}`); }
  }
  if (added.length) addItems(added);
}

function bindData() {
  $('files').addEventListener('change', (e) => { handleFiles(e.target.files); e.target.value = ''; });
  const drop = document.querySelector('.drop');
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); handleFiles(e.dataTransfer.files); });
  $('add-paste').addEventListener('click', () => {
    const text = $('paste').value.trim();
    if (!text) return;
    addItems(parseText(text, 'pasted notes', $('all-private').checked));
    $('paste').value = '';
  });
  $('demo').addEventListener('click', () => {
    state = blankState();
    addItems([
      ...parseFile('journal-2026.md', DEMO_JOURNAL),
      ...parseFile('expenses-2026.csv', DEMO_EXPENSES),
      ...parseFile('calendar-2026.ics', DEMO_CALENDAR),
    ]);
  });
  $('clear').addEventListener('click', () => {
    if (!confirm('Remove all evidence and results from this browser?')) return;
    state = blankState(); save(); renderAll(); announce('All data cleared.');
  });
  $('filter').addEventListener('input', () => { shown = PAGE; renderEvidence(); });
  $('more').addEventListener('click', () => { shown += PAGE; renderEvidence(); });
}

function togglePrivate(id) {
  const item = state.items.find((i) => i.id === id);
  item.private = !item.private;
  save();
  renderEvidence(); renderCounts(); renderChart();
  if (state.analysis) renderInsights(); // cards citing now-private items get flagged
  announce(`${id} is now ${item.private ? 'private' : 'shared with the AI'}.`);
}

// ---------- rendering: data ----------
function renderCounts() {
  const priv = state.items.filter((i) => i.private).length;
  $('data-counts').textContent = state.items.length
    ? `${state.items.length} items · ${priv} private (never sent) · ${state.items.length - priv} analysable`
    : 'No data yet. Try the demo year.';
  $('evidence-count').textContent = state.items.length ? `(${state.items.length})` : '';
}

function renderChart() {
  const { months } = computeStats(publicOnly(state.items));
  const box = $('chart');
  box.replaceChildren();
  if (!months.length) { box.append(h('p', { class: 'muted' }, 'Add dated items to see your year.')); return; }
  const max = Math.max(1, ...months.map((m) => Math.abs(m.balance)));
  const bars = h('div', { class: 'bars', 'aria-hidden': 'true' });
  for (const m of months) {
    const pct = Math.round((Math.abs(m.balance) / max) * 100);
    const name = new Date(`${m.month}-01T00:00:00Z`).toLocaleString('en', { month: 'short', timeZone: 'UTC' });
    const bar = h('div', { class: `bar ${m.balance < 0 ? 'neg' : 'pos'}` });
    bar.style.setProperty('--h', `${Math.max(pct, 4)}%`); // CSSOM is allowed by our strict CSP
    bars.append(h('div', { class: 'bar-col', title: `${m.month}: energy ${m.energy}, drain ${m.drain}` },
      h('div', { class: 'bar-area' }, bar),
      h('span', { class: 'bar-label' }, name)));
  }
  // Accessible table alternative for screen readers.
  const table = h('table', { class: 'sr-only' },
    h('caption', {}, 'Monthly energy versus drain'),
    h('tr', {}, h('th', {}, 'Month'), h('th', {}, 'Energy words'), h('th', {}, 'Drain words'), h('th', {}, 'Items')),
    months.map((m) => h('tr', {}, h('td', {}, m.month), h('td', {}, m.energy), h('td', {}, m.drain), h('td', {}, m.items))));
  box.append(bars, h('p', { class: 'legend small' }, h('span', { class: 'key pos' }), 'more energising ', h('span', { class: 'key neg' }), 'more draining'), table);
}

function renderEvidence() {
  const q = $('filter').value.toLowerCase();
  const list = $('evidence-list');
  const matches = state.items.filter((i) => !q || `${i.id} ${i.date} ${i.source} ${i.text}`.toLowerCase().includes(q));
  list.replaceChildren(...matches.slice(0, shown).map((i) =>
    h('li', { class: `ev ${i.private ? 'is-private' : ''}`, id: `ev-${i.id}` },
      h('div', { class: 'ev-head' },
        h('span', { class: 'ev-id' }, i.id),
        h('span', {}, i.date || 'undated'),
        h('span', { class: 'muted' }, i.source),
        h('button', {
          type: 'button', class: 'lock', 'aria-pressed': String(!!i.private),
          'aria-label': `${i.private ? 'Unlock' : 'Mark private'} ${i.id}`,
          onclick: () => togglePrivate(i.id),
        }, i.private ? '🔒 Private' : '🔓 Shared')),
      h('p', { class: 'ev-text' }, i.text))));
  $('more').hidden = matches.length <= shown;
}

// ---------- evidence chips & dialog ----------
function evidenceChip(e) {
  const isPriv = privateIds().has(e.id);
  return h('button', {
    type: 'button', class: `chip ${isPriv ? 'warn' : ''}`,
    title: `"${e.quote}"`, onclick: () => openEvidence(e),
  }, `${e.id}${isPriv ? ' 🔒' : ''}`);
}
function openEvidence(e) {
  const item = state.items.find((i) => i.id === e.id);
  $('dlg-title').textContent = `Evidence ${e.id}`;
  $('dlg-meta').textContent = item ? `${item.date || 'undated'} · ${item.source}` : 'Not found';
  const box = $('dlg-text');
  box.replaceChildren();
  if (item) {
    const idx = item.text.toLowerCase().indexOf(String(e.quote).toLowerCase());
    if (idx >= 0) box.append(item.text.slice(0, idx), h('mark', {}, item.text.slice(idx, idx + e.quote.length)), item.text.slice(idx + e.quote.length));
    else box.append(item.text, h('p', { class: 'muted small' }, `Quoted: “${e.quote}”`));
  }
  $('evidence-dialog').showModal();
}

// ---------- insights ----------
const SECTIONS = [['patterns', 'Patterns'], ['turningPoints', 'Turning points'], ['blindSpots', 'Blind spots']];
const allInsights = () => (state.analysis ? SECTIONS.flatMap(([k]) => state.analysis[k]) : []);
const citesPrivate = (ins) => ins.evidence.some((e) => privateIds().has(e.id));

function insightCard(ins, key) {
  const challengeForm = h('form', { class: 'challenge', hidden: true },
    h('label', { for: `ch-${ins.id}` }, 'What does this get wrong, or what context is missing?'),
    h('textarea', { id: `ch-${ins.id}`, rows: 2, maxlength: 1000, required: true }),
    h('div', { class: 'row' }, h('button', { type: 'submit', class: 'primary' }, 'Send challenge')));
  challengeForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const feedback = challengeForm.querySelector('textarea').value.trim();
    if (feedback.length < 3) return;
    busy(challengeForm.querySelector('button'), 'Re-checking evidence…', async () => {
      const { id, title, detail, confidence, evidence } = ins;
      const r = await api('challenge', { items: aiItems(), insight: { id, title, detail, confidence, evidence }, feedback });
      const list = state.analysis[key];
      const idx = list.findIndex((x) => x.id === ins.id);
      if (r.decision === 'withdrawn' || !r.insight) list.splice(idx, 1);
      else list[idx] = { ...r.insight, note: r.response };
      (state.analysis.challengeLog ||= []).push({ id: ins.id, feedback, decision: r.decision, response: r.response });
      state.plan = null;
      save(); renderInsights();
      announce(`Insight ${r.decision}. ${r.response}`);
    });
  });
  const inStory = !state.excluded[ins.id];
  const privWarn = citesPrivate(ins);
  return h('article', { class: 'insight', 'aria-labelledby': `t-${ins.id}` },
    h('div', { class: 'insight-head' },
      h('h4', { id: `t-${ins.id}` }, ins.title),
      h('span', { class: `badge ${ins.confidence}` }, `${ins.confidence} confidence`),
      ins.revised ? h('span', { class: 'badge revised' }, 'revised') : null),
    h('p', {}, ins.detail),
    ins.thinEvidence ? h('p', { class: 'thin' }, '⚠ Thin evidence: treat this as a hunch, not a conclusion.') : null,
    privWarn ? h('p', { class: 'thin' }, '🔒 Cites an item you have since marked private. It is excluded from the story.') : null,
    ins.note ? h('p', { class: 'note' }, `Analyst: ${ins.note}`) : null,
    h('div', { class: 'chips' }, h('span', { class: 'muted small' }, 'Evidence:'), ins.evidence.map(evidenceChip)),
    h('div', { class: 'row actions' },
      h('button', { type: 'button', class: 'ghost', 'aria-expanded': 'false', onclick: (e) => {
        challengeForm.hidden = !challengeForm.hidden;
        e.target.setAttribute('aria-expanded', String(!challengeForm.hidden));
        if (!challengeForm.hidden) challengeForm.querySelector('textarea').focus();
      } }, 'Challenge this'),
      h('label', { class: 'check' },
        h('input', { type: 'checkbox', checked: inStory && !privWarn, disabled: privWarn, onchange: (e) => {
          state.excluded[ins.id] = !e.target.checked; save();
        } }), 'Include in story')),
    challengeForm);
}

function renderInsights() {
  const box = $('insights');
  box.replaceChildren();
  const a = state.analysis;
  if (!a) { box.append(h('p', { class: 'card muted' }, state.items.length ? 'Run the analysis to see insights.' : 'Add data first (or load the demo year).')); return; }
  box.append(h('div', { class: 'card' }, h('h3', {}, 'Overview'), h('p', {}, a.summary),
    h('p', { class: 'muted small' }, `Analysed ${a.analysedItems} non-private items${a.sampled ? ' (representative sample sent to AI)' : ''}.`)));
  for (const [key, title] of SECTIONS) {
    box.append(h('div', { class: 'card' }, h('h3', {}, title),
      a[key].length ? a[key].map((ins) => insightCard(ins, key)) : h('p', { class: 'muted' }, 'Nothing well-supported here.')));
  }
  const honesty = h('div', { class: 'card' }, h('h3', {}, 'Honesty report'));
  honesty.append(a.dataGaps.length ? h('ul', {}, a.dataGaps.map((g) => h('li', {}, g))) : h('p', { class: 'muted' }, 'No data gaps reported.'));
  if (a.removedUnverified.length) {
    honesty.append(h('p', { class: 'thin' }, `Removed ${a.removedUnverified.length} claim(s) the AI could not back with a real quote from your data: `,
      a.removedUnverified.join('; ')));
  } else honesty.append(h('p', { class: 'muted small' }, '✓ Every claim above was verified against a quote from your evidence.'));
  box.append(honesty);
}

function bindInsights() {
  $('analyze').addEventListener('click', (e) => {
    if (aiItems().length < 3) { toastError('Add at least 3 non-private items first.'); return; }
    busy(e.target, 'Analysing…', async () => {
      state.analysis = await api('analyze', { items: aiItems(), label: label() });
      state.plan = null; state.story = null; state.excluded = {};
      save(); renderInsights();
      announce('Analysis ready.');
    });
  });
}

// ---------- ask ----------
const SUGGESTIONS = ['Which months drained me most, and why?', 'What gave me the most energy?', 'Where did my money go when I was stressed?', 'What habit actually stuck?'];

function renderChat() {
  $('suggestions').replaceChildren(...SUGGESTIONS.map((s) =>
    h('button', { type: 'button', class: 'chip', onclick: () => { $('question').value = s; $('ask-form').requestSubmit(); } }, s)));
  $('chat').replaceChildren(...state.chat.map((m) => m.role === 'user'
    ? h('div', { class: 'msg user' }, m.text)
    : h('div', { class: 'msg bot' },
      h('p', {}, m.text),
      m.insufficientEvidence ? h('p', { class: 'thin' }, '⚠ Not enough evidence to answer confidently.') : null,
      !m.verified ? h('p', { class: 'thin' }, '⚠ No citation could be verified against your data. Treat with caution.') : null,
      m.evidence?.length ? h('div', { class: 'chips' }, h('span', { class: `badge ${m.confidence}` }, `${m.confidence} confidence`), m.evidence.map(evidenceChip)) : null)));
  $('chat').scrollTop = $('chat').scrollHeight;
}

function bindAsk() {
  $('ask-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const question = $('question').value.trim();
    if (question.length < 3) return;
    if (!aiItems().length) { toastError('Add some non-private data first.'); return; }
    const history = state.chat.slice(-6).map((m) => ({ role: m.role, text: m.text.slice(0, 3000) }));
    state.chat.push({ role: 'user', text: question });
    renderChat();
    $('question').value = '';
    busy(e.submitter || e.target.querySelector('button'), 'Thinking…', async () => {
      try {
        const r = await api('ask', { items: aiItems(), question, history });
        state.chat.push({ role: 'assistant', text: r.answer, evidence: r.evidence, confidence: r.confidence, insufficientEvidence: r.insufficientEvidence, verified: r.verified });
      } catch (err) {
        state.chat.pop();
        throw err;
      } finally { save(); renderChat(); }
    });
  });
}

// ---------- plan ----------
const insightPayload = (list) => list.map(({ id, title, detail, confidence, evidence }) => ({ id, title, detail, confidence, evidence }));

function renderPlan() {
  const box = $('plan');
  box.replaceChildren();
  const p = state.plan;
  if (!p) { box.append(h('p', { class: 'card muted' }, state.analysis ? 'Build a plan from your verified insights.' : 'Run the analysis first.')); return; }
  const byId = Object.fromEntries(allInsights().map((i) => [i.id, i]));
  box.append(h('div', { class: 'card northstar' }, h('p', { class: 'eyebrow' }, 'North star'), h('h3', {}, p.northStar)));
  const grid = h('div', { class: 'quarters' });
  for (const q of p.quarters) {
    grid.append(h('div', { class: 'card' }, h('h3', {}, `${q.quarter} · ${q.focus}`),
      q.goals.map((g) => h('div', { class: 'goal' },
        h('h4', {}, g.goal),
        h('p', {}, g.why),
        h('p', { class: 'small' }, h('strong', {}, 'First step: '), g.firstStep),
        h('p', { class: 'small' }, h('strong', {}, 'Measure: '), g.measure),
        g.basedOn.length ? h('p', { class: 'small muted' }, 'Based on: ', g.basedOn.map((id) => byId[id]?.title || id).join(' · ')) : null))));
  }
  box.append(grid);
  box.append(h('div', { class: 'grid2' },
    h('div', { class: 'card' }, h('h3', {}, 'Stop doing'), h('ul', {}, p.stopDoing.map((s) => h('li', {}, s)))),
    h('div', { class: 'card' }, h('h3', {}, 'Risks to watch'), h('ul', {}, p.risks.map((s) => h('li', {}, s))))));
}

function bindPlan() {
  $('make-plan').addEventListener('click', (e) => {
    const insights = allInsights().filter((i) => !citesPrivate(i));
    if (!insights.length) { toastError('Run the analysis first.'); return; }
    busy(e.target, 'Planning…', async () => {
      state.plan = await api('plan', { insights: insightPayload(insights), label: label() });
      save(); renderPlan(); announce('Plan ready.');
    });
  });
}

// ---------- story ----------
function storyMarkdown(s) {
  return `# ${s.title}\n\n${s.story}\n\n## Highlights\n${s.highlights.map((x) => `- ${x}`).join('\n')}\n`;
}

function renderStory() {
  const box = $('story');
  box.replaceChildren();
  const s = state.story;
  if (!s) { box.append(h('p', { class: 'card muted' }, 'Write a story from the insights you chose to share.')); return; }
  const privateTexts = state.items.filter((i) => i.private).map((i) => i.text)
    .concat(state.items.map((i) => splitPrivate(i.text).privateText).filter(Boolean));
  const leaks = findLeaks(`${s.title} ${s.story} ${s.highlights.join(' ')}`, privateTexts);
  const md = storyMarkdown(s);
  box.append(h('article', { class: 'card story' },
    h('h3', {}, s.title),
    s.story.split(/\n\s*\n/).map((p) => h('p', {}, p.replace(/[*_#]/g, ''))),
    h('h4', {}, 'Highlights'),
    h('ul', {}, s.highlights.map((x) => h('li', {}, x))),
    leaks.length
      ? h('p', { class: 'thin' }, `⚠ Leak guard found ${leaks.length} phrase(s) matching private content. Sharing is disabled; regenerate or edit your private marks.`)
      : h('p', { class: 'ok' }, '✓ Leak guard: no private content detected.'),
    h('div', { class: 'row' },
      h('button', { type: 'button', class: 'primary', disabled: leaks.length > 0, onclick: async () => {
        try { await navigator.clipboard.writeText(md); announce('Story copied.'); }
        catch { toastError('Clipboard not available.'); }
      } }, 'Copy story'),
      h('button', { type: 'button', disabled: leaks.length > 0, onclick: () => {
        const a = h('a', { href: URL.createObjectURL(new Blob([md], { type: 'text/markdown' })), download: 'year-in-review.md' });
        a.click(); URL.revokeObjectURL(a.href);
      } }, 'Download .md'),
      navigator.share ? h('button', { type: 'button', disabled: leaks.length > 0, onclick: () => navigator.share({ title: s.title, text: md }).catch(() => {}) }, 'Share…') : null)));
}

function bindStory() {
  $('make-story').addEventListener('click', (e) => {
    const insights = allInsights().filter((i) => !state.excluded[i.id] && !citesPrivate(i));
    if (!insights.length) { toastError('Select at least one insight to include (Insights tab).'); return; }
    busy(e.target, 'Writing…', async () => {
      state.story = await api('story', {
        insights: insightPayload(insights), label: label(), tone: $('tone').value,
        plan: state.plan?.northStar ? { northStar: state.plan.northStar } : undefined,
      });
      save(); renderStory(); announce('Story ready.');
    });
  });
}

// ---------- tabs (WAI-ARIA keyboard pattern) ----------
function bindTabs() {
  const tabs = [...document.querySelectorAll('[role=tab]')];
  const select = (tab) => {
    for (const t of tabs) {
      const on = t === tab;
      t.setAttribute('aria-selected', String(on));
      t.tabIndex = on ? 0 : -1;
      $(t.getAttribute('aria-controls')).hidden = !on;
    }
    tab.focus();
  };
  tabs.forEach((t, i) => {
    t.addEventListener('click', () => select(t));
    t.addEventListener('keydown', (e) => {
      const dir = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
      if (dir) select(tabs[(i + dir + tabs.length) % tabs.length]);
      if (e.key === 'Home') select(tabs[0]);
      if (e.key === 'End') select(tabs[tabs.length - 1]);
    });
  });
}

function renderAll() {
  shown = PAGE;
  renderCounts(); renderChart(); renderEvidence(); renderInsights(); renderChat(); renderPlan(); renderStory();
}

bindTabs(); bindData(); bindInsights(); bindAsk(); bindPlan(); bindStory();
initAuth().catch(() => toastError('Could not load sign-in configuration.'));
