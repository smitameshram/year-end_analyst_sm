// Chart builders. All numbers are computed in code (no AI); each chart has a
// screen-reader table or text alternative and hover/focus tooltips.

import { $, h, fmt, monthName } from './dom.js';
import { computeStats } from '/shared/stats.js';

const tip = () => $('tooltip');

export function showTip(e, title, rows) {
  const t = tip();
  t.replaceChildren(h('b', {}, title), ...rows.map(([k, v]) => h('div', { class: 'row' }, h('span', {}, k), h('span', {}, v))));
  t.hidden = false;
  const r = (e.currentTarget || e.target).getBoundingClientRect();
  t.style.left = `${Math.min(window.innerWidth - 160, r.left + r.width / 2 - 60)}px`;
  t.style.top = `${r.top - t.offsetHeight - 8}px`;
}
export const hideTip = () => { tip().hidden = true; };

/** Tooltip handlers for both mouse and keyboard users. */
export const tipHandlers = (title, rows) => ({
  onmouseenter: (e) => showTip(e, title, rows), onmouseleave: hideTip,
  onfocus: (e) => showTip(e, title, rows), onblur: hideTip,
});

export const chartLegend = () => h('span', { class: 'legend' },
  h('span', {}, h('i', { class: 'key energy' }), 'Energy ↑'), h('span', {}, h('i', { class: 'key drain' }), 'Drain ↓'));

/** Diverging monthly chart: energy words up, drain words down. Pass precomputed months to avoid recounting. */
export function monthChart(items, months = computeStats(items).months) {
  if (!months.length) return h('div', { class: 'empty' }, h('span', { class: 'big', 'aria-hidden': 'true' }, '📈'), 'No dated entries');
  const multiYear = new Set(months.map((m) => m.month.slice(0, 4))).size > 1;
  const max = Math.max(1, ...months.map((m) => Math.max(m.energy, m.drain)));
  const chart = h('div', { class: 'mchart', role: 'img', 'aria-label': 'Monthly energy and drain words; see table for values' });
  for (const m of months) {
    const up = h('div', { class: 'mbar energy' });
    const down = h('div', { class: 'mbar drain' });
    up.style.setProperty('--h', `${(m.energy / max) * 100}%`);
    down.style.setProperty('--h', `${(m.drain / max) * 100}%`);
    const rows = [['Energy words', m.energy], ['Drain words', m.drain], ['Entries', m.items]];
    if (m.amount) rows.push(['Spend', fmt(m.amount)]);
    const name = monthName(m.month);
    chart.append(h('div', { class: 'mcol', tabindex: 0, ...tipHandlers(`${name} ${m.month.slice(0, 4)}`, rows) },
      h('div', { class: 'mtop' }, up), h('div', { class: 'mbase' }), h('div', { class: 'mbot' }, down),
      h('div', { class: 'mlab' }, multiYear ? `${name} '${m.month.slice(2, 4)}` : name)));
  }
  const table = h('table', { class: 'sr-only' },
    h('caption', {}, 'Monthly energy versus drain'),
    h('tr', {}, h('th', {}, 'Month'), h('th', {}, 'Energy words'), h('th', {}, 'Drain words'), h('th', {}, 'Entries')),
    months.map((m) => h('tr', {}, h('td', {}, m.month), h('td', {}, m.energy), h('td', {}, m.drain), h('td', {}, m.items))));
  return h('div', {}, chart, table);
}

/** Horizontal bars for one series: one color, no legend, values labelled directly. */
export function hbars(rows, valueFmt = String) {
  if (!rows.length) return h('div', { class: 'empty small' }, 'No data');
  const max = Math.max(1, ...rows.map((r) => r.value));
  return h('div', { class: 'hbars', role: 'list' }, rows.map((r) => {
    const bar = h('div', { class: 'hbar' });
    bar.style.setProperty('--w', `${Math.max(2, (r.value / max) * 100)}%`);
    return h('div', { class: 'hrow', role: 'listitem' },
      h('span', { class: 'hlabel' }, r.label), h('div', { class: 'htrack', 'aria-hidden': 'true' }, bar), h('span', { class: 'hval' }, valueFmt(r.value)));
  }));
}
