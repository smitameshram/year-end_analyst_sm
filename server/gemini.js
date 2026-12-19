// Minimal Gemini REST client (no SDK needed) with structured JSON output
// and a small in-memory cache so identical requests cost nothing.

import { createHash } from 'node:crypto';

const MODEL = process.env.GEMINI_MODEL || 'gemini-3.8-flash';
// If the main model is overloaded (429/5xx), fall back to these in order.
const FALLBACKS = (process.env.GEMINI_FALLBACK_MODELS || 'gemini-3.6-flash,gemini-3.5-flash,gemini-3.5-flash-lite')
  .split(',').map((m) => m.trim()).filter((m) => m && m !== MODEL);
const endpoint = (model) => `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
const CACHE_MAX = Number(process.env.CACHE_MAX_ENTRIES || 500);
const CACHE_TTL_MS = Number(process.env.CACHE_TTL_HOURS || 24) * 60 * 60 * 1000; // same data + same question = same answer
const cache = new Map();
const inflight = new Map();

export class AIError extends Error {}

// Cap concurrent Gemini calls so a burst of users queues instead of hitting rate limits.
const MAX_CONCURRENT = Number(process.env.AI_MAX_CONCURRENT || 4);
let active = 0;
const waiting = [];
async function withSlot(fn) {
  if (active >= MAX_CONCURRENT) await new Promise((resolve) => waiting.push(resolve));
  active++;
  try { return await fn(); } finally {
    active--;
    waiting.shift()?.();
  }
}

function cacheGet(key) {
  const hit = cache.get(key);
  if (!hit || Date.now() - hit.at > CACHE_TTL_MS) return undefined;
  cache.delete(key); // refresh LRU order
  cache.set(key, hit);
  return hit.value;
}

function cacheSet(key, value) {
  cache.set(key, { value, at: Date.now() });
  if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
}

export async function generateJSON({ system, prompt, schema, image }) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new AIError('GEMINI_API_KEY is not configured');
  const key = createHash('sha256').update(MODEL + system + prompt + JSON.stringify(schema) + (image?.data || '')).digest('hex');
  const cached = cacheGet(key);
  if (cached) return structuredClone(cached);

  // Identical requests already in flight share one call instead of paying twice.
  if (!inflight.has(key)) {
    inflight.set(key, withSlot(() => callModels(key, apiKey, system, prompt, schema, image)).finally(() => inflight.delete(key)));
  }
  return structuredClone(await inflight.get(key));
}

/**
 * Pick the best general-purpose Flash model from a ListModels response.
 * Skips audio/image/live/TTS/embedding variants; prefers higher versions and non-lite.
 * @param {{name: string, supportedGenerationMethods?: string[]}[]} models
 */
export function pickBestModel(models = [], exclude = []) {
  const version = (n) => Number((n.match(/gemini-(\d+(?:\.\d+)?)/) || [])[1] || 0);
  const usable = models
    .filter((m) => (m.supportedGenerationMethods || []).includes('generateContent'))
    .map((m) => m.name.replace(/^models\//, ''))
    .filter((n) => /^gemini-.*flash/.test(n) && !/(tts|audio|image|live|embedding|thinking-exp)/.test(n) && !exclude.includes(n));
  usable.sort((a, b) => version(b) - version(a) || Number(a.includes('lite')) - Number(b.includes('lite')) || Number(a.includes('preview')) - Number(b.includes('preview')));
  return usable[0] || null;
}

let discovered = null; // a model found via ListModels that actually worked for this key
async function discoverModel(apiKey, exclude) {
  try {
    const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', {
      headers: { 'x-goog-api-key': apiKey }, signal: AbortSignal.timeout(15_000),
    });
    return res.ok ? pickBestModel((await res.json()).models, exclude) : null;
  } catch { return null; }
}

const UNAVAILABLE = [404, 429, 500, 503]; // retired model, quota exhausted, or overloaded

async function callModels(key, apiKey, system, prompt, schema, image) {
  let res;
  const tried = [];
  for (const model of discovered ? [discovered, MODEL, ...FALLBACKS] : [MODEL, ...FALLBACKS]) {
    if (tried.includes(model)) continue;
    tried.push(model);
    res = await callWithRetry(model, apiKey, system, prompt, schema, 0, image);
    if (res.ok || !UNAVAILABLE.includes(res.status)) break;
    console.warn(`Gemini model ${model} unavailable (${res.status}), trying next model`);
  }
  if (!res.ok && UNAVAILABLE.includes(res.status)) {
    // Every configured model is retired or out of quota for this key: ask Google which others exist.
    const model = await discoverModel(apiKey, tried);
    if (model) {
      console.warn(`Trying discovered model ${model}`);
      res = await callWithRetry(model, apiKey, system, prompt, schema, 0, image);
      if (res.ok) discovered = model;
    }
  }
  if (!res.ok) {
    const detail = (await res.text()).slice(0, 300);
    console.error('Gemini error', res.status, detail);
    throw new AIError(res.status === 429
      ? 'The Gemini API key has reached its usage limit. Please wait a minute and retry, or use a key with more quota.'
      : `AI service error (${res.status}), please retry`);
  }
  const data = await res.json();
  const text = (data.candidates?.[0]?.content?.parts || []).filter((p) => !p.thought).map((p) => p.text || '').join('');
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    console.error('Gemini returned non-JSON:', data.candidates?.[0]?.finishReason, text.slice(0, 200));
    throw new AIError('AI returned an unreadable response, please retry');
  }
  cacheSet(key, parsed);
  return parsed;
}

/** One retry for transient failures (rate limits, overload, network). */
async function callWithRetry(model, apiKey, system, prompt, schema, attempt = 0, image = null) {
  let res;
  try {
    res = await fetch(endpoint(model), {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: [...(image ? [{ inlineData: { mimeType: image.mimeType, data: image.data } }] : []), { text: prompt }] }],
        generationConfig: {
          responseMimeType: 'application/json',
          responseSchema: schema,
          // Low thinking = much faster answers; evidence checks happen in our own code anyway.
          ...(model.startsWith('gemini-3') && !model.includes('lite') ? { thinkingConfig: { thinkingLevel: 'low' } } : {}),
        },
      }),
      signal: AbortSignal.timeout(90_000),
    });
  } catch (err) {
    if (attempt === 0) return callWithRetry(model, apiKey, system, prompt, schema, 1, image);
    console.error('Gemini network error:', err.message);
    throw new AIError('Could not reach the AI service, please retry');
  }
  if (attempt === 0 && [429, 500, 503].includes(res.status)) {
    await new Promise((r) => setTimeout(r, 1500));
    return callWithRetry(model, apiKey, system, prompt, schema, 1, image);
  }
  return res;
}
