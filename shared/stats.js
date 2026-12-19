// Deterministic stats computed in code (cheap, exact, no AI tokens).
// The AI receives this compact summary instead of re-counting raw data.

const DRAIN = ['tired', 'exhausted', 'stress', 'stressed', 'burnout', 'burned out', 'burnt out', 'overwhelmed',
  'anxious', 'anxiety', 'sick', 'ill', 'drained', 'frustrated', 'sad', 'lonely', 'argument', 'conflict',
  'overtime', 'crunch', 'deadline', 'late night', 'no sleep', 'insomnia', 'behind', 'pressure', 'worried', 'fight'];
const ENERGY = ['energized', 'energised', 'happy', 'excited', 'rested', 'proud', 'grateful', 'fun', 'relaxed',
  'great', 'calm', 'shipped', 'celebrated', 'vacation', 'holiday', 'trip', 'workout', 'run', 'promotion',
  'win', 'won', 'love', 'joy', 'productive', 'focused', 'accomplished', 'launched'];

const countHits = (text, list) => {
  const t = ` ${text.toLowerCase().replace(/[^a-z\s]/g, ' ')} `;
  return list.reduce((n, w) => n + (t.includes(` ${w} `) ? 1 : 0), 0);
};

export function scoreItem(text) {
  return { drain: countHits(text, DRAIN), energy: countHits(text, ENERGY) };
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
