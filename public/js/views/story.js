// Story tab: shareable write-up from approved insights only, checked by the local leak guard.

import { $, h, announce, busy, toastError, emptyState } from '../dom.js';
import { state, S, save, label, insightPayload } from '../store.js';
import { api } from '../api.js';
import { refresh } from '../render.js';
import { allInsights, citesPrivate } from './insights.js';
import { findLeaks, splitPrivate } from '/shared/privacy.js';

const toMarkdown = (s) => `# ${s.title}\n\n${s.story}\n\n## Highlights\n${s.highlights.map((x) => `- ${x}`).join('\n')}\n`;

/** Private text lives only in this browser, so the leak check runs here. */
const privateTexts = () => state.items.filter((i) => i.private).map((i) => i.text)
  .concat(state.items.map((i) => splitPrivate(i.text).privateText).filter(Boolean));

function download(md) {
  const a = h('a', { href: URL.createObjectURL(new Blob([md], { type: 'text/markdown' })), download: 'year-in-review.md' });
  a.click();
  URL.revokeObjectURL(a.href);
}

export function renderStory() {
  const box = $('story');
  const s = S().story;
  if (!s) { box.replaceChildren(emptyState('📖', S().analysis ? 'Write a story from the insights marked “In story”' : 'Run Insights first')); return; }
  const leaks = findLeaks(`${s.title} ${s.story} ${s.highlights.join(' ')}`, privateTexts());
  const md = toMarkdown(s);
  const blocked = leaks.length > 0;
  box.replaceChildren(h('article', { class: 'card story' },
    h('h3', {}, s.title),
    s.story.split(/\n\s*\n/).map((p) => h('p', {}, p.replace(/[*_#]/g, ''))),
    h('div', { class: 'chips' }, s.highlights.map((x) => h('span', { class: 'tag' }, x))),
    blocked ? h('p', { class: 'error', role: 'alert' }, `⚠ ${leaks.length} private phrase(s) detected, sharing disabled`)
      : h('p', { class: 'ok' }, '🛡 Leak guard: no private content'),
    h('div', { class: 'toolbar' },
      h('button', { type: 'button', class: 'primary', disabled: blocked, onclick: async () => {
        try { await navigator.clipboard.writeText(md); announce('Story copied.'); } catch { toastError('Clipboard not available.'); }
      } }, 'Copy'),
      h('button', { type: 'button', disabled: blocked, onclick: () => download(md) }, 'Download'),
      navigator.share ? h('button', { type: 'button', disabled: blocked, onclick: () => navigator.share({ title: s.title, text: md }).catch(() => {}) }, 'Share…') : null)));
}

export function bindStory() {
  $('make-story').addEventListener('click', (e) => {
    const insights = allInsights().filter((i) => !S().excluded[i.id] && !citesPrivate(i));
    if (!insights.length) { toastError('Select at least one insight to include (Insights tab).'); return; }
    busy(e.currentTarget, 'Writing…', async () => {
      S().story = await api('story', {
        insights: insightPayload(insights), label: label(), tone: $('tone').value,
        plan: S().plan?.northStar ? { northStar: S().plan.northStar } : undefined,
      });
      save();
      refresh('panel-story');
      announce('Story ready.');
    });
  });
}
