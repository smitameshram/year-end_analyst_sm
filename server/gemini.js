// Minimal Gemini REST client (no SDK needed) with structured JSON output
// and a small in-memory cache so identical requests cost nothing.

import { createHash } from 'node:crypto';

const MODEL = process.env.GEMINI_MODEL || 'gemini-3.8-flash';
const ENDPOINT = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`;
const CACHE_MAX = 200;
const CACHE_TTL_MS = 60 * 60 * 1000;
const cache = new Map();

export class AIError extends Error {}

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

export async function generateJSON({ system, prompt, schema }) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new AIError('GEMINI_API_KEY is not configured');
  const key = createHash('sha256').update(MODEL + system + prompt + JSON.stringify(schema)).digest('hex');
  const cached = cacheGet(key);
  if (cached) return structuredClone(cached);

  const res = await fetch(ENDPOINT, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: { responseMimeType: 'application/json', responseSchema: schema },
    }),
    signal: AbortSignal.timeout(90_000),
  });
  if (!res.ok) {
    const detail = (await res.text()).slice(0, 300);
    console.error('Gemini error', res.status, detail);
    throw new AIError(`AI service error (${res.status})`);
  }
  const data = await res.json();
  const text = (data.candidates?.[0]?.content?.parts || []).filter((p) => !p.thought).map((p) => p.text || '').join('');
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new AIError('AI returned an unreadable response, please retry');
  }
  cacheSet(key, parsed);
  return structuredClone(parsed);
}
