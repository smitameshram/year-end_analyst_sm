// Deterministic stats computed in code (cheap, exact, no AI tokens).
// The AI receives this compact summary instead of re-counting raw data.

const DRAIN = ['tired', 'exhausted', 'stress', 'stressed', 'burnout', 'burned out', 'burnt out', 'overwhelmed',
  'anxious', 'anxiety', 'sick', 'ill', 'drained', 'frustrated', 'sad', 'lonely', 'argument', 'conflict',
  'overtime', 'crunch', 'deadline', 'late night', 'no sleep', 'insomnia', 'behind', 'pressure', 'worried', 'fight'];
const ENERGY = ['energized', 'energised', 'happy', 'excited', 'rested', 'proud', 'grateful', 'fun', 'relaxed',
  'great', 'calm', 'shipped', 'celebrated', 'vacation', 'holiday', 'trip', 'workout', 'run', 'promotion',
  'win', 'won', 'love', 'joy', 'productive', 'focused', 'accomplished', 'launched'];

/** `t` must already be normalised and space-padded. */
const countHits = (t, list) => list.reduce((n, w) => n + (t.includes(` ${w} `) ? 1 : 0), 0);

/** Energy/drain keyword counts. The text is normalised once, not once per word list. */
export function scoreItem(text) {
  const t = ` ${text.toLowerCase().replace(/[^a-z\s]/g, ' ')} `;
  return { drain: countHits(t, DRAIN), energy: countHits(t, ENERGY) };
}

// Normalised text per item, cached on the item object, so charts, life areas,
// year-over-year and Focus filters don't re-clean the same text on every render.
const themeTextCache = new WeakMap();
function themeText(item) {
  let t = themeTextCache.get(item);
  if (t === undefined) {
    t = ` ${String(item.text).toLowerCase().replace(/[^a-z0-9\s]/g, ' ')} `;
    themeTextCache.set(item, t);
  }
  return t;
}

/** Per-month aggregates. Expects public items only. */
export function computeStats(items = []) {
  const months = {};
  let undated = 0;
  for (const item of items) {
    if (!item.date) { undated++; continue; }
    const key = item.date.slice(0, 7);
    const m = (months[key] ||= { month: key, items: 0, drain: 0, energy: 0, amount: 0, hours: 0, events: 0 });
    const s = scoreItem(item.text);
    m.items++;
    m.drain += s.drain;
    m.energy += s.energy;
    if (item.meta?.amount) m.amount += item.meta.amount;
    if (item.kind === 'calendar') { m.events++; m.hours += item.meta?.hours || 0; }
  }
  const list = Object.values(months).sort((a, b) => a.month.localeCompare(b.month));
  for (const m of list) {
    m.amount = Math.round(m.amount * 100) / 100;
    m.hours = Math.round(m.hours * 10) / 10;
    m.balance = m.energy - m.drain; // negative = more draining language than energising
  }
  return { months: list, totalItems: items.length, undated };
}

/** One compact line per month for the prompt. */
export function statsSummary(stats) {
  if (!stats.months.length) return 'No dated items.';
  return stats.months
    .map((m) => `${m.month}: items=${m.items}, drainWords=${m.drain}, energyWords=${m.energy}` +
      (m.events ? `, calendarEvents=${m.events}, calendarHours=${m.hours}` : '') +
      (m.amount ? `, amountTotal=${m.amount}` : ''))
    .join('\n');
}

// Life areas detected by keyword (deterministic, explainable).
export const THEMES = {
  Work: ['work', 'team', 'deadline', 'manager', 'meeting', 'meetings', 'project', 'launch', 'launched', 'shipped', 'incident', 'on call', 'overtime', 'hiring', 'review', 'promotion', 'roadmap', 'planning'],
  Health: ['gym', 'workout', 'run', 'ran', 'running', 'sleep', 'slept', 'doctor', 'sick', 'exhausted', 'tired', 'fitness', '5k', '10k', 'healthy', 'health'],
  Relationships: ['friends', 'family', 'partner', 'mentoring', 'juniors', 'together', 'lonely', 'celebrated'],
  Money: ['amount', 'spend', 'spent', 'shopping', 'budget', 'cost', 'delivery', 'bought'],
  Rest: ['trip', 'vacation', 'holiday', 'weekend', 'break', 'relaxed', 'rested', 'calm', 'reading', 'diwali'],
  Growth: ['learned', 'learning', 'reading', 'books', 'mentoring', 'proposed', 'retro', 'improved', 'saying no', 'focus'],
};

export function computeThemes(items = []) {
  const counts = Object.fromEntries(Object.keys(THEMES).map((k) => [k, 0]));
  for (const item of items) {
    const t = themeText(item);
    for (const [theme, words] of Object.entries(THEMES)) {
      if (words.some((w) => t.includes(` ${w} `))) counts[theme]++;
    }
  }
  return Object.entries(counts).map(([theme, count]) => ({ theme, count })).sort((a, b) => b.count - a.count);
}

export function spendByCategory(items = []) {
  const totals = {};
  for (const item of items) {
    if (!item.meta?.amount) continue;
    const cat = item.meta.category || 'Other';
    totals[cat] = (totals[cat] || 0) + item.meta.amount;
  }
  return Object.entries(totals).map(([category, amount]) => ({ category, amount })).sort((a, b) => b.amount - a.amount);
}

/** Years present in the data, newest first. */
export function yearsIn(items = []) {
  return [...new Set(items.map((i) => i.date?.slice(0, 4)).filter(Boolean))].sort().reverse();
}

// Year-over-year comparison. `better` says which direction is good: 'up', 'down' or null (neutral shift).
const SAME_THRESHOLD = 0.1; // changes under 10% count as "same"

function yearMetrics(items) {
  const n = items.length || 1;
  const { months } = computeStats(items);
  const themes = Object.fromEntries(computeThemes(items).map((t) => [t.theme, t.count / n]));
  const spend = items.reduce((s, i) => s + (i.meta?.amount || 0), 0);
  const hours = months.reduce((s, m) => s + m.hours, 0);
  return [
    { key: 'energy', label: 'Energy per entry', value: months.reduce((s, m) => s + m.energy, 0) / n, better: 'up', fmt: 'ratio' },
    { key: 'drain', label: 'Drain per entry', value: months.reduce((s, m) => s + m.drain, 0) / n, better: 'down', fmt: 'ratio' },
    { key: 'hardMonths', label: 'Draining months', value: months.filter((m) => m.drain > m.energy).length, better: 'down', fmt: 'int' },
    { key: 'health', label: 'Health mentions', value: themes.Health, better: 'up', fmt: 'pct' },
    { key: 'relationships', label: 'Relationships mentions', value: themes.Relationships, better: 'up', fmt: 'pct' },
    { key: 'rest', label: 'Rest & travel mentions', value: themes.Rest, better: 'up', fmt: 'pct' },
    { key: 'growth', label: 'Growth mentions', value: themes.Growth, better: 'up', fmt: 'pct' },
    { key: 'work', label: 'Work mentions', value: themes.Work, better: null, fmt: 'pct' },
    { key: 'spend', label: 'Total spend', value: spend, better: 'down', fmt: 'money', optional: true },
    { key: 'hours', label: 'Calendar hours', value: hours, better: null, fmt: 'int', optional: true },
  ];
}

/** Compare two item sets (public items only). Rows with no data in both years are skipped. */
export function compareYears(prevItems = [], curItems = []) {
  const prev = yearMetrics(prevItems);
  const cur = yearMetrics(curItems);
  const rows = [];
  prev.forEach((p, idx) => {
    const c = cur[idx];
    if (p.optional && (!p.value || !c.value)) return; // e.g. no expense data in one year
    if (!p.value && !c.value) return;
    const change = p.value ? (c.value - p.value) / p.value : 1; // new this year = +100%
    let status = 'same';
    if (Math.abs(change) >= SAME_THRESHOLD) {
      if (!p.better) status = 'shift';
      else status = (change > 0) === (p.better === 'up') ? 'better' : 'worse';
    }
    rows.push({ key: p.key, label: p.label, prev: p.value, cur: c.value, change, status, fmt: p.fmt });
  });
  const order = { better: 0, worse: 1, shift: 2, same: 3 };
  rows.sort((a, b) => order[a.status] - order[b.status] || Math.abs(b.change) - Math.abs(a.change));
  return {
    rows,
    counts: { better: rows.filter((r) => r.status === 'better').length, worse: rows.filter((r) => r.status === 'worse').length, same: rows.filter((r) => r.status === 'same' || r.status === 'shift').length },
  };
}

/** True if an item mentions a life area (same keyword lists as the Life areas chart). */
export function matchesTheme(item, theme) {
  const words = THEMES[theme];
  if (!words) return false;
  const t = themeText(item);
  return words.some((w) => t.includes(` ${w} `));
}
