import { test } from 'node:test';
import assert from 'node:assert/strict';
import { migrate, PROJECT_VERSION, serializeProject, parseProjectFile, maxId } from '../app/js/project.js';

test('a version 1 save gains overlays, keyframes, markers and a clip bin', () => {
  const v1 = { clips: [{ id: 'c', zoom: 1.4 }], texts: [{ id: 't', text: 'hi' }], music: [] };
  const p = migrate(v1);
  assert.equal(p.v, PROJECT_VERSION);
  assert.deepEqual(p.overlays, []); assert.deepEqual(p.markers, []); assert.deepEqual(p.bin, []);
  assert.deepEqual(p.clips[0], { px: 0, py: 0, kf: {}, shake: 0, zoom: 1.4, voice: 'off', id: 'c' }, 'existing values win');
  assert.equal(p.texts[0].op, 1);
  assert.equal(v1.overlays, undefined, 'the original is not changed');
});

test('missing lists become empty, and newer saves are flagged', () => {
  assert.deepEqual(migrate(null).clips, []);
  assert.equal(migrate({ v: 99 }).newer, true);
  assert.equal(migrate({ v: PROJECT_VERSION }).newer, undefined);
});

test('a project file round-trips without copying media or drawing caches', () => {
  const el = { big: 'video element' };
  const S = { media: [{ id: 'i1', name: 'cam.mp4', kind: 'video', path: 'C:/v/cam.mp4', dur: 60, w: 3840, h: 2160, el, file: {}, thumb: 'data:...' }, { id: 'i2', name: 'Sample 1', kind: 'image', dur: Infinity, sample: true, sidx: 0 }],
    clips: [{ id: 'i3', mid: 'i1', in: 0, out: 5, speed: 1, _s: 0 }], overlays: [], texts: [{ id: 'i9', text: 'x', _box: [1, 2, 3, 4] }], music: [], markers: [{ id: 'i4', t: 2 }], bin: [{ id: 'i5', mid: 'i1', a: 1, b: 9 }], muteV: true };
  const json = JSON.stringify(serializeProject(S, { aspect: '9:16', name: 'My stream' }));
  assert.ok(!json.includes('video element') && !json.includes('data:') && !json.includes('_box') && !json.includes('_s'));
  const p = parseProjectFile(json);
  assert.equal(p.name, 'My stream'); assert.equal(p.media[0].path, 'C:/v/cam.mp4'); assert.equal(p.media[1].dur, null);
  assert.equal(p.bin[0].b, 9); assert.equal(p.muteV, true);
  assert.equal(maxId(p), 10);
});

test('other files are refused with a clear message', () => {
  assert.throws(() => parseProjectFile('not json'), /isn't valid JSON/);
  assert.throws(() => parseProjectFile('{"hello":1}'), /isn't an im lazy edit/);
});
