const test = require('node:test');
const assert = require('node:assert');
const { paragraphs, clock, toText, toSrt } = require('../ui/format');

test('a pause starts a new paragraph, a short one does not', () => {
  const found = paragraphs([[0, 2, 'Eins.'], [2.3, 4, ' Zwei. '], [7, 9, 'Drei.'], [9, 9.5, '  ']]);
  assert.deepStrictEqual(found, [{ start: 0, text: 'Eins. Zwei.' }, { start: 7, text: 'Drei.' }]);
});

test('someone who never pauses still gets paragraphs, after a full stop', () => {
  const segments = Array.from({ length: 40 }, (_, i) => [i, i + 1, i % 2 ? 'und hier ist der Satz zu Ende.' : 'Das ist ein Satz ohne Ende,']);
  const found = paragraphs(segments);
  assert.ok(found.length > 1);
  for (const p of found) assert.ok(p.text.endsWith('.') && p.text.length < 600, p.text);
});

test('the text file has a blank line between paragraphs', () => {
  assert.strictEqual(toText([[0, 1, 'A.'], [5, 6, 'B.']]), 'A.\n\nB.');
  assert.strictEqual(toText([]), '');
});

test('times', () => {
  assert.strictEqual(clock(5.9), '0:05');
  assert.strictEqual(clock(3725), '1:02:05');
});

test('subtitles: numbered, at most two lines of 42, in order and in time', () => {
  const long = 'Der Umbau im Lager beginnt am zweiten Montag im Januar, bis dahin müssen die Regale leer sein und die Kartons im Raum nebenan stehen.';
  const cues = toSrt([[1, 3.5, 'Hallo.'], [3661.25, 3671.25, long]]).trim().split('\n\n').map((c) => c.split('\n'));
  assert.deepStrictEqual(cues[0], ['1', '00:00:01,000 --> 00:00:03,500', 'Hallo.']);
  assert.ok(cues.length > 2);
  let last = '';
  cues.forEach(([n, time, ...lines], i) => {
    assert.strictEqual(n, String(i + 1));
    const [from, to] = time.split(' --> ');
    assert.ok(from >= last && to > from, time);
    last = to;
    assert.ok(lines.length <= 2 && lines.every((l) => l.length <= 42), lines.join('|'));
  });
  assert.strictEqual(last, '01:01:11,250');
  assert.strictEqual(cues.slice(1).flatMap((c) => c.slice(2)).join(' '), long);
});

test('a word longer than a line stays whole', () => {
  const word = 'x'.repeat(60);
  assert.ok(toSrt([[0, 1, `a ${word} b`]]).includes(word));
});
