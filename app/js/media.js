/* =====================================================================
   MEDIA: importing files, the audio graph, thumbnails, sample and blank cards.
   Every video/audio element runs through a GainNode, which feeds both the
   speakers and a recording destination used by the browser export.
   ===================================================================== */
import { S, uid, mediaById } from './state.js';
import { SIZES } from './constants.js';
import { $, esc, fmt, clamp } from './util.js';
import { addFromMedia, addOverlayFromMedia } from './edit.js';
import { toast } from './ui.js';
import { saveMedia } from './storage.js';
import { renderTune } from './lazy.js';
import { DESK } from './env.js';


/* ---------- Audio graph ---------- */
let ac = null, recDest = null;
export const audioStream = () => (recDest ? recDest.stream : null);
export function ensureAudio() {
  if (!ac) { try { ac = new AudioContext(); recDest = ac.createMediaStreamDestination(); } catch { ac = null; } }
  if (ac && ac.state === 'suspended') ac.resume().catch(() => {});
}
function hookEl(el) {
  if (!ac) return null;
  try { const src = ac.createMediaElementSource(el), g = ac.createGain(); src.connect(g); g.connect(ac.destination); g.connect(recDest); return g; } catch { return null; }
}
export function setGain(target, v) { if (target.g) target.g.gain.value = v; else target.el.volume = clamp(v, 0, 1); }

/* ---------- Thumbnails ---------- */
/** A small preview image. With m, it also measures how bright and colourful the shot is
 *  (used by the ideas engine to suggest fixes for dark or flat shots). */
export function thumbOf(src, w, h, m) {
  const c = document.createElement('canvas'); c.width = 192; c.height = 108;
  const g = c.getContext('2d'), k = Math.max(192 / w, 108 / h);
  g.drawImage(src, (192 - w * k) / 2, (108 - h * k) / 2, w * k, h * k);
  if (m) {
    try {
      const d = g.getImageData(0, 0, 192, 108).data; let L = 0, Sa = 0, n = 0;
      for (let i = 0; i < d.length; i += 16) {
        const r = d[i] / 255, gg = d[i + 1] / 255, b = d[i + 2] / 255, mx = Math.max(r, gg, b), mn = Math.min(r, gg, b);
        L += 0.2126 * r + 0.7152 * gg + 0.0722 * b; Sa += mx ? (mx - mn) / mx : 0; n++;
      }
      m.lum = L / n; m.sat = Sa / n;
    } catch { /* tainted canvas: skip the measurement */ }
  }
  return c.toDataURL('image/jpeg', 0.7);
}

/* ---------- Loading files ---------- */
export function loadMedia(m) {
  return new Promise((res, rej) => {
    if (m.kind === 'image') {
      const im = new Image();
      im.onload = () => { m.el = im; m.dur = Infinity; m.w = im.naturalWidth; m.h = im.naturalHeight; m.thumb = thumbOf(im, m.w, m.h, m); res(); };
      im.onerror = rej; im.src = m.url; return;
    }
    const el = document.createElement(m.kind);
    el.preload = 'auto'; el.playsInline = true; el.src = m.url;
    el.addEventListener('seeked', () => { S.dirty = true; }); el.addEventListener('loadeddata', () => { S.dirty = true; });
    el.onerror = rej;
    el.onloadedmetadata = () => {
      m.el = el; m.dur = el.duration || 1;
      if (m.kind === 'audio') { m.g = hookEl(el); res(); return; }
      m.w = el.videoWidth || 16; m.h = el.videoHeight || 9;
      el.onseeked = () => { el.onseeked = null; m.thumb = thumbOf(el, m.w, m.h, m); m.g = hookEl(el); res(); };
      el.currentTime = Math.min(1, m.dur / 3);
    };
    $('#pool').appendChild(el);
  });
}

/** intent: 'clip', 'overlay' or 'music' puts imported files straight onto that track. */
export async function importFiles(files, intent) {
  ensureAudio();
  let n = 0;
  for (const f of files) {
    const kind = f.type.startsWith('video') ? 'video' : f.type.startsWith('image') ? 'image' : f.type.startsWith('audio') ? 'audio' : null;
    if (!kind) { toast('Skipped ' + f.name + ': not a video, image or audio file'); continue; }
    const m = { id: uid(), name: f.name, kind, url: URL.createObjectURL(f), file: f, path: DESK ? DESK.pathFor(f) : null, dur: 0, el: null, thumb: '' };
    try {
      await loadMedia(m); S.media.push(m); n++; saveMedia(m);
      if (intent === 'clip' && kind !== 'audio') addFromMedia(m);
      else if (intent === 'overlay' && kind !== 'audio') addOverlayFromMedia(m);
      else if (intent === 'music' && kind === 'audio') addFromMedia(m);
    } catch { toast("Couldn't open " + f.name + ' in this browser'); }
  }
  renderMedia(); renderTune();
  if (n) toast(intent ? n + ' added to your video' : n + ' file' + (n > 1 ? 's' : '') + ' imported. Tap one to add it.');
}

/* ---------- Overlay video elements ----------
   An overlay gets its own video element, so the same file can play on the
   main track and in a picture-in-picture window at different times. */
const OV = new Map();
export function ovEl(o, m) {
  let e = OV.get(o.id);
  if (e && e.mid === m.id) return e.el;
  if (e) { e.el.pause(); e.el.remove(); }
  const el = document.createElement('video');
  el.preload = 'auto'; el.playsInline = true; el.src = m.url;
  el.addEventListener('seeked', () => { S.dirty = true; }); el.addEventListener('loadeddata', () => { S.dirty = true; });
  $('#pool').appendChild(el);
  e = { el, mid: m.id, g: null, hooked: false }; OV.set(o.id, e);
  return el;
}
/** The {el, g} pair for an overlay, hooking it into the audio graph the first time. */
export function ovTarget(o, m) {
  ovEl(o, m); const e = OV.get(o.id);
  if (!e.hooked && ac) { e.g = hookEl(e.el); e.hooked = true; }
  return e;
}
/** Overlay elements whose overlay was deleted: stop and remove them. */
export function pruneOverlayEls() {
  const live = new Set(S.overlays.map((o) => o.id));
  for (const [id, e] of OV) if (!live.has(id)) { e.el.pause(); e.el.remove(); OV.delete(id); }
}
export const overlayEls = () => OV;

/* ---------- Generated images: samples and blank cards ---------- */
export function sampleCanvas(i) {
  const c = document.createElement('canvas'); c.width = 720; c.height = 1280; const g = c.getContext('2d');
  const P = [['#ff5c39', '#ffb347', '#2b1a40'], ['#2fa8ec', '#9be7ff', '#10233d'], ['#f5c518', '#ff4fd8', '#2a1030']][i];
  const gr = g.createLinearGradient(0, 0, 720, 1280); gr.addColorStop(0, P[0]); gr.addColorStop(1, P[1]); g.fillStyle = gr; g.fillRect(0, 0, 720, 1280);
  g.fillStyle = 'rgba(255,255,255,.35)'; g.beginPath(); g.arc(360, 520, 220, 0, 7); g.fill();
  g.fillStyle = P[2]; g.beginPath(); g.moveTo(0, 1280); for (let x = 0; x <= 720; x += 20) g.lineTo(x, 920 + Math.sin(x / 90 + i * 2) * 70); g.lineTo(720, 1280); g.fill();
  g.fillStyle = '#fff'; g.font = '700 40px monospace'; g.textAlign = 'center'; g.fillText('sample clip ' + (i + 1), 360, 1190);
  return c;
}
export function sampleMedia(i, id) {
  const el = sampleCanvas(i), m = { id: id || uid(), name: 'Sample ' + (i + 1), kind: 'image', el, dur: Infinity, w: 720, h: 1280, sample: true, sidx: i };
  m.thumb = thumbOf(el, 720, 1280, m); return m;
}
export function makeCard(color) {
  const [w, h] = SIZES[$('#aspect').value]; const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d'); g.fillStyle = color; g.fillRect(0, 0, w, h); return c;
}
export function cardMedia(color, id, name) {
  const el = makeCard(color), m = { id: id || uid(), name: name || 'Blank card', kind: 'image', el, dur: Infinity, w: el.width, h: el.height, card: color };
  m.thumb = thumbOf(el, m.w, m.h, m); return m;
}
export function addCard(color) {
  const m = cardMedia(color); S.media.push(m); renderMedia(); saveMedia(m); addFromMedia(m);
  toast('Card added. Tap it for ideas.');
}

/* ---------- Media panel ---------- */
export function renderMedia() {
  $('#mlist').innerHTML = S.media.map((m) => `<div class="card"><button class="cadd" data-add="${m.id}" title="Add to the main track"><i class="${m.kind}" style="${m.thumb ? `background-image:url('${m.thumb}')` : ''}">${m.kind === 'audio' ? '♪' : ''}</i><small><b>${esc(m.name)}</b><br>${m.kind === 'image' ? (m.sample ? 'sample image' : m.card ? 'blank card' : 'photo') : fmt(m.dur)}</small></button>${m.kind !== 'audio' ? `<button class="cov" data-ov="${m.id}" title="Add as overlay (picture-in-picture) at the playhead">+ Overlay</button>` : ''}</div>`).join('');
}
export function initMedia() {
  $('#mlist').addEventListener('click', (e) => {
    const a = e.target.closest('[data-add]'), o = e.target.closest('[data-ov]');
    if (a) addFromMedia(mediaById(a.dataset.add)); else if (o) addOverlayFromMedia(mediaById(o.dataset.ov));
  });
  $('#file').addEventListener('change', (e) => { importFiles([...e.target.files]); e.target.value = ''; });
  $('#fileV').addEventListener('change', (e) => { importFiles([...e.target.files], 'clip'); e.target.value = ''; });
  $('#fileO').addEventListener('change', (e) => { importFiles([...e.target.files], 'overlay'); e.target.value = ''; });
  $('#fileA').addEventListener('change', (e) => { importFiles([...e.target.files], 'music'); e.target.value = ''; });
}
