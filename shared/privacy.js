// Privacy helpers shared by browser and server (pure ESM, no dependencies).
// A user can hide content three ways:
//   1. Wrap any part of a document in [private] ... [/private]
//   2. Tick "Whole file is private" on upload
//   3. Toggle the lock on any individual evidence item
// Private content is NEVER sent to the AI. The server re-applies these filters
// as a second line of defence.

const BLOCK = /\[private\]([\s\S]*?)\[\/private\]/gi;
const OPEN_TAG = '[private]';

/** Split text into the part that may be analysed and the part that must stay private. */
export function splitPrivate(text = '') {
  const privateParts = [];
  let publicText = String(text).replace(BLOCK, (_, inner) => {
    privateParts.push(inner.trim());
    return ' ';
  });
  // An unclosed [private] hides everything after it (fail closed).
  const open = publicText.toLowerCase().indexOf(OPEN_TAG);
  if (open !== -1) {
    privateParts.push(publicText.slice(open + OPEN_TAG.length).trim());
    publicText = publicText.slice(0, open);
  }
  // Remove any stray closing tags.
  publicText = publicText.replace(/\[\/private\]/gi, ' ');
  return {
    publicText: publicText.replace(/[ \t]{2,}/g, ' ').trim(),
    privateText: privateParts.filter(Boolean).join('\n'),
  };
}

/** Items that are safe to send to the AI: no locked items, no private blocks, no empty text. */
export function publicOnly(items = []) {
  return items
    .filter((item) => item && !item.private)
    .map((item) => ({ ...item, text: splitPrivate(item.text).publicText }))
    .filter((item) => item.text.length > 0);
}

const words = (s) => String(s).toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean);

/**
 * Leak guard: returns 5-word phrases from private texts that appear in `output`.
 * Runs in the browser (where private text lives) before a story is shown or shared.
 */
export function findLeaks(output, privateTexts = [], n = 5) {
  const haystack = ` ${words(output).join(' ')} `;
  const leaks = new Set();
  for (const text of privateTexts) {
    const w = words(text);
    for (let i = 0; i + n <= w.length; i++) {
      const phrase = w.slice(i, i + n).join(' ');
      if (haystack.includes(` ${phrase} `)) leaks.add(phrase);
    }
  }
  return [...leaks];
}
