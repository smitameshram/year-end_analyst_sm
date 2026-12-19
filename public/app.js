import { parseFile, parseText, assignIds, parsePageRanges } from '/shared/parsers.js';
import { publicOnly, findLeaks, splitPrivate } from '/shared/privacy.js';
import { computeStats, computeThemes, spendByCategory, yearsIn, compareYears, matchesTheme, THEMES } from '/shared/stats.js';
import { DEMO_JOURNAL, DEMO_EXPENSES, DEMO_CALENDAR, DEMO_JOURNAL_2025 } from '/demo-data.js';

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
  return { items: [], year: 'all', area: 'Health', scopes: {} };
}
/** Results are kept per selected year ("all" = every year together). */
const S = () => (state.scopes[state.year] ||= { analysis: null, plan: null, story: null, excluded: {}, chat: [], focus: {} });
const itemsFor = (year) => (year === 'all' ? state.items : state.items.filter((i) => i.date?.startsWith(year)));
const scopedItems = () => itemsFor(state.year);

/** FNV-1a hash of a year's evidence (ids, dates, text). Lock state is excluded: locking an item flags insights instead of discarding them. */
function fingerprint(year) {
  let h = 0x811c9dc5;
  for (const i of itemsFor(year)) {
    const str = `${i.id}|${i.date}|${i.text}\n`;
    for (let k = 0; k < str.length; k++) { h ^= str.charCodeAt(k); h = Math.imul(h, 0x01000193) >>> 0; }
  }
  return h.toString(36);
}

/** Cache check: keep each year's results unless that year's data changed. */
function invalidateChangedYears() {
  for (const [year, scope] of Object.entries(state.scopes)) {
    if (scope.fingerprint && scope.fingerprint !== fingerprint(year)) delete state.scopes[year];
  }
}
const storeKey = () => `yir:${user.uid}`;
function save() {
  try { localStorage.setItem(storeKey(), JSON.stringify(state)); }
  catch { announce('Could not save locally (storage full?). Your work stays until you reload.'); }
}
function load() {
  try {
    const saved = JSON.parse(localStorage.getItem(storeKey()) || '{}');
    state = { ...blankState(), items: saved.items || [], year: saved.year || 'all', area: saved.area || 'Health', scopes: saved.scopes || {} };
  } catch { state = blankState(); }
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
const aiItems = () => publicOnly(scopedItems()).map(({ id, date, source, kind, text }) => ({ id, date, source, kind, text }));
const privateIds = () => new Set(state.items.filter((i) => i.private).map((i) => i.id));
const label = () => (state.year === 'all' ? 'all my years' : state.year);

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
  invalidateChangedYears();
  const years = yearsIn(state.items);
  if (state.year !== 'all' && !years.includes(state.year)) state.year = years[0] || 'all';
  save();
  renderAll();
  announce(`${newItems.length} evidence items added.`);
}

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const IMAGE_TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', heic: 'image/heic', heif: 'image/heif' };
const imageType = (file) => (file.type.startsWith('image/') ? file.type : IMAGE_TYPES[file.name.toLowerCase().split('.').pop()]);
const toBase64 = (file) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result).split(',')[1]);
  r.onerror = () => reject(new Error('Could not read image'));
  r.readAsDataURL(file);
});

/** Images are transcribed by Gemini into entries. Private images are never sent. */
async function imageToItems(file, allPrivate) {
  const mimeType = imageType(file);
  if (file.size > MAX_IMAGE_BYTES) throw new Error('image is larger than 5 MB');
  if (allPrivate) return [{ date: null, source: file.name, kind: 'image', text: `Image ${file.name} (private, not analysed)`, private: true, meta: {} }];
  const hint = document.querySelector('.drop');
  hint.textContent = `Reading ${file.name}…`;
  try {
    const r = await api('extract', { name: file.name, mimeType, data: await toBase64(file) });
    if (!r.entries.length) throw new Error('no readable text found');
    return r.entries.flatMap((e) => {
      const { publicText, privateText } = splitPrivate(e.text);
      return [
        publicText && { date: e.date, source: file.name, kind: 'image', text: publicText, private: false, meta: {} },
        privateText && { date: e.date, source: file.name, kind: 'image', text: privateText, private: true, meta: {} },
      ].filter(Boolean);
    });
  } finally { hint.textContent = 'Drop files or images here'; }
}

// ---------- PDFs: read locally; private pages never leave the browser ----------
let pdfjs;
async function loadPdfjs() {
  if (!pdfjs) {
    pdfjs = await import('/vendor/pdfjs/pdf.min.mjs');
    pdfjs.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/pdf.worker.min.mjs';
  }
  return pdfjs;
}

/** Ask which pages to keep private. Resolves to a Set of page numbers, or null if cancelled. */
function askPrivatePages(name, pageCount, allPrivate) {
  const dlg = $('pdf-dialog');
  $('pdf-name').textContent = name;
  $('pdf-pages').textContent = pageCount;
  $('pdf-private').value = '';
  $('pdf-all-private').checked = allPrivate;
  $('pdf-error').textContent = '';
  return new Promise((resolve) => {
    const onSubmit = (e) => {
      if (e.submitter?.value !== 'ok') return; // Cancel closes normally
      try {
        const pages = $('pdf-all-private').checked
          ? Array.from({ length: pageCount }, (_, i) => i + 1)
          : parsePageRanges($('pdf-private').value, pageCount);
        cleanup();
        resolve(new Set(pages));
      } catch (err) {
        e.preventDefault(); // keep dialog open on a typo: never guess which pages are private
        $('pdf-error').textContent = err.message;
      }
    };
    const onClose = () => { cleanup(); resolve(null); };
    const cleanup = () => { $('pdf-form').removeEventListener('submit', onSubmit); dlg.removeEventListener('close', onClose); };
    $('pdf-form').addEventListener('submit', onSubmit);
    dlg.addEventListener('close', onClose, { once: true });
    dlg.showModal();
    $('pdf-private').focus();
  });
}

async function pageToPngBase64(page) {
  const viewport = page.getViewport({ scale: 1.5 });
  const canvas = document.createElement('canvas');
  canvas.width = viewport.width;
  canvas.height = viewport.height;
  await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
  return canvas.toDataURL('image/png').split(',')[1];
}

async function pdfToItems(file, allPrivate) {
  const lib = await loadPdfjs();
  const doc = await lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false }).promise;
  const privatePages = await askPrivatePages(file.name, doc.numPages, allPrivate);
  if (!privatePages) return [];
  const hint = document.querySelector('.drop');
  const items = [];
  try {
    for (let n = 1; n <= doc.numPages; n++) {
      hint.textContent = `Reading ${file.name}: page ${n} of ${doc.numPages}…`;
      const page = await doc.getPage(n);
      const isPrivate = privatePages.has(n);
      const source = `${file.name} p.${n}`;
      const text = (await page.getTextContent()).items.map((t) => t.str + (t.hasEOL ? '\n' : ' ')).join('').trim();
      if (text.length >= 20) {
        items.push(...parseText(text, source, isPrivate).map((i) => ({ ...i, kind: 'pdf' })));
      } else if (isPrivate) {
        items.push({ date: null, source, kind: 'pdf', text: `Page ${n} of ${file.name} (private, not analysed)`, private: true, meta: {} });
      } else {
        // Scanned page with no text layer: transcribe it as an image (non-private pages only).
        const r = await api('extract', { name: source, mimeType: 'image/png', data: await pageToPngBase64(page) });
        items.push(...r.entries.map((e) => ({ date: e.date, source, kind: 'pdf', text: e.text, private: false, meta: {} })));
      }
    }
  } finally {
    hint.textContent = 'Drop files, images or PDFs here';
    doc.destroy();
  }
  announce(`${file.name}: ${items.length} entries, ${privatePages.size} private page(s)`);
  return items;
}

async function handleFiles(fileList) {
  const allPrivate = $('all-private').checked;
  const added = [];
  for (const file of fileList) {
    if (file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')) {
      if (file.size > 15 * 1024 * 1024) { toastError(`${file.name} is larger than 15 MB.`); continue; }
      try { added.push(...await pdfToItems(file, allPrivate)); }
      catch (err) { toastError(`${file.name}: ${err.message}`); }
      continue;
    }
    if (imageType(file)) {
      try { added.push(...await imageToItems(file, allPrivate)); }
      catch (err) { toastError(`${file.name}: ${err.message}`); }
      continue;
    }
    if (file.size > MAX_FILE_BYTES) { toastError(`${file.name} is larger than 2 MB.`); continue; }
    try { added.push(...parseFile(file.name, await file.text(), { allPrivate })); }
    catch (err) { toastError(`${file.name}: ${err.message}`); }
  }
  if (added.length) addItems(added);
}

function bindData() {
  $('files').addEventListener('change', (e) => { handleFiles(e.target.files); e.target.value = ''; });
  const zone = $('panel-data');
  const hint = document.querySelector('.drop');
  zone.addEventListener('dragover', (e) => { e.preventDefault(); hint.classList.add('over'); });
  zone.addEventListener('dragleave', () => hint.classList.remove('over'));
  zone.addEventListener('drop', (e) => { e.preventDefault(); hint.classList.remove('over'); handleFiles(e.dataTransfer.files); });
  $('add-paste').addEventListener('click', () => {
    const text = $('paste').value.trim();
    if (!text) return;
    addItems(parseText(text, 'pasted notes', $('all-private').checked));
    $('paste').value = '';
    $('paste').closest('details').open = false;
  });
  $('demo').addEventListener('click', () => {
    state = blankState();
    state.year = '2026';
    addItems([
      ...parseFile('journal-2025.md', DEMO_JOURNAL_2025),
      ...parseFile('journal-2026.md', DEMO_JOURNAL),
      ...parseFile('expenses-2026.csv', DEMO_EXPENSES),
      ...parseFile('calendar-2026.ics', DEMO_CALENDAR),
    ]);
  });
  $('year').addEventListener('change', (e) => { state.year = e.target.value; save(); renderAll(); announce(`Showing ${label()}`); });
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
  renderEvidence(); renderCounts(); renderChart(); renderYearCompare(); renderMoreCharts();
  if (S().analysis) renderInsights(); // cards citing now-private items get flagged
  renderFocus();
  announce(`${id} is now ${item.private ? 'private' : 'shared with the AI'}.`);
}

// ---------- rendering: data ----------
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthName = (ym) => MONTH_NAMES[+ym.slice(5, 7) - 1];
const kpi = (value, labelText, accent = false) => h('div', { class: `kpi ${accent ? 'accent' : ''}` }, h('div', { class: 'v' }, value), h('div', { class: 'l' }, labelText));
const fmt = (n) => (n >= 1e5 ? `${Math.round(n / 1e3)}k` : n.toLocaleString('en-IN'));

function renderCounts() {
  const items = scopedItems();
  const priv = items.filter((i) => i.private).length;
  const { months } = computeStats(publicOnly(items));
  const spend = items.filter((i) => !i.private).reduce((n, i) => n + (i.meta?.amount || 0), 0);
  const hardest = [...months].sort((a, b) => (b.drain - b.energy) - (a.drain - a.energy))[0];
  $('data-counts').textContent = `${items.length} items, ${priv} private`;
  $('evidence-count').textContent = items.length ? `(${items.length})` : '';
  $('kpis').replaceChildren(...[
    kpi(items.length, 'Entries'),
    kpi(`🔒 ${priv}`, 'Private (never sent)'),
    kpi(months.length, 'Months covered'),
    spend ? kpi(fmt(spend), 'Total spend') : null,
    hardest && hardest.drain > hardest.energy ? kpi(monthName(hardest.month), 'Most draining month', true) : null,
  ].filter(Boolean));
}

const tooltip = () => $('tooltip');
function showTip(e, title, rows) {
  const t = tooltip();
  t.replaceChildren(h('b', {}, title), ...rows.map(([k, v]) => h('div', { class: 'row' }, h('span', {}, k), h('span', {}, v))));
  t.hidden = false;
  const r = (e.currentTarget || e.target).getBoundingClientRect();
  t.style.left = `${Math.min(window.innerWidth - 160, r.left + r.width / 2 - 60)}px`;
  t.style.top = `${r.top - t.offsetHeight - 8}px`;
}
const hideTip = () => { tooltip().hidden = true; };

function renderYears() {
  const years = yearsIn(state.items);
  $('year').replaceChildren(h('option', { value: 'all' }, 'All years'), ...years.map((y) => h('option', { value: y }, y)));
  $('year').value = years.includes(state.year) ? state.year : 'all';
  state.year = $('year').value;
}

/** Horizontal bar list: one series, so one color and no legend; values labelled directly. */
function hbars(rows, valueFmt = String) {
  if (!rows.length) return h('div', { class: 'empty small' }, 'No data');
  const max = Math.max(1, ...rows.map((r) => r.value));
  return h('div', { class: 'hbars' }, rows.map((r) => {
    const bar = h('div', { class: 'hbar' });
    bar.style.setProperty('--w', `${Math.max(2, (r.value / max) * 100)}%`);
    return h('div', { class: 'hrow' }, h('span', { class: 'hlabel' }, r.label), h('div', { class: 'htrack' }, bar), h('span', { class: 'hval' }, valueFmt(r.value)));
  }));
}

function renderMoreCharts() {
  const items = publicOnly(scopedItems());
  const themes = computeThemes(items).filter((t) => t.count > 0);
  const spend = spendByCategory(items).slice(0, 6);
  const hours = computeStats(items).months.filter((m) => m.hours > 0);
  const cards = [
    h('div', { class: 'card' }, h('h2', {}, 'Life areas'), h('p', { class: 'muted small' }, 'Entries mentioning each area'),
      hbars(themes.map((t) => ({ label: t.theme, value: t.count })))),
  ];
  if (spend.length) cards.push(h('div', { class: 'card' }, h('h2', {}, 'Spending by category'), h('p', { class: 'muted small' }, 'From your expense data'),
    hbars(spend.map((x) => ({ label: x.category, value: x.amount })), fmt)));
  if (hours.length) cards.push(h('div', { class: 'card' }, h('h2', {}, 'Calendar hours'), h('p', { class: 'muted small' }, 'Logged event time by month'),
    hbars(hours.map((m) => ({ label: monthName(m.month), value: m.hours })), (v) => `${v}h`)));
  $('more-charts').replaceChildren(...(state.items.length ? cards : []));
}

const STATUS = {
  better: { icon: '▲', text: 'Better' },
  worse: { icon: '▼', text: 'Worse' },
  same: { icon: '=', text: 'Same' },
  shift: { icon: '↔', text: 'Shifted' },
};
function fmtMetric(v, kind) {
  if (kind === 'pct') return `${Math.round(v * 100)}%`;
  if (kind === 'ratio') return v.toFixed(2);
  if (kind === 'money') return fmt(Math.round(v));
  return String(Math.round(v));
}

/** Year-over-year: selected year vs the one before it (computed in code, no AI). */
function renderYearCompare() {
  const box = $('yoy');
  box.replaceChildren();
  const years = yearsIn(state.items);
  const cur = state.year === 'all' ? years[0] : state.year;
  const prev = years[years.indexOf(cur) + 1];
  if (!cur || !prev) return;
  const { rows, counts } = compareYears(publicOnly(itemsFor(prev)), publicOnly(itemsFor(cur)));
  if (!rows.length) return;
  const mini = (status, n) => h('div', { class: `ymini ${status}` }, h('span', { class: 'ymini-v' }, `${STATUS[status].icon} ${n}`), h('span', { class: 'ymini-l' }, STATUS[status].text));
  const list = h('div', { class: 'yoy-list', role: 'table', 'aria-label': `Change from ${prev} to ${cur}` },
    h('div', { class: 'yoy-row head', role: 'row' },
      h('span', { role: 'columnheader' }, 'Measure'), h('span', { role: 'columnheader', class: 'num' }, prev),
      h('span', { role: 'columnheader', class: 'center' }, 'Change'), h('span', { role: 'columnheader', class: 'num' }, cur), h('span', { role: 'columnheader' }, '')),
    rows.map((r) => {
      const bar = h('div', { class: `ybar ${r.status} ${r.change < 0 ? 'neg' : 'pos'}` });
      bar.style.setProperty('--w', `${Math.min(Math.abs(r.change), 1) * 50}%`);
      const pct = `${r.change > 0 ? '+' : ''}${Math.round(r.change * 100)}%`;
      return h('div', { class: 'yoy-row', role: 'row' },
        h('span', { role: 'cell' }, r.label),
        h('span', { role: 'cell', class: 'num muted' }, fmtMetric(r.prev, r.fmt)),
        h('span', { role: 'cell', class: 'ytrack', title: pct }, h('i', { class: 'ymid' }), bar),
        h('span', { role: 'cell', class: 'num' }, fmtMetric(r.cur, r.fmt)),
        h('span', { role: 'cell', class: `ystatus ${r.status}` }, `${STATUS[r.status].icon} ${r.status === 'same' ? 'Same' : pct}`));
    }));
  box.append(h('div', { class: 'card' },
    h('div', { class: 'card-head' }, h('h2', {}, `${prev} → ${cur}: what changed`),
      h('div', { class: 'ymini-row' }, mini('better', counts.better), mini('worse', counts.worse), mini('same', counts.same))),
    h('p', { class: 'muted small' }, 'Per-entry rates, so years with more notes compare fairly. Under 10% counts as same.'),
    list));
}

/** Diverging monthly chart (energy up, drain down) for any set of items. */
function monthChart(items) {
  const { months } = computeStats(items);
  if (!months.length) return h('div', { class: 'empty' }, h('span', { class: 'big' }, '📈'), 'No dated entries');
  const max = Math.max(1, ...months.map((m) => Math.max(m.energy, m.drain)));
  const chart = h('div', { class: 'mchart', role: 'img', 'aria-label': 'Monthly energy and drain words; see table for values' });
  for (const m of months) {
    const up = h('div', { class: 'mbar energy' });
    const down = h('div', { class: 'mbar drain' });
    up.style.setProperty('--h', `${(m.energy / max) * 100}%`);
    down.style.setProperty('--h', `${(m.drain / max) * 100}%`);
    const rows = [['Energy words', m.energy], ['Drain words', m.drain], ['Entries', m.items]];
    if (m.amount) rows.push(['Spend', fmt(m.amount)]);
    const title = `${monthName(m.month)} ${m.month.slice(0, 4)}`;
    chart.append(h('div', {
      class: 'mcol', tabindex: 0,
      onmouseenter: (e) => showTip(e, title, rows), onmouseleave: hideTip, onfocus: (e) => showTip(e, title, rows), onblur: hideTip,
    }, h('div', { class: 'mtop' }, up), h('div', { class: 'mbase' }), h('div', { class: 'mbot' }, down), h('div', { class: 'mlab' }, monthName(m.month))));
  }
  const table = h('table', { class: 'sr-only' },
    h('caption', {}, 'Monthly energy versus drain'),
    h('tr', {}, h('th', {}, 'Month'), h('th', {}, 'Energy words'), h('th', {}, 'Drain words'), h('th', {}, 'Entries')),
    months.map((m) => h('tr', {}, h('td', {}, m.month), h('td', {}, m.energy), h('td', {}, m.drain), h('td', {}, m.items))));
  return h('div', {}, chart, table);
}
const chartLegend = () => h('span', { class: 'legend' },
  h('span', {}, h('i', { class: 'key energy' }), 'Energy ↑'), h('span', {}, h('i', { class: 'key drain' }), 'Drain ↓'));

function renderChart() {
  $('chart-legend').replaceChildren(chartLegend());
  const items = publicOnly(scopedItems());
  $('chart').replaceChildren(items.length ? monthChart(items) : h('div', { class: 'empty' }, h('span', { class: 'big' }, '📈'), 'Upload files or try the demo data'));
}

function renderEvidence() {
  const q = $('filter').value.toLowerCase();
  const list = $('evidence-list');
  const matches = scopedItems().filter((i) => !q || `${i.id} ${i.date} ${i.source} ${i.text}`.toLowerCase().includes(q));
  list.replaceChildren(...matches.slice(0, shown).map((i) =>
    h('li', { class: `ev ${i.private ? 'is-private' : ''}`, id: `ev-${i.id}`, title: i.source },
      h('span', { class: 'ev-id' }, i.id),
      h('span', { class: 'ev-date' }, i.date || '—'),
      h('p', { class: 'ev-text' }, i.text),
      h('button', {
        type: 'button', class: 'lock ghost', 'aria-pressed': String(!!i.private),
        'aria-label': `${i.private ? 'Unlock' : 'Mark private'} ${i.id}`, title: i.private ? 'Private: never sent to AI' : 'Click to make private',
        onclick: () => togglePrivate(i.id),
      }, i.private ? '🔒' : '🔓'))));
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
const SECTIONS = [['patterns', 'Patterns', '🔁'], ['turningPoints', 'Turning points', '↪'], ['blindSpots', 'Blind spots', '👁']];
const allInsights = () => (S().analysis ? SECTIONS.flatMap(([k]) => S().analysis[k]) : []);
const citesPrivate = (ins) => ins.evidence.some((e) => privateIds().has(e.id));
const meter = (level) => h('span', { class: `meter ${level}`, title: `${level} confidence` }, h('i'), h('i'), h('i'), h('span', {}, level));
const fact = (icon, name, text) => (text ? h('div', { class: 'fact' }, h('dt', {}, h('span', { 'aria-hidden': 'true' }, icon), name), h('dd', {}, text)) : null);
const itemDate = (id) => state.items.find((i) => i.id === id)?.date;

function insightCard(ins, key) {
  const challengeForm = h('form', { class: 'challenge', hidden: true },
    h('label', { for: `ch-${ins.id}`, class: 'sr-only' }, 'What does this get wrong?'),
    h('textarea', { id: `ch-${ins.id}`, rows: 2, maxlength: 1000, required: true, placeholder: 'What does this miss or get wrong?' }),
    h('button', { type: 'submit', class: 'primary sm' }, 'Re-check'));
  challengeForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const feedback = challengeForm.querySelector('textarea').value.trim();
    if (feedback.length < 3) return;
    busy(challengeForm.querySelector('button'), 'Checking…', async () => {
      const [insight] = insightPayload([ins]);
      const r = await api('challenge', { items: aiItems(), insight, feedback });
      const list = S().analysis[key];
      const idx = list.findIndex((x) => x.id === ins.id);
      if (r.decision === 'withdrawn' || !r.insight) list.splice(idx, 1);
      else list[idx] = { ...r.insight, note: r.response };
      S().plan = null;
      save(); renderInsights();
      announce(`Insight ${r.decision}. ${r.response}`);
    });
  });
  const privWarn = citesPrivate(ins);
  return h('article', { class: 'insight', 'aria-labelledby': `t-${ins.id}` },
    h('div', { class: 'insight-head' }, h('h4', { id: `t-${ins.id}` }, ins.title), meter(ins.confidence)),
    ins.happened ? h('dl', { class: 'facts' },
      fact('📌', 'Happened', ins.happened), fact('🔍', 'Why', ins.why), fact('✅', 'Do', ins.action), fact('📏', 'Track', ins.track))
      : h('p', {}, ins.detail),
    (ins.thinEvidence || ins.revised || privWarn) ? h('div', { class: 'tags' },
      ins.thinEvidence ? h('span', { class: 'tag warn' }, 'Thin evidence') : null,
      ins.revised ? h('span', { class: 'tag info' }, 'Revised') : null,
      privWarn ? h('span', { class: 'tag warn' }, '🔒 Cites private item') : null) : null,
    ins.note ? h('p', { class: 'note' }, ins.note) : null,
    h('div', { class: 'chips' }, ins.evidence.map(evidenceChip)),
    h('div', { class: 'actions' },
      h('button', { type: 'button', class: 'ghost sm', 'aria-expanded': 'false', onclick: (e) => {
        challengeForm.hidden = !challengeForm.hidden;
        e.currentTarget.setAttribute('aria-expanded', String(!challengeForm.hidden));
        if (!challengeForm.hidden) challengeForm.querySelector('textarea').focus();
      } }, 'Challenge'),
      h('label', { class: 'check' },
        h('input', { type: 'checkbox', checked: !S().excluded[ins.id] && !privWarn, disabled: privWarn, onchange: (e) => {
          S().excluded[ins.id] = !e.target.checked; save();
        } }), 'In story')),
    challengeForm);
}

function renderTimeline(points) {
  const dated = points.map((p) => ({ p, date: p.evidence.map((e) => itemDate(e.id)).filter(Boolean).sort()[0] })).filter((x) => x.date);
  if (!dated.length) return null;
  const pos = (d) => ((+d.slice(5, 7) - 1) + (+d.slice(8, 10) - 1) / 31) / 12 * 100;
  const tl = h('div', { class: 'timeline', role: 'list', 'aria-label': 'Turning points timeline' }, h('div', { class: 'tl-track' }));
  MONTH_NAMES.forEach((m, i) => { const el = h('span', { class: 'tl-month' }, m); el.style.left = `${(i + 0.5) / 12 * 100}%`; tl.append(el); });
  dated.forEach(({ p, date }, i) => {
    const left = `${pos(date)}%`;
    const dot = h('button', { type: 'button', class: 'tl-dot', role: 'listitem', 'aria-label': `${date}: ${p.title}`,
      onmouseenter: (e) => showTip(e, p.title, [['Date', date], ['Confidence', p.confidence]]), onmouseleave: hideTip,
      onfocus: (e) => showTip(e, p.title, [['Date', date], ['Confidence', p.confidence]]), onblur: hideTip,
      onclick: () => document.getElementById(`t-${p.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }) });
    dot.style.left = left;
    const label = h('span', { class: 'tl-label', 'aria-hidden': 'true' }, p.title);
    label.style.left = left;
    if (i % 2) label.style.top = '62px';
    tl.append(dot, label);
  });
  return h('div', { class: 'card' }, h('h2', {}, 'Turning points'), tl);
}

function renderInsights() {
  const box = $('insights');
  box.replaceChildren();
  const a = S().analysis;
  if (!a) {
    $('analyze').textContent = 'Analyse';
    box.append(h('div', { class: 'card empty' }, h('span', { class: 'big' }, '✨'),
      state.items.length ? 'Click Analyse to find patterns in your year' : 'Add data first, or try the demo year'));
    return;
  }
  const total = a.patterns.length + a.turningPoints.length + a.blindSpots.length;
  $('analyze').textContent = 'Re-analyse';
  if (S().analysedAt) {
    box.append(h('p', { class: 'cache-note' }, `⚡ Cached for ${label()} · ${new Date(S().analysedAt).toLocaleDateString()} · reused until this year's data changes`));
  }
  box.append(h('div', { class: 'kpis' },
    kpi(a.patterns.length, 'Patterns'), kpi(a.turningPoints.length, 'Turning points'), kpi(a.blindSpots.length, 'Blind spots'),
    kpi(`${total}/${total + a.removedUnverified.length}`, 'Claims verified', true)));
  const sum = typeof a.summary === 'string' ? { happened: a.summary } : a.summary;
  box.append(h('div', { class: 'summary-grid' },
    [['📌', 'What happened', sum.happened], ['🔍', 'Pattern', sum.pattern], ['✅', 'Improve', sum.improve], ['👀', 'Watch', sum.watch]]
      .filter(([, , t]) => t).map(([icon, name, t]) => h('div', { class: 'sum' }, h('div', { class: 'sum-l' }, h('span', { 'aria-hidden': 'true' }, icon), name), h('p', {}, t)))));
  const tl = renderTimeline(a.turningPoints);
  if (tl) box.append(tl);
  for (const [key, title, icon] of SECTIONS) {
    if (!a[key].length) continue;
    box.append(h('h2', { class: 'section-title' }, `${icon} ${title}`, h('span', { class: 'count' }, a[key].length)),
      h('div', { class: 'cards' }, a[key].map((ins) => insightCard(ins, key))));
  }
  box.append(h('div', { class: 'card honesty' },
    h('span', {}, a.removedUnverified.length ? `🛡 Removed ${a.removedUnverified.length} unverifiable claim(s)` : '🛡 Every claim matched a quote in your data'),
    a.dataGaps.length ? h('span', { title: a.dataGaps.join('\n') }, `· ${a.dataGaps.length} data gap(s) noted`) : null,
    h('span', {}, `· ${a.analysedItems} entries analysed`)));
}

function bindInsights() {
  $('analyze').addEventListener('click', (e) => {
    if (aiItems().length < 3) { toastError('Add at least 3 non-private items first.'); return; }
    busy(e.target, 'Analysing…', async () => {
      S().analysis = await api('analyze', { items: aiItems(), label: label() });
      S().fingerprint = fingerprint(state.year);
      S().analysedAt = Date.now();
      S().plan = null; S().story = null; S().excluded = {};
      save(); renderInsights();
      announce('Analysis ready.');
    });
  });
}

// ---------- focus (one life area) ----------
const AREA_ICONS = { Work: '💼', Health: '💪', Relationships: '🤝', Money: '💰', Rest: '🌴', Growth: '🌱' };

function bulletList(items) {
  if (!items.length) return h('p', { class: 'muted small' }, 'Nothing well-supported');
  return h('ul', { class: 'bullets' }, items.map((b) => h('li', {}, h('span', {}, b.text), h('span', { class: 'chips' }, b.evidence.map(evidenceChip)))));
}

function renderFocus() {
  const area = state.area;
  $('areas').replaceChildren(...Object.keys(THEMES).map((a) => h('button', {
    type: 'button', role: 'radio', 'aria-checked': String(a === area), class: a === area ? 'on' : '',
    onclick: () => { state.area = a; save(); renderFocus(); },
  }, `${AREA_ICONS[a]} ${a}`)));
  const box = $('focus');
  box.replaceChildren();
  const all = publicOnly(scopedItems());
  const items = all.filter((i) => matchesTheme(i, area));
  if (!all.length) { box.append(h('div', { class: 'card empty' }, h('span', { class: 'big' }, '🎯'), 'Add data first, or try the demo data')); return; }

  // Instant numbers (code, no AI)
  const { months } = computeStats(items);
  const energy = months.reduce((n, m) => n + m.energy, 0);
  const drain = months.reduce((n, m) => n + m.drain, 0);
  const share = items.length / all.length;
  const years = yearsIn(state.items);
  const cur = state.year === 'all' ? null : state.year;
  const prev = cur ? years[years.indexOf(cur) + 1] : null;
  let delta = null;
  if (prev) {
    const prevAll = publicOnly(itemsFor(prev));
    const prevShare = prevAll.length ? prevAll.filter((i) => matchesTheme(i, area)).length / prevAll.length : 0;
    delta = Math.round((share - prevShare) * 100);
  }
  box.append(h('div', { class: 'kpis' },
    kpi(items.length, `${area} entries`),
    kpi(`${Math.round(share * 100)}%`, `of ${label()}`),
    kpi(energy, 'Energy words'),
    kpi(drain, 'Drain words'),
    delta !== null ? kpi(`${delta > 0 ? '▲ +' : delta < 0 ? '▼ ' : '= '}${delta} pts`, `share vs ${prev}`, true) : null));

  box.append(h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', {}, `${AREA_ICONS[area]} ${area} by month`), chartLegend()), monthChart(items)));

  // AI focus insights (cached per year + area)
  const res = S().focus?.[area];
  const fresh = S().fingerprint === fingerprint(state.year);
  const btn = h('button', { type: 'button', class: 'primary', disabled: items.length < 2 }, res && fresh ? 'Refresh' : 'Get insights');
  btn.addEventListener('click', () => busy(btn, 'Analysing…', async () => {
    const r = await api('focus', { items: aiItems(), area, label: label() });
    S().focus ||= {};
    S().focus[area] = r;
    S().fingerprint = fingerprint(state.year);
    save(); renderFocus(); announce(`${area} insights ready`);
  }));
  const aiCard = h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', {}, '✨ AI focus'), btn));
  if (items.length < 2) aiCard.append(h('p', { class: 'muted small' }, `Only ${items.length} ${area} entr${items.length === 1 ? 'y' : 'ies'} for ${label()}. Add more data to analyse this area.`));
  else if (res && fresh) {
    aiCard.append(
      h('div', { class: 'focus-head' }, h('h3', {}, res.headline), meter(res.confidence)),
      h('div', { class: 'focus-grid' },
        h('div', { class: 'fcol wins' }, h('h4', {}, '✅ Wins'), bulletList(res.wins)),
        h('div', { class: 'fcol struggles' }, h('h4', {}, '⚠ Struggles'), bulletList(res.struggles)),
        h('div', { class: 'fcol act' }, h('h4', {}, '🎯 Actions'), bulletList(res.actions)),
        h('div', { class: 'fcol track' }, h('h4', {}, '📏 Track'), h('ul', { class: 'bullets' }, res.track.map((t) => h('li', {}, t))))),
      h('p', { class: 'honesty' }, res.removedUnverified ? `🛡 Removed ${res.removedUnverified} unverifiable bullet(s)` : '🛡 Every bullet matched a quote in your data', ` · ${res.entries} entries analysed`));
  } else aiCard.append(h('p', { class: 'muted small' }, `Wins, struggles, actions and what to track for ${area} in ${label()}.`));
  box.append(aiCard);

  // Matching entries
  box.append(h('details', { class: 'card evidence-box' },
    h('summary', {}, h('h2', {}, `${area} entries `, h('span', { class: 'muted' }, `(${items.length})`))),
    h('ol', { class: 'evidence-list' }, items.slice(0, 60).map((i) => h('li', { class: 'ev' },
      h('span', { class: 'ev-id' }, i.id), h('span', { class: 'ev-date' }, i.date || '—'), h('p', { class: 'ev-text', title: i.text }, i.text))))));
}

// ---------- ask ----------
const SUGGESTIONS = ['Which months drained me most, and why?', 'What gave me the most energy?', 'Where did my money go when I was stressed?', 'What habit actually stuck?'];

function renderChat() {
  $('suggestions').hidden = S().chat.length > 4;
  $('suggestions').replaceChildren(...SUGGESTIONS.map((s) =>
    h('button', { type: 'button', class: 'chip', onclick: () => { $('question').value = s; $('ask-form').requestSubmit(); } }, s)));
  $('chat').replaceChildren(...S().chat.map((m) => m.role === 'user'
    ? h('div', { class: 'msg user' }, m.text)
    : h('div', { class: 'msg bot' },
      h('p', {}, m.text),
      h('div', { class: 'chips' }, meter(m.confidence || 'low'),
        m.insufficientEvidence ? h('span', { class: 'tag warn' }, 'Not enough evidence') : null,
        !m.verified ? h('span', { class: 'tag warn' }, 'Unverified') : null,
        m.cached ? h('span', { class: 'tag info' }, '⚡ cached') : null,
        (m.evidence || []).map(evidenceChip)))));
  $('chat').scrollTop = $('chat').scrollHeight;
}

function bindAsk() {
  $('ask-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const question = $('question').value.trim();
    if (question.length < 3) return;
    if (!aiItems().length) { toastError('Add some non-private data first.'); return; }
    const prior = S().chat.findIndex((m, i) => m.role === 'user' && m.text.toLowerCase() === question.toLowerCase() && S().chat[i + 1]?.role === 'assistant');
    if (prior !== -1 && S().fingerprint === fingerprint(state.year)) {
      S().chat.push({ role: 'user', text: question }, { ...S().chat[prior + 1], cached: true });
      $('question').value = '';
      save(); renderChat(); announce('Answered from cache');
      return;
    }
    if (!S().fingerprint) S().fingerprint = fingerprint(state.year);
    const history = S().chat.slice(-6).map((m) => ({ role: m.role, text: m.text.slice(0, 3000) }));
    S().chat.push({ role: 'user', text: question });
    renderChat();
    $('question').value = '';
    busy(e.submitter || e.target.querySelector('button'), 'Thinking…', async () => {
      try {
        const r = await api('ask', { items: aiItems(), question, history });
        S().chat.push({ role: 'assistant', text: r.answer, evidence: r.evidence, confidence: r.confidence, insufficientEvidence: r.insufficientEvidence, verified: r.verified });
      } catch (err) {
        S().chat.pop();
        throw err;
      } finally { save(); renderChat(); }
    });
  });
}

// ---------- plan ----------
const insightPayload = (list) => list.map(({ id, title, detail, confidence, evidence, happened, why, action, track }) =>
  ({ id, title, detail: detail || [happened, why].filter(Boolean).join(' '), confidence, evidence, happened, why, action, track }));

function renderPlan() {
  const box = $('plan');
  box.replaceChildren();
  const p = S().plan;
  if (!p) { box.append(h('div', { class: 'card empty' }, h('span', { class: 'big' }, '🧭'), S().analysis ? 'Build a plan from your verified insights' : 'Run Insights first')); return; }
  const byId = Object.fromEntries(allInsights().map((i) => [i.id, i]));
  box.append(h('div', { class: 'card northstar' }, h('div', { class: 'eyebrow' }, 'North star'), h('h3', {}, p.northStar)));
  box.append(h('div', { class: 'quarters' }, p.quarters.map((q) => h('div', { class: 'quarter' },
    h('div', { class: 'q' }, q.quarter), h('h3', {}, q.focus),
    q.goals.map((g) => h('div', { class: 'goal', title: g.why },
      h('h4', {}, g.goal),
      h('div', { class: 'step' }, h('b', {}, 'Start: '), g.firstStep),
      h('div', { class: 'step' }, h('b', {}, 'Measure: '), g.measure),
      g.basedOn.length ? h('div', { class: 'chips', style: null }, g.basedOn.map((id) => h('span', { class: 'tag', title: byId[id]?.detail || '' }, byId[id]?.title || id))) : null))))));
  box.append(h('div', { class: 'grid2' },
    h('div', { class: 'card list-card' }, h('h2', {}, '✋ Stop doing'), h('ul', {}, p.stopDoing.map((s) => h('li', {}, s)))),
    h('div', { class: 'card list-card' }, h('h2', {}, '⚠ Watch out for'), h('ul', {}, p.risks.map((s) => h('li', {}, s))))));
}

function bindPlan() {
  $('make-plan').addEventListener('click', (e) => {
    const insights = allInsights().filter((i) => !citesPrivate(i));
    if (!insights.length) { toastError('Run the analysis first.'); return; }
    busy(e.target, 'Planning…', async () => {
      S().plan = await api('plan', { insights: insightPayload(insights), label: label() });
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
  const s = S().story;
  if (!s) { box.append(h('div', { class: 'card empty' }, h('span', { class: 'big' }, '📖'), S().analysis ? 'Write a story from the insights marked “In story”' : 'Run Insights first')); return; }
  const privateTexts = state.items.filter((i) => i.private).map((i) => i.text)
    .concat(state.items.map((i) => splitPrivate(i.text).privateText).filter(Boolean));
  const leaks = findLeaks(`${s.title} ${s.story} ${s.highlights.join(' ')}`, privateTexts);
  const md = storyMarkdown(s);
  box.append(h('article', { class: 'card story' },
    h('h3', {}, s.title),
    s.story.split(/\n\s*\n/).map((p) => h('p', {}, p.replace(/[*_#]/g, ''))),
    h('div', { class: 'chips' }, s.highlights.map((x) => h('span', { class: 'tag' }, x))),
    leaks.length
      ? h('p', { class: 'error' }, `⚠ ${leaks.length} private phrase(s) detected, sharing disabled`)
      : h('p', { class: 'ok' }, '🛡 Leak guard: no private content'),
    h('div', { class: 'toolbar' },
      h('button', { type: 'button', class: 'primary', disabled: leaks.length > 0, onclick: async () => {
        try { await navigator.clipboard.writeText(md); announce('Story copied.'); }
        catch { toastError('Clipboard not available.'); }
      } }, 'Copy'),
      h('button', { type: 'button', disabled: leaks.length > 0, onclick: () => {
        const a = h('a', { href: URL.createObjectURL(new Blob([md], { type: 'text/markdown' })), download: 'year-in-review.md' });
        a.click(); URL.revokeObjectURL(a.href);
      } }, 'Download'),
      navigator.share ? h('button', { type: 'button', disabled: leaks.length > 0, onclick: () => navigator.share({ title: s.title, text: md }).catch(() => {}) }, 'Share…') : null)));
}

function bindStory() {
  $('make-story').addEventListener('click', (e) => {
    const insights = allInsights().filter((i) => !S().excluded[i.id] && !citesPrivate(i));
    if (!insights.length) { toastError('Select at least one insight to include (Insights tab).'); return; }
    busy(e.target, 'Writing…', async () => {
      S().story = await api('story', {
        insights: insightPayload(insights), label: label(), tone: $('tone').value,
        plan: S().plan?.northStar ? { northStar: S().plan.northStar } : undefined,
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
  renderYears(); renderCounts(); renderChart(); renderYearCompare(); renderMoreCharts(); renderEvidence(); renderInsights(); renderFocus(); renderChat(); renderPlan(); renderStory();
}

bindTabs(); bindData(); bindInsights(); bindAsk(); bindPlan(); bindStory();
initAuth().catch(() => toastError('Could not load sign-in configuration.'));
