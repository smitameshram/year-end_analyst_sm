// Request validation (zod). Every API body is checked for shape and size before any work happens.

import { z } from 'zod';

export const AREAS = ['Work', 'Health', 'Relationships', 'Money', 'Rest', 'Growth'];

const Item = z.object({
  id: z.string().regex(/^E\d{1,6}$/),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  source: z.string().max(200),
  kind: z.string().max(20),
  text: z.string().max(2000),
  private: z.boolean().optional(),
  meta: z.record(z.string(), z.any()).optional(),
});
const Items = z.array(Item).max(5000);
const Evidence = z.array(z.object({ id: z.string().max(10), quote: z.string().max(400) })).max(30);
const Line = z.string().max(400).optional();
const Insight = z.object({
  id: z.string().regex(/^[A-Z]\d{1,3}$/),
  title: z.string().max(300),
  detail: z.string().max(2000),
  happened: Line, why: Line, action: Line, track: Line,
  confidence: z.enum(['low', 'medium', 'high']),
  evidence: Evidence,
});
const Label = z.string().max(80).optional();

/** One schema per AI endpoint; the key is also the service function name. */
export const schemas = {
  analyze: z.object({ items: Items, label: Label }),
  ask: z.object({
    items: Items,
    question: z.string().min(3).max(500),
    history: z.array(z.object({ role: z.enum(['user', 'assistant']), text: z.string().max(3000) })).max(20).optional(),
  }),
  challenge: z.object({ items: Items, insight: Insight, feedback: z.string().min(3).max(1000) }),
  focus: z.object({ items: Items, area: z.enum(AREAS), label: Label }),
  plan: z.object({ insights: z.array(Insight).min(1).max(40), label: Label }),
  story: z.object({
    insights: z.array(Insight).min(1).max(40),
    plan: z.object({ northStar: z.string().max(300) }).partial().optional(),
    label: Label,
    tone: z.enum(['warm and honest', 'playful', 'professional']).optional(),
  }),
  extract: z.object({
    name: z.string().max(200),
    mimeType: z.enum(['image/png', 'image/jpeg', 'image/webp', 'image/heic', 'image/heif']),
    data: z.string().max(7_000_000).regex(/^[A-Za-z0-9+/=]+$/, 'Image must be base64'),
  }),
};
