import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyze, ask } from '../server/service.js';

const items = [
  { id: 'E1', date: '2026-03-03', source: 'j', kind: 'note', text: 'Overtime every night, feeling overwhelmed.' },
  { id: 'E2', date: '2026-03-17', source: 'j', kind: 'note', text: 'Exhausted. Skipped the gym.' },
  { id: 'E3', date: '2026-03-24', source: 'j', kind: 'note', text: 'Doctor said blood pressure is high', private: true },
  { id: 'E4', date: '2026-04-28', source: 'j', kind: 'note', text: 'Started running. Feels great. [private]secret diagnosis[/private]' },
];

test('private data never reaches the model', async () => {
  let prompt = '';
  const fake = async (req) => { prompt = req.prompt; return { summary: 's', patterns: [], turningPoints: [], blindSpots: [], dataGaps: [] }; };
  await analyze({ items, label: '2026' }, fake);
  assert.ok(!prompt.includes('blood pressure'));
  assert.ok(!prompt.includes('secret diagnosis'));
  assert.ok(prompt.includes('E1'));
});

test('citing a private item counts as unverified', async () => {
  const fake = async () => ({ summary: 's', dataGaps: [], turningPoints: [], blindSpots: [],
    patterns: [{ title: 'Health scare', detail: '', confidence: 'high', evidence: [{ id: 'E3', quote: 'blood pressure is high' }] }] });
  const r = await analyze({ items }, fake);
  assert.equal(r.patterns.length, 0);
  assert.deepEqual(r.removedUnverified, ['Health scare']);
});

test('answers without verifiable citations are flagged', async () => {
  const fake = async () => ({ answer: 'You were in Paris.', confidence: 'high', insufficientEvidence: false, evidence: [{ id: 'E1', quote: 'Paris trip' }] });
  const r = await ask({ items, question: 'Where did I travel?' }, fake);
  assert.equal(r.verified, false);
  assert.equal(r.confidence, 'low');
});
