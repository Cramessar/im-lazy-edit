import { test } from 'node:test';
import assert from 'node:assert/strict';
import { envelopeFromPcm, toDb, speechSegments, loudMoments, mapRangesToTimeline, duckKeys, HOP } from '../app/js/audio-analysis.js';

/** An envelope from a list of [seconds, level] parts, with a little noise. */
function env(parts) {
  let seed = 9; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const out = [];
  for (const [secs, lvl] of parts) for (let i = 0; i < Math.round(secs / HOP); i++) out.push(lvl * (0.85 + 0.3 * rnd()));
  return Float32Array.from(out);
}
const near = (a, b, tol = 0.15) => assert.ok(Math.abs(a - b) <= tol, `${a} ≈ ${b}`);

test('envelope measures loudness per hop', () => {
  const sr = 8000, pcm = new Float32Array(sr).map((_, i) => (i < sr / 2 ? 0.5 * Math.sin(i) : 0));
  const e = envelopeFromPcm([pcm], sr);
  assert.equal(e.length, 50);
  assert.ok(e[5] > 0.3 && e[45] === 0);
  assert.equal(toDb(1), 0); assert.equal(toDb(0), -120);
});

test('finds the talking parts and drops the silences', () => {
  // 1 s quiet, 3 s talk, 2 s quiet, 2 s talk, 0.3 s gap (a breath), 1 s talk, 1 s quiet
  const e = env([[1, 0.002], [3, 0.2], [2, 0.002], [2, 0.15], [0.3, 0.002], [1, 0.2], [1, 0.002]]);
  const { segments } = speechSegments(e);
  assert.equal(segments.length, 2, 'the 0.3 s breath does not split a phrase');
  near(segments[0].start, 0.9); near(segments[0].end, 4.1);
  near(segments[1].start, 5.9); near(segments[1].end, 9.4);
});

test('a short click is not speech; a fixed threshold works too', () => {
  const e = env([[2, 0.002], [0.1, 0.3], [2, 0.002], [1, 0.2], [1, 0.002]]);
  assert.equal(speechSegments(e).segments.length, 1);
  assert.equal(speechSegments(e, HOP, { threshold: 0 }).segments.length, 0, 'nothing is louder than 0 dB');
});

test('loud moments pick the hype parts, not the calm talk', () => {
  // A long calm stream with two loud bursts at ~60 s and ~150 s
  const e = env([[60, 0.05], [12, 0.5], [78, 0.05], [10, 0.6], [40, 0.05]]);
  const m = loudMoments(e, HOP, { count: 2, len: 20 });
  assert.equal(m.length, 2);
  const starts = m.map((x) => x.start).sort((a, b) => a - b);
  assert.ok(starts[0] > 45 && starts[0] < 72, `first ${starts[0]}`);
  assert.ok(starts[1] > 135 && starts[1] < 160, `second ${starts[1]}`);
  assert.equal(Math.max(...m.map((x) => x.score)), 1);
  for (const x of m) near(x.end - x.start, 20, 0.01);
});

test('loud moments never overlap and stay inside the file', () => {
  const e = env([[40, 0.3], [40, 0.05]]);
  const m = loudMoments(e, HOP, { count: 5, len: 15, minGap: 2 });
  for (let i = 0; i < m.length; i++) for (let j = i + 1; j < m.length; j++) assert.ok(m[i].end + 2 <= m[j].start || m[j].end + 2 <= m[i].start);
  assert.ok(m.every((x) => x.start >= 0 && x.end <= 80));
});

test('file-time ranges are placed on the timeline through clips', () => {
  const items = [{ mid: 'A', in: 10, out: 20, speed: 2, _s: 0 }, { mid: 'B', in: 0, out: 5, speed: 1, _s: 5 }];
  const r = mapRangesToTimeline(items, { A: [{ start: 12, end: 16 }, { start: 30, end: 40 }], B: [{ start: 0, end: 1 }] });
  assert.deepEqual(r, [{ start: 1, end: 3 }, { start: 5, end: 6 }]);
});

test('ducking dips the song under speech and brings it back', () => {
  const keys = duckKeys([{ start: 4, end: 8 }, { start: 8.3, end: 10 }, { start: 20, end: 22 }], { start: 2, dur: 30, vol: 0.8 }, { level: 0.25, attack: 0.25, release: 0.6 });
  const at = (t) => { let v = keys[0].v; for (let i = 0; i < keys.length - 1; i++) if (t >= keys[i].t && t <= keys[i + 1].t) { const a = keys[i], b = keys[i + 1]; v = a.v + ((b.v - a.v) * (t - a.t)) / (b.t - a.t || 1); } if (t > keys.at(-1).t) v = keys.at(-1).v; return v; };
  near(at(0.5), 0.8, 1e-6); // before speech: full volume
  near(at(3), 0.2, 1e-6); // speech at 4 s on the timeline = 2 s into the song: ducked
  near(at(6.2), 0.2, 1e-6); // the 0.3 s gap does not pop the music back up
  near(at(12), 0.8, 1e-6); // between speech: full
  near(at(19), 0.2, 1e-6);
  assert.ok(keys.every((k, i) => i === 0 || k.t > keys[i - 1].t), 'times increase');
  assert.deepEqual(duckKeys([], { start: 0, dur: 10, vol: 1 }), []);
});
