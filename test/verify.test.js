import { test } from 'node:test';
import assert from 'node:assert/strict';
import { quoteMatches, capConfidence, verifyClaims } from '../shared/verify.js';

const byId = new Map([
  ['E1', { id: 'E1', text: 'Overtime every night this week, feeling overwhelmed.' }],
  ['E2', { id: 'E2', text: 'Exhausted. Skipped the gym for three weeks.' }],
  ['E3', { id: 'E3', text: 'Started running with a group on Sundays.' }],
]);

test('quotes must come from the cited text', () => {
  assert.ok(quoteMatches('overtime every night', byId.get('E1').text));
  assert.ok(!quoteMatches('I quit my job', byId.get('E1').text));
});

test('confidence is capped by number of verified citations', () => {
  assert.equal(capConfidence('high', 1), 'low');
  assert.equal(capConfidence('high', 2), 'medium');
  assert.equal(capConfidence('high', 3), 'high');
  assert.equal(capConfidence('low', 3), 'low');
});

test('hallucinated claims are removed, fake citations stripped', () => {
  const { kept, rejected } = verifyClaims([
    { title: 'Burnout in March', detail: '', confidence: 'high', evidence: [
      { id: 'E1', quote: 'feeling overwhelmed' }, { id: 'E2', quote: 'Skipped the gym' }, { id: 'E9', quote: 'made up' } ] },
    { title: 'Moved to Berlin', detail: '', confidence: 'high', evidence: [{ id: 'E3', quote: 'moved to Berlin' }] },
  ], byId, 'P');
  assert.equal(kept.length, 1);
  assert.equal(kept[0].id, 'P1');
  assert.equal(kept[0].evidence.length, 2);
  assert.equal(kept[0].confidence, 'medium');
  assert.deepEqual(rejected, ['Moved to Berlin']);
});
