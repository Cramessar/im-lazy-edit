/* =====================================================================
   LAZY MODE: build a whole edit from a style recipe (see styles.js).
   ===================================================================== */
import { DESK } from './env.js';
import { S, uid, mediaById, newClip, mkText, commit } from './state.js';
import { STYLES, SHAKE, FXP } from './styles.js';
import { layout } from './timeline.js';
import { detectBeats } from './beats.js';
import { $, esc, clamp, fmt, pick } from './util.js';
import { refresh, toast } from './ui.js';
import { pruneOverlayEls } from './media.js';

/** The Lazy mode panel's current settings (a style's defaults, then whatever you change). */
export const L = { song: 'auto', text: true };
export function applyStyle(k) { const St = STYLES[k]; Object.assign(L, { style: k, pace: 1, music: St.music, clip: St.clip, shake: St.shake, fxl: St.fxl, beat: St.beat, order: St.order || 'import', max: St.max }); }
applyStyle('hype');

/** Decode a song and find its beat (cached on the media item). */
export async function getBeats(m) {
  if (m.beats !== undefined) return m.beats;
  m.beats = null;
  if (!m.file && DESK && m.path) { // desktop, restored or opened project: ffmpeg reads the file
    const sr = 22050, pcm = await DESK.media.pcm(m.path, sr);
    return (m.beats = pcm && pcm.length ? detectBeats(pcm, null, sr, m.dur) : null);
  }
  if (!m.file) return null;
  const Ctx = window.OfflineAudioContext || window.webkitOfflineAudioContext; if (!Ctx) return null;
  const ab = await new Ctx(1, 44100, 44100).decodeAudioData(await m.file.arrayBuffer());
  return (m.beats = detectBeats(ab.getChannelData(0), ab.numberOfChannels > 1 ? ab.getChannelData(1) : null, ab.sampleRate, m.dur));
}

/** Build the edit. remix: same style, different picks. opts.outro: override the ending text. Returns true when it worked. */
export async function autoEdit(remix, opts) {
  let vis = S.media.filter((m) => m.kind !== 'audio' && !m.card);
  if (vis.some((m) => !m.sample)) vis = vis.filter((m) => !m.sample); // once you've imported clips, the samples stay out
  if (!vis.length) { toast('Import some clips or photos first'); return false; }
  const St = STYLES[L.style];
  const song = L.song === 'none' || L.music <= 0 ? null : mediaById(L.song) || S.media.find((m) => m.kind === 'audio');
  let beats = null;
  if (song && L.beat) {
    $('#lazygo').disabled = true; $('#lstat').textContent = 'Listening for the beat…';
    try { beats = await getBeats(song); } catch { beats = null; }
    $('#lazygo').disabled = false;
    if (!beats) toast("Couldn't find a steady beat in that song, so cuts follow the pace instead");
  }
  commit();
  // 1. Where in each video to take shots from
  const base = St.len / L.pace, pool = [];
  for (const m of vis) {
    if (m.kind === 'image') { pool.push({ m, a: 0 }); continue; }
    if (St.keepAll) { for (let a = 0; a < m.dur - 0.4; a += base + St.gap) pool.push({ m, a, fixed: true }); continue; }
    const n = clamp(Math.floor(m.dur / (base * (beats ? 1.6 : 2.2))), 1, beats ? 12 : 5), jit = remix ? (Math.random() - 0.5) * 0.5 : 0;
    for (let i = 0; i < n; i++) pool.push({ m, a: clamp((m.dur * (i + 0.5 + jit)) / n, 0, m.dur) });
  }
  if (L.order === 'shuffle') for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
  // 2. Cut lengths: from the beat grid, or from the pace
  const limit = Math.min(L.max || Infinity, song && !St.keepAll ? song.dur : Infinity);
  const clips = []; let t = 0;
  for (let k = 0; k < pool.length && t < limit - 0.3; k++) {
    const p = pool[k], speed = p.m.kind === 'video' ? pick(St.speeds) : 1;
    let dur;
    if (beats) {
      const nb = Math.max(1, Math.round((Array.isArray(St.beats) ? pick(St.beats) : St.beats || 2) / L.pace));
      const target = t + nb * beats.period, end = beats.times.find((b) => b >= target - beats.period * 0.3);
      dur = (end || target) - t;
    } else dur = St.keepAll ? base : base * (0.8 + Math.random() * 0.4);
    dur = Math.min(dur, limit - t);
    let a = 0, src = dur * speed;
    if (p.m.kind === 'video') {
      if (p.fixed) { a = p.a; src = Math.min(src, p.m.dur - a); }
      else { src = Math.min(src, p.m.dur); a = clamp(p.a - src / 2, 0, Math.max(0, p.m.dur - src)); }
      if (src < 0.25) continue;
      dur = src / speed;
    }
    const fx = St.fxAll || (St.fx.length && Math.random() < FXP[L.fxl] ? pick(St.fx) : 'none');
    clips.push(newClip(p.m, a, a + src, { speed, filter: St.filter, fx, shake: SHAKE[L.shake], vol: L.clip, co: St.co || 1,
      zoom: St.zoomAlt && clips.length % 2 ? 1.3 : 1, trans: clips.length ? pick(St.trans) : St.trans.includes('fade') ? 'fade' : 'none' }));
    t += dur;
  }
  if (!clips.length) { toast('Those clips are too short for this style'); return false; }
  S.clips = clips; S.overlays = []; pruneOverlayEls();
  const end = layout();
  // 3. Text
  const texts = [];
  if (L.text) {
    const title = $('#ltitle').value.trim() || 'my lazy day', T = St.title;
    if (St.lower) texts.push(mkText(T, { text: title, y: 0.8, start: 0.3, dur: Math.min(4, end) }));
    else texts.push(mkText(T, { text: St.upper ? title.toUpperCase() : title, start: 0, dur: Math.min(beats ? beats.period * 4 : 2.6, end) }));
    const outro = opts && opts.outro !== undefined ? opts.outro : St.outro;
    if (outro && end > 4) texts.push(mkText(T, { text: outro, start: end - 1.8, dur: 1.8, y: 0.5 }));
  }
  S.texts = texts;
  // 4. Music, with the beat grid saved so pulse and flicker hit on the beat
  S.music = song ? [{ id: uid(), mid: song.id, start: 0, in: 0, dur: Math.min(song.dur, end), vol: L.music, fade: true }] : [];
  S.beat = beats ? { bpm: beats.bpm, off: beats.offset } : null;
  S.sel = null; S.t = 0; refresh();
  $('#remix').hidden = false;
  $('#lstat').textContent = `${St.name}: ${clips.length} cuts, ${fmt(end)} long` + (beats ? `, cut to ${Math.round(beats.bpm)} BPM.` : '.') + (song ? '' : ' Import a song to add music.') + (St.captions ? ' Add auto captions from the Text tab.' : '');
  toast(`${St.name} edit ready. Press play.`);
  return true;
}

/* ---------- Lazy mode panel ---------- */
const lchips = (key, list, label) => `<div class="chips">${list.map((v) => `<button data-lc="${key}" data-v="${v}" class="${L[key] === v ? 'on' : ''}">${label ? label(v) : v}</button>`).join('')}</div>`;
export function renderStyles() {
  $('#styles').innerHTML = Object.entries(STYLES).map(([k, St]) => {
    const n = clamp(Math.round(12 / St.len), 2, 12);
    return `<button data-style="${k}" class="${L.style === k ? 'on' : ''}"><b>${St.name}</b><small>${St.desc}</small><i class="rh" aria-hidden="true">${'<span></span>'.repeat(n)}</i></button>`;
  }).join('');
}
const summary = () => `${L.beat ? 'on the beat' : L.pace.toFixed(1) + 'x pace'} · shake ${L.shake} · music ${Math.round(L.music * 100)}%`;
export function renderTune() {
  const body = $('#ltbody'); if (!body) return;
  const au = S.media.filter((m) => m.kind === 'audio'), pc = (v) => Math.round(v * 100) + '%';
  body.innerHTML = `
    <label class="sl"><span>Pace</span><input type="range" data-l="pace" min=".5" max="2" step=".1" value="${L.pace}"><output>${L.pace.toFixed(1)}x</output></label>
    <h4>Sound</h4>
    <label class="sl"><span>Song</span><select data-l="song"><option value="auto">First song</option>${au.map((m) => `<option value="${m.id}"${L.song === m.id ? ' selected' : ''}>${esc(m.name)}</option>`).join('')}<option value="none"${L.song === 'none' ? ' selected' : ''}>No music</option></select><output></output></label>
    <label class="sl"><span>Music</span><input type="range" data-l="music" min="0" max="1" step=".05" value="${L.music}"><output>${pc(L.music)}</output></label>
    <label class="sl"><span>Clip sound</span><input type="range" data-l="clip" min="0" max="1" step=".05" value="${L.clip}"><output>${pc(L.clip)}</output></label>
    <label class="ck"><input type="checkbox" data-l="beat"${L.beat ? ' checked' : ''}>Cut on the beat of the song</label>
    <h4>Camera shake</h4>${lchips('shake', ['off', 'subtle', 'strong'])}
    <h4>Effects</h4>${lchips('fxl', ['off', 'some', 'lots'])}
    <h4>Length</h4>${lchips('max', [15, 30, 60, 0], (v) => (+v ? v + 's' : 'Any'))}
    <h4>Order</h4>${lchips('order', ['import', 'shuffle'], (v) => (v === 'import' ? 'As imported' : 'Shuffle'))}
    <label class="ck"><input type="checkbox" data-l="text"${L.text ? ' checked' : ''}>Title and ending text</label>`;
  $('#lsum').textContent = summary();
  $('#lazygo').textContent = 'Make the ' + STYLES[L.style].name.toLowerCase() + ' edit';
}
export function initLazy() {
  const pane = $('[data-pane="lazy"]');
  pane.addEventListener('click', (e) => {
    const s = e.target.closest('[data-style]'), c = e.target.closest('[data-lc]');
    if (s) { applyStyle(s.dataset.style); renderStyles(); renderTune(); }
    else if (c) { const k = c.dataset.lc; L[k] = k === 'max' ? +c.dataset.v : c.dataset.v; renderTune(); }
  });
  pane.addEventListener('input', (e) => {
    const el = e.target.closest('[data-l]'); if (!el) return; const k = el.dataset.l;
    L[k] = el.type === 'checkbox' ? el.checked : el.type === 'range' ? +el.value : el.value;
    const out = el.type === 'range' && el.parentElement.querySelector('output');
    if (out) out.textContent = k === 'pace' ? L.pace.toFixed(1) + 'x' : Math.round(L[k] * 100) + '%';
    $('#lsum').textContent = summary();
  });
  $('#lazygo').addEventListener('click', () => autoEdit(false));
  $('#remix').addEventListener('click', () => autoEdit(true));
  renderStyles(); renderTune();
}
