// Business logic. Every function takes the AI `generate` function as a
// parameter so it can be unit-tested with a fake model.

import { publicOnly } from '../shared/privacy.js';
import { verifyClaims, verifyCitations, capConfidence } from '../shared/verify.js';
import { computeStats, statsSummary } from '../shared/stats.js';
import { selectForAnalysis, selectForQuestion, formatItem } from './evidence.js';
import { SYSTEM, ANALYSIS_SCHEMA, ANSWER_SCHEMA, CHALLENGE_SCHEMA, PLAN_SCHEMA, STORY_SCHEMA, evidenceBlock } from './prompts.js';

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

Find patterns, turning points and blind spots. Cite evidence for every claim. List data gaps honestly.`;
  const raw = await generate({ system: SYSTEM, prompt, schema: ANALYSIS_SCHEMA });
  const patterns = verifyClaims(raw.patterns, byId, 'P');
  const turningPoints = verifyClaims(raw.turningPoints, byId, 'T');
  const blindSpots = verifyClaims(raw.blindSpots, byId, 'B');
  return {
    summary: String(raw.summary || ''),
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

Answer only from the evidence. If it is not enough, set insufficientEvidence=true and say what data would help.`;
  const raw = await generate({ system: SYSTEM, prompt, schema: ANSWER_SCHEMA });
  const evidence = verifyCitations(raw.evidence, byId);
  const insufficient = !!raw.insufficientEvidence || evidence.length === 0;
  return {
    answer: String(raw.answer || ''),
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

Current insight: ${JSON.stringify({ title: insight.title, detail: insight.detail, confidence: insight.confidence, evidence: insight.evidence })}

The user challenges it: "${feedback}"

Re-check the evidence. Revise the insight if the user's point is supported or adds valid context, keep it if the evidence clearly still supports it (explain why respectfully), or withdraw it if it no longer holds. The user's own context counts, but do not invent evidence for it.`;
  const raw = await generate({ system: SYSTEM, prompt, schema: CHALLENGE_SCHEMA });
  const { kept } = verifyClaims([raw.insight], byId, insight.id.replace(/\d+$/, ''));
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
