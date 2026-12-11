/* =====================================================================
   PLAYBACK: the clock, and keeping the hidden video/audio players in step
   with the playhead (main clip, overlay windows and music).
   ===================================================================== */
import { S, mediaById } from './state.js';
import { len, layout, clipAt, duration } from './timeline.js';
import { val } from './keyframes.js';
import { $, clamp, fmt } from './util.js';
import { setGain, ensureAudio, ovTarget, overlayEls } from './media.js';
import { draw } from './render.js';
import { toast } from './ui.js';
import { finishBrowserExport } from './exporter.js';
import { updKeyUI } from './inspector.js';

/** What each player should be doing right now: [{target:{el,g}, time, rate, gain}]. */
function wanted(t) {
  const want = new Map(); layout();
  const c = clipAt(t);
  if (c) {
    const m = mediaById(c.mid);
    if (m && m.el && m.kind === 'video') want.set(m.el, { target: m, time: c.in + (t - c._s) * c.speed, rate: c.speed, gain: S.muteV ? 0 : val(c, 'vol', t - c._s) });
  }
  for (const o of S.overlays) {
    if (t < o.start || t >= o.start + len(o)) continue;
    const m = mediaById(o.mid); if (!m || !m.el || m.kind !== 'video') continue;
    const tg = ovTarget(o, m);
    want.set(tg.el, { target: tg, time: o.in + (t - o.start) * o.speed, rate: o.speed, gain: S.muteO ? 0 : val(o, 'vol', t - o.start) });
  }
  for (const a of S.music) {
    if (t < a.start || t >= a.start + a.dur) continue;
    const m = mediaById(a.mid); if (!m || !m.el || want.has(m.el)) continue;
    const l = t - a.start; let g = S.muteM ? 0 : val(a, 'vol', l); if (a.fade) g *= clamp(Math.min(l / 1.5, (a.dur - l) / 1.5), 0, 1);
    want.set(m.el, { target: m, time: a.in + l, rate: 1, gain: g });
  }
  return want;
}
function allEls() {
  const els = S.media.filter((m) => m.el && m.kind !== 'image').map((m) => m.el);
  for (const e of overlayEls().values()) els.push(e.el);
  return els;
}
export function sync() {
  const want = wanted(S.t);
  for (const el of allEls()) {
    const w = want.get(el);
    if (!w) { if (!el.paused) el.pause(); continue; }
    const rev = S.playing && S.rate < 0, rate = clamp(w.rate * (S.playing && S.rate > 0 ? S.rate : 1), 0.0625, 16);
    setGain(w.target, rev || Math.abs(S.rate) > 2 ? 0 : w.gain); // reverse and fast shuttle are silent
    if (el.playbackRate !== rate) el.playbackRate = rate;
    if (S.playing && !rev) {
      if (el.paused) { el.currentTime = w.time; el.play().catch(() => {}); }
      else if (Math.abs(el.currentTime - w.time) > 0.3) el.currentTime = w.time; // fix drift
    } else {
      if (!el.paused) el.pause();
      if (!el.seeking && Math.abs(el.currentTime - w.time) > 0.03) el.currentTime = w.time;
    }
  }
}

/** Desktop export: seek every visible video to the exact frame and wait until it can be drawn. */
function seekTo(el, t) {
  return new Promise((res) => {
    let done = false; const fin = () => { if (done) return; done = true; el.removeEventListener('seeked', fin); clearTimeout(to); res(); };
    const to = setTimeout(fin, 3000); el.addEventListener('seeked', fin); el.currentTime = t;
  });
}
export async function prepareFrame(t) {
  const jobs = [];
  for (const [el, w] of wanted(t)) {
    if (el.tagName !== 'VIDEO') continue;
    if (!el.paused) el.pause();
    const want = Math.min(w.time, (el.duration || w.time + 1) - 0.001);
    if (Math.abs(el.currentTime - want) < 1e-3 && el.readyState >= 2) continue;
    jobs.push(seekTo(el, want));
  }
  await Promise.all(jobs);
}

/* ---------- The clock ---------- */
let t0 = 0, n0 = 0, lastKeyUI = -1;
export function play() {
  if (S.playing) return; ensureAudio();
  const d = duration(); if (d <= 0) return toast('Add a clip first');
  if (S.t >= d - 0.02 && S.rate > 0) S.t = 0;
  S.playing = true; t0 = S.t; n0 = performance.now(); updPlay();
}
export function pause() { S.playing = false; S.rate = 1; S.dirty = true; updPlay(); updKeyUI(); updRate(); }
/** J / K / L: L plays forward (press again for 2×, 4×, 8×), J plays backward the same way, K stops. */
export function shuttle(dir) {
  if (dir === 0) { pause(); return; }
  const r = S.playing ? S.rate : 0;
  const next = Math.sign(r) === dir ? clamp(Math.abs(r) * 2, 1, 8) * dir : dir;
  if (dir < 0 && S.t <= 0) return;
  if (S.playing) { t0 = S.t; n0 = performance.now(); }
  S.rate = next; play(); updRate();
}
function updRate() { const el = $('#rate'); if (el) el.textContent = S.playing && S.rate !== 1 ? (S.rate < 0 ? '◀ ' : '') + Math.abs(S.rate) + '×' : ''; }
export function seek(t) { S.t = clamp(t, 0, duration()); if (S.playing) { t0 = S.t; n0 = performance.now(); } S.dirty = true; updKeyUI(); }
export const toggle = () => (S.playing ? pause() : play());
export function updPlay() {
  $('#pico').innerHTML = S.playing ? '<path d="M5 3h4v14H5zM11 3h4v14h-4z" fill="currentColor"/>' : '<path d="M5 3l12 7-12 7z" fill="currentColor"/>';
  $('#play').setAttribute('aria-label', S.playing ? 'Pause' : 'Play');
}
function loop(now) {
  if (S.offline) { requestAnimationFrame(loop); return; } // the desktop export drives frames itself
  if (S.playing) {
    S.t = t0 + ((now - n0) / 1000) * (S.exporting ? 1 : S.rate); const d = duration();
    if (S.t >= d) { S.t = d; pause(); if (S.exporting) finishBrowserExport(); }
    else if (S.t <= 0 && S.rate < 0) { S.t = 0; pause(); }
  }
  sync();
  if (S.playing || S.dirty) {
    draw(); S.dirty = false; updTime();
    if (S.playing && now - lastKeyUI > 250) { lastKeyUI = now; updKeyUI(); } // keep keyframe sliders roughly live while playing
  }
  requestAnimationFrame(loop);
}
export function startLoop() { requestAnimationFrame(loop); }
export function updTime() {
  const d = duration(); $('#time').textContent = fmt(S.t) + ' / ' + fmt(d);
  const x = S.t * S.pps, tl = $('#tl'); $('#ph').style.left = x + 'px';
  if (S.playing && (x > tl.scrollLeft + tl.clientWidth - 40 || x < tl.scrollLeft)) tl.scrollLeft = x - 80;
  if (S.exporting && !S.offline) $('#mbar').style.width = (d ? (S.t / d) * 100 : 0) + '%';
}
