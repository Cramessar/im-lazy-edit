/* =====================================================================
   KEYFRAMES (no page code, fully tested)
   An item stores animated settings in item.kf = { prop: [{t, v}, ...] },
   with t in seconds from the item's own start. Between two keys the value
   eases smoothly (volume changes in a straight line, like a fader).
   Before the first key and after the last one, the value holds still.
   ===================================================================== */
import { easeInOut } from './util.js';

export const LINEAR = new Set(['vol']);
export const KEY_TOL = 1 / 30; // keys closer than one frame count as the same key
const r3 = (t) => Math.round(t * 1000) / 1000;

/** The keys for one setting, or null when it isn't animated. */
export const keysOf = (o, p) => (o && o.kf && o.kf[p] && o.kf[p].length ? o.kf[p] : null);

/** Value of a list of keys at time t. */
export function valueAt(keys, t, prop) {
  if (t <= keys[0].t) return keys[0].v;
  const last = keys[keys.length - 1];
  if (t >= last.t) return last.v;
  let i = 0; while (i < keys.length - 2 && t >= keys[i + 1].t) i++;
  const a = keys[i], b = keys[i + 1], p = (t - a.t) / (b.t - a.t || 1e-9);
  return a.v + (b.v - a.v) * (LINEAR.has(prop) ? p : easeInOut(p));
}
/** The value of a setting at a local time: animated if it has keys, otherwise the plain setting. */
export function val(o, p, local) { const k = keysOf(o, p); return k ? valueAt(k, local, p) : o[p]; }

export function keyIndexAt(o, p, t, tol = KEY_TOL) { const ks = keysOf(o, p); return ks ? ks.findIndex((k) => Math.abs(k.t - t) <= tol) : -1; }
export const hasKeyAt = (o, p, t) => keyIndexAt(o, p, t) >= 0;

/** Add a key, or update the one already at that time. */
export function setKey(o, p, t, v) {
  o.kf = o.kf || {};
  const ks = o.kf[p] || (o.kf[p] = []);
  const i = keyIndexAt(o, p, t);
  if (i >= 0) ks[i].v = v; else { ks.push({ t: r3(Math.max(0, t)), v }); ks.sort((a, b) => a.t - b.t); }
}
export function removeKey(o, p, t) {
  const i = keyIndexAt(o, p, t); if (i < 0) return false;
  o.kf[p].splice(i, 1); if (!o.kf[p].length) delete o.kf[p];
  return true;
}
/** Remove all animation from one setting, keeping the value it has at time t. */
export function clearKeys(o, p, t = 0) { const k = keysOf(o, p); if (!k) return; o[p] = valueAt(k, t, p); delete o.kf[p]; }

/** Change a setting: if it's animated, set a key at this time; otherwise change the setting itself. */
export function setProp(o, p, v, local) { if (keysOf(o, p)) setKey(o, p, local, v); else o[p] = v; }

/** Every time that has a key on any setting (for the diamonds on the timeline). */
export function keyTimes(o) {
  const set = new Set();
  for (const ks of Object.values((o && o.kf) || {})) for (const k of ks) set.add(Math.round(k.t * 100) / 100);
  return [...set].sort((a, b) => a - b);
}
/** The next key after t (dir 1) or before t (dir -1), across all settings. */
export function nextKey(o, t, dir) {
  const ts = keyTimes(o);
  return dir > 0 ? ts.find((x) => x > t + KEY_TOL) ?? null : [...ts].reverse().find((x) => x < t - KEY_TOL) ?? null;
}

/** Splitting an item at local time t: the first part keeps keys before t, the second gets
 *  the rest moved to start at 0. Both get a key at the cut, so nothing jumps. */
export function splitKeys(kf, t) {
  const A = {}, B = {};
  for (const [p, ks] of Object.entries(kf || {})) {
    if (!ks.length) continue;
    const v = valueAt(ks, t, p);
    A[p] = [...ks.filter((k) => k.t < t - 1e-6).map((k) => ({ ...k })), { t: r3(t), v }];
    B[p] = [{ t: 0, v }, ...ks.filter((k) => k.t > t + 1e-6).map((k) => ({ t: r3(k.t - t), v: k.v }))];
  }
  return [A, B];
}
/** Trimming the start of an item by d seconds: keys move earlier by d. Keys that fall
 *  before the new start are replaced by one key at 0 holding the value there. */
export function shiftKeys(kf, d) {
  const out = {};
  for (const [p, ks] of Object.entries(kf || {})) {
    if (!ks.length) continue;
    const moved = ks.map((k) => ({ t: r3(k.t - d), v: k.v }));
    const keep = moved.filter((k) => k.t >= 0);
    if (moved.some((k) => k.t < 0)) keep.unshift({ t: 0, v: valueAt(ks, d, p) });
    out[p] = keep.filter((k, i, a) => i === 0 || k.t - a[i - 1].t > 1e-6);
  }
  return out;
}
