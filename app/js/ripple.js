/* =====================================================================
   RIPPLE EDITS (no page code, fully tested)
   rippleDelete(a, b) removes a stretch of time from every track and
   closes the gap, like cutting a section out of a podcast.
   trimTo() trims the start or end of an item to the playhead (Q / W).
   ===================================================================== */
import { S, uid, cloneItem } from './state.js';
import { len, layout } from './timeline.js';
import { splitKeys, shiftKeys } from './keyframes.js';

const r3 = (t) => Math.round(t * 1000) / 1000;

/** Cut [a, b) out of an item with its own start time. Returns the pieces left (0, 1 or 2). */
function cutTimed(o, type, a, b) {
  const gap = b - a, start = o.start, span = type === 'overlay' ? len(o) : o.dur, end = start + span;
  if (end <= a) return [o]; // entirely before
  if (start >= b) { o.start = r3(start - gap); return [o]; } // entirely after: slides back
  const speed = type === 'overlay' ? o.speed : 1;
  const keepHead = a > start, keepTail = end > b, out = [];
  if (keepHead) {
    const head = keepTail ? { ...cloneItem(o), id: o.id } : o, lh = a - start;
    if (type === 'overlay') head.out = head.in + lh * speed; else head.dur = r3(lh);
    if (o.kf) head.kf = splitKeys(o.kf, lh)[0];
    if (head.words) head.words = head.words.filter((w) => w.s < lh);
    out.push(head);
  }
  if (keepTail) {
    const tail = keepHead ? { ...cloneItem(o), id: uid() } : o, cut = b - start;
    if (type === 'overlay') tail.in = o.in + cut * speed; else { if (type === 'music') tail.in = r3(o.in + cut); tail.dur = r3(end - b); }
    tail.start = r3(a);
    if (o.kf) tail.kf = splitKeys(o.kf, cut)[1];
    if (o.words) tail.words = o.words.filter((w) => w.s >= cut).map((w) => ({ ...w, s: r3(w.s - cut), e: r3(w.e - cut) }));
    out.push(tail);
  }
  for (const p of out) if (p.words) p.text = p.words.map((w) => w.w).join(' ');
  return out.filter((p) => (type === 'overlay' ? len(p) : p.dur) > 0.04 && !(p.words && !p.words.length));
}

/** Remove the time between a and b from every track and close the gap. */
export function rippleDelete(a, b) {
  if (!(b > a)) return false;
  layout();
  // Main track: keep the parts of each clip outside [a, b)
  const clips = [];
  for (const c of S.clips) {
    const s = c._s, e = s + len(c);
    if (e <= a || s >= b) { clips.push(c); continue; }
    if (s < a) { const lh = a - s, head = { ...cloneItem(c), id: c.id }; head.out = c.in + lh * c.speed; head.kf = splitKeys(c.kf, lh)[0]; clips.push(head); }
    if (e > b) {
      const cut = b - s, tail = { ...cloneItem(c), id: s < a ? uid() : c.id };
      tail.in = c.in + cut * c.speed; tail.kf = splitKeys(c.kf, cut)[1]; if (s < a) tail.trans = 'none';
      clips.push(tail);
    }
  }
  S.clips = clips;
  S.overlays = S.overlays.flatMap((o) => cutTimed(o, 'overlay', a, b));
  S.texts = S.texts.flatMap((x) => cutTimed(x, 'text', a, b));
  S.music = S.music.flatMap((m) => cutTimed(m, 'music', a, b));
  S.markers = (S.markers || []).filter((m) => m.t < a || m.t >= b).map((m) => (m.t >= b ? { ...m, t: r3(m.t - (b - a)) } : m));
  layout();
  return true;
}

/** Remove everything outside [a, b] and keep only that part ("keep range"). */
export function keepOnly(a, b) {
  const end = Math.max(layout(), ...S.texts.map((x) => x.start + x.dur), ...S.overlays.map((o) => o.start + len(o)), ...S.music.map((m) => m.start + m.dur), b);
  if (end > b) rippleDelete(b, end);
  if (a > 0) rippleDelete(0, a);
}

/**
 * Trim an item's start (edge 'start') or end ('end') to timeline time t.
 * Returns false when t isn't inside the item.
 */
export function trimTo(o, type, edge, t) {
  layout();
  const start = type === 'clip' ? o._s : o.start, span = type === 'clip' || type === 'overlay' ? len(o) : o.dur, local = t - start;
  if (local <= 0.04 || local >= span - 0.04) return false;
  if (edge === 'start') {
    if (type === 'clip' || type === 'overlay') { o.in += local * o.speed; if (type === 'overlay') o.start = r3(t); }
    else { if (type === 'music') o.in = r3(o.in + local); o.start = r3(t); o.dur = r3(o.dur - local); }
    if (o.kf) o.kf = shiftKeys(o.kf, local);
    if (o.words) { o.words = o.words.filter((w) => w.s >= local).map((w) => ({ ...w, s: r3(w.s - local), e: r3(w.e - local) })); o.text = o.words.map((w) => w.w).join(' '); }
  } else {
    if (type === 'clip' || type === 'overlay') o.out = o.in + local * o.speed; else o.dur = r3(local);
    if (o.kf) o.kf = splitKeys(o.kf, local)[0];
    if (o.words) { o.words = o.words.filter((w) => w.s < local); o.text = o.words.map((w) => w.w).join(' '); }
  }
  return true;
}
