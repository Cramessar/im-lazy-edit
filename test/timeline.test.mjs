import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { S, newClip, newOverlay, mkText } from '../app/js/state.js';
import { len, layout, duration, clipAt, overlaysAt, lanes, nearest, snapPoints, localOf } from '../app/js/timeline.js';

const vid = (id, dur = 10) => ({ id, kind: 'video', dur });
beforeEach(() => { S.clips = []; S.overlays = []; S.texts = []; S.music = []; S.t = 0; });

test('clip length accounts for trim and speed', () => {
  assert.equal(len({ in: 2, out: 6, speed: 1 }), 4);
  assert.equal(len({ in: 2, out: 6, speed: 2 }), 2);
  assert.equal(len({ in: 0, out: 1, speed: 0.5 }), 2);
  assert.equal(len({ in: 5, out: 5, speed: 1 }), 0.05, 'never zero-length');
});

test('layout places main-track clips end to end', () => {
  S.clips = [newClip(vid('a'), 0, 3), newClip(vid('b'), 1, 2, { speed: 2 }), newClip(vid('c'), 0, 4)];
  assert.equal(layout(), 7.5);
  assert.deepEqual(S.clips.map((c) => c._s), [0, 3, 3.5]);
  assert.equal(clipAt(3.2), S.clips[1]);
  assert.equal(clipAt(7.5), null, 'end is exclusive');
});

test('duration includes texts and overlays; music only counts when nothing else exists', () => {
  S.clips = [newClip(vid('a'), 0, 4)];
  S.texts = [mkText({}, { start: 3, dur: 3 })];
  assert.equal(duration(), 6);
  S.overlays = [newOverlay(vid('o', 20), 5, { in: 0, out: 4 })];
  assert.equal(duration(), 9);
  S.clips = []; S.texts = []; S.overlays = [];
  S.music = [{ start: 0, dur: 12 }];
  assert.equal(duration(), 12);
});

test('overlaysAt finds the windows showing at a time', () => {
  const a = newOverlay(vid('o1'), 1, { out: 2 }), b = newOverlay(vid('o2'), 2.5, { out: 2 });
  S.overlays = [a, b];
  assert.deepEqual(overlaysAt(1.5), [a]);
  assert.deepEqual(overlaysAt(2.7), [a, b]);
  assert.deepEqual(overlaysAt(5), []);
});

test('lanes stack overlapping blocks into rows', () => {
  const items = [{ s: 0, e: 3 }, { s: 1, e: 2 }, { s: 3, e: 4 }, { s: 1.5, e: 5 }];
  const { lane, count } = lanes(items, (x) => x.s, (x) => x.e);
  assert.equal(count, 3);
  assert.equal(lane.get(items[0]), 0);
  assert.equal(lane.get(items[1]), 1);
  assert.equal(lane.get(items[2]), 0, 'reuses a free row');
  assert.equal(lane.get(items[3]), 2);
});

test('snapping picks the closest point within tolerance', () => {
  assert.equal(nearest(2.04, [0, 2, 5], 0.1), 2);
  assert.equal(nearest(2.2, [0, 2, 5], 0.1), null);
  S.t = 4; S.clips = [newClip(vid('a'), 0, 3)];
  const x = mkText({}, { start: 6, dur: 1 }); S.texts = [x];
  const pts = snapPoints(null, true);
  for (const p of [0, 4, 3, 6, 7]) assert.ok(pts.includes(p), `has ${p}`);
  assert.ok(!snapPoints(x, false).includes(6), 'a block never snaps to itself');
});

test('localOf measures from each kind of start', () => {
  S.clips = [newClip(vid('a'), 0, 3), newClip(vid('b'), 0, 3)]; layout();
  assert.equal(localOf(S.clips[1], 'clip', 4), 1);
  assert.equal(localOf({ start: 2 }, 'text', 2.5), 0.5);
});

import { fileUrl, fmtLong } from '../app/js/util.js';
test('file paths become loadable file addresses on Windows, Mac and Linux', () => {
  assert.equal(fileUrl('C:\\Users\\chris\\My Videos\\a#1.mp4'), 'file:///C:/Users/chris/My%20Videos/a%231.mp4');
  assert.equal(fileUrl('/home/chris/clip one.mov'), 'file:///home/chris/clip%20one.mov');
  assert.equal(fileUrl(null), '');
  assert.equal(fmtLong(3723.4), '1:02:03'); assert.equal(fmtLong(83.25), '1:23.3');
});
