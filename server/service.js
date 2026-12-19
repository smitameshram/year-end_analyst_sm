// Business logic. Every function takes the AI `generate` function as a
// parameter so it can be unit-tested with a fake model.

import { publicOnly } from '../shared/privacy.js';
import { verifyClaims, verifyCitations, capConfidence } from '../shared/verify.js';
import { computeStats, statsSummary, matchesTheme } from '../shared/stats.js';
import { selectForAnalysis, selectForQuestion, formatItem } from './evidence.js';
import { SYSTEM, ANALYSIS_SCHEMA, ANSWER_SCHEMA, CHALLENGE_SCHEMA, PLAN_SCHEMA, STORY_SCHEMA, FOCUS_SCHEMA, EXTRACT_SCHEMA, EXTRACT_SYSTEM, evidenceBlock } from './prompts.js';
import { findDate } from '../shared/parsers.js';

export const MAX_ANSWER_WORDS = 60;

/** Hard cap on answer length, whatever the model returns. */
export function limitWords(text, max = MAX_ANSWER_WORDS) {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean);
  return words.length <= max ? words.join(' ') : `${words.slice(0, max).join(' ').replace(/[,;:]$/, '')}…`;
}

/** Older clients and plan/story prompts use a single `detail` string. */
const withDetail = (c) => ({ ...c, detail: c.detail || [c.happened, c.why].filter(Boolean).join(' ') });

/** Defence in depth: drop anything private even if the browser sent it. */
function prepare(items) {
  const safe = publicOnly(items);
  return { safe, byId: new Map(safe.map((i) => [i.id, i])) };
}

export async function analyze({ items, label }, generate) {
  const { safe, byId } = prepare(items);
  if (safe.length < 3) return { error: 'Add at least 3 non-private evidence items to analyse.' };
  const stats = computeStats(safe);
  const { lines, sampled } = selectForAnalysis(safe);
  const prompt = `Review "${label || 'my year'}". ${safe.length} evidence items${sampled ? ` (a representative sample of ${lines.length} is shown)` : ''}.

Monthly stats computed by code (keyword-based estimates, treat as hints, not facts):
${statsSummary(stats)}

${evidenceBlock(lines)}

Find 3-5 patterns, 2-4 turning points and 2-3 blind spots. Each field is ONE short line. Cite evidence for every claim. List data gaps honestly.`;
  const raw = await generate({ system: SYSTEM, prompt, schema: ANALYSIS_SCHEMA });
  const patterns = verifyClaims((raw.patterns || []).map(withDetail), byId, 'P');
  const turningPoints = verifyClaims((raw.turningPoints || []).map(withDetail), byId, 'T');
  const blindSpots = verifyClaims((raw.blindSpots || []).map(withDetail), byId, 'B');
  return {
    summary: typeof raw.summary === 'object' && raw.summary ? raw.summary : { happened: String(raw.summary || '') },
    patterns: patterns.kept,
    turningPoints: turningPoints.kept,
    blindSpots: blindSpots.kept,
    dataGaps: (raw.dataGaps || []).map(String),
    removedUnverified: [...patterns.rejected, ...turningPoints.rejected, ...blindSpots.rejected],
    sampled,
    analysedItems: safe.length,
  };
}

export async function ask({ items, question, history = [] }, generate) {
  const { safe, byId } = prepare(items);
  if (!safe.length) return { error: 'No non-private evidence to answer from.' };
  const lines = selectForQuestion(safe, question);
  const convo = history.slice(-6).map((h) => `${h.role === 'user' ? 'User' : 'Analyst'}: ${h.text}`).join('\n');
  const prompt = `Monthly stats (keyword-based estimates):
${statsSummary(computeStats(safe))}

${evidenceBlock(lines)}
${convo ? `\nRecent conversation:\n${convo}\n` : ''}
Question: ${question}

Answer only from the evidence in at most ${MAX_ANSWER_WORDS} words. If it is not enough, set insufficientEvidence=true and say what data would help.`;
  const raw = await generate({ system: SYSTEM, prompt, schema: ANSWER_SCHEMA });
  const evidence = verifyCitations(raw.evidence, byId);
  const insufficient = !!raw.insufficientEvidence || evidence.length === 0;
  return {
    answer: limitWords(raw.answer),
    evidence,
    confidence: insufficient ? 'low' : capConfidence(raw.confidence, evidence.length),
    insufficientEvidence: insufficient,
    verified: evidence.length > 0,
  };
}

export async function challenge({ items, insight, feedback }, generate) {
  const { safe, byId } = prepare(items);
  const cited = new Set(insight.evidence.map((e) => e.id));
  const related = selectForQuestion(safe, `${insight.title} ${insight.detail} ${feedback}`, 80);
  const citedLines = safe.filter((i) => cited.has(i.id)).map(formatItem);
  const lines = [...new Set([...citedLines, ...related])];
  const prompt = `${evidenceBlock(lines)}

Current insight: ${JSON.stringify(insight)}

The user challenges it: "${feedback}"

Re-check the evidence. Revise the insight if the user's point is supported or adds valid context, keep it if the evidence clearly still supports it (explain why respectfully), or withdraw it if it no longer holds. The user's own context counts, but do not invent evidence for it.`;
  const raw = await generate({ system: SYSTEM, prompt, schema: CHALLENGE_SCHEMA });
  const { kept } = verifyClaims([withDetail(raw.insight || {})], byId, insight.id.replace(/\d+$/, ''));
  const decision = raw.decision === 'withdrawn' || !kept.length ? 'withdrawn' : raw.decision;
  return {
    decision,
    response: String(raw.response || ''),
    insight: kept[0] ? { ...kept[0], id: insight.id, revised: decision === 'revised' } : null,
  };
}

export async function plan({ insights, label }, generate) {
  const ids = new Set(insights.map((i) => i.id));
  const brief = insights.map((i) => `${i.id} [${i.confidence}] ${i.title}: ${i.detail}`).join('\n');
  const prompt = `Verified findings from "${label || 'last year'}":
${brief}

Create a realistic plan for next year: 4 quarters, at most 2 goals each, sized for a busy person. Every goal must reference the finding ids it is based on. Prefer small sustainable changes over big resolutions. Lean less on low-confidence findings.`;
  const raw = await generate({ system: SYSTEM, prompt, schema: PLAN_SCHEMA });
  for (const q of raw.quarters || []) {
    for (const g of q.goals || []) g.basedOn = (g.basedOn || []).filter((id) => ids.has(id));
  }
  return raw;
}

export async function story({ insights, plan: planData, label, tone }, generate) {
  const brief = insights.map((i) => `- ${i.title}: ${i.detail}`).join('\n');
  const prompt = `Write a shareable year-in-review story for "${label || 'my year'}" in a ${tone || 'warm and honest'} tone.
Use ONLY these findings the user approved for sharing (do not add any other facts):
${brief}
${planData?.northStar ? `\nNext year's theme: ${planData.northStar}` : ''}

No evidence ids, no private details, no invented specifics.`;
  return generate({ system: SYSTEM, prompt, schema: STORY_SCHEMA });
}

/** Turn an image (journal page, receipt, screenshot) into evidence entries. */
export async function extract({ name, mimeType, data }, generate) {
  const raw = await generate({
    system: EXTRACT_SYSTEM,
    prompt: `Image file: ${name}. Transcribe it into entries.`,
    schema: EXTRACT_SCHEMA,
    image: { mimeType, data },
  });
  const entries = (raw.entries || []).slice(0, 30)
    .map((e) => ({ date: findDate(String(e.date || '')) , text: String(e.text || '').trim().slice(0, 1500) }))
    .filter((e) => e.text);
  return { kind: String(raw.kind || 'image').slice(0, 40), entries };
}

/** Insights for one life area. Items are filtered to that area server-side too. */
export async function focus({ items, area, label }, generate) {
  const { safe, byId } = prepare(items);
  const inArea = safe.filter((i) => matchesTheme(i, area));
  if (inArea.length < 2) return { error: `Not enough ${area} entries to analyse (need at least 2).` };
  const { lines } = selectForAnalysis(inArea);
  const prompt = `Focus area: ${area}. Period: "${label || 'my year'}". ${inArea.length} entries mention ${area}.

${evidenceBlock(lines)}

Give a short headline, then bullets for wins, struggles and actions about ${area} only. Each bullet max 14 words and must cite evidence. Suggest 2-3 measurable signals to track. If evidence is thin, say so with fewer bullets and low confidence.`;
  const raw = await generate({ system: SYSTEM, prompt, schema: FOCUS_SCHEMA });
  const check = (list) => (list || []).map((b) => ({ text: String(b.text || ''), evidence: verifyCitations(b.evidence, byId) })).filter((b) => b.text && b.evidence.length);
  const wins = check(raw.wins);
  const struggles = check(raw.struggles);
  const actions = check(raw.actions);
  const kept = wins.length + struggles.length + actions.length;
  const total = (raw.wins || []).length + (raw.struggles || []).length + (raw.actions || []).length;
  return {
    area,
    headline: String(raw.headline || ''),
    wins, struggles, actions,
    track: (raw.track || []).map(String).slice(0, 3),
    // Confidence follows how many distinct entries back the bullets, not how many bullets there are.
    confidence: capConfidence(raw.confidence, new Set([...wins, ...struggles, ...actions].flatMap((b) => b.evidence.map((e) => e.id))).size),
    removedUnverified: total - kept,
    entries: inArea.length,
  };
}
