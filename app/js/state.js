/* =====================================================================
   STATE: everything the editor knows lives in S. The screen is drawn from it.
   - clips:    the main video track; clips sit end to end (start times are computed)
   - overlays: picture-in-picture layers with their own start time and position
   - texts:    titles, stickers and captions
   - music:    songs on the audio track
   No page code here, so tests can use it in Node.
   ===================================================================== */
import { cloneItem } from './util.js';

export const S = {
  media: [], clips: [], overlays: [], texts: [], music: [],
  t: 0, playing: false, rate: 1, sel: null, pps: 60,
  exporting: false, offline: false, dirty: true,
  muteV: false, muteO: false, muteM: false, beat: null, hideNext: false,
  markers: [], bin: [], multi: [], range: null, projPath: null, projName: 'Untitled', useProxies: true,
};

let nid = 1;
export const uid = () => 'i' + nid++;
export const getNid = () => nid;
export function bumpNid(n) { nid = Math.max(nid, Number(n) || 0); }

export const mediaById = (id) => S.media.find((m) => m.id === id);
const LISTS = { clip: 'clips', overlay: 'overlays', text: 'texts', music: 'music' };
export const arrOf = (k) => S[LISTS[k]] || [];
export const selObj = () => (S.sel ? arrOf(S.sel.type).find((o) => o.id === S.sel.id) || null : null);

/** Every main-track clip is made here, so new settings only need a default in one place. */
export function newClip(m, a, b, o) {
  return Object.assign({ id: uid(), mid: m.id, in: a, out: b, speed: 1, filter: 'none', fx: 'none', trans: 'none', vol: 1, fit: 'fill', br: 1, co: 1, sa: 1, zoom: 1, px: 0, py: 0, rot: 0, flip: false, shake: 0, voice: 'off', kf: {} }, o);
}
/** A picture-in-picture layer, top-right by default. x/y are the centre (0..1), scale is the width as a share of the frame. */
export function newOverlay(m, start, o) {
  const dur = m.kind === 'image' ? 3 : Math.min(m.dur || 3, 10);
  return Object.assign({ id: uid(), mid: m.id, start, in: 0, out: dur, speed: 1, x: 0.72, y: 0.28, scale: 0.42, rot: 0, opacity: 1, blend: 'normal', mask: 'rounded', shadow: true, anim: 'pop', filter: 'none', br: 1, co: 1, sa: 1, vol: 1, voice: 'off', kf: {} }, o);
}
export function mkText(spec, extra) {
  return Object.assign({ id: uid(), text: '', font: 'Outfit', size: 48, color: '#ffffff', stroke: false, bg: false, glow: false, anim: 'none', x: 0.5, y: 0.45, start: 0, dur: 3, op: 1, sticker: false, kf: {} }, spec, extra);
}

/* ---------- Undo / redo: snapshots of the timeline as JSON ---------- */
export const H = { u: [], r: [], lastKey: null };
const strip = (k, v) => (k[0] === '_' ? undefined : v);
export const snap = () => JSON.stringify({ c: S.clips, o: S.overlays, t: S.texts, m: S.music, b: S.beat || null, k: S.markers }, strip);
export function commit() { H.u.push(snap()); if (H.u.length > 100) H.u.shift(); H.r = []; H.lastKey = null; }
/** One undo step per slider drag: only the first change with the same key is recorded. */
export function commitOnce(k) { if (H.lastKey !== k) { commit(); H.lastKey = k; } }
/** Record a snapshot taken before a drag started. */
export function pushBefore(before) { H.u.push(before); H.r = []; H.lastKey = null; }
export function restoreSnap(s) {
  const o = JSON.parse(s);
  S.clips = o.c; S.overlays = o.o || []; S.texts = o.t; S.music = o.m; S.beat = o.b || null; S.markers = o.k || [];
  S.multi = []; S.range = null;
  if (S.sel && !selObj()) S.sel = null;
}
export function undoSnap() { if (!H.u.length) return false; H.r.push(snap()); restoreSnap(H.u.pop()); H.lastKey = null; return true; }
export function redoSnap() { if (!H.r.length) return false; H.u.push(snap()); restoreSnap(H.r.pop()); H.lastKey = null; return true; }

export { cloneItem };
