/* =====================================================================
   RENDER: draw the frame at time S.t onto the preview canvas.
   Order: main clip -> overlays (picture-in-picture) -> texts and captions.
   Any setting with keyframes is read through val(), so it animates.
   ===================================================================== */
import { S, mediaById } from './state.js';
import { FILTERS, BLENDS, CAPTION_STYLES } from './constants.js';
import { len, layout, clipAt } from './timeline.js';
import { val } from './keyframes.js';
import { beatPhase } from './beats.js';
import { clamp, fmt, ease, backOut, seedOf } from './util.js';
import { ovEl } from './media.js';

/** @type {HTMLCanvasElement} */ export let cv = null;
/** @type {CanvasRenderingContext2D} */ export let ctx = null;
export function initRender() { cv = document.querySelector('#cv'); ctx = cv.getContext('2d'); }

function rr(x, y, w, h, r) { ctx.beginPath(); if (ctx.roundRect) ctx.roundRect(x, y, w, h, r); else ctx.rect(x, y, w, h); }
function wrap(s, max) {
  const out = [];
  for (const para of String(s).split('\n')) {
    let line = '';
    for (const w of para.split(' ')) { const t = line ? line + ' ' + w : w; if (line && ctx.measureText(t).width > max) { out.push(line); line = w; } else line = t; }
    out.push(line);
  }
  return out;
}
const adjust = (o, br) => (FILTERS[o.filter] || '') + ` brightness(${br}) contrast(${o.co}) saturate(${o.sa})`;
/** Draw an image/video to cover (fill) or fit inside a w x h box centred on 0,0. */
function drawMedia(m, el, w, h, fit) {
  const k = fit === 'fit' ? Math.min(w / m.w, h / m.h) : Math.max(w / m.w, h / m.h);
  ctx.drawImage(el, (-m.w * k) / 2, (-m.h * k) / 2, m.w * k, m.h * k);
}

export function draw() {
  const W = cv.width, Hh = cv.height, t = S.t;
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over'; ctx.filter = 'none';
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, Hh);
  layout();
  const c = clipAt(t);
  if (c) drawClip(c, t, W, Hh);
  for (const o of S.overlays) { if (t >= o.start && t < o.start + len(o)) drawOverlay(o, t, W, Hh); else o._box = null; }
  for (const x of S.texts) drawText(x, t);
}

/* ---------- Main track ---------- */
function drawClip(c, t, W, Hh) {
  const m = mediaById(c.mid); if (!m) return;
  if (!m.el) { // missing file: a clear placeholder, so the edit still makes sense
    ctx.fillStyle = '#2a2a2e'; ctx.fillRect(0, 0, W, Hh); ctx.fillStyle = '#ffb347'; ctx.textAlign = 'center';
    ctx.font = `700 ${Math.round(W / 22)}px Outfit, sans-serif`; ctx.fillText('Missing file', W / 2, Hh / 2 - W / 40);
    ctx.fillStyle = '#ccc'; ctx.font = `${Math.round(W / 32)}px Outfit, sans-serif`; ctx.fillText(m.name.slice(0, 40), W / 2, Hh / 2 + W / 30);
    return;
  }
  const local = t - c._s;
  let a = 1, sc = 1, tx = 0, ty = 0, rot = 0, blur = 0, flash = 0;
  // Transition in: the first half second of a clip
  if (c.trans !== 'none' && local < 0.5) {
    const p = ease(local / 0.5);
    if (c.trans === 'fade') a = p; else if (c.trans === 'zoom') { sc = 1.35 - 0.35 * p; a = Math.min(1, p * 2); }
    else if (c.trans === 'slide') tx = (1 - p) * W; else if (c.trans === 'spin') { rot = (1 - p) * Math.PI * 0.6; sc = 0.5 + 0.5 * p; }
    else if (c.trans === 'flash') flash = 1 - p; else if (c.trans === 'blur') blur = (1 - p) * 24;
    else if (c.trans === 'whip') { const q = ease(Math.min(1, local / 0.25)); tx = (1 - q) * W * 1.1; blur = (1 - q) * 28; }
  }
  if (c.fx === 'shake') { tx += (Math.random() - 0.5) * W * 0.025; ty += (Math.random() - 0.5) * Hh * 0.015; }
  const bp = beatPhase(t, S.beat);
  if (c.fx === 'pulse') sc *= 1 + 0.07 * Math.pow(1 - bp, 4); // kick on every beat
  if (c.fx === 'punch') { const q = Math.max(0, 1 - local / 0.3); sc *= 1 + 0.16 * q * q; } // zoom punch at the cut
  if (c.shake) { // smooth handheld wobble, the same on every playback
    const s = c.shake, ph = seedOf(c.id);
    tx += W * 0.02 * s * (Math.sin(t * 7.3 + ph) + 0.5 * Math.sin(t * 15.7 + ph * 2));
    ty += Hh * 0.012 * s * (Math.sin(t * 6.1 + ph * 3) + 0.5 * Math.sin(t * 12.9 + ph));
    rot += 0.015 * s * Math.sin(t * 5.3 + ph); sc *= 1 + 0.06 * s;
  }
  if (m.kind === 'image' && !(c.kf && c.kf.zoom)) sc *= 1 + (0.06 * local) / len(c); // slow zoom on photos
  const z = val(c, 'zoom', local) || 1, px = val(c, 'px', local) || 0, py = val(c, 'py', local) || 0, odd = (c.rot || 0) % 2;
  ctx.save();
  ctx.translate(W / 2 + tx + px * W, Hh / 2 + ty + py * Hh); ctx.rotate(rot + ((c.rot || 0) * Math.PI) / 2);
  ctx.scale(sc * z * (c.flip ? -1 : 1), sc * z); ctx.globalAlpha = a;
  ctx.filter = adjust(c, val(c, 'br', local)) + (blur ? ` blur(${blur}px)` : '');
  if (m.kind !== 'video' || m.el.readyState >= 2) drawMedia(m, m.el, odd ? Hh : W, odd ? W : Hh, c.fit);
  ctx.restore(); ctx.filter = 'none';
  if (flash) { ctx.fillStyle = `rgba(255,255,255,${flash})`; ctx.fillRect(0, 0, W, Hh); }
  if (c.fx === 'flicker' && bp < 0.15) { ctx.fillStyle = `rgba(255,255,255,${0.4 * (1 - bp / 0.15)})`; ctx.fillRect(0, 0, W, Hh); }
  if (c.fx === 'vignette') {
    const g = ctx.createRadialGradient(W / 2, Hh / 2, Math.min(W, Hh) * 0.3, W / 2, Hh / 2, Math.max(W, Hh) * 0.7);
    g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,.75)'); ctx.fillStyle = g; ctx.fillRect(0, 0, W, Hh);
  }
  if (c.fx === 'vhs') {
    ctx.fillStyle = 'rgba(0,0,0,.2)'; for (let y = 0; y < Hh; y += 4) ctx.fillRect(0, y, W, 2);
    const by = (t * 180) % Hh; ctx.fillStyle = 'rgba(255,255,255,.08)'; ctx.fillRect(0, by, W, Hh * 0.06);
    ctx.fillStyle = '#fff'; ctx.font = `700 ${Math.round(W * 0.04)}px "Space Mono",monospace`; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    ctx.fillText('PLAY ▶  ' + fmt(t), W * 0.05, Hh * 0.04);
  }
  if (c.fx === 'cinema') { ctx.fillStyle = '#000'; const b = Hh * 0.11; ctx.fillRect(0, 0, W, b); ctx.fillRect(0, Hh - b, W, b); }
}

/* ---------- Overlays (picture-in-picture) ---------- */
function drawOverlay(o, t, W, Hh) {
  const m = mediaById(o.mid); if (!m || m.offline) return;
  const el = m.kind === 'video' ? ovEl(o, m) : m.el;
  if (!el || (m.kind === 'video' && el.readyState < 2)) { o._box = null; return; }
  const local = t - o.start, d = len(o);
  let a = val(o, 'opacity', local), s = 1, dx = 0;
  // Entrance and exit. While paused, the selected overlay is shown whole so you can see what you're editing.
  const tail = Math.min(1, (d - local) / 0.3), editing = !S.playing && !S.exporting && S.sel && S.sel.id === o.id;
  if (editing) { /* no entrance animation */ }
  else if (o.anim === 'fade') a *= Math.min(1, local / 0.35, tail);
  else if (o.anim === 'pop') { s = local < 0.35 ? Math.max(0.01, backOut(local / 0.35)) : 1; a *= tail; }
  else if (o.anim === 'slide') { dx = (1 - ease(Math.min(1, local / 0.4))) * W * 0.6; a *= tail; }
  const cx = val(o, 'x', local) * W + dx, cy = val(o, 'y', local) * Hh, rot = (val(o, 'rot', local) * Math.PI) / 180;
  const w = W * val(o, 'scale', local) * s, h = o.mask === 'circle' ? w : (w * m.h) / m.w;
  ctx.save();
  ctx.globalAlpha = clamp(a, 0, 1);
  ctx.globalCompositeOperation = BLENDS[o.blend] || 'source-over';
  ctx.translate(cx, cy); ctx.rotate(rot);
  const path = () => { if (o.mask === 'circle') { ctx.beginPath(); ctx.arc(0, 0, w / 2, 0, Math.PI * 2); } else rr(-w / 2, -h / 2, w, h, o.mask === 'rounded' ? Math.min(w, h) * 0.08 : 0); };
  if (o.shadow && o.blend === 'normal' && a > 0.98) { // soft drop shadow under the window
    ctx.save(); ctx.shadowColor = 'rgba(0,0,0,.45)'; ctx.shadowBlur = W * 0.03; ctx.shadowOffsetY = W * 0.01; ctx.fillStyle = '#000'; path(); ctx.fill(); ctx.restore();
  }
  path(); ctx.clip();
  ctx.filter = adjust(o, o.br);
  drawMedia(m, el, w, h, 'fill');
  ctx.restore(); ctx.filter = 'none';
  // The hit area uses the full size, not the size mid-animation
  const fw = W * val(o, 'scale', local), fh = o.mask === 'circle' ? fw : (fw * m.h) / m.w;
  o._box = { cx: cx - dx, cy, w: fw, h: fh, rot };
  if (!S.exporting && S.sel && S.sel.id === o.id) { // selection frame + resize handle
    ctx.save(); ctx.translate(cx, cy); ctx.rotate(rot);
    ctx.setLineDash([10, 8]); ctx.lineWidth = 3; ctx.strokeStyle = '#ff5c39'; ctx.strokeRect(-w / 2, -h / 2, w, h);
    ctx.setLineDash([]); ctx.fillStyle = '#fff'; ctx.strokeStyle = '#ff5c39';
    const hs = Math.max(18, W * 0.022); ctx.fillRect(w / 2 - hs / 2, h / 2 - hs / 2, hs, hs); ctx.strokeRect(w / 2 - hs / 2, h / 2 - hs / 2, hs, hs);
    ctx.restore();
  }
}

/* ---------- Texts, stickers and captions ---------- */
function drawText(x, t) {
  const local = t - x.start; if (local < 0 || local >= x.dur) { x._box = null; return; }
  const W = cv.width, Hh = cv.height, k = Math.min(W, Hh) / 720;
  let s = 1, a = val(x, 'op', local) ?? 1, dy = 0, str = x.text;
  const editing = !S.playing && !S.exporting && S.sel && S.sel.id === x.id; // selected and paused: show it whole
  if (editing) { /* no animation */ }
  else if (x.anim === 'pop') { const p = Math.min(1, local / 0.35); s = Math.max(0.01, backOut(p)); }
  else if (x.anim === 'fade') a *= Math.min(1, local / 0.4, (x.dur - local) / 0.4);
  else if (x.anim === 'slide') { const p = ease(Math.min(1, local / 0.4)); dy = (1 - p) * 60 * k; a *= p; }
  else if (x.anim === 'type') str = [...x.text].slice(0, Math.floor(local * 18)).join('');
  else if (x.anim === 'bounce') dy = -Math.abs(Math.sin(local * 4)) * 18 * k;
  const fs = val(x, 'size', local) * k, X = val(x, 'x', local) * W, Y = val(x, 'y', local) * Hh;
  ctx.save(); ctx.globalAlpha = clamp(a, 0, 1);
  ctx.font = `${x.font === 'Outfit' ? '800 ' : ''}${fs}px "${x.font}", sans-serif`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  let box;
  if (x.words && x.words.length) box = drawCaption(x, local, fs, X, Y + dy, W);
  else {
    const lines = wrap(str, W * 0.86), lh = fs * 1.15, bw = Math.max(fs * 0.5, ...lines.map((l) => ctx.measureText(l).width)), bh = lines.length * lh;
    ctx.translate(X, Y + dy); ctx.scale(s, s);
    if (x.bg && str) { ctx.fillStyle = 'rgba(0,0,0,.62)'; rr(-bw / 2 - fs * 0.35, -bh / 2 - fs * 0.18, bw + fs * 0.7, bh + fs * 0.36, fs * 0.3); ctx.fill(); }
    if (x.glow) { ctx.shadowColor = x.color; ctx.shadowBlur = fs * 0.5; }
    lines.forEach((l, i) => {
      const y = (i - (lines.length - 1) / 2) * lh;
      if (x.stroke) { ctx.lineWidth = fs * 0.14; ctx.strokeStyle = '#000'; ctx.lineJoin = 'round'; ctx.strokeText(l, 0, y); }
      ctx.fillStyle = x.color; ctx.fillText(l, 0, y);
    });
    box = [X - bw / 2 - fs * 0.4, Y - bh / 2 - fs * 0.3, bw + fs * 0.8, bh + fs * 0.6];
  }
  ctx.restore();
  x._box = box;
  if (!S.exporting && S.sel && S.sel.id === x.id) { ctx.save(); ctx.setLineDash([10, 8]); ctx.lineWidth = 3; ctx.strokeStyle = '#ff5c39'; ctx.strokeRect(...box); ctx.restore(); }
}

/** Captions are drawn word by word so the spoken word can be highlighted. */
function drawCaption(x, local, fs, X, Y, W) {
  const st = CAPTION_STYLES[x.cstyle] || CAPTION_STYLES.karaoke;
  const words = x.words.map((w) => ({ ...w, w: st.upper ? w.w.toUpperCase() : w.w }));
  const sp = ctx.measureText(' ').width, maxW = W * 0.86, lh = fs * 1.2;
  const lines = [[]]; let lw = 0;
  for (const w of words) {
    w.width = ctx.measureText(w.w).width;
    if (lines[lines.length - 1].length && lw + sp + w.width > maxW) { lines.push([]); lw = 0; }
    lw += (lines[lines.length - 1].length ? sp : 0) + w.width; lines[lines.length - 1].push(w);
  }
  let ai = -1; words.forEach((w, i) => { if (w.s <= local) ai = i; });
  const widths = lines.map((l) => l.reduce((a, w, i) => a + w.width + (i ? sp : 0), 0)), bw = Math.max(fs, ...widths), bh = lines.length * lh;
  if (x.bg) { ctx.fillStyle = 'rgba(0,0,0,.62)'; rr(X - bw / 2 - fs * 0.35, Y - bh / 2 - fs * 0.18, bw + fs * 0.7, bh + fs * 0.36, fs * 0.3); ctx.fill(); }
  ctx.textAlign = 'left'; let idx = 0;
  lines.forEach((line, li) => {
    let cx = X - widths[li] / 2; const cy = Y + (li - (lines.length - 1) / 2) * lh;
    for (const w of line) {
      const i = idx++, on = i === ai && local < w.e + 0.25;
      if (st.mode === 'pop' && w.s > local) { cx += w.width + sp; continue; }
      let sc = 1;
      if (st.mode === 'pop') sc = Math.max(0.01, backOut(Math.min(1, (local - w.s) / 0.15)));
      else if (on && st.mode === 'color') sc = 1.08;
      ctx.save(); ctx.translate(cx + w.width / 2, cy); ctx.scale(sc, sc);
      if (on && st.mode === 'box') { ctx.fillStyle = x.hl || st.hl; rr(-w.width / 2 - fs * 0.12, -fs * 0.62, w.width + fs * 0.24, fs * 1.24, fs * 0.18); ctx.fill(); }
      if (x.stroke) { ctx.lineWidth = fs * 0.14; ctx.strokeStyle = '#000'; ctx.lineJoin = 'round'; ctx.strokeText(w.w, -w.width / 2, 0); }
      ctx.fillStyle = on && st.mode === 'color' ? x.hl || st.hl : x.color; ctx.fillText(w.w, -w.width / 2, 0);
      ctx.restore(); cx += w.width + sp;
    }
  });
  return [X - bw / 2 - fs * 0.4, Y - bh / 2 - fs * 0.3, bw + fs * 0.8, bh + fs * 0.6];
}

/* ---------- Hit testing on the preview (canvas pixels) ---------- */
export function hitText(px, py) {
  return [...S.texts].reverse().find((x) => x._box && px >= x._box[0] && px <= x._box[0] + x._box[2] && py >= x._box[1] && py <= x._box[1] + x._box[3]) || null;
}
/** Point inside an overlay's rotated box? Returns 'handle' for the resize corner, 'body', or null. */
export function hitOverlayPart(o, px, py) {
  const b = o._box; if (!b) return null;
  const dx = px - b.cx, dy = py - b.cy, c = Math.cos(-b.rot), s = Math.sin(-b.rot);
  const lx = dx * c - dy * s, ly = dx * s + dy * c, hs = Math.max(24, cv.width * 0.03);
  if (S.sel && S.sel.id === o.id && Math.abs(lx - b.w / 2) < hs && Math.abs(ly - b.h / 2) < hs) return 'handle';
  return Math.abs(lx) <= b.w / 2 && Math.abs(ly) <= b.h / 2 ? 'body' : null;
}
export function hitOverlay(px, py) {
  for (const o of [...S.overlays].reverse()) { const part = hitOverlayPart(o, px, py); if (part) return { o, part }; }
  return null;
}
