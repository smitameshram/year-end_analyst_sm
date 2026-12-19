// Focus tab: one life area in one year. Numbers and chart are instant (code);
// the AI adds verified wins, struggles, actions and signals to track.

import { $, h, announce, busy, kpi, meter, emptyState } from '../dom.js';
import { state, S, save, scopedItems, itemsFor, aiItems, label, fingerprint } from '../store.js';
import { api } from '../api.js';
import { refresh } from '../render.js';
import { monthChart, chartLegend } from '../charts.js';
import { evidenceChip } from '../evidence.js';
import { publicOnly } from '/shared/privacy.js';
import { computeStats, matchesTheme, yearsIn, THEMES } from '/shared/stats.js';

const AREA_ICONS = { Work: '💼', Health: '💪', Relationships: '🤝', Money: '💰', Rest: '🌴', Growth: '🌱' };

const bulletList = (items) => (items.length
  ? h('ul', { class: 'bullets' }, items.map((b) => h('li', {}, h('span', {}, b.text), h('span', { class: 'chips' }, b.evidence.map(evidenceChip)))))
  : h('p', { class: 'muted small' }, 'Nothing well-supported'));

function areaPicker(area) {
  $('areas').replaceChildren(...Object.keys(THEMES).map((a) => h('button', {
    type: 'button', role: 'radio', 'aria-checked': String(a === area), class: a === area ? 'on' : '',
    onclick: () => { state.area = a; save(); refresh('panel-focus'); },
  }, h('span', { 'aria-hidden': 'true' }, AREA_ICONS[a]), ` ${a}`)));
}

/** Share of entries mentioning the area, this year vs the previous year (percentage points). */
function shareDelta(area, share) {
  if (state.year === 'all') return null;
  const years = yearsIn(state.items);
  const prev = years[years.indexOf(state.year) + 1];
  if (!prev) return null;
  const prevAll = publicOnly(itemsFor(prev));
  const prevShare = prevAll.length ? prevAll.filter((i) => matchesTheme(i, area)).length / prevAll.length : 0;
  return { prev, pts: Math.round((share - prevShare) * 100) };
}

function aiCard(area, count) {
  const res = S().focus?.[area];
  const fresh = res && S().fingerprint === fingerprint(state.year);
  const btn = h('button', { type: 'button', class: 'primary', disabled: count < 2 }, fresh ? 'Refresh' : 'Get insights');
  btn.addEventListener('click', () => busy(btn, 'Analysing…', async () => {
    const r = await api('focus', { items: aiItems(), area, label: label() });
    S().focus = { ...S().focus, [area]: r };
    S().fingerprint = fingerprint(state.year);
    save();
    refresh('panel-focus');
    announce(`${area} insights ready`);
  }));
  const card = h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', {}, '✨ AI focus'), btn));
  if (count < 2) {
    card.append(h('p', { class: 'muted small' }, `Only ${count} ${area} entr${count === 1 ? 'y' : 'ies'} for ${label()}. Add more data to analyse this area.`));
  } else if (fresh) {
    card.append(
      h('div', { class: 'focus-head' }, h('h3', {}, res.headline), meter(res.confidence)),
      h('div', { class: 'focus-grid' },
        h('div', { class: 'fcol wins' }, h('h4', {}, '✅ Wins'), bulletList(res.wins)),
        h('div', { class: 'fcol struggles' }, h('h4', {}, '⚠ Struggles'), bulletList(res.struggles)),
        h('div', { class: 'fcol act' }, h('h4', {}, '🎯 Actions'), bulletList(res.actions)),
        h('div', { class: 'fcol track' }, h('h4', {}, '📏 Track'), h('ul', { class: 'bullets' }, res.track.map((t) => h('li', {}, t))))),
      h('p', { class: 'honesty' },
        res.removedUnverified ? `🛡 Removed ${res.removedUnverified} unverifiable bullet(s)` : '🛡 Every bullet matched a quote in your data',
        ` · ${res.entries} entries analysed`));
  } else {
    card.append(h('p', { class: 'muted small' }, `Wins, struggles, actions and what to track for ${area} in ${label()}.`));
  }
  return card;
}

export function renderFocus() {
  const area = state.area;
  areaPicker(area);
  const box = $('focus');
  const all = publicOnly(scopedItems());
  if (!all.length) { box.replaceChildren(emptyState('🎯', 'Add data first, or try the demo data')); return; }
  const items = all.filter((i) => matchesTheme(i, area));
  const { months } = computeStats(items);
  const share = items.length / all.length;
  const delta = shareDelta(area, share);
  const sign = (n) => (n > 0 ? `▲ +${n}` : n < 0 ? `▼ ${n}` : '= 0');
  box.replaceChildren(
    h('div', { class: 'kpis' }, ...[
      kpi(items.length, `${area} entries`),
      kpi(`${Math.round(share * 100)}%`, `of ${label()}`),
      kpi(months.reduce((n, m) => n + m.energy, 0), 'Energy words'),
      kpi(months.reduce((n, m) => n + m.drain, 0), 'Drain words'),
      delta ? kpi(`${sign(delta.pts)} pts`, `share vs ${delta.prev}`, true) : null,
    ].filter(Boolean)),
    h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', {}, `${AREA_ICONS[area]} ${area} by month`), chartLegend()), monthChart(items)),
    aiCard(area, items.length),
    h('details', { class: 'card evidence-box' },
      h('summary', {}, h('h2', {}, `${area} entries `, h('span', { class: 'muted' }, `(${items.length})`))),
      h('ol', { class: 'evidence-list' }, items.slice(0, 60).map((i) => h('li', { class: 'ev' },
        h('span', { class: 'ev-id' }, i.id), h('span', { class: 'ev-date' }, i.date || '—'), h('p', { class: 'ev-text', title: i.text }, i.text))))));
}
