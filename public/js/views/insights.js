// Insights tab: patterns, turning points and blind spots, each verified against quotes.

import { $, h, announce, busy, toastError, kpi, meter, emptyState, MONTH_NAMES } from '../dom.js';
import { state, S, save, aiItems, label, fingerprint, privateIds, insightPayload } from '../store.js';
import { api } from '../api.js';
import { refresh } from '../render.js';
import { tipHandlers } from '../charts.js';
import { evidenceChip } from '../evidence.js';

export const SECTIONS = [['patterns', 'Patterns', '🔁'], ['turningPoints', 'Turning points', '↪'], ['blindSpots', 'Blind spots', '👁']];
export const allInsights = () => (S().analysis ? SECTIONS.flatMap(([k]) => S().analysis[k]) : []);
export const citesPrivate = (ins) => ins.evidence.some((e) => privateIds().has(e.id));

const fact = (icon, name, text) => (text
  ? h('div', { class: 'fact' }, h('dt', {}, h('span', { 'aria-hidden': 'true' }, icon), name), h('dd', {}, text)) : null);
/** id → date lookup built once per timeline instead of a linear search per citation. */
const dateIndex = () => new Map(state.items.map((i) => [i.id, i.date]));

function challengeForm(ins, key) {
  const form = h('form', { class: 'challenge', hidden: true },
    h('label', { for: `ch-${ins.id}`, class: 'sr-only' }, 'What does this get wrong?'),
    h('textarea', { id: `ch-${ins.id}`, rows: 2, maxlength: 1000, required: true, placeholder: 'What does this miss or get wrong?' }),
    h('button', { type: 'submit', class: 'primary sm' }, 'Re-check'));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const feedback = form.querySelector('textarea').value.trim();
    if (feedback.length < 3) return;
    busy(form.querySelector('button'), 'Checking…', async () => {
      const [insight] = insightPayload([ins]);
      const r = await api('challenge', { items: aiItems(), insight, feedback });
      const list = S().analysis[key];
      const idx = list.findIndex((x) => x.id === ins.id);
      if (r.decision === 'withdrawn' || !r.insight) list.splice(idx, 1);
      else list[idx] = { ...r.insight, note: r.response };
      S().plan = null;
      save();
      refresh('panel-insights', 'panel-plan');
      announce(`Insight ${r.decision}. ${r.response}`);
    });
  });
  return form;
}

function insightCard(ins, key) {
  const form = challengeForm(ins, key);
  const privWarn = citesPrivate(ins);
  return h('article', { class: 'insight', 'aria-labelledby': `t-${ins.id}` },
    h('div', { class: 'insight-head' }, h('h4', { id: `t-${ins.id}` }, ins.title), meter(ins.confidence)),
    ins.happened
      ? h('dl', { class: 'facts' }, fact('📌', 'Happened', ins.happened), fact('🔍', 'Why', ins.why), fact('✅', 'Do', ins.action), fact('📏', 'Track', ins.track))
      : h('p', {}, ins.detail),
    (ins.thinEvidence || ins.revised || privWarn) ? h('div', { class: 'tags' },
      ins.thinEvidence ? h('span', { class: 'tag warn' }, 'Thin evidence') : null,
      ins.revised ? h('span', { class: 'tag info' }, 'Revised') : null,
      privWarn ? h('span', { class: 'tag warn' }, '🔒 Cites private item') : null) : null,
    ins.note ? h('p', { class: 'note' }, ins.note) : null,
    h('div', { class: 'chips' }, ins.evidence.map(evidenceChip)),
    h('div', { class: 'actions' },
      h('button', { type: 'button', class: 'ghost sm', 'aria-expanded': 'false', onclick: (e) => {
        form.hidden = !form.hidden;
        e.currentTarget.setAttribute('aria-expanded', String(!form.hidden));
        if (!form.hidden) form.querySelector('textarea').focus();
      } }, 'Challenge'),
      h('label', { class: 'check' },
        h('input', { type: 'checkbox', checked: !S().excluded[ins.id] && !privWarn, disabled: privWarn,
          onchange: (e) => { S().excluded[ins.id] = !e.target.checked; save(); refresh('panel-story'); } }), 'In story')),
    form);
}

function timeline(points) {
  const dates = dateIndex();
  const dated = points.map((p) => ({ p, date: p.evidence.map((e) => dates.get(e.id)).filter(Boolean).sort()[0] })).filter((x) => x.date);
  if (!dated.length) return null;
  const pos = (d) => ((Number(d.slice(5, 7)) - 1) + (Number(d.slice(8, 10)) - 1) / 31) / 12 * 100;
  const tl = h('div', { class: 'timeline', role: 'list', 'aria-label': 'Turning points timeline' }, h('div', { class: 'tl-track' }));
  MONTH_NAMES.forEach((m, i) => { const el = h('span', { class: 'tl-month', 'aria-hidden': 'true' }, m); el.style.left = `${(i + 0.5) / 12 * 100}%`; tl.append(el); });
  dated.forEach(({ p, date }, i) => {
    const left = `${pos(date)}%`;
    const rows = [['Date', date], ['Confidence', p.confidence]];
    const dot = h('button', { type: 'button', class: 'tl-dot', role: 'listitem', 'aria-label': `${date}: ${p.title}`, ...tipHandlers(p.title, rows),
      onclick: () => document.getElementById(`t-${p.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }) });
    dot.style.left = left;
    const text = h('span', { class: 'tl-label', 'aria-hidden': 'true' }, p.title);
    text.style.left = left;
    if (i % 2) text.style.top = '62px';
    tl.append(dot, text);
  });
  return h('div', { class: 'card' }, h('h2', {}, 'Turning points'), tl);
}

export function renderInsights() {
  const box = $('insights');
  const a = S().analysis;
  $('analyze').textContent = a ? 'Re-analyse' : 'Analyse';
  if (!a) {
    box.replaceChildren(emptyState('✨', state.items.length ? 'Click Analyse to find patterns in your year' : 'Add data first, or try the demo data'));
    return;
  }
  const total = a.patterns.length + a.turningPoints.length + a.blindSpots.length;
  const sum = typeof a.summary === 'string' ? { happened: a.summary } : a.summary;
  box.replaceChildren(...[
    S().analysedAt ? h('p', { class: 'cache-note' }, `⚡ Cached for ${label()} · ${new Date(S().analysedAt).toLocaleDateString()} · reused until this year's data changes`) : null,
    h('div', { class: 'kpis' },
      kpi(a.patterns.length, 'Patterns'), kpi(a.turningPoints.length, 'Turning points'), kpi(a.blindSpots.length, 'Blind spots'),
      kpi(`${total}/${total + a.removedUnverified.length}`, 'Claims verified', true)),
    h('div', { class: 'summary-grid' },
      [['📌', 'What happened', sum.happened], ['🔍', 'Pattern', sum.pattern], ['✅', 'Improve', sum.improve], ['👀', 'Watch', sum.watch]]
        .filter(([, , t]) => t)
        .map(([icon, name, t]) => h('div', { class: 'sum' }, h('div', { class: 'sum-l' }, h('span', { 'aria-hidden': 'true' }, icon), name), h('p', {}, t)))),
    timeline(a.turningPoints),
    ...SECTIONS.filter(([key]) => a[key].length).flatMap(([key, title, icon]) => [
      h('h2', { class: 'section-title' }, h('span', { 'aria-hidden': 'true' }, icon), ` ${title}`, h('span', { class: 'count' }, a[key].length)),
      h('div', { class: 'cards' }, a[key].map((ins) => insightCard(ins, key))),
    ]),
    h('div', { class: 'card honesty' },
      h('span', {}, a.removedUnverified.length ? `🛡 Removed ${a.removedUnverified.length} unverifiable claim(s)` : '🛡 Every claim matched a quote in your data'),
      a.dataGaps.length ? h('span', { title: a.dataGaps.join('\n') }, `· ${a.dataGaps.length} data gap(s) noted`) : null,
      h('span', {}, `· ${a.analysedItems} entries analysed`)),
  ].filter(Boolean));
}

export function bindInsights() {
  $('analyze').addEventListener('click', (e) => {
    if (aiItems().length < 3) { toastError('Add at least 3 non-private items first.'); return; }
    const button = e.currentTarget;
    busy(button, 'Analysing…', async () => {
      const scope = S();
      scope.analysis = await api('analyze', { items: aiItems(), label: label() });
      scope.fingerprint = fingerprint(state.year);
      scope.analysedAt = Date.now();
      scope.plan = null; scope.story = null; scope.excluded = {};
      save();
      refresh('panel-insights', 'panel-plan', 'panel-story');
      announce('Analysis ready.');
    }).then(() => { button.textContent = S().analysis ? 'Re-analyse' : 'Analyse'; });
  });
}
