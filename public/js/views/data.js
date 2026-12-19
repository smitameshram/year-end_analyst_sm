// Data tab: bring data in, see tiles and charts, review and lock evidence.

import { $, h, announce, debounce, fmt, kpi, monthName } from '../dom.js';
import { state, S, save, scopedItems, publicScoped, publicFor, label, resetState, invalidateChangedYears, markChanged } from '../store.js';
import { refresh } from '../render.js';
import { monthChart, chartLegend, hbars } from '../charts.js';
import { filesToItems } from '../ingest.js';
import { assignIds, parseFile, parseText } from '/shared/parsers.js';
import { computeStats, computeThemes, spendByCategory, yearsIn, compareYears } from '/shared/stats.js';
import { DEMO_JOURNAL, DEMO_EXPENSES, DEMO_CALENDAR, DEMO_JOURNAL_2025 } from '/demo-data.js';

const PAGE = 100;
let shown = PAGE;

/** Merge new items, re-number, and invalidate only the years whose data changed. */
export function addItems(newItems) {
  state.items = assignIds([...state.items.map(({ id: _id, ...rest }) => rest), ...newItems]);
  markChanged();
  invalidateChangedYears();
  const years = yearsIn(state.items);
  if (state.year !== 'all' && !years.includes(state.year)) state.year = years[0] || 'all';
  shown = PAGE;
  save();
  refresh();
  announce(`${newItems.length} evidence items added.`);
}

function togglePrivate(id) {
  const item = state.items.find((i) => i.id === id);
  item.private = !item.private;
  markChanged();
  save();
  refresh();
  announce(`${id} is now ${item.private ? 'private' : 'shared with the AI'}.`);
}

/** Header year selector (rendered on every refresh). */
export function renderYears() {
  const years = yearsIn(state.items);
  $('year').replaceChildren(h('option', { value: 'all' }, 'All years'), ...years.map((y) => h('option', { value: y }, y)));
  $('year').value = years.includes(state.year) ? state.year : 'all';
  state.year = $('year').value;
}

function renderCounts(items, months) {
  const priv = items.filter((i) => i.private).length;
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

const STATUS = { better: ['▲', 'Better'], worse: ['▼', 'Worse'], same: ['=', 'Same'], shift: ['↔', 'Shifted'] };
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
  const { rows, counts } = compareYears(publicFor(prev), publicFor(cur));
  if (!rows.length) return;
  const mini = (status, n) => h('div', { class: `ymini ${status}` },
    h('span', { class: 'ymini-v' }, `${STATUS[status][0]} ${n}`), h('span', { class: 'ymini-l' }, STATUS[status][1]));
  const list = h('div', { class: 'yoy-list', role: 'table', 'aria-label': `Change from ${prev} to ${cur}` },
    h('div', { class: 'yoy-row head', role: 'row' },
      h('span', { role: 'columnheader' }, 'Measure'), h('span', { role: 'columnheader', class: 'num' }, prev),
      h('span', { role: 'columnheader', class: 'center' }, 'Change'), h('span', { role: 'columnheader', class: 'num' }, cur),
      h('span', { role: 'columnheader' }, h('span', { class: 'sr-only' }, 'Verdict'))),
    rows.map((r) => {
      const bar = h('div', { class: `ybar ${r.status} ${r.change < 0 ? 'neg' : 'pos'}` });
      bar.style.setProperty('--w', `${Math.min(Math.abs(r.change), 1) * 50}%`);
      const pct = `${r.change > 0 ? '+' : ''}${Math.round(r.change * 100)}%`;
      return h('div', { class: 'yoy-row', role: 'row' },
        h('span', { role: 'cell' }, r.label),
        h('span', { role: 'cell', class: 'num muted' }, fmtMetric(r.prev, r.fmt)),
        h('span', { role: 'cell', class: 'ytrack', title: pct }, h('span', { class: 'sr-only' }, pct), h('i', { class: 'ymid' }), bar),
        h('span', { role: 'cell', class: 'num' }, fmtMetric(r.cur, r.fmt)),
        h('span', { role: 'cell', class: `ystatus ${r.status}` }, `${STATUS[r.status][0]} ${r.status === 'same' ? 'Same' : pct}`));
    }));
  box.append(h('div', { class: 'card' },
    h('div', { class: 'card-head' }, h('h2', {}, `${prev} → ${cur}: what changed`),
      h('div', { class: 'ymini-row' }, mini('better', counts.better), mini('worse', counts.worse), mini('same', counts.same))),
    h('p', { class: 'muted small' }, 'Per-entry rates, so years with more notes compare fairly. Under 10% counts as same.'),
    list));
}

function renderMoreCharts(items, months) {
  if (!state.items.length) { $('more-charts').replaceChildren(); return; }
  const themes = computeThemes(items).filter((t) => t.count > 0);
  const spend = spendByCategory(items).slice(0, 6);
  const hours = months.filter((m) => m.hours > 0);
  const card = (title, sub, body) => h('div', { class: 'card' }, h('h2', {}, title), h('p', { class: 'muted small' }, sub), body);
  $('more-charts').replaceChildren(...[
    card('Life areas', 'Entries mentioning each area', hbars(themes.map((t) => ({ label: t.theme, value: t.count })))),
    spend.length ? card('Spending by category', 'From your expense data', hbars(spend.map((x) => ({ label: x.category, value: x.amount })), fmt)) : null,
    hours.length ? card('Calendar hours', 'Logged event time by month', hbars(hours.map((m) => ({ label: monthName(m.month), value: m.hours })), (v) => `${v}h`)) : null,
  ].filter(Boolean));
}

function renderEvidence() {
  const q = $('filter').value.toLowerCase();
  const matches = scopedItems().filter((i) => !q || `${i.id} ${i.date} ${i.source} ${i.text}`.toLowerCase().includes(q));
  $('evidence-list').replaceChildren(...matches.slice(0, shown).map((i) =>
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

export function renderData() {
  const items = scopedItems();
  const pub = publicScoped();
  const { months } = computeStats(pub); // computed once, shared by tiles and charts
  renderCounts(items, months);
  $('chart-legend').replaceChildren(chartLegend());
  $('chart').replaceChildren(pub.length ? monthChart(pub, months)
    : h('div', { class: 'empty' }, h('span', { class: 'big', 'aria-hidden': 'true' }, '📈'), 'Upload files or try the demo data'));
  renderYearCompare();
  renderMoreCharts(pub, months);
  renderEvidence();
}

export function bindData() {
  const handle = async (files) => {
    const added = await filesToItems(files, $('all-private').checked);
    if (added.length) addItems(added);
  };
  $('files').addEventListener('change', (e) => { handle(e.target.files); e.target.value = ''; });
  const zone = $('panel-data');
  const hint = document.querySelector('.drop');
  zone.addEventListener('dragover', (e) => { e.preventDefault(); hint.classList.add('over'); });
  zone.addEventListener('dragleave', () => hint.classList.remove('over'));
  zone.addEventListener('drop', (e) => { e.preventDefault(); hint.classList.remove('over'); handle(e.dataTransfer.files); });
  $('add-paste').addEventListener('click', () => {
    const text = $('paste').value.trim();
    if (!text) return;
    addItems(parseText(text, 'pasted notes', $('all-private').checked));
    $('paste').value = '';
    $('paste').closest('details').open = false;
  });
  $('demo').addEventListener('click', () => {
    resetState({ year: '2026' });
    addItems([
      ...parseFile('journal-2025.md', DEMO_JOURNAL_2025),
      ...parseFile('journal-2026.md', DEMO_JOURNAL),
      ...parseFile('expenses-2026.csv', DEMO_EXPENSES),
      ...parseFile('calendar-2026.ics', DEMO_CALENDAR),
    ]);
  });
  $('year').addEventListener('change', (e) => { state.year = e.target.value; S(); save(); refresh(); announce(`Showing ${label()}`); });
  $('clear').addEventListener('click', () => {
    if (!confirm('Remove all evidence and results from this browser?')) return;
    resetState(); save(); refresh(); announce('All data cleared.');
  });
  $('filter').addEventListener('input', debounce(() => { shown = PAGE; renderEvidence(); }, 150));
  $('more').addEventListener('click', () => { shown += PAGE; renderEvidence(); });
}
