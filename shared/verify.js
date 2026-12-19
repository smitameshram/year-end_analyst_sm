// Anti-hallucination layer. The AI must cite evidence ids AND quote the item.
// Anything we cannot match against the user's real data is removed, and
// confidence is capped by how much evidence actually survived.

export const normalize = (s = '') =>
  String(s).toLowerCase().replace(/[\u2018\u2019\u201c\u201d"'`]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** True if the quote really comes from the text (exact, or ≥80% of its meaningful words). */
const normalizedText = new WeakMap(); // item object → normalised text, so long texts are normalised once

export function quoteMatches(quote, text) {
  const q = normalize(quote);
  const t = typeof text === 'string' ? normalize(text) : text.normalized;
  if (!q) return false;
  if (t.includes(q)) return true;
  const qWords = q.split(' ').filter((w) => w.length > 3);
  if (qWords.length < 3) return false;
  const tWords = new Set(t.split(' '));
  return qWords.filter((w) => tWords.has(w)).length / qWords.length >= 0.8;
}

const RANK = { low: 0, medium: 1, high: 2 };
const LEVELS = ['low', 'medium', 'high'];

/** Confidence can never exceed what the number of verified citations supports. */
export function capConfidence(claimed, citationCount) {
  const max = citationCount >= 3 ? 2 : citationCount === 2 ? 1 : 0;
  const c = RANK[claimed] ?? 0;
  return LEVELS[Math.min(c, max)];
}

/** Keep only citations that exist and whose quote is found in the cited item. */
export function verifyCitations(evidence = [], evidenceById) {
  const seen = new Set();
  return evidence.filter((e) => {
    const item = e && evidenceById.get(e.id);
    if (!item || seen.has(e.id)) return false;
    if (!normalizedText.has(item)) normalizedText.set(item, { normalized: normalize(item.text) });
    if (!quoteMatches(e.quote, normalizedText.get(item))) return false;
    seen.add(e.id);
    return true;
  });
}

/**
 * Verify a list of claims. Claims with no surviving evidence are dropped.
 * Returns { kept, rejected } where rejected lists the titles that were removed.
 */
export function verifyClaims(claims = [], evidenceById, prefix = 'C') {
  const kept = [];
  const rejected = [];
  for (const claim of claims) {
    const evidence = verifyCitations(claim.evidence, evidenceById);
    if (!evidence.length) {
      rejected.push(claim.title || 'Untitled claim');
      continue;
    }
    const confidence = capConfidence(claim.confidence, evidence.length);
    kept.push({
      ...claim,
      id: `${prefix}${kept.length + 1}`,
      evidence,
      confidence,
      thinEvidence: evidence.length < 2 || confidence === 'low',
    });
  }
  return { kept, rejected };
}
