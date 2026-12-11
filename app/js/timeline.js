/* =====================================================================
   TIMELINE MATHS (no page code, fully tested)
   ===================================================================== */
import { S } from './state.js';

/** A clip's length on the timeline: the source range divided by speed. */
export const len = (c) => Math.max(0.05, (c.out - c.in) / c.speed);

/** Main-track clips sit end to end, so their start times (_s) are worked out, not stored. Returns the track's end. */
export function layout() { let s = 0; for (const c of S.clips) { c._s = s; s += len(c); } return s; }

/** Where an item starts on the timeline. */
export const startOf = (o, type) => (type === 'clip' ? (o._s ?? 0) : o.start);
/** How long an item lasts on the timeline. */
export const spanOf = (o, type) => (type === 'clip' || type === 'overlay' ? len(o) : o.dur);
/** Seconds since the item started, at the playhead. */
export const localOf = (o, type, t = S.t) => t - startOf(o, type);

/** Video length: the main track, texts and overlays. Music past the end is cut. */
export function duration() {
  let d = layout();
  for (const x of S.texts) d = Math.max(d, x.start + x.dur);
  for (const o of S.overlays) d = Math.max(d, o.start + len(o));
  if (d === 0) for (const a of S.music) d = Math.max(d, a.start + a.dur);
  return d;
}

export function clipAt(t) { for (const c of S.clips) if (t >= c._s && t < c._s + len(c)) return c; return null; }
export const overlaysAt = (t) => S.overlays.filter((o) => t >= o.start && t < o.start + len(o));

/** Stack overlapping blocks into rows. Returns the row of each item and the number of rows. */
export function lanes(items, start, end) {
  const ends = [], lane = new Map();
  [...items].sort((a, b) => start(a) - start(b)).forEach((x) => {
    let i = ends.findIndex((e) => e <= start(x) + 0.001);
    if (i < 0) { i = ends.length; ends.push(0); }
    ends[i] = end(x); lane.set(x, i);
  });
  return { lane, count: Math.max(1, ends.length) };
}

/** Times a dragged block can snap to: 0, the playhead, and the edges of other blocks. */
export function snapPoints(ex, clipsToo) {
  const pts = [0, S.t]; layout();
  if (clipsToo) for (const c of S.clips) pts.push(c._s, c._s + len(c));
  for (const x of S.texts) if (x !== ex) pts.push(x.start, x.start + x.dur);
  for (const o of S.overlays) if (o !== ex) pts.push(o.start, o.start + len(o));
  for (const a of S.music) if (a !== ex) pts.push(a.start, a.start + a.dur);
  for (const m of S.markers || []) pts.push(m.t);
  return pts;
}
/** The closest point within tol, or null. */
export function nearest(t, pts, tol) {
  let best = null, bd = tol;
  for (const p of pts) { const d = Math.abs(p - t); if (d < bd) { bd = d; best = p; } }
  return best;
}
