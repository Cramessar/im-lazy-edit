/* =====================================================================
   EXPORT PLAN (no page code, fully tested)
   What ffmpeg needs to rebuild the sound in the desktop export: one entry
   per piece of audio on the timeline, with any volume keyframes.
   ===================================================================== */
import { S, mediaById } from './state.js';
import { len, layout } from './timeline.js';
import { keysOf } from './keyframes.js';

/**
 * @param {number} d video length (anything after is cut)
 * @returns {{segs: Array<{path:string,in:number,out:number,speed:number,vol:number,volKeys:Array<{t:number,v:number}>|null,at:number,fade:boolean}>, missing:number}}
 *   missing = sound sources whose original file path isn't known (re-import them)
 */
export function audioPlan(d) {
  const segs = []; let missing = 0; layout();
  const add = (m, o, at, kfOn) => {
    if (!m || m.kind !== 'video' || at >= d) return;
    const keys = kfOn ? keysOf(o, 'vol') : null;
    if (!keys && o.vol <= 0) return;
    if (!m.path) { missing++; return; }
    const span = Math.min(len(o), d - at);
    segs.push({ path: m.path, in: o.in, out: o.in + span * o.speed, speed: o.speed, vol: o.vol, volKeys: keys ? keys.map((k) => ({ t: k.t, v: k.v })) : null, at, fade: false, voice: o.voice && o.voice !== 'off' ? o.voice : undefined });
  };
  if (!S.muteV) for (const c of S.clips) add(mediaById(c.mid), c, c._s, true);
  if (!S.muteO) for (const o of S.overlays) add(mediaById(o.mid), o, o.start, true);
  if (!S.muteM) for (const a of S.music) {
    const keys = keysOf(a, 'vol');
    const m = mediaById(a.mid); if (!m || (!keys && a.vol <= 0) || a.start >= d) continue;
    if (!m.path) { missing++; continue; }
    const dur = Math.min(a.dur, d - a.start);
    segs.push({ path: m.path, in: a.in, out: a.in + dur, speed: 1, vol: a.vol, volKeys: keys ? keys.map((k) => ({ t: k.t, v: k.v })) : null, at: a.start, fade: a.fade });
  }
  return { segs, missing };
}
