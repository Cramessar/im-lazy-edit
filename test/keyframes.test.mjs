import { test } from 'node:test';
import assert from 'node:assert/strict';
import { valueAt, val, setKey, removeKey, hasKeyAt, setProp, keyTimes, nextKey, splitKeys, shiftKeys, clearKeys } from '../app/js/keyframes.js';

const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≈ ${b}`);

test('values hold before the first key and after the last', () => {
  const ks = [{ t: 1, v: 10 }, { t: 3, v: 30 }];
  assert.equal(valueAt(ks, 0, 'zoom'), 10);
  assert.equal(valueAt(ks, 9, 'zoom'), 30);
});

test('between keys: eased for most settings, straight line for volume', () => {
  const ks = [{ t: 0, v: 0 }, { t: 2, v: 1 }];
  close(valueAt(ks, 1, 'zoom'), 0.5); // ease-in-out passes the middle at the middle
  assert.ok(valueAt(ks, 0.5, 'zoom') < 0.25, 'eases in slowly');
  close(valueAt(ks, 0.5, 'vol'), 0.25);
  const three = [{ t: 0, v: 0 }, { t: 1, v: 10 }, { t: 2, v: 0 }];
  close(valueAt(three, 1, 'x'), 10);
  close(valueAt(three, 1.5, 'x'), 5);
});

test('val() uses keys when present, the plain setting otherwise', () => {
  const o = { zoom: 1.2, kf: {} };
  assert.equal(val(o, 'zoom', 5), 1.2);
  o.kf.zoom = [{ t: 0, v: 1 }, { t: 1, v: 2 }];
  assert.equal(val(o, 'zoom', 1), 2);
});

test('setKey adds in order and updates a key at the same time', () => {
  const o = {};
  setKey(o, 'x', 2, 0.8); setKey(o, 'x', 0, 0.2); setKey(o, 'x', 1, 0.5);
  assert.deepEqual(o.kf.x.map((k) => k.t), [0, 1, 2]);
  setKey(o, 'x', 1.01, 0.6); // within one frame: same key
  assert.equal(o.kf.x.length, 3);
  assert.equal(o.kf.x[1].v, 0.6);
  assert.ok(hasKeyAt(o, 'x', 2));
  assert.ok(removeKey(o, 'x', 2));
  assert.ok(!removeKey(o, 'x', 2));
  removeKey(o, 'x', 0); removeKey(o, 'x', 1);
  assert.equal(o.kf.x, undefined, 'empty lists are removed');
});

test('setProp keys animated settings and sets plain ones', () => {
  const o = { y: 0.5, kf: { x: [{ t: 0, v: 0 }] } };
  setProp(o, 'y', 0.9, 3); assert.equal(o.y, 0.9);
  setProp(o, 'x', 0.7, 3); assert.deepEqual(o.kf.x, [{ t: 0, v: 0 }, { t: 3, v: 0.7 }]);
});

test('keyTimes and nextKey walk through keys across settings', () => {
  const o = { kf: { x: [{ t: 0, v: 0 }, { t: 2, v: 1 }], vol: [{ t: 1, v: 1 }] } };
  assert.deepEqual(keyTimes(o), [0, 1, 2]);
  assert.equal(nextKey(o, 0, 1), 1);
  assert.equal(nextKey(o, 1, 1), 2);
  assert.equal(nextKey(o, 2, 1), null);
  assert.equal(nextKey(o, 2, -1), 1);
});

test('splitting keeps the animation continuous on both sides', () => {
  const kf = { zoom: [{ t: 0, v: 1 }, { t: 4, v: 2 }] };
  const [A, B] = splitKeys(kf, 1);
  const mid = valueAt(kf.zoom, 1, 'zoom');
  assert.deepEqual(A.zoom, [{ t: 0, v: 1 }, { t: 1, v: mid }]);
  assert.deepEqual(B.zoom, [{ t: 0, v: mid }, { t: 3, v: 2 }]);
  close(valueAt(B.zoom, 1, 'zoom') , valueAt(B.zoom, 1, 'zoom'));
});

test('trimming the start moves keys earlier and keeps the value at the new start', () => {
  const kf = { x: [{ t: 0, v: 0 }, { t: 2, v: 1 }, { t: 4, v: 0 }] };
  const out = shiftKeys(kf, 1);
  assert.equal(out.x[0].t, 0);
  close(out.x[0].v, valueAt(kf.x, 1, 'x'));
  assert.deepEqual(out.x.slice(1), [{ t: 1, v: 1 }, { t: 3, v: 0 }]);
  assert.deepEqual(shiftKeys(kf, 0).x, kf.x, 'no trim, no change');
  assert.deepEqual(shiftKeys(kf, -1).x.map((k) => k.t), [1, 3, 5], 'extending the start pushes keys later');
});

test('clearKeys freezes the value shown at that moment', () => {
  const o = { x: 0, kf: { x: [{ t: 0, v: 0 }, { t: 2, v: 1 }] } };
  clearKeys(o, 'x', 2);
  assert.equal(o.x, 1);
  assert.equal(o.kf.x, undefined);
});
