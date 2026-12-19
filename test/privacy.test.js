import { test } from 'node:test';
import assert from 'node:assert/strict';
import { splitPrivate, publicOnly, findLeaks } from '../shared/privacy.js';

test('removes [private] blocks', () => {
  const r = splitPrivate('Shipped the launch. [private]Blood pressure is high[/private] Felt proud.');
  assert.equal(r.publicText, 'Shipped the launch. Felt proud.');
  assert.equal(r.privateText, 'Blood pressure is high');
});

test('unclosed [private] hides the rest (fail closed)', () => {
  const r = splitPrivate('Public part [private] secret forever');
  assert.equal(r.publicText, 'Public part');
  assert.match(r.privateText, /secret forever/);
});

test('publicOnly drops locked items and private blocks', () => {
  const items = [
    { id: 'E1', text: 'ok' },
    { id: 'E2', text: 'secret', private: true },
    { id: 'E3', text: '[private]all hidden[/private]' },
  ];
  assert.deepEqual(publicOnly(items).map((i) => i.id), ['E1']);
});

test('leak guard catches private phrases in output', () => {
  const leaks = findLeaks('This year I had a fight with my partner about never being home.', ['Fight with my partner about never being home']);
  assert.ok(leaks.length > 0);
  assert.deepEqual(findLeaks('A calm and healthy year.', ['Fight with my partner about never being home']), []);
});
