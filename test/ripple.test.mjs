import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { S, newClip, newOverlay, mkText } from '../app/js/state.js';
import { len, layout } from '../app/js/timeline.js';
import { rippleDelete, keepOnly, trimTo } from '../app/js/ripple.js';
import { valueAt } from '../app/js/keyframes.js';

const vid = (id) => ({ id, kind: 'video', dur: 100 });
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} ≈ ${b}`);
beforeEach(() => {
  S.clips = [newClip(vid('a'), 0, 4), newClip(vid('b'), 10, 16)]; // 0-4, 4-10
  S.overlays = []; S.texts = []; S.music = []; S.markers = [];
});

test('cutting the middle of the timeline joins the main track', () => {
  rippleDelete(3, 5); layout();
  assert.equal(S.clips.length, 2);
  near(S.clips[0].out, 3); // a: 0-3
  near(S.clips[1].in, 11); // b starts 1 s later in its file
  near(len(S.clips[0]) + len(S.clips[1]), 8);
});

test('a cut inside one clip splits it and keeps its animation continuous', () => {
  S.clips = [newClip(vid('a'), 0, 10, { kf: { zoom: [{ t: 0, v: 1 }, { t: 10, v: 2 }] } })];
  rippleDelete(4, 6); layout();
  assert.equal(S.clips.length, 2);
  const [h, t] = S.clips;
  near(h.out, 4); near(t.in, 6); assert.notEqual(h.id, t.id); assert.equal(t.trans, 'none');
  near(valueAt(t.kf.zoom, 0, 'zoom'), valueAt([{ t: 0, v: 1 }, { t: 10, v: 2 }], 6, 'zoom'));
});

test('texts, overlays and music slide back, get trimmed, or are removed', () => {
  const before = mkText({}, { text: 'before', start: 0, dur: 2 });
  const inside = mkText({}, { text: 'inside', start: 3.2, dur: 1 });
  const across = mkText({}, { text: 'across', start: 2, dur: 4 });
  const after = mkText({}, { text: 'after', start: 7, dur: 1 });
  S.texts = [before, inside, across, after];
  S.overlays = [newOverlay(vid('o'), 2, { in: 0, out: 6 })]; // 2-8 on the timeline
  S.music = [{ id: 'm', mid: 's', start: 0, in: 5, dur: 10, vol: 1, kf: {} }];
  S.markers = [{ id: 'k1', t: 3.5 }, { id: 'k2', t: 9 }];
  rippleDelete(3, 5);
  const byText = Object.fromEntries(S.texts.map((x) => [x.text, x]));
  assert.equal(byText.inside, undefined);
  near(byText.before.start, 0); near(byText.before.dur, 2);
  near(byText.after.start, 5);
  // 'across' (2-6) becomes 2-3 and 3-4
  const acr = S.texts.filter((x) => x.text === 'across').sort((a, b) => a.start - b.start);
  assert.equal(acr.length, 2); near(acr[0].dur, 1); near(acr[1].start, 3); near(acr[1].dur, 1);
  // overlay 2-8 -> 2-3 (source 0-1) + 3-6 (source 3-6)
  const ov = [...S.overlays].sort((a, b) => a.start - b.start);
  assert.equal(ov.length, 2); near(ov[0].out, 1); near(ov[1].in, 3); near(ov[1].start, 3);
  // music 0-10 (song 5-15) -> 0-3 + 3-8 (song 10-15)
  const mu = [...S.music].sort((a, b) => a.start - b.start);
  near(mu[0].dur, 3); near(mu[1].in, 10); near(mu[1].dur, 5);
  assert.deepEqual(S.markers.map((m) => m.t), [7]);
});

test('captions lose the words in the cut and keep the rest', () => {
  S.texts = [mkText({}, { caption: true, start: 2, dur: 3, text: 'a b c', words: [{ w: 'a', s: 0, e: 0.5 }, { w: 'b', s: 1.2, e: 1.6 }, { w: 'c', s: 2.4, e: 2.9 }] })];
  rippleDelete(3, 4); // removes 'b' (at 3.2-3.6)
  const caps = S.texts.sort((a, b) => a.start - b.start);
  assert.deepEqual(caps.map((c) => c.text), ['a', 'c']);
  near(caps[1].words[0].s, 0.4);
});

test('keepOnly keeps one stretch and moves it to the start', () => {
  keepOnly(2, 7); layout();
  near(len(S.clips[0]) + (S.clips[1] ? len(S.clips[1]) : 0), 5);
  near(S.clips[0].in, 2);
});

test('trim to playhead (Q / W) on clips and texts', () => {
  layout();
  const b = S.clips[1]; // 4-10, source 10-16
  assert.ok(trimTo(b, 'clip', 'start', 6)); near(b.in, 12);
  layout(); assert.ok(trimTo(b, 'clip', 'end', 7)); near(b.out, 15); // b now starts at 4 (magnetic), so 7 is 3 s in
  const x = mkText({}, { start: 1, dur: 4, kf: { x: [{ t: 0, v: 0 }, { t: 4, v: 1 }] } });
  assert.ok(trimTo(x, 'text', 'start', 2)); near(x.start, 2); near(x.dur, 3); near(x.kf.x[0].v, valueAt([{ t: 0, v: 0 }, { t: 4, v: 1 }], 1, 'x'));
  assert.equal(trimTo(x, 'text', 'end', 9), false, 'outside the item does nothing');
});

test('an empty or backwards range does nothing', () => {
  assert.equal(rippleDelete(5, 5), false);
  assert.equal(rippleDelete(6, 2), false);
  assert.equal(S.clips.length, 2);
});
