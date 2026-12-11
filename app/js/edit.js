/* =====================================================================
   EDITING OPERATIONS: add, split, delete, duplicate, join, undo/redo,
   and moving a clip between the main track and the overlay track.
   ===================================================================== */
import { S, uid, mediaById, arrOf, selObj, newClip, newOverlay, mkText, commit, undoSnap, redoSnap, cloneItem } from './state.js';
import { len, layout, clipAt, localOf } from './timeline.js';
import { splitKeys } from './keyframes.js';
import { $ } from './util.js';
import { refresh, toast } from './ui.js';
import { pruneOverlayEls } from './media.js';

export function addFromMedia(m) {
  if (!m) return;
  if (m.kind === 'audio') {
    commit(); const a = { id: uid(), mid: m.id, start: S.t, in: 0, dur: m.dur, vol: 0.8, fade: true };
    S.music.push(a); S.sel = { type: 'music', id: a.id }; refresh(); return;
  }
  commit();
  const c = newClip(m, 0, m.kind === 'image' ? 3 : m.dur, { trans: S.clips.length ? 'fade' : 'none' });
  S.clips.push(c); S.sel = { type: 'clip', id: c.id }; refresh();
  const tl = $('#tl'); tl.scrollLeft = tl.scrollWidth;
}
/** Picture-in-picture: the file goes on the overlay track at the playhead. */
export function addOverlayFromMedia(m) {
  if (!m || m.kind === 'audio') return;
  commit();
  const o = newOverlay(m, S.t);
  S.overlays.push(o); S.sel = { type: 'overlay', id: o.id }; refresh();
  toast('Overlay added. Drag it on the preview to move it, or its corner to resize.');
}
export function addText(p, extra) {
  commit();
  const { label, ...spec } = p;
  const x = mkText(spec, Object.assign({ start: S.t }, extra));
  S.texts.push(x); S.sel = { type: 'text', id: x.id }; refresh();
  return x;
}

export function split() {
  layout(); const t = S.t, o = selObj();
  if (o && (S.sel.type === 'text' || S.sel.type === 'music') && t > o.start + 0.1 && t < o.start + o.dur - 0.1) {
    commit(); const local = t - o.start, n = { ...cloneItem(o), id: uid(), start: t, dur: o.dur - local };
    if (S.sel.type === 'music') n.in = o.in + local;
    if (o.kf) [o.kf, n.kf] = splitKeys(o.kf, local);
    if (o.words) { n.words = o.words.filter((w) => w.s >= local).map((w) => ({ ...w, s: w.s - local, e: w.e - local })); o.words = o.words.filter((w) => w.s < local); n.text = n.words.map((w) => w.w).join(' '); o.text = o.words.map((w) => w.w).join(' '); }
    o.dur = local; arrOf(S.sel.type).push(n); S.sel = { type: S.sel.type, id: n.id }; return refresh();
  }
  if (o && S.sel.type === 'overlay') {
    const local = t - o.start;
    if (local > 0.1 && len(o) - local > 0.1) {
      commit(); const cut = o.in + local * o.speed, n = { ...cloneItem(o), id: uid(), start: t, in: cut };
      [o.kf, n.kf] = splitKeys(o.kf, local); o.out = cut; n.anim = 'none';
      S.overlays.push(n); S.sel = { type: 'overlay', id: n.id }; return refresh();
    }
  }
  const c = clipAt(t);
  if (!c) return toast('Move the playhead over a clip to split it');
  const local = t - c._s; if (local < 0.1 || len(c) - local < 0.1) return toast('Too close to the edge of the clip');
  commit(); const cut = c.in + local * c.speed, c2 = { ...cloneItem(c), id: uid(), in: cut, trans: 'none' };
  [c.kf, c2.kf] = splitKeys(c.kf, local); c.out = cut;
  S.clips.splice(S.clips.indexOf(c) + 1, 0, c2); S.sel = { type: 'clip', id: c2.id }; refresh();
}
export function del() {
  const o = selObj(); if (!o) return toast('Select something on the timeline first');
  commit(); const a = arrOf(S.sel.type); a.splice(a.indexOf(o), 1); S.sel = null;
  pruneOverlayEls(); refresh();
}
export function dup() {
  const o = selObj(); if (!o) return; commit();
  const k = S.sel.type, n = { ...cloneItem(o), id: uid() };
  if (k === 'clip') S.clips.splice(S.clips.indexOf(o) + 1, 0, n);
  else { n.start = o.start + (k === 'overlay' ? len(o) : o.dur); arrOf(k).push(n); }
  S.sel = { type: k, id: n.id }; refresh();
}
export function canJoin(c) { const n = S.clips[S.clips.indexOf(c) + 1]; return !!(n && n.mid === c.mid && Math.abs(n.in - c.out) < 0.05 && n.speed === c.speed); }
export function join(c) {
  if (!canJoin(c)) return; commit();
  const i = S.clips.indexOf(c), n = S.clips[i + 1], at = len(c);
  for (const [p, ks] of Object.entries(n.kf || {})) { c.kf = c.kf || {}; c.kf[p] = [...(c.kf[p] || []), ...ks.map((k) => ({ t: k.t + at, v: k.v }))]; }
  c.out = n.out; S.clips.splice(i + 1, 1); refresh();
}
export function undo() { if (!undoSnap()) return toast('Nothing to undo'); pruneOverlayEls(); refresh(); }
export function redo() { if (redoSnap()) { pruneOverlayEls(); refresh(); } }

/** Main-track clip -> overlay at the same spot (picture-in-picture). */
export function clipToOverlay(c) {
  layout(); commit();
  const o = newOverlay(mediaById(c.mid), c._s, { in: c.in, out: c.out, speed: c.speed, filter: c.filter, br: c.br, co: c.co, sa: c.sa, vol: c.vol });
  S.clips.splice(S.clips.indexOf(c), 1); S.overlays.push(o); S.sel = { type: 'overlay', id: o.id }; refresh();
  toast('Moved to the overlay track');
}
/** Overlay -> main track, placed where the playhead is. */
export function overlayToClip(o) {
  layout(); commit();
  const c = newClip(mediaById(o.mid), o.in, o.out, { speed: o.speed, filter: o.filter, br: o.br, co: o.co, sa: o.sa, vol: o.vol, trans: 'fade' });
  let i = S.clips.findIndex((x) => x._s + len(x) / 2 > S.t); if (i < 0) i = S.clips.length;
  S.overlays.splice(S.overlays.indexOf(o), 1); S.clips.splice(i, 0, c); S.sel = { type: 'clip', id: c.id }; pruneOverlayEls(); refresh();
  toast('Moved to the main track');
}
export { localOf };
