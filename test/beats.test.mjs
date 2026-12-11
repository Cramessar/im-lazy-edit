import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectBeats, beatPhase } from '../app/js/beats.js';

const SR = 22050;
/** A drum-like kick every beat, plus a little noise, starting at `start` seconds. */
function kicks(bpm, secs, start = 0.2) {
  const a = new Float32Array(SR * secs), period = 60 / bpm;
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5);
  for (let i = 0; i < a.length; i++) {
    const t = i / SR, ph = t - start, local = ph >= 0 ? ph % period : 1;
    a[i] = 0.8 * Math.sin(2 * Math.PI * 55 * t) * Math.exp(-25 * local) * (ph >= 0 ? 1 : 0) + 0.02 * rnd();
  }
  return a;
}

for (const bpm of [92, 120, 128, 150]) {
  test(`finds ${bpm} BPM and the first beat`, () => {
    const r = detectBeats(kicks(bpm, 30), null, SR, 30);
    assert.ok(r, 'found a beat');
    assert.ok(Math.abs(r.bpm - bpm) <= 1, `got ${r.bpm}`);
    // The first listed beat lines up with a kick (within 30 ms, modulo one period)
    const off = ((r.offset - 0.2) % r.period + r.period) % r.period;
    assert.ok(Math.min(off, r.period - off) < 0.03, `offset ${r.offset}`);
    assert.ok(r.times.length > 10);
  });
}

test('steady noise has no beat', () => {
  let seed = 3; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5);
  const a = new Float32Array(SR * 20).map(() => 0.3 * rnd());
  assert.equal(detectBeats(a, null, SR, 20), null);
});

test('speech-like sound (noise that rises and falls) has no beat', () => {
  let seed = 5; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5);
  const a = new Float32Array(SR * 20).map((_, i) => { const t = i / SR; return 0.3 * rnd() * (0.5 + 0.5 * Math.sin(2 * Math.PI * 3.1 * t) * Math.sin(2 * Math.PI * 0.7 * t)); });
  assert.equal(detectBeats(a, null, SR, 20), null);
});

test('a beat with some hits missing, or buried in noise, is still found', () => {
  const k = kicks(120, 30);
  for (let i = 0; i < k.length; i++) if (Math.floor((i / SR - 0.2) / 0.5) % 4 === 3) k[i] *= 0.05; // every 4th kick missing
  assert.ok(Math.abs(detectBeats(k, null, SR, 30).bpm - 120) <= 1);
});

test('silence has no beat', () => assert.equal(detectBeats(new Float32Array(SR * 10), null, SR, 10), null));

test('beatPhase is 0 on the beat and wraps', () => {
  const g = { bpm: 120, off: 0.25 };
  assert.ok(Math.abs(beatPhase(0.25, g)) < 1e-9);
  assert.ok(Math.abs(beatPhase(0.5, g) - 0.5) < 1e-9);
  assert.ok(beatPhase(0.1, g) > 0.6, 'before the first beat wraps around');
  assert.ok(Math.abs(beatPhase(1, null) - 0) < 1e-9, '120 BPM default');
});
