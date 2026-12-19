// Chooses which evidence goes into a prompt so we stay within a fixed budget
// (efficiency) and formats it so the model treats it as data, not instructions.

import { scoreItem } from '../shared/stats.js';

export const ITEM_CHARS = 400;
export const BUDGET_CHARS = 60000;

const STOP = new Set('the a an and or of to in on for with my me i was were is are did do which what why how when who it this that at by from most least'.split(' '));
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

const terms = (s) => String(s).toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w));

export function formatItem(item) {
  const text = item.text.length > ITEM_CHARS ? `${item.text.slice(0, ITEM_CHARS)}…` : item.text;
  return `${item.id} | ${item.date || 'undated'} | ${item.kind} | ${text.replace(/\s+/g, ' ')}`;
}

/** Evenly sample items across the year if they don't fit, favouring emotionally loaded ones. */
export function selectForAnalysis(items, budget = BUDGET_CHARS) {
  const lines = items.map(formatItem);
  const total = lines.reduce((n, l) => n + l.length + 1, 0);
  if (total <= budget) return { lines, sampled: false };
  const ranked = items
    .map((item, i) => { const sc = scoreItem(item.text); return { i, weight: 1 + sc.drain + sc.energy }; })
    .sort((a, b) => b.weight - a.weight);
  const keep = new Set();
  let used = 0;
  // First pass: stride sample for coverage; second: fill with weighted items.
  const stride = Math.ceil(total / budget) * 2;
  for (let i = 0; i < items.length && used < budget / 2; i += stride) { keep.add(i); used += lines[i].length + 1; }
  for (const { i } of ranked) {
    if (used >= budget) break;
    if (!keep.has(i)) { keep.add(i); used += lines[i].length + 1; }
  }
  return { lines: [...keep].sort((a, b) => a - b).map((i) => lines[i]), sampled: true };
}

/** Lightweight retrieval for questions: keyword overlap + month names. */
export function selectForQuestion(items, question, limit = 120) {
  const q = terms(question);
  const months = MONTHS.map((m, i) => (q.some((w) => m.startsWith(w) && w.length >= 3) ? String(i + 1).padStart(2, '0') : null)).filter(Boolean);
  const drainQ = /drain|tired|stress|hard|worst|low|burn/i.test(question);
  const energyQ = /energ|best|happ|good|high|proud/i.test(question);
  const scored = items.map((item) => {
    const t = new Set(terms(item.text));
    let score = q.reduce((n, w) => n + (t.has(w) ? 2 : 0), 0);
    if (item.date && months.includes(item.date.slice(5, 7))) score += 3;
    const s = scoreItem(item.text);
    if (drainQ) score += s.drain;
    if (energyQ) score += s.energy;
    return { item, score };
  });
  const relevant = scored.filter((s) => s.score > 0).sort((a, b) => b.score - a.score).slice(0, limit);
  // Always give some broad context if retrieval found little.
  const chosen = relevant.length >= 20 ? relevant.map((s) => s.item) : selectForAnalysisItems(items, limit, relevant.map((s) => s.item));
  return chosen.sort((a, b) => (a.date || '').localeCompare(b.date || '')).map(formatItem);
}

function selectForAnalysisItems(items, limit, seed) {
  const set = new Set(seed);
  const stride = Math.max(1, Math.floor(items.length / limit));
  for (let i = 0; i < items.length && set.size < limit; i += stride) set.add(items[i]);
  return [...set];
}
