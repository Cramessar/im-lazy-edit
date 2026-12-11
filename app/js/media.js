/* =====================================================================
   MEDIA: importing files, the audio graph, thumbnails, sample and blank cards,
   and (desktop) preview copies.

   Desktop files are opened straight from disk by path, never copied.
   - 4K or very long videos get a 540p "preview copy" in the background, so
     editing stays smooth. Exports always switch back to the original.
   - Formats the editor can't play (HEVC from phones, ProRes…) are converted
     once into a playable copy at full size, used for editing and export.
   ===================================================================== */
import { S, uid, mediaById } from './state.js';
import { SIZES } from './constants.js';
import { $, esc, fmt, clamp, fileUrl, cleanErr } from './util.js';
import { addFromMedia, addOverlayFromMedia } from './edit.js';
import { toast, refresh } from './ui.js';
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
/** Load m.url into an element. Rejects if the browser can't show it (or gives up after 15 s). */
export function loadMedia(m) {
  return new Promise((res, rej) => {
    const to = setTimeout(() => rej(new Error('timeout')), 15000);
    const ok = () => { clearTimeout(to); res(); }, bad = (e) => { clearTimeout(to); rej(e); };
    if (m.kind === 'image') {
      const im = new Image();
      im.onload = () => { m.el = im; m.dur = Infinity; m.w = im.naturalWidth; m.h = im.naturalHeight; m.thumb = thumbOf(im, m.w, m.h, m); ok(); };
      im.onerror = bad; im.src = m.url; return;
    }
    const el = m.el && m.el.tagName === m.kind.toUpperCase() ? m.el : document.createElement(m.kind);
    el.preload = 'auto'; el.playsInline = true;
    if (!el.dataset.hooked) { el.dataset.hooked = '1'; el.addEventListener('seeked', () => { S.dirty = true; }); el.addEventListener('loadeddata', () => { S.dirty = true; }); }
    el.onerror = () => bad(new Error('unplayable'));
    el.onloadedmetadata = () => {
      m.el = el; m.dur = el.duration || 1;
      if (m.kind === 'audio') { if (!m.g) m.g = hookEl(el); ok(); return; }
      if (!el.videoWidth) { bad(new Error('unplayable')); return; } // sound plays but the picture can't be decoded
      m.w = m.w || el.videoWidth; m.h = m.h || el.videoHeight;
      el.onseeked = () => { el.onseeked = null; m.thumb = thumbOf(el, el.videoWidth, el.videoHeight, m); if (!m.g) m.g = hookEl(el); ok(); };
      el.currentTime = Math.min(1, m.dur / 3);
    };
    el.src = m.url;
    if (!el.parentNode) $('#pool').appendChild(el);
  });
}

/** The address the editor plays: the preview copy when there is one (and they're on), else the original. */
export const previewUrl = (m) => (S.useProxies !== false && m.proxy ? fileUrl(m.proxy) : m.origUrl || m.url);

/** Point a media item (and any overlay windows showing it) at another copy of the file. */
export function setSource(m, url) {
  if (!m.el || m.kind !== 'video' || !url || m.url === url) return Promise.resolve();
  m.url = url;
  const swap = (el) => new Promise((res) => {
    const t = el.currentTime, done = () => { el.removeEventListener('loadeddata', done); clearTimeout(to); res(); };
    const to = setTimeout(done, 10000); el.addEventListener('loadeddata', done);
    el.src = url; el.currentTime = t;
  });
  const jobs = [swap(m.el)];
  for (const e of OV.values()) if (e.mid === m.id) jobs.push(swap(e.el));
  return Promise.all(jobs).then(() => { S.dirty = true; });
}
/** Desktop export: use the originals while rendering, then go back to the preview copies. */
export async function useOriginals(on) {
  await Promise.all(S.media.filter((m) => m.proxy && m.el).map((m) => setSource(m, on ? m.origUrl : previewUrl(m))));
}

let mediaTimer = 0;
const renderMediaSoon = () => { clearTimeout(mediaTimer); mediaTimer = setTimeout(renderMedia, 250); };
/** Run a desktop preview-copy job, showing its progress on the media card. */
async function copyJob(m, label, full) {
  const job = uid(); m.status = label + '…'; renderMedia();
  const off = DESK.media.onProgress((p) => { if (p.job === job && p.pct != null) { m.status = `${label} ${Math.round(p.pct)}%`; renderMediaSoon(); } });
  try { return await DESK.media.proxy({ path: m.path, full, job }); } finally { off(); m.status = ''; renderMedia(); }
}
/** 540p preview copy for smooth editing of 4K or long files (runs in the background). */
export async function makeProxy(m) {
  if (!DESK || !m.path || m.proxy || m.kind !== 'video') return;
  try {
    m.proxy = await copyJob(m, 'Making a preview copy', false); saveMedia(m);
    await setSource(m, previewUrl(m)); renderMedia();
    toast(`Preview copy ready for ${m.name}. Editing is smoother; exports still use the original.`);
  } catch (e) { m.status = ''; renderMedia(); if (cleanErr(e) !== 'cancelled') toast("Couldn't make a preview copy: " + cleanErr(e)); }
}
/** Convert a file the editor can't play into a playable copy, then load that. */
async function makePlayable(m) {
  m.playable = await copyJob(m, 'Converting for playback', true);
  m.origUrl = m.url = fileUrl(m.playable);
  await loadMedia(m);
  toast(`${m.name} was converted so it can play here. The original file is unchanged.`);
}
const BIG = (m) => m.kind === 'video' && ((m.w || 0) * (m.h || 0) >= 2560 * 1440 || m.dur > 1200);

/** Load a file the desktop app knows by path (import, restore, open project). */
export async function loadFromPath(m) {
  m.origUrl = fileUrl(m.playable || m.path);
  m.url = previewUrl(m);
  try { await loadMedia(m); }
  catch (e) {
    if (m.kind !== 'video' || m.playable) throw e;
    await makePlayable(m);
  }
  if (S.useProxies !== false && BIG(m) && !m.proxy) makeProxy(m);
}

/** intent: 'clip', 'overlay' or 'music' puts imported files straight onto that track. */
export async function importFiles(files, intent) {
  ensureAudio();
  let n = 0;
  for (const f of files) {
    const kind = f.type.startsWith('video') ? 'video' : f.type.startsWith('image') ? 'image' : f.type.startsWith('audio') ? 'audio' : /\.(mov|mkv|mts|m2ts|avi|hevc|mxf)$/i.test(f.name) ? 'video' : null;
    if (!kind) { toast('Skipped ' + f.name + ': not a video, image or audio file'); continue; }
    const relink = relinkTarget(f);
    if (relink) { await relinkWith(relink, f); continue; }
    const path = DESK ? DESK.pathFor(f) : null;
    const m = { id: uid(), name: f.name, kind, file: f, path, url: URL.createObjectURL(f), dur: 0, el: null, thumb: '' };
    m.origUrl = m.url;
    try {
      try { await loadMedia(m); }
      catch (e) {
        if (!(DESK && path && kind === 'video')) throw e;
        toast(`${f.name} uses a format this editor can't play directly. Converting it once…`);
        S.media.push(m); renderMedia(); // show the card with progress while converting
        await makePlayable(m); S.media.splice(S.media.indexOf(m), 1);
      }
      S.media.push(m); n++; saveMedia(m);
      if (DESK && path && S.useProxies !== false && BIG(m)) makeProxy(m);
      if (intent === 'clip' && kind !== 'audio') addFromMedia(m);
      else if (intent === 'overlay' && kind !== 'audio') addOverlayFromMedia(m);
      else if (intent === 'music' && kind === 'audio') addFromMedia(m);
    } catch (e) { const i = S.media.indexOf(m); if (i >= 0) S.media.splice(i, 1); toast(`Couldn't open ${f.name}${DESK ? ': ' + cleanErr(e) : ' in this browser'}`); }
  }
  renderMedia(); renderTune();
  if (n) toast(intent ? n + ' added to your video' : n + ' file' + (n > 1 ? 's' : '') + ' imported. Tap one to add it.');
}

/* ---------- Missing files (a project opened on another PC, or a moved file) ---------- */
let relinkWanted = null;
function relinkTarget(f) {
  if (relinkWanted) { const m = relinkWanted; relinkWanted = null; return m; }
  return S.media.find((m) => m.offline && m.name === f.name) || null; // importing a file with the same name relinks it
}
async function relinkWith(m, f) {
  m.file = f; m.path = DESK ? DESK.pathFor(f) : null; m.url = m.origUrl = URL.createObjectURL(f); m.proxy = null; m.playable = null; m.env = null;
  try {
    if (DESK && m.path) await loadFromPath(m); else await loadMedia(m);
    m.offline = false; saveMedia(m); toast(`Found ${m.name}`); refresh();
  } catch (e) { toast(`Couldn't open ${f.name}: ${cleanErr(e)}`); }
  renderMedia();
}
export function askRelink(m) { relinkWanted = m; $('#file').click(); }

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
/** A placeholder for a file that couldn't be found. Its clips stay on the timeline until it's relinked. */
export function offlineMedia(rec) {
  return { id: rec.id, name: rec.name, kind: rec.kind, path: rec.path || null, dur: rec.dur || 10, w: rec.w || 16, h: rec.h || 9, el: null, thumb: '', offline: true };
}

/* ---------- Media panel ---------- */
export function renderMedia() {
  const missing = S.media.filter((m) => m.offline).length;
  $('#mlist').innerHTML = (missing ? `<p class="miss">${missing} file${missing > 1 ? 's are' : ' is'} missing. Tap one to find it, or import a file with the same name.</p>` : '') + S.media.map((m) => {
    const info = m.offline ? 'missing: tap to find' : m.status || (m.kind === 'image' ? (m.sample ? 'sample image' : m.card ? 'blank card' : 'photo') : fmt(m.dur) + (m.proxy ? ' · preview copy' : m.playable ? ' · converted' : ''));
    return `<div class="card${m.offline ? ' off' : ''}"><button class="cadd" ${m.offline ? `data-relink="${m.id}"` : `data-add="${m.id}"`} title="${m.offline ? 'Find this file' : 'Add to the main track'}"><i class="${m.kind}" style="${m.thumb ? `background-image:url('${m.thumb}')` : ''}">${m.kind === 'audio' ? '♪' : m.offline ? '?' : ''}</i><small><b>${esc(m.name)}</b><br>${esc(info)}</small></button>${m.kind !== 'audio' && !m.offline ? `<button class="cov" data-ov="${m.id}" title="Add as overlay (picture-in-picture) at the playhead">+ Overlay</button>` : ''}</div>`;
  }).join('');
}
export function initMedia() {
  $('#mlist').addEventListener('click', (e) => {
    const a = e.target.closest('[data-add]'), o = e.target.closest('[data-ov]'), r = e.target.closest('[data-relink]');
    if (a) addFromMedia(mediaById(a.dataset.add)); else if (o) addOverlayFromMedia(mediaById(o.dataset.ov)); else if (r) askRelink(mediaById(r.dataset.relink));
  });
  $('#file').addEventListener('change', (e) => { importFiles([...e.target.files]); e.target.value = ''; });
  $('#fileV').addEventListener('change', (e) => { importFiles([...e.target.files], 'clip'); e.target.value = ''; });
  $('#fileO').addEventListener('change', (e) => { importFiles([...e.target.files], 'overlay'); e.target.value = ''; });
  $('#fileA').addEventListener('change', (e) => { importFiles([...e.target.files], 'music'); e.target.value = ''; });
  const px = $('#useproxy');
  if (px) {
    px.closest('label').hidden = !DESK; px.checked = S.useProxies !== false;
    px.addEventListener('change', async () => {
      S.useProxies = px.checked;
      for (const m of S.media) { if (px.checked && BIG(m) && !m.proxy) makeProxy(m); else if (m.el) await setSource(m, previewUrl(m)); }
    });
  }
}
