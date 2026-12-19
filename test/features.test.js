import { test } from 'node:test';
import assert from 'node:assert/strict';
import { limitWords, ask, analyze, extract } from '../server/service.js';
import { computeThemes, spendByCategory, yearsIn } from '../shared/stats.js';
import { parseCSV } from '../shared/parsers.js';

const items = [
  { id: 'E1', date: '2025-03-03', source: 'j', kind: 'note', text: 'Overtime every night, feeling overwhelmed at work.' },
  { id: 'E2', date: '2026-03-17', source: 'j', kind: 'note', text: 'Exhausted. Skipped the gym.' },
  { id: 'E3', date: '2026-04-28', source: 'j', kind: 'note', text: 'Started running with friends.' },
];

test('answers are capped at 60 words even if the model rambles', async () => {
  assert.equal(limitWords('one two three', 60), 'one two three');
  const long = Array.from({ length: 100 }, (_, i) => `w${i}`).join(' ');
  assert.equal(limitWords(long).split(' ').length, 60);
  const fake = async () => ({ answer: long, confidence: 'high', insufficientEvidence: false, evidence: [{ id: 'E2', quote: 'Skipped the gym' }] });
  const r = await ask({ items, question: 'How was March?' }, fake);
  assert.ok(r.answer.split(/\s+/).length <= 60);
});

test('structured insights keep all four lines and gain a detail fallback', async () => {
  const fake = async () => ({
    summary: { happened: 'h', pattern: 'p', improve: 'i', watch: 'w' }, dataGaps: [], turningPoints: [], blindSpots: [],
    patterns: [{ title: 'Burnout', happened: 'Worked late', why: 'Deadlines', action: 'Stop at 8', track: 'Late nights', confidence: 'high',
      evidence: [{ id: 'E1', quote: 'Overtime every night' }, { id: 'E2', quote: 'Skipped the gym' }] }],
  });
  const r = await analyze({ items }, fake);
  assert.deepEqual(r.summary, { happened: 'h', pattern: 'p', improve: 'i', watch: 'w' });
  const p = r.patterns[0];
  assert.equal(p.action, 'Stop at 8');
  assert.equal(p.detail, 'Worked late Deadlines');
  assert.equal(p.confidence, 'medium');
});

test('image extraction passes the image to the model and normalises entries', async () => {
  let seen;
  const fake = async (req) => { seen = req; return { kind: 'receipt', entries: [{ date: '2026-03-05', text: 'Dinner 1200' }, { date: 'n/a', text: '  ' }] }; };
  const r = await extract({ name: 'r.png', mimeType: 'image/png', data: 'AAAA' }, fake);
  assert.equal(seen.image.mimeType, 'image/png');
  assert.deepEqual(r.entries, [{ date: '2026-03-05', text: 'Dinner 1200' }]);
});

test('life areas, spend by category and years', () => {
  const themes = Object.fromEntries(computeThemes(items).map((t) => [t.theme, t.count]));
  assert.equal(themes.Work, 1);
  assert.equal(themes.Health, 2);
  const csv = parseCSV('date,category,amount\n2026-01-01,food,100\n2026-01-02,food,50\n2026-01-03,travel,500', 'e.csv');
  assert.deepEqual(spendByCategory(csv), [{ category: 'travel', amount: 500 }, { category: 'food', amount: 150 }]);
  assert.deepEqual(yearsIn(items), ['2026', '2025']);
});

test('year-over-year: better, worse and same are classified by direction', async () => {
  const { compareYears } = await import('../shared/stats.js');
  const y1 = [
    { date: '2025-01-01', text: 'tired and stressed at work', kind: 'note' },
    { date: '2025-02-01', text: 'exhausted after the deadline at work', kind: 'note' },
  ];
  const y2 = [
    { date: '2026-01-01', text: 'happy and rested after a run', kind: 'note' },
    { date: '2026-02-01', text: 'great week at work, felt calm', kind: 'note' },
  ];
  const { rows, counts } = compareYears(y1, y2);
  const by = Object.fromEntries(rows.map((r) => [r.key, r.status]));
  assert.equal(by.energy, 'better');
  assert.equal(by.drain, 'better');      // less drain = better
  assert.equal(by.hardMonths, 'better');
  assert.equal(by.work, 'shift');        // neutral measure: changed, but neither good nor bad
  const same = compareYears(y1, y1);
  assert.ok(same.rows.every((r) => r.status === 'same'));
  assert.equal(same.counts.better + same.counts.worse, 0);
  assert.ok(counts.better >= 3);
  assert.ok(!rows.some((r) => r.key === 'spend')); // no spend data → skipped
});

test('focus: only entries in the chosen area reach the model, bullets are verified', async () => {
  const { focus } = await import('../server/service.js');
  const data = [
    { id: 'E1', date: '2026-01-01', source: 'j', kind: 'note', text: 'Ran a 5k with the running group, felt great.' },
    { id: 'E2', date: '2026-02-01', source: 'j', kind: 'note', text: 'Skipped the gym for three weeks, exhausted.' },
    { id: 'E3', date: '2026-03-01', source: 'j', kind: 'note', text: 'Big launch at work with the team.' },
    { id: 'E4', date: '2026-04-01', source: 'j', kind: 'note', text: 'Doctor visit about sleep', private: true },
  ];
  let prompt = '';
  const fake = async (req) => { prompt = req.prompt; return {
    headline: 'Running helped', confidence: 'high', track: ['Runs per week'],
    wins: [{ text: 'Finished a 5k', evidence: [{ id: 'E1', quote: 'Ran a 5k' }] }],
    struggles: [{ text: 'Gym dropped', evidence: [{ id: 'E2', quote: 'Skipped the gym' }] }, { text: 'Made up', evidence: [{ id: 'E9', quote: 'nothing' }] }],
    actions: [{ text: 'Keep the group runs', evidence: [{ id: 'E1', quote: 'running group' }] }],
  }; };
  const r = await focus({ items: data, area: 'Health', label: '2026' }, fake);
  assert.ok(prompt.includes('E1') && prompt.includes('E2'));
  assert.ok(!prompt.includes('Big launch'), 'other areas are excluded');
  assert.ok(!prompt.includes('Doctor'), 'private items are excluded');
  assert.equal(r.struggles.length, 1);
  assert.equal(r.removedUnverified, 1);
  assert.equal(r.confidence, 'medium');
});

test('model discovery picks the best general Flash model a key can use', async () => {
  const { pickBestModel } = await import('../server/gemini.js');
  const gen = ['generateContent'];
  assert.equal(pickBestModel([
    { name: 'models/gemini-2.5-flash', supportedGenerationMethods: gen },
    { name: 'models/gemini-3.5-flash-lite', supportedGenerationMethods: gen },
    { name: 'models/gemini-3.5-flash', supportedGenerationMethods: gen },
    { name: 'models/gemini-3.8-flash-tts', supportedGenerationMethods: gen },
    { name: 'models/gemini-3.1-pro', supportedGenerationMethods: gen },
    { name: 'models/text-embedding-004', supportedGenerationMethods: ['embedContent'] },
  ]), 'gemini-3.5-flash');
  assert.equal(pickBestModel([]), null);
  assert.equal(pickBestModel([
    { name: 'models/gemini-3.5-flash', supportedGenerationMethods: gen },
    { name: 'models/gemini-3.5-flash-lite', supportedGenerationMethods: gen },
  ], ['gemini-3.5-flash']), 'gemini-3.5-flash-lite', 'models that already failed are skipped');
});
