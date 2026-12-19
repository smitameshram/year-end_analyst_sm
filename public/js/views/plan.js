// Plan tab: a realistic quarterly plan; every goal links to the verified finding behind it.

import { $, h, announce, busy, toastError, emptyState } from '../dom.js';
import { S, save, label, insightPayload } from '../store.js';
import { api } from '../api.js';
import { refresh } from '../render.js';
import { allInsights, citesPrivate } from './insights.js';

export function renderPlan() {
  const box = $('plan');
  const p = S().plan;
  if (!p) { box.replaceChildren(emptyState('🧭', S().analysis ? 'Build a plan from your verified insights' : 'Run Insights first')); return; }
  const byId = Object.fromEntries(allInsights().map((i) => [i.id, i]));
  box.replaceChildren(
    h('div', { class: 'card northstar' }, h('div', { class: 'eyebrow' }, 'North star'), h('h3', {}, p.northStar)),
    h('div', { class: 'quarters' }, p.quarters.map((q) => h('section', { class: 'quarter', 'aria-label': q.quarter },
      h('div', { class: 'q' }, q.quarter), h('h3', {}, q.focus),
      q.goals.map((g) => h('div', { class: 'goal', title: g.why },
        h('h4', {}, g.goal),
        h('div', { class: 'step' }, h('b', {}, 'Start: '), g.firstStep),
        h('div', { class: 'step' }, h('b', {}, 'Measure: '), g.measure),
        g.basedOn.length ? h('div', { class: 'chips' }, g.basedOn.map((id) => h('span', { class: 'tag', title: byId[id]?.detail || '' }, byId[id]?.title || id))) : null))))),
    h('div', { class: 'grid2' },
      h('div', { class: 'card list-card' }, h('h2', {}, '✋ Stop doing'), h('ul', {}, p.stopDoing.map((s) => h('li', {}, s)))),
      h('div', { class: 'card list-card' }, h('h2', {}, '⚠ Watch out for'), h('ul', {}, p.risks.map((s) => h('li', {}, s))))));
}

export function bindPlan() {
  $('make-plan').addEventListener('click', (e) => {
    const insights = allInsights().filter((i) => !citesPrivate(i));
    if (!insights.length) { toastError('Run the analysis first.'); return; }
    busy(e.currentTarget, 'Planning…', async () => {
      S().plan = await api('plan', { insights: insightPayload(insights), label: label() });
      save();
      refresh('panel-plan', 'panel-story');
      announce('Plan ready.');
    });
  });
}
