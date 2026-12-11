import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { S, newClip, mkText } from '../app/js/state.js';
import { parsePlan, applySettings, applyOps } from '../app/js/plan.js';

const vid = (id) => ({ id, kind: 'video', dur: 10 });
beforeEach(() => {
  S.clips = [newClip(vid('a'), 0, 2), newClip(vid('b'), 0, 2), newClip(vid('c'), 0, 2), newClip(vid('d'), 0, 2)];
  S.texts = [mkText({}, { text: 'one' }), mkText({}, { text: 'two' })];
  S.music = [{ id: 'm', vol: 0.8, fade: true }];
});

test('parsePlan reads plain JSON, fenced JSON and JSON with chatter around it', () => {
  assert.deepEqual(parsePlan('{"a":1}'), { a: 1 });
  assert.deepEqual(parsePlan('Sure! ```json\n{"a":2}\n```'), { a: 2 });
  assert.deepEqual(parsePlan('Here you go: {"a":{"b":3}} hope it helps'), { a: { b: 3 } });
  assert.throws(() => parsePlan('no plan here'), /edit plan/);
  assert.throws(() => parsePlan('{"a":}'), /valid JSON/);
});

test('applySettings keeps only valid values', () => {
  const L = { pace: 1, music: 0.5, clip: 0.5, shake: 'off', fxl: 'off', beat: false, max: 30, order: 'import' };
  applySettings(L, { pace: 9, music: -1, clipSound: 0.3, shake: 'violent', effects: 'lots', beat: 'yes', length: 45, order: 'shuffle' });
  assert.deepEqual(L, { pace: 2, music: 0, clip: 0.3, shake: 'off', fxl: 'lots', beat: false, max: 30, order: 'shuffle' });
});

test('clip ops set valid values and clamp numbers', () => {
  const log = applyOps([{ op: 'clip', clip: 2, set: { filter: 'noir', speed: 99, shake: 'lots', bogus: 1, volume: 0.4 } }]);
  const c = S.clips[1];
  assert.equal(c.filter, 'noir'); assert.equal(c.speed, 4); assert.equal(c.shake, 0); assert.equal(c.vol, 0.4);
  assert.deepEqual(log, ['Clip 2: filter, speed, volume']);
});

test('"all" targets every clip and drops matching keyframes', () => {
  S.clips[0].kf = { zoom: [{ t: 0, v: 1 }, { t: 1, v: 2 }] };
  applyOps([{ op: 'clip', clip: 'all', set: { zoom: 1.5, filter: 'NOT_A_FILTER' } }]);
  assert.ok(S.clips.every((c) => c.zoom === 1.5 && c.filter === 'none'));
  assert.equal(S.clips[0].kf.zoom, undefined);
});

test('numbers refer to the timeline the AI saw, even after deletes and moves', () => {
  const [a, b, c, d] = S.clips;
  applyOps([{ op: 'move_clip', clip: 4, to: 1 }, { op: 'delete_clip', clip: 3 }, { op: 'clip', clip: 1, set: { fx: 'punch' } }]);
  assert.deepEqual(S.clips, [d, a, b]);
  assert.equal(a.fx, 'punch');
});

test('text and music ops; unknown ops and junk are ignored', () => {
  const log = applyOps([
    { op: 'add_text', text: '  hello  ', start: -5, duration: 999, style: 'meme' },
    { op: 'edit_text', text_id: 1, text: 'ONE' },
    { op: 'delete_text', text_id: 2 },
    { op: 'music', volume: 5, fade: false },
    { op: 'hack', x: 1 }, null, 'nope',
  ]);
  assert.deepEqual(S.texts.map((x) => x.text), ['ONE', 'hello']);
  const added = S.texts[1];
  assert.equal(added.start, 0); assert.equal(added.dur, 60); assert.equal(added.font, 'Anton'); assert.equal(added.label, undefined);
  assert.equal(S.music[0].vol, 1.5); assert.equal(S.music[0].fade, false);
  assert.equal(log.length, 4);
});

import { validateClipSuggestions } from '../app/js/plan.js';
test('AI clip ideas are cleaned up: inside the video, 5-90 s, no overlaps', () => {
  const out = validateClipSuggestions([
    { start: 10, end: 40, title: 'Big reveal', why: 'laughs' },
    { start: 30, end: 50, title: 'overlaps the first' },
    { start: 100, end: 300, title: 'too long' },
    { start: 'x', end: 5 }, { start: 70, end: 72 }, null,
    { start: 590, end: 700, title: '' },
  ], 600);
  assert.deepEqual(out.map((c) => [c.start, c.end, c.title]), [[10, 40, 'Big reveal'], [100, 190, 'too long'], [590, 600, 'Clip']]);
  assert.deepEqual(validateClipSuggestions('nope', 10), []);
});
