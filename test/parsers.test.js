import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findDate, parseText, parseCSV, parseICS, parseFile, assignIds } from '../shared/parsers.js';

test('findDate handles common formats', () => {
  assert.equal(findDate('2026-03-04 note'), '2026-03-04');
  assert.equal(findDate('March 4, 2026'), '2026-03-04');
  assert.equal(findDate('4th Mar 2026'), '2026-03-04');
  assert.equal(findDate('04/03/2026'), '2026-03-04');
  assert.equal(findDate('2026-02-30'), null);
  assert.equal(findDate('no date'), null);
});

test('journal splits by dated lines and isolates private lines', () => {
  const items = parseText('2026-01-01 Happy start\n[private]2026-01-02 Secret thing[/private]\n2026-01-03 Back to work', 'j.md');
  assert.equal(items.length, 3);
  const secret = items.find((i) => i.private);
  assert.equal(secret.date, '2026-01-02');
  assert.ok(items.filter((i) => !i.private).every((i) => !/Secret/.test(i.text)));
});

test('private block spanning entries stays private', () => {
  const items = parseText('2026-01-01 a\n[private]2026-01-02 b\n2026-01-03 c[/private]\n2026-01-04 d', 'j.md');
  const pub = items.filter((i) => !i.private).map((i) => i.text).join(' ');
  assert.ok(!/ b|c$/.test(pub) && !pub.includes('2026-01-03'));
});

test('CSV with quotes, amount and private column', () => {
  const items = parseCSV('date,note,amount,private\n2026-01-05,"dinner, late",1200,no\n2026-01-06,therapy,2000,yes', 'x.csv');
  assert.equal(items.length, 2);
  assert.equal(items[0].meta.amount, 1200);
  assert.match(items[0].text, /dinner, late/);
  assert.equal(items[1].private, true);
});

test('ICS events get duration and CLASS:PRIVATE', () => {
  const ics = 'BEGIN:VEVENT\nDTSTART:20260310T090000Z\nDTEND:20260310T110000Z\nSUMMARY:Review\nEND:VEVENT\nBEGIN:VEVENT\nCLASS:PRIVATE\nDTSTART:20260311\nSUMMARY:Doctor\nEND:VEVENT';
  const items = parseICS(ics, 'c.ics');
  assert.equal(items[0].meta.hours, 2);
  assert.equal(items[0].date, '2026-03-10');
  assert.equal(items[1].private, true);
});

test('unsupported files are rejected and ids are sorted by date', () => {
  assert.throws(() => parseFile('a.exe', 'x'));
  const ids = assignIds([{ date: '2026-02-01', text: 'b' }, { date: '2026-01-01', text: 'a' }]);
  assert.deepEqual(ids.map((i) => [i.id, i.text]), [['E1', 'a'], ['E2', 'b']]);
});

test('private page ranges parse strictly', async () => {
  const { parsePageRanges } = await import('../shared/parsers.js');
  assert.deepEqual(parsePageRanges('2, 5-7, 5', 10), [2, 5, 6, 7]);
  assert.deepEqual(parsePageRanges('', 10), []);
  assert.throws(() => parsePageRanges('3-1', 10));
  assert.throws(() => parsePageRanges('12', 10));
  assert.throws(() => parsePageRanges('two', 10));
});
