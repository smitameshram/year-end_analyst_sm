// Turns whatever the user brings into one normalised list of evidence items:
//   { id, date: 'YYYY-MM-DD' | null, source, kind, text, private, meta }
// Pure ESM so the same code runs in the browser (parsing never leaves the device)
// and in Node tests.

import { splitPrivate } from './privacy.js';

export const MAX_ITEMS_PER_FILE = 2000;
export const MAX_TEXT = 1500;

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH_RE = '(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.?';
const pad = (n) => String(n).padStart(2, '0');

function validDate(y, m, d) {
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d
    ? `${y}-${pad(m)}-${pad(d)}`
    : null;
}

/** Find the first recognisable date in a string. Slash dates are read as DD/MM/YYYY. */
export function findDate(s = '') {
  let m = s.match(/\b(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return validDate(+m[1], +m[2], +m[3]);
  m = s.match(/\b(\d{4})(\d{2})(\d{2})(?:T|\b)/);
  if (m) return validDate(+m[1], +m[2], +m[3]);
  m = s.match(new RegExp(`\\b${MONTH_RE}\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})`, 'i'));
  if (m) return validDate(+m[3], MONTHS.indexOf(m[1].toLowerCase()) + 1, +m[2]);
  m = s.match(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+${MONTH_RE},?\\s+(\\d{4})`, 'i'));
  if (m) return validDate(+m[3], MONTHS.indexOf(m[2].toLowerCase()) + 1, +m[1]);
  m = s.match(/\b(\d{1,2})[/.](\d{1,2})[/.](\d{4})\b/);
  if (m) return validDate(+m[3], +m[2], +m[1]);
  return null;
}

function makeItems(source, kind, date, text, forcePrivate, meta = {}) {
  const { publicText, privateText } = splitPrivate(text);
  const out = [];
  if (publicText) out.push({ date, source, kind, text: publicText.slice(0, MAX_TEXT), private: !!forcePrivate, meta });
  if (privateText) out.push({ date, source, kind, text: privateText.slice(0, MAX_TEXT), private: true, meta });
  return out;
}

/** Journals, notes, retrospectives: split on lines that start with a date, else on blank lines. */
export function parseText(content, source, allPrivate = false) {
  // Resolve private blocks that span several entries before splitting.
  const lines = String(content).replace(/\r\n?/g, '\n').split('\n');
  const entries = [];
  let current = null;
  let inPrivate = false;
  for (const line of lines) {
    const head = line.replace(/^\s*\[\/?private\]\s*/i, '');
    const startsWithDate = findDate(head.slice(0, 40)) && /^\s*(#{1,6}\s*)?[\w\d]/.test(head);
    if (startsWithDate || !current) {
      if (current) entries.push(current);
      current = { date: findDate(line), lines: [], private: inPrivate };
    }
    const opens = (line.match(/\[private\]/gi) || []).length;
    const closes = (line.match(/\[\/private\]/gi) || []).length;
    current.lines.push(line);
    if (opens > closes) inPrivate = true;
    if (closes > opens) inPrivate = false;
  }
  if (current) entries.push(current);

  let blocks = entries;
  if (entries.length <= 1) {
    // No date headings: fall back to paragraphs.
    blocks = String(content).split(/\n\s*\n/).map((p) => ({ date: findDate(p), lines: [p], private: false }));
  }
  const items = [];
  for (const b of blocks) {
    let text = b.lines.join('\n').trim();
    if (!text) continue;
    if (b.private) text = `[private]${text}`; // continuation of a block opened in an earlier entry
    items.push(...makeItems(source, 'note', b.date, text, allPrivate));
  }
  return items;
}

/** RFC-4180-ish CSV parser (quotes, escaped quotes, newlines in quotes). */
export function parseCSVRows(content) {
  const rows = [];
  let row = [], field = '', quoted = false;
  const s = String(content).replace(/\r\n?/g, '\n');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((f) => f.trim() !== ''));
}

function recordsToItems(records, source, kind, allPrivate) {
  const items = [];
  for (const rec of records.slice(0, MAX_ITEMS_PER_FILE)) {
    const keys = Object.keys(rec);
    const dateKey = keys.find((k) => /date|time|start|day|when/i.test(k));
    const amountKey = keys.find((k) => /amount|cost|price|spent|total|value|hours|minutes|duration/i.test(k));
    const privKey = keys.find((k) => /^private$/i.test(k));
    const catKey = keys.find((k) => /^(category|type|tag|project)$/i.test(k));
    const isPrivate = allPrivate || (privKey && /^(1|true|yes|y)$/i.test(String(rec[privKey]).trim()));
    const text = keys
      .filter((k) => k !== privKey && rec[k] !== '' && rec[k] != null)
      .map((k) => `${k}: ${typeof rec[k] === 'object' ? JSON.stringify(rec[k]) : rec[k]}`)
      .join('; ');
    const amount = amountKey ? parseFloat(String(rec[amountKey]).replace(/[^\d.-]/g, '')) : NaN;
    const meta = Number.isFinite(amount) ? { amount, amountLabel: amountKey } : {};
    if (catKey && rec[catKey]) meta.category = String(rec[catKey]).trim().slice(0, 40);
    items.push(...makeItems(source, kind, dateKey ? findDate(String(rec[dateKey])) : findDate(text), text, isPrivate, meta));
  }
  return items;
}

export function parseCSV(content, source, allPrivate = false) {
  const [header, ...rows] = parseCSVRows(content);
  if (!header) return [];
  const names = header.map((h, i) => h.trim() || `col${i + 1}`);
  const records = rows.map((r) => Object.fromEntries(names.map((n, i) => [n, (r[i] ?? '').trim()])));
  return recordsToItems(records, source, 'record', allPrivate);
}

export function parseJSON(content, source, allPrivate = false) {
  const data = JSON.parse(content);
  const arr = Array.isArray(data) ? data : Object.values(data).find(Array.isArray) || [data];
  const records = arr.map((x) => (x && typeof x === 'object' ? x : { value: x }));
  return recordsToItems(records, source, 'record', allPrivate);
}

/** Calendar exports (.ics): one item per event, with duration in hours. */
export function parseICS(content, source, allPrivate = false) {
  const unfolded = String(content).replace(/\r\n?/g, '\n').replace(/\n[ \t]/g, '');
  const items = [];
  const events = unfolded.split('BEGIN:VEVENT').slice(1, MAX_ITEMS_PER_FILE + 1);
  const field = (ev, name) => {
    const m = ev.match(new RegExp(`^${name}[^:\\n]*:(.*)$`, 'm'));
    return m ? m[1].replace(/\\n/g, ' ').replace(/\\([,;\\])/g, '$1').trim() : '';
  };
  const toDate = (v) => {
    const m = v.match(/(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2}))?/);
    return m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0))) : null;
  };
  for (const ev of events) {
    const start = toDate(field(ev, 'DTSTART'));
    const end = toDate(field(ev, 'DTEND'));
    const summary = field(ev, 'SUMMARY') || 'Untitled event';
    const desc = field(ev, 'DESCRIPTION');
    const hours = start && end ? Math.max(0, Math.round(((end - start) / 36e5) * 10) / 10) : null;
    const isPrivate = allPrivate || /^CLASS:(PRIVATE|CONFIDENTIAL)/m.test(ev);
    const text = `Calendar event: ${summary}${hours ? ` (${hours}h)` : ''}${desc ? ` — ${desc}` : ''}`;
    const date = start ? start.toISOString().slice(0, 10) : null;
    items.push(...makeItems(source, 'calendar', date, text, isPrivate, hours ? { hours } : {}));
  }
  return items;
}

/** Dispatch on file extension. Throws on unsupported types. */
export function parseFile(name, content, { allPrivate = false } = {}) {
  const ext = name.toLowerCase().split('.').pop();
  let items;
  if (ext === 'csv') items = parseCSV(content, name, allPrivate);
  else if (ext === 'ics') items = parseICS(content, name, allPrivate);
  else if (ext === 'json') items = parseJSON(content, name, allPrivate);
  else if (['txt', 'md', 'markdown', 'log'].includes(ext)) items = parseText(content, name, allPrivate);
  else throw new Error(`Unsupported file type: .${ext}`);
  return items.slice(0, MAX_ITEMS_PER_FILE);
}

/** Give every item a stable short id (E1, E2, ...) sorted by date. */
export function assignIds(items) {
  return [...items]
    .sort((a, b) => (a.date || '9999').localeCompare(b.date || '9999'))
    .map((item, i) => ({ ...item, id: `E${i + 1}` }));
}

/**
 * Parse a page selection like "2, 5-7, 10" into a sorted array of page numbers (1-based).
 * Throws on anything malformed or out of range so a typo never silently exposes a page.
 */
export function parsePageRanges(input, maxPage) {
  const text = String(input || '').trim();
  if (!text) return [];
  const pages = new Set();
  for (const part of text.split(',').map((p) => p.trim()).filter(Boolean)) {
    const m = part.match(/^(\d+)\s*(?:-\s*(\d+))?$/);
    if (!m) throw new Error(`"${part}" is not a page or range`);
    const from = +m[1];
    const to = m[2] ? +m[2] : from;
    if (from < 1 || to < from || to > maxPage) throw new Error(`"${part}" is outside pages 1-${maxPage}`);
    for (let p = from; p <= to; p++) pages.add(p);
  }
  return [...pages].sort((a, b) => a - b);
}
