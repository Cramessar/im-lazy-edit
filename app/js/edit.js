/* =====================================================================
   EDITING OPERATIONS: add, split, delete, duplicate, join, undo/redo,
   and moving a clip between the main track and the overlay track.
   ===================================================================== */
import { S, uid, mediaById, arrOf, selObj, newClip, newOverlay, mkText, commit, undoSnap, redoSnap, cloneItem } from './state.js';
import { len, layout, clipAt, localOf } from './timeline.js';
import { splitKeys } from './keyframes.js';
import { $, fmt } from './util.js';
import { rippleDelete, keepOnly, trimTo } from './ripple.js';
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
  if (S.range && S.range.b - S.range.a > 0.01) return rangeCut();
  const list = selected();
  if (!list.length) return toast('Select something on the timeline first');
  commit();
  for (const { type, o } of list) { const a = arrOf(type); const i = a.indexOf(o); if (i >= 0) a.splice(i, 1); }
  S.sel = null; S.multi = [];
  pruneOverlayEls(); refresh();
  if (list.length > 1) toast(`${list.length} items deleted`);
}
/** Everything selected: the multi-selection, or the one selected item. */
export function selected() {
  const refs = S.multi.length ? S.multi : S.sel ? [S.sel] : [];
  return refs.map((r) => ({ type: r.type, o: arrOf(r.type).find((x) => x.id === r.id) })).filter((x) => x.o);
}

/* ---------- Time-range edits (Shift-drag the ruler, or I / O) ---------- */
export function setRangeEdge(edge) {
  const t = S.t, r = S.range || { a: 0, b: layout() };
  if (edge === 'a') S.range = { a: t, b: Math.max(t, r.b > t ? r.b : layout()) };
  else S.range = { a: Math.min(t, r.a < t ? r.a : 0), b: t };
  refresh();
}
export function rangeCut() {
  const r = S.range; if (!r) return;
  commit(); rippleDelete(r.a, r.b); S.range = null; S.sel = null; S.multi = [];
  S.t = Math.min(S.t, r.a); pruneOverlayEls(); refresh();
  toast(`Cut out ${fmt(r.b - r.a)} from every track. Undo puts it back.`);
}
export function rangeKeep() {
  const r = S.range; if (!r) return;
  commit(); keepOnly(r.a, r.b); S.range = null; S.sel = null; S.multi = []; S.t = 0;
  pruneOverlayEls(); refresh(); toast('Kept only the selected stretch. Undo brings the rest back.');
}

/* ---------- Markers, trims, nudges ---------- */
export function addMarker(t = S.t, label = '') {
  if ((S.markers || []).some((m) => Math.abs(m.t - t) < 0.05)) return;
  commit(); S.markers = [...(S.markers || []), { t: Math.round(t * 1000) / 1000, label }].sort((a, b) => a.t - b.t);
  refresh(); toast(`Marker ${S.markers.length} at ${fmt(t)}. Blocks snap to it.`);
}
/** Q trims the start of the selected item (or the clip under the playhead) to the playhead, W the end. */
export function trimEdge(edge) {
  layout();
  let list = selected();
  if (!list.length) { const c = clipAt(S.t); if (c) list = [{ type: 'clip', o: c }]; }
  if (!list.length) return toast('Select something, or put the playhead over a clip');
  commit();
  const ok = list.filter(({ type, o }) => trimTo(o, type, edge, S.t)).length;
  if (!ok) { undoSnap(); return toast('The playhead has to be inside the item to trim it'); }
  if (edge === 'start' && list.some((x) => x.type === 'clip')) { layout(); const c = list.find((x) => x.type === 'clip').o; S.t = c._s; }
  refresh();
}
/** Alt + arrows: move selected overlays, texts and songs by one frame (Shift: one second). */
export function nudge(dir, big) {
  const list = selected().filter((x) => x.type !== 'clip');
  if (!list.length) return toast(selected().length ? 'Main-track clips move by dragging; nudge works on overlays, text and music' : 'Select an overlay, text or song first');
  commit();
  const d = dir * (big ? 1 : 1 / 30);
  for (const { o } of list) o.start = Math.max(0, Math.round((o.start + d) * 1000) / 1000);
  refresh();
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
