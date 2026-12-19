// App state, kept per user in this browser only. Results are scoped per year
// ("all" = every year) and stamped with a fingerprint of that year's data so
// unchanged years are served from cache with zero AI calls.

import { publicOnly } from '/shared/privacy.js';
import { announce } from './dom.js';

const blank = () => ({ items: [], year: 'all', area: 'Health', scopes: {} });

/** Single mutable state object (never reassigned, so every module sees the same one). */
export const state = blank();
let uid = null;

export function resetState(overrides = {}) {
  Object.assign(state, blank(), overrides);
}

/** Results for the selected year. */
export const S = () => (state.scopes[state.year] ||= { analysis: null, plan: null, story: null, excluded: {}, chat: [], focus: {} });

export const itemsFor = (year) => (year === 'all' ? state.items : state.items.filter((i) => i.date?.startsWith(year)));
export const scopedItems = () => itemsFor(state.year);
export const label = () => (state.year === 'all' ? 'all my years' : state.year);
export const privateIds = () => new Set(state.items.filter((i) => i.private).map((i) => i.id));

/** Only non-private items, with only the fields the server needs, ever leave the browser. */
export const aiItems = () => publicOnly(scopedItems()).map(({ id, date, source, kind, text }) => ({ id, date, source, kind, text }));

/**
 * FNV-1a hash of a year's evidence (ids, dates, text). Lock state is excluded:
 * locking an item flags insights that cite it instead of discarding them.
 */
export function fingerprint(year) {
  let hash = 0x811c9dc5;
  for (const i of itemsFor(year)) {
    const str = `${i.id}|${i.date}|${i.text}\n`;
    for (let k = 0; k < str.length; k++) { hash ^= str.charCodeAt(k); hash = Math.imul(hash, 0x01000193) >>> 0; }
  }
  return hash.toString(36);
}

/** Drop cached results only for years whose data actually changed. */
export function invalidateChangedYears() {
  for (const [year, scope] of Object.entries(state.scopes)) {
    if (scope.fingerprint && scope.fingerprint !== fingerprint(year)) delete state.scopes[year];
  }
}

export function setUser(id) { uid = id; }

export function save() {
  if (!uid) return;
  try { localStorage.setItem(`yir:${uid}`, JSON.stringify(state)); } catch {
    announce('Could not save locally (storage full?). Your work stays until you reload.');
  }
}

export function load() {
  try {
    const saved = JSON.parse(localStorage.getItem(`yir:${uid}`) || '{}');
    resetState({ items: saved.items || [], year: saved.year || 'all', area: saved.area || 'Health', scopes: saved.scopes || {} });
  } catch { resetState(); }
}

/** Shape insights for plan/story/challenge requests. */
export const insightPayload = (list) => list.map(({ id, title, detail, confidence, evidence, happened, why, action, track }) =>
  ({ id, title, detail: detail || [happened, why].filter(Boolean).join(' '), confidence, evidence, happened, why, action, track }));
