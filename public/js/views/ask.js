// Ask tab: grounded Q&A (≤60 words) with cited evidence; repeated questions are answered from cache.

import { $, h, announce, busy, toastError, meter } from '../dom.js';
import { state, S, save, aiItems, fingerprint } from '../store.js';
import { api } from '../api.js';
import { evidenceChip } from '../evidence.js';

const SUGGESTIONS = ['Which months drained me most, and why?', 'What gave me the most energy?', 'Where did my money go when I was stressed?', 'What habit actually stuck?'];

export function renderChat() {
  const chat = S().chat;
  $('suggestions').hidden = chat.length > 4;
  $('suggestions').replaceChildren(...SUGGESTIONS.map((s) =>
    h('button', { type: 'button', class: 'chip', onclick: () => { $('question').value = s; $('ask-form').requestSubmit(); } }, s)));
  $('chat').replaceChildren(...chat.map((m) => (m.role === 'user'
    ? h('div', { class: 'msg user' }, h('span', { class: 'sr-only' }, 'You: '), m.text)
    : h('div', { class: 'msg bot' },
      h('p', {}, h('span', { class: 'sr-only' }, 'Analyst: '), m.text),
      h('div', { class: 'chips' }, meter(m.confidence || 'low'),
        m.insufficientEvidence ? h('span', { class: 'tag warn' }, 'Not enough evidence') : null,
        !m.verified ? h('span', { class: 'tag warn' }, 'Unverified') : null,
        m.cached ? h('span', { class: 'tag info' }, '⚡ cached') : null,
        (m.evidence || []).map(evidenceChip))))));
  $('chat').scrollTop = $('chat').scrollHeight;
}

/** Same question on unchanged data → reuse the earlier answer (no AI call). */
function cachedAnswer(question) {
  const chat = S().chat;
  if (S().fingerprint !== fingerprint(state.year)) return null;
  const i = chat.findIndex((m, k) => m.role === 'user' && m.text.toLowerCase() === question.toLowerCase() && chat[k + 1]?.role === 'assistant');
  return i === -1 ? null : chat[i + 1];
}

export function bindAsk() {
  $('ask-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const question = $('question').value.trim();
    if (question.length < 3) return;
    if (!aiItems().length) { toastError('Add some non-private data first.'); return; }
    const scope = S();
    $('question').value = '';
    const hit = cachedAnswer(question);
    if (hit) {
      scope.chat.push({ role: 'user', text: question }, { ...hit, cached: true });
      save(); renderChat(); announce('Answered from cache');
      return;
    }
    scope.fingerprint ||= fingerprint(state.year);
    const history = scope.chat.slice(-6).map((m) => ({ role: m.role, text: m.text.slice(0, 3000) }));
    scope.chat.push({ role: 'user', text: question });
    renderChat();
    busy(e.submitter || e.target.querySelector('button'), 'Thinking…', async () => {
      try {
        const r = await api('ask', { items: aiItems(), question, history });
        scope.chat.push({ role: 'assistant', text: r.answer, evidence: r.evidence, confidence: r.confidence, insufficientEvidence: r.insufficientEvidence, verified: r.verified });
        announce(r.answer);
      } catch (err) {
        scope.chat.pop();
        throw err;
      } finally { save(); renderChat(); }
    });
  });
}
