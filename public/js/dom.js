// Small DOM and formatting helpers. Elements are built with createElement and
// text nodes only, never innerHTML, so user data can't inject markup (no XSS).

/** @param {string} id */
export const $ = (id) => document.getElementById(id);

/**
 * Create an element. `on*` attributes become event listeners; null/false values and children are skipped.
 * @param {string} tag
 * @param {Record<string, any>} [attrs]
 * @param {...any} children
 * @returns {HTMLElement}
 */
export function h(tag, attrs = {}, ...children) {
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

/** Screen-reader announcement via the polite live region. */
export const announce = (msg) => { $('status').textContent = msg; };

export function toastError(msg) {
  announce(`Error: ${msg}`);
  const t = h('div', { class: 'toast', role: 'alert' }, msg);
  document.body.append(t);
  setTimeout(() => t.remove(), 6000);
}

/** Run an async action with a busy button; errors become a toast. */
export async function busy(button, text, fn) {
  const original = button.textContent;
  button.disabled = true;
  button.setAttribute('aria-busy', 'true');
  button.textContent = text;
  announce(text);
  try { await fn(); } catch (err) { toastError(err.message); } finally {
    button.disabled = false;
    button.removeAttribute('aria-busy');
    button.textContent = original;
  }
}

/** Delay a function until input pauses (used for search). */
export function debounce(fn, ms = 150) {
  let t;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
}

export const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** '2026-03' → 'Mar' */
export const monthName = (ym) => MONTH_NAMES[Number(ym.slice(5, 7)) - 1];
/** Indian-style grouping, compact above 1 lakh. */
export const fmt = (n) => (n >= 1e5 ? `${Math.round(n / 1e3)}k` : n.toLocaleString('en-IN'));

export const kpi = (value, labelText, accent = false) =>
  h('div', { class: `kpi ${accent ? 'accent' : ''}` }, h('div', { class: 'v' }, value), h('div', { class: 'l' }, labelText));

/** Three-segment confidence meter with a text label (never color alone). */
export const meter = (level) =>
  h('span', { class: `meter ${level}`, title: `${level} confidence` }, h('i'), h('i'), h('i'), h('span', {}, level));

export const emptyState = (icon, text) => h('div', { class: 'card empty' }, h('span', { class: 'big', 'aria-hidden': 'true' }, icon), text);
