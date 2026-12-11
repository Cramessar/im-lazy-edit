import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chunkSplits, whisperToWords, spreadWords, mapWordsToTimeline, groupWords } from '../app/js/captions-core.js';

const SR = 16000;

test('short audio stays in one piece', () => {
  assert.deepEqual(chunkSplits(new Float32Array(SR * 10), SR), [[0, SR * 10]]);
});

test('long audio is cut at the quietest moment between 20 and 28 seconds', () => {
  const a = new Float32Array(SR * 70).fill(0.5);
  a.fill(0, SR * 24, SR * 24.3); // a pause at 24 s
  const parts = chunkSplits(a, SR);
  assert.ok(parts.length >= 3);
  const cut = parts[0][1] / SR;
  assert.ok(cut > 24 && cut < 24.3, `cut at ${cut}`);
  for (let i = 1; i < parts.length; i++) assert.equal(parts[i][0], parts[i - 1][1], 'pieces touch');
  assert.equal(parts.at(-1)[1], a.length);
  for (const [s, e] of parts) assert.ok((e - s) / SR <= 28.01);
});

test('word-level Whisper output becomes file-time words', () => {
  const out = { chunks: [{ text: ' Hello', timestamp: [0.5, 0.9] }, { text: ' world.', timestamp: [1.0, null] }, { text: ' Next', timestamp: [2, 2.4] }] };
  const w = whisperToWords(out, 30, 28);
  assert.deepEqual(w.map((x) => x.w), ['Hello', 'world.', 'Next']);
  assert.equal(w[0].s, 30.5);
  assert.equal(w[1].e, 32, 'a missing end uses the next start');
});

test('phrase-level output is spread across its words', () => {
  const w = whisperToWords({ chunks: [{ text: 'a bb ccc', timestamp: [0, 3] }] });
  assert.equal(w.length, 3);
  assert.equal(w[0].s, 0); assert.ok(Math.abs(w[2].e - 3) < 1e-9);
  assert.ok(w[2].e - w[2].s > w[0].e - w[0].s, 'longer words get more time');
  assert.deepEqual(spreadWords('   ', 0, 1), []);
});

test('words follow their clip: trims, speed and order', () => {
  const words = { A: [{ w: 'one', s: 1, e: 1.4 }, { w: 'two', s: 3, e: 3.4 }, { w: 'three', s: 6, e: 6.4 }], B: [{ w: 'bee', s: 0.5, e: 0.9 }] };
  const clips = [
    { mid: 'B', in: 0, out: 2, speed: 1, _s: 0 },   // B first
    { mid: 'A', in: 2, out: 8, speed: 2, _s: 2 },   // A trimmed to 2..8, double speed
  ];
  const tl = mapWordsToTimeline(clips, words);
  assert.deepEqual(tl.map((w) => w.w), ['bee', 'two', 'three'], '"one" was trimmed away');
  assert.equal(tl[0].s, 0.5);
  assert.equal(tl[1].s, 2 + (3 - 2) / 2);
  assert.equal(tl[2].e, 2 + (6.4 - 2) / 2);
});

test('the same file used twice shows its words twice', () => {
  const words = { A: [{ w: 'hi', s: 1, e: 1.2 }] };
  const tl = mapWordsToTimeline([{ mid: 'A', in: 0, out: 2, speed: 1, _s: 0 }, { mid: 'A', in: 0, out: 2, speed: 1, _s: 5 }], words);
  assert.deepEqual(tl.map((w) => w.s), [1, 6]);
});

test('captions break on pauses, punctuation and length', () => {
  const w = (word, s) => ({ w: word, s, e: s + 0.3 });
  const words = [w('this', 0), w('is', 0.35), w('fine.', 0.7), w('Then', 1.1), w('after', 1.45), w('a', 3), w('long', 3.35), w('pause', 3.7)];
  const g = groupWords(words, { maxWords: 6 });
  assert.deepEqual(g.map((x) => x.words.map((y) => y.w).join(' ')), ['this is fine.', 'Then after', 'a long pause']);
  assert.ok(g[0].end <= g[1].start, 'captions never overlap');
  const many = Array.from({ length: 10 }, (_, i) => w('w' + i, i * 0.35));
  assert.ok(groupWords(many, { maxWords: 4 }).every((x) => x.words.length <= 4));
});

import { transcriptOf } from '../app/js/captions-core.js';
test('transcript for AI clip search: lines break at pauses and long files are thinned evenly', () => {
  const words = [{ w: 'hello', s: 0, e: 0.4 }, { w: 'there', s: 0.5, e: 0.9 }, { w: 'next', s: 3, e: 3.3 }];
  assert.equal(transcriptOf(words), '[0.0] hello there\n[3.0] next');
  const many = Array.from({ length: 2000 }, (_, i) => ({ w: 'word' + i, s: i * 2, e: i * 2 + 0.5 }));
  const t = transcriptOf(many, 5000), lines = t.split('\n');
  assert.ok(t.length <= 5200 && lines.length > 100, 'fits the limit but keeps many lines');
  assert.ok(lines[0].startsWith('[0.0]') && Number(lines.at(-1).match(/\[([\d.]+)\]/)[1]) > 3500, 'covers start to end');
});
