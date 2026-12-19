// Evidence chips: every AI claim links back to the user's own entry, with the quoted words highlighted.

import { $, h } from './dom.js';
import { state, privateIds } from './store.js';

export function openEvidence(e) {
  const item = state.items.find((i) => i.id === e.id);
  $('dlg-title').textContent = `Evidence ${e.id}`;
  $('dlg-meta').textContent = item ? `${item.date || 'undated'} · ${item.source}` : 'Not found';
  const box = $('dlg-text');
  box.replaceChildren();
  if (item) {
    const idx = item.text.toLowerCase().indexOf(String(e.quote).toLowerCase());
    if (idx >= 0) box.append(item.text.slice(0, idx), h('mark', {}, item.text.slice(idx, idx + e.quote.length)), item.text.slice(idx + e.quote.length));
    else box.append(item.text, h('p', { class: 'muted small' }, `Quoted: “${e.quote}”`));
  }
  $('evidence-dialog').showModal();
}

/** A clickable chip for one citation; flags items the user has since made private. */
export function evidenceChip(e) {
  const isPriv = privateIds().has(e.id);
  return h('button', {
    type: 'button', class: `chip ${isPriv ? 'warn' : ''}`, title: `"${e.quote}"`,
    'aria-label': `Open evidence ${e.id}${isPriv ? ' (private)' : ''}`, onclick: () => openEvidence(e),
  }, `${e.id}${isPriv ? ' 🔒' : ''}`);
}
