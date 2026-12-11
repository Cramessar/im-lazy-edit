import { test } from 'node:test';
import assert from 'node:assert/strict';
import { migrate, PROJECT_VERSION } from '../app/js/project.js';

test('a version 1 save gains overlays and keyframe fields', () => {
  const v1 = { clips: [{ id: 'c', zoom: 1.4 }], texts: [{ id: 't', text: 'hi' }], music: [] };
  const p = migrate(v1);
  assert.equal(p.v, PROJECT_VERSION);
  assert.deepEqual(p.overlays, []);
  assert.deepEqual(p.clips[0], { px: 0, py: 0, kf: {}, shake: 0, zoom: 1.4, id: 'c' }, 'existing values win');
  assert.equal(p.texts[0].op, 1);
  assert.equal(v1.overlays, undefined, 'the original is not changed');
});

test('missing lists become empty, and newer saves are flagged', () => {
  assert.deepEqual(migrate(null).clips, []);
  assert.equal(migrate({ v: 99 }).newer, true);
  assert.equal(migrate({ v: 2 }).newer, undefined);
});
