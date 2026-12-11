/* =====================================================================
   CLIPPER: turn a long video (stream, podcast, camera roll) into clips.
   - Watch the source with J/K/L, mark In (I) and Out (O), add the clip (Enter).
   - The waveform shows the whole file; the zoom strip shows the minute around
     the playhead. Drag on either to mark a range.
   - Find: loud moments, shots (scene changes), speech parts, and AI "best
     moments" from what's said. Each result can be previewed and added.
   - The clip bin (S.bin) is saved with the project. Send clips to the
     timeline, cut out the silences (jump cut), or, in the desktop app,
     export them all at once as separate files, reframed for vertical.
   ===================================================================== */
import { S, uid, mediaById, newClip, commit } from './state.js';
import { $, esc, clamp, fmtLong, cleanErr } from './util.js';
import { DESK } from './env.js';
import { HOP, speechSegments, loudMoments } from './audio-analysis.js';
import { validateClipSuggestions, parsePlan } from './plan.js';
import { getEnvelope, drawWave } from './waveform.js';
import { previewUrl } from './media.js';
import { aiAsk, aiReady } from './ai.js';
import { wordsFor } from './captions.js';
import { transcriptOf } from './captions-core.js';
import { refresh, toast } from './ui.js';
import { saveSoon } from './storage.js';
import { pause as pauseEditor } from './playback.js';

const CL = {
  open: false, m: null, env: null, hop: HOP, speech: null, scenes: null, cands: [], candKind: '',
  a: null, b: null, cx: 0.5, len: 30, sel: null, rate: 0, rev: 0, busy: null,
  fmt: '9:16', fill: 'crop', loud: 'social', voice: 'off', quality: 'balanced', fast: false, view: 60,
};
let v = null, raf = 0, encoder = null;
const KIND = { loud: 'Loud', shot: 'Shot', ai: 'AI pick', speech: 'Speech', manual: 'Clip' };
const sources = () => S.media.filter((m) => (m.kind === 'video' || m.kind === 'audio') && !m.offline);
const dur = () => (CL.m && Number.isFinite(CL.m.dur) ? CL.m.dur : 0);

/* ---------- Open / close ---------- */
export function openClipper(mid) {
  const list = sources();
  if (!list.length) { toast('Import a video first: a stream, a podcast or a long recording works best'); $('#file').click(); return; }
  pauseEditor();
  CL.open = true; $('#clipper').hidden = false; document.body.classList.add('clipping');
  pickSource(mediaById(mid) || (CL.m && list.includes(CL.m) ? CL.m : list.reduce((a, b) => ((b.dur || 0) > (a.dur || 0) ? b : a))));
  loop();
}
export function closeClipper() {
  CL.open = false; stopShuttle(); if (v) v.pause();
  $('#clipper').hidden = true; document.body.classList.remove('clipping'); cancelAnimationFrame(raf);
}
export const clipperOpen = () => CL.open;

function pickSource(m) {
  if (!m) return;
  if (CL.m !== m) {
    CL.m = m; CL.env = null; CL.speech = null; CL.scenes = null; CL.cands = []; CL.candKind = ''; CL.a = CL.b = null; CL.sel = null;
    v.src = previewUrl(m); v.currentTime = 0;
    getEnvelope(m).then((r) => { if (CL.m !== m) return; CL.env = r ? r.env : null; CL.hop = r ? r.hop : HOP; renderFind(); });
  }
  $('#clsrc').innerHTML = sources().map((x) => `<option value="${x.id}"${x === m ? ' selected' : ''}>${esc(x.name)} (${fmtLong(x.dur || 0)})</option>`).join('');
  $('#clvw').classList.toggle('aud', m.kind === 'audio');
  renderFind(); renderBin(); renderMarks(); updCrop();
}

/* ---------- Playback: J/K/L shuttle ---------- */
function stopShuttle() { CL.rate = 0; clearInterval(CL.rev); CL.rev = 0; if (v) { v.pause(); v.playbackRate = 1; } updPlayBtn(); }
function shuttle(dir) {
  if (dir === 0) { stopShuttle(); return; }
  const cur = CL.rate;
  CL.rate = Math.sign(cur) === dir ? clamp(Math.abs(cur) * 2, 1, 8) * dir : dir;
  clearInterval(CL.rev); CL.rev = 0;
  if (CL.rate > 0) { v.playbackRate = CL.rate; v.play().catch(() => {}); }
  else { v.pause(); const step = 0.1; CL.rev = setInterval(() => { v.currentTime = Math.max(0, v.currentTime + CL.rate * step); if (v.currentTime <= 0) stopShuttle(); }, step * 1000); }
  updPlayBtn();
}
function togglePlay() { if (CL.rate || !v.paused) stopShuttle(); else shuttle(1); }
function updPlayBtn() {
  const on = CL.rate !== 0;
  $('#clplay').textContent = on ? 'Pause' : 'Play'; $('#clrate').textContent = CL.rate && Math.abs(CL.rate) !== 1 ? `${CL.rate > 0 ? '' : '−'}${Math.abs(CL.rate)}×` : CL.rate < 0 ? '−1×' : '';
}
function seekTo(t) { v.currentTime = clamp(t, 0, dur()); }
/** Play a range once (preview), stopping at its end. */
function previewRange(a, b) { stopShuttle(); seekTo(a); CL.stopAt = b; shuttle(1); }

/* ---------- Marking ---------- */
function setIn(t = v.currentTime) { CL.a = t; if (CL.b != null && CL.b <= t) CL.b = null; CL.sel = null; renderMarks(); }
function setOut(t = v.currentTime) { CL.b = t; if (CL.a != null && CL.a >= t) CL.a = null; CL.sel = null; renderMarks(); }
function renderMarks() {
  const ok = CL.a != null && CL.b != null && CL.b - CL.a >= 0.3;
  $('#clmarks').textContent = `In ${CL.a != null ? fmtLong(CL.a) : '–'} · Out ${CL.b != null ? fmtLong(CL.b) : '–'}${ok ? ` · ${fmtLong(CL.b - CL.a)} long` : ''}`;
  $('#cladd').disabled = !ok;
}
/** Nearest speech edge or shot cut within 0.4 s, so marks land between words. */
function snapEdge(t) {
  let best = t, d = 0.4;
  for (const s of (CL.speech && CL.speech.segments) || []) for (const x of [s.start, s.end]) if (Math.abs(x - t) < d) { d = Math.abs(x - t); best = x; }
  for (const x of CL.scenes || []) if (Math.abs(x - t) < d) { d = Math.abs(x - t); best = x; }
  return best;
}
function addClip(a = CL.a, b = CL.b, name, kind = 'manual') {
  if (a == null || b == null || b - a < 0.3) { toast('Mark In (I) and Out (O) first'); return null; }
  const it = { id: uid(), mid: CL.m.id, a: +a.toFixed(3), b: +b.toFixed(3), name: name || `${CL.m.name.replace(/\.[^.]+$/, '')} ${fmtLong(a)}`, cx: CL.cx, kind };
  S.bin.push(it); S.bin.sort((x, y) => (x.mid === y.mid ? x.a - y.a : 0));
  CL.a = CL.b = null; CL.sel = it.id; renderMarks(); renderBin(); saveSoon();
  return it;
}

/* ---------- Waveform strips ---------- */
function drawStrip(cv, a, b) {
  const W = Math.round(cv.clientWidth * devicePixelRatio), H = Math.round(cv.clientHeight * devicePixelRatio);
  if (!W || !H) return;
  if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
  const g = cv.getContext('2d'), X = (t) => ((t - a) / (b - a)) * W;
  if (CL.env) drawWave(cv, CL.env, CL.hop, a, b, getComputedStyle(cv).color);
  else { g.clearRect(0, 0, W, H); g.fillStyle = getComputedStyle(cv).color; g.font = `${12 * devicePixelRatio}px Outfit,sans-serif`; g.fillText(CL.m && CL.m.kind === 'video' && !(DESK && CL.m.path) && !CL.m.file ? 'No waveform for this file' : 'Measuring the sound…', 8, H / 2); }
  const band = (s, e, col, y0 = 0, y1 = H) => { const x0 = X(s), x1 = X(e); if (x1 < 0 || x0 > W) return; g.fillStyle = col; g.fillRect(x0, y0, Math.max(1, x1 - x0), y1 - y0); };
  if (CL.speech) for (const s of CL.speech.segments) band(s.start, s.end, 'rgba(47,168,236,.16)');
  for (const c of CL.cands) band(c.start, c.end, c === CL.hot ? 'rgba(245,197,24,.45)' : 'rgba(245,197,24,.2)', 0, H * 0.22);
  for (const it of S.bin) if (it.mid === CL.m.id) band(it.a, it.b, it.id === CL.sel ? 'rgba(255,92,57,.55)' : 'rgba(255,92,57,.3)', H * 0.78, H);
  if (CL.scenes) { g.fillStyle = 'rgba(179,140,255,.8)'; for (const t of CL.scenes) { const x = X(t); if (x >= 0 && x <= W) g.fillRect(x, 0, 1.5 * devicePixelRatio, H); } }
  if (CL.a != null || CL.b != null) {
    const s = CL.a ?? CL.b, e = CL.b ?? CL.a;
    band(s, e, 'rgba(255,255,255,.18)');
    g.fillStyle = '#ff5c39'; if (CL.a != null) g.fillRect(X(CL.a), 0, 2 * devicePixelRatio, H); if (CL.b != null) g.fillRect(X(CL.b) - 2, 0, 2 * devicePixelRatio, H);
  }
  g.fillStyle = '#fff'; g.fillRect(X(v.currentTime) - devicePixelRatio, 0, 2 * devicePixelRatio, H);
}
function detailRange() {
  const d = dur(), w = Math.min(CL.view, d || CL.view), t = v.currentTime;
  const a = clamp(t - w / 2, 0, Math.max(0, d - w)); return [a, a + w];
}
function loop() {
  if (!CL.open) return;
  raf = requestAnimationFrame(loop);
  if (!CL.m || !v) return;
  if (CL.stopAt != null && v.currentTime >= CL.stopAt) { CL.stopAt = null; stopShuttle(); }
  if (CL.rate > 0 && v.paused && !v.ended) { /* buffering */ }
  if (v.ended) stopShuttle();
  drawStrip($('#clov'), 0, dur() || 1);
  const [a, b] = detailRange(); drawStrip($('#cldet'), a, b);
  $('#cltime').textContent = `${fmtLong(v.currentTime)} / ${fmtLong(dur())}`;
  const ov = $('#clvwin'); const d = dur() || 1; ov.style.left = (a / d) * 100 + '%'; ov.style.width = Math.max(0.4, ((b - a) / d) * 100) + '%';
}
/** Drag on a strip: a click seeks, a drag marks In and Out (snapped to speech and shot edges). */
function stripDrag(cv, rangeOf) {
  cv.addEventListener('pointerdown', (e) => {
    if (!CL.m) return;
    const [a, b] = rangeOf(), r = cv.getBoundingClientRect(), T = (x) => clamp(a + ((x - r.left) / r.width) * (b - a), 0, dur());
    const t0 = T(e.clientX); let moved = false;
    cv.setPointerCapture(e.pointerId);
    const mv = (ev) => {
      const t1 = T(ev.clientX); if (!moved && Math.abs(ev.clientX - e.clientX) < 4) return;
      moved = true; const s = Math.min(t0, t1), en = Math.max(t0, t1); CL.a = snapEdge(s); CL.b = snapEdge(en); CL.sel = null; renderMarks();
    };
    const up = () => { cv.removeEventListener('pointermove', mv); cv.removeEventListener('pointerup', up); if (!moved) { stopShuttle(); seekTo(t0); } else seekTo(CL.a); };
    cv.addEventListener('pointermove', mv); cv.addEventListener('pointerup', up);
  });
}

/* ---------- Finding moments ---------- */
function needEnv() {
  if (CL.env && CL.env.length) return true;
  toast(DESK ? 'Still measuring the sound. Try again in a moment.' : 'Finding moments needs the file\'s sound. Very large files work in the desktop app.');
  return false;
}
function setCands(kind, list) { CL.candKind = kind; CL.cands = list; CL.hot = null; renderFind(); }
async function findLoud() {
  if (!needEnv()) return;
  const list = loudMoments(CL.env, CL.hop, { count: 10, len: CL.len, minGap: 5 });
  setCands('loud', list.map((c, i) => ({ ...c, title: `Loud moment ${i + 1}`, why: `${Math.round(c.score * 100)}% as loud as the loudest part` })));
}
function findSpeech() {
  if (!needEnv()) return;
  CL.speech = speechSegments(CL.env, CL.hop);
  const segs = CL.speech.segments, talk = segs.reduce((s, x) => s + x.end - x.start, 0);
  toast(segs.length ? `${segs.length} speech parts, ${fmtLong(talk)} of ${fmtLong(dur())} is talking. Blue on the waveform.` : 'No clear speech found');
  renderFind();
}
async function findShots() {
  if (!DESK || !CL.m.path) { toast('Shot detection runs in the desktop app'); return; }
  await busy('Looking for shot changes', async (job) => {
    const cuts = await DESK.media.scenes({ path: CL.m.playable || CL.m.path, threshold: 0.32, job });
    CL.scenes = cuts;
    const edges = [0, ...cuts, dur()], shots = [];
    for (let i = 0; i < edges.length - 1; i++) if (edges[i + 1] - edges[i] >= 1.5) shots.push({ start: edges[i], end: edges[i + 1], title: `Shot ${shots.length + 1}`, why: `${fmtLong(edges[i + 1] - edges[i])} long` });
    setCands('shot', shots.slice(0, 200));
    toast(`${cuts.length} shot changes found`);
  });
}
async function findAI() {
  if (!aiReady()) { toast('Set up AI first (AI setup at the top)'); return; }
  if (!DESK || !CL.m.path) { toast('AI best moments need the desktop app: it listens to the file on your PC first'); return; }
  await busy('Finding the best moments', async (job, say, stopped) => {
    const words = await wordsFor(CL.m, say, stopped);
    if (!words.length) throw new Error('No speech was found in this file');
    say('Asking the AI to pick the best moments…');
    const sys = `You find the best short clips in a long video for social media (TikTok, Shorts, Reels). You get a transcript; each line starts with its time in seconds. Pick up to 8 moments that work on their own: a strong hook in the first seconds, a complete thought, a funny or surprising or useful payoff. Each clip is ${Math.max(10, CL.len - 15)} to ${CL.len + 30} seconds, starts at the start of a sentence and ends after the payoff. Answer only with JSON: {"clips":[{"start":seconds,"end":seconds,"title":"short catchy title","why":"one line on why it works"}]}`;
    const ans = await aiAsk(sys, `Video: ${CL.m.name}, ${Math.round(dur())} seconds long.\n\nTranscript:\n${transcriptOf(words)}`);
    if (stopped()) throw new Error('stopped');
    const p = parsePlan(ans), list = validateClipSuggestions(p.clips, dur(), { min: 5, max: 120 });
    if (!list.length) throw new Error("The AI didn't suggest any usable clips. Try again or try another model.");
    setCands('ai', list);
    toast(`${list.length} moments picked`);
  });
}
async function busy(label, fn) {
  if (CL.busy) return;
  const job = uid(); let stop = false;
  CL.busy = { job, label, pct: null, stop: () => { stop = true; if (DESK) DESK.media.cancel(job); } };
  const off = DESK ? DESK.media.onProgress((p) => { if (p.job === job && p.pct != null && CL.busy) { CL.busy.pct = p.pct; renderBusy(); } }) : () => {};
  renderBusy();
  try { await fn(job, (msg) => { if (CL.busy) { CL.busy.label = msg; CL.busy.pct = null; renderBusy(); } }, () => stop); }
  catch (e) { const m = cleanErr(e); if (!stop && m !== 'stopped' && m !== 'cancelled') toast(m.length > 160 ? m.slice(0, 160) + '…' : m); else toast('Stopped'); }
  finally { off(); CL.busy = null; renderBusy(); }
}
function renderBusy() {
  const b = CL.busy, el = $('#clbusy');
  el.hidden = !b; if (!b) return;
  el.innerHTML = `<span class="spin" aria-hidden="true"></span><span>${esc(b.label)}${b.pct != null ? ` ${Math.round(b.pct)}%` : '…'}</span><div class="aibar"${b.pct != null ? ` style="--p:${b.pct}%"` : ''}><i></i></div><button data-c="stop">Stop</button>`;
}

function renderFind() {
  if (!CL.open) return;
  const hasSpeech = CL.speech && CL.speech.segments.length;
  $('#clfind').innerHTML = `
    <div class="chips">
      <button data-c="loud" title="The loudest stretches: laughs, hype, shouting">Loud moments</button>
      <button data-c="shots" title="Every camera cut, as separate clips"${DESK ? '' : ' disabled'}>Shots</button>
      <button data-c="speech" title="Show where people talk (blue)">Speech</button>
      <button data-c="ai" title="The AI reads what's said and picks clips that work on their own"${DESK ? '' : ' disabled'}>AI best moments</button>
    </div>
    <label class="fld">Clip length about <select id="cllen">${[15, 30, 45, 60, 90].map((s) => `<option value="${s}"${CL.len === s ? ' selected' : ''}>${s} s</option>`).join('')}</select></label>
    ${hasSpeech ? `<button data-c="jump" class="wide" title="Put only the talking on the timeline, cutting every pause">Jump cut: send only the talking to the timeline</button>` : ''}
    ${DESK ? '' : '<p class="mu">Shots and AI best moments run in the desktop app.</p>'}
    ${CL.cands.length ? `<h4>${KIND[CL.candKind]} results <span class="mu">${CL.cands.length}</span> <button data-c="addall" class="sm">Add all to bin</button></h4>
      <div class="clres">${CL.cands.map((c, i) => `<div class="clr" data-i="${i}"><button data-c="prev" data-i="${i}" title="Preview">▶</button><span><b>${esc(c.title)}</b><small>${fmtLong(c.start)}–${fmtLong(c.end)} · ${esc(c.why || '')}</small></span><button data-c="take" data-i="${i}" title="Add to clip bin">+ Bin</button></div>`).join('')}</div>` : ''}`;
}
function renderBin() {
  if (!CL.open) return;
  const items = S.bin;
  $('#clbin').innerHTML = items.length ? items.map((it) => { const m = mediaById(it.mid); return `<div class="clb${it.id === CL.sel ? ' on' : ''}" data-id="${it.id}">
      <button data-c="bprev" title="Preview">▶</button>
      <span><input value="${esc(it.name)}" data-c="bname" aria-label="Clip name"><small>${fmtLong(it.a)}–${fmtLong(it.b)} · ${fmtLong(it.b - it.a)}${m && m !== CL.m ? ' · ' + esc(m.name) : ''}</small></span>
      <button data-c="btl" title="Add to the end of the main track">→ Timeline</button><button data-c="bdel" title="Remove from bin" aria-label="Remove">✕</button></div>`; }).join('')
    : '<p class="mu">Clips you mark or pick land here. They\'re saved with the project.</p>';
  $('#clbinn').textContent = items.length ? `(${items.length})` : '';
  $('#clall').disabled = !items.length; $('#clexp').disabled = !items.length || !DESK;
}

/* ---------- To the timeline ---------- */
function toTimeline(list) {
  const ok = list.filter((it) => mediaById(it.mid));
  if (!ok.length) return;
  commit();
  for (const it of ok) { const m = mediaById(it.mid); S.clips.push(newClip(m, it.a, it.b)); }
  refresh(); saveSoon();
  toast(`${ok.length} clip${ok.length > 1 ? 's' : ''} added to the timeline. Undo removes ${ok.length > 1 ? 'them' : 'it'}.`);
}
function jumpCut() {
  const segs = CL.speech && CL.speech.segments; if (!segs || !segs.length) return;
  const a = CL.a ?? 0, b = CL.b ?? dur(); // inside the marked range, or the whole file
  const keep = segs.map((s) => ({ start: Math.max(a, s.start), end: Math.min(b, s.end) })).filter((s) => s.end - s.start > 0.25);
  if (!keep.length) { toast('No talking in the marked range'); return; }
  if (keep.length > 1500 && !confirm(`That's ${keep.length} cuts. Add them all?`)) return;
  commit();
  for (const s of keep) S.clips.push(newClip(CL.m, s.start, s.end));
  refresh(); saveSoon();
  const kept = keep.reduce((t, s) => t + s.end - s.start, 0);
  toast(`Added ${keep.length} cuts, ${fmtLong(kept)} of talking (${fmtLong(b - a - kept)} of pauses removed). Undo removes them.`);
  closeClipper();
}

/* ---------- Reframe box (where the vertical crop sits) ---------- */
const RATIO = { '9:16': 9 / 16, '1:1': 1, '4:5': 4 / 5, '16:9': 16 / 9 };
function updCrop() {
  const box = $('#clcrop'), m = CL.m;
  const show = m && m.kind === 'video' && m.w && m.h && CL.fill === 'crop' && RATIO[CL.fmt] && RATIO[CL.fmt] < m.w / m.h - 0.01;
  box.hidden = !show; if (!show) return;
  const r = v.getBoundingClientRect(), wr = $('#clvw').getBoundingClientRect(), k = Math.min(r.width / m.w, r.height / m.h);
  const dw = m.w * k, dh = m.h * k, ox = r.left - wr.left + (r.width - dw) / 2, oy = r.top - wr.top + (r.height - dh) / 2;
  const cw = dh * RATIO[CL.fmt], cx = selItem() ? selItem().cx : CL.cx;
  box.style.cssText = `left:${ox + (dw - cw) * cx}px;top:${oy}px;width:${cw}px;height:${dh}px`;
}
const selItem = () => S.bin.find((x) => x.id === CL.sel) || null;
function cropDrag() {
  const box = $('#clcrop');
  box.addEventListener('pointerdown', (e) => {
    const m = CL.m, r = v.getBoundingClientRect(), k = Math.min(r.width / m.w, r.height / m.h), dw = m.w * k, cw = m.h * k * RATIO[CL.fmt];
    const it = selItem(), x0 = e.clientX, c0 = it ? it.cx : CL.cx; box.setPointerCapture(e.pointerId);
    const mv = (ev) => { const c = clamp(c0 + (ev.clientX - x0) / Math.max(1, dw - cw), 0, 1); if (it) it.cx = c; else CL.cx = c; updCrop(); };
    const up = () => { box.removeEventListener('pointermove', mv); box.removeEventListener('pointerup', up); if (it) saveSoon(); };
    box.addEventListener('pointermove', mv); box.addEventListener('pointerup', up);
  });
}

/* ---------- Export the bin as separate files (desktop) ---------- */
async function exportBin() {
  if (!DESK) return;
  const items = S.bin.map((it) => ({ it, m: mediaById(it.mid) })).filter((x) => x.m && x.m.path);
  if (!items.length) { toast("These clips' original files couldn't be found"); return; }
  const folder = await DESK.media.chooseFolder('Choose a folder for the clips'); if (!folder) return;
  if (!encoder) { try { encoder = (await DESK.encoders())[0].id; } catch { encoder = 'libx264'; } }
  let done = null;
  const n = items.length;
  await busy(`Exporting ${n} clip${n > 1 ? 's' : ''}`, async (job) => {
    const off = DESK.media.onProgress((p) => { if (p.job === job && p.n && CL.busy) { CL.busy.label = `Exporting clip ${p.i + 1} of ${p.n}`; CL.busy.pct = ((p.i + p.pct / 100) / p.n) * 100; renderBusy(); } });
    try {
      done = await DESK.media.exportClips({
        items: items.map(({ it, m }) => ({ path: m.playable || m.path, a: it.a, b: it.b, srcW: m.w, srcH: m.h, cx: it.cx ?? 0.5, cy: 0.5, name: it.name })),
        folder, format: CL.fmt, fill: CL.fill, encoder, quality: CL.quality, loudness: CL.loud === 'off' ? null : CL.loud, voice: CL.voice, fast: CL.fast, job,
      });
    } finally { off(); }
  });
  if (done) { toast(`${done.length} clip${done.length > 1 ? 's' : ''} saved`); $('#clshow').hidden = false; $('#clshow').onclick = () => DESK.reveal(done[0]); }
}
function renderExportOpts() {
  const sel = (id, val, opts) => `<select id="${id}">${opts.map(([k, l]) => `<option value="${k}"${val === k ? ' selected' : ''}>${l}</option>`).join('')}</select>`;
  $('#clopts').innerHTML = `
    <label class="fld">Shape ${sel('clfmt', CL.fmt, [['9:16', '9:16 vertical'], ['1:1', '1:1 square'], ['4:5', '4:5 feed'], ['16:9', '16:9 wide'], ['original', 'Same as source']])}</label>
    <label class="fld">Fit ${sel('clfill', CL.fill, [['crop', 'Crop (drag the box)'], ['blur', 'Whole frame on blur']])}</label>
    <label class="fld">Loudness ${sel('clloud', CL.loud, [['social', 'Social (−14 LUFS)'], ['youtube', 'YouTube (−14)'], ['podcast', 'Podcast (−16)'], ['broadcast', 'Broadcast (−23)'], ['off', 'Leave as is']])}</label>
    <label class="fld">Voice ${sel('clvoice', CL.voice, [['off', 'As recorded'], ['light', 'Clean up (less hum and hiss)'], ['strong', 'Clean up + even out']])}</label>
    <label class="fld">Quality ${sel('clq', CL.quality, [['high', 'High'], ['balanced', 'Balanced'], ['small', 'Small file']])}</label>
    <label class="cbx"><input type="checkbox" id="clfast"${CL.fast ? ' checked' : ''}> Fast copy (no re-encode; only with "Same as source", loudness off and voice as recorded; cuts land on the nearest keyframe)</label>`;
}

/* ---------- Wiring ---------- */
export function initClipper() {
  v = $('#clv');
  v.addEventListener('loadedmetadata', updCrop);
  addEventListener('resize', () => { if (CL.open) updCrop(); });
  $('#clipbtn').addEventListener('click', () => openClipper());
  $('#clclose').addEventListener('click', closeClipper);
  $('#clsrc').addEventListener('change', (e) => pickSource(mediaById(e.target.value)));
  $('#clplay').addEventListener('click', togglePlay);
  $('#clin').addEventListener('click', () => setIn()); $('#clout').addEventListener('click', () => setOut());
  $('#cladd').addEventListener('click', () => addClip());
  $('#clall').addEventListener('click', () => toTimeline(S.bin));
  $('#clexp').addEventListener('click', exportBin);
  stripDrag($('#clov'), () => [0, dur() || 1]); stripDrag($('#cldet'), detailRange);
  $('#cldet').addEventListener('wheel', (e) => { e.preventDefault(); CL.view = clamp(CL.view * (e.deltaY > 0 ? 1.25 : 0.8), 5, 600); }, { passive: false });
  cropDrag();
  renderExportOpts();
  $('#clopts').addEventListener('change', (e) => {
    const t = e.target, k = { clfmt: 'fmt', clfill: 'fill', clloud: 'loud', clvoice: 'voice', clq: 'quality' }[t.id];
    if (k) CL[k] = t.value; if (t.id === 'clfast') CL.fast = t.checked;
    if (CL.fast && (CL.fmt !== 'original' || CL.loud !== 'off' || CL.voice !== 'off')) toast('Fast copy only applies with "Same as source", loudness "Leave as is" and voice "As recorded"');
    updCrop();
  });
  $('#clfind').addEventListener('change', (e) => { if (e.target.id === 'cllen') CL.len = +e.target.value; });
  $('#clipper').addEventListener('click', (e) => {
    const b = e.target.closest('[data-c]');
    if (!b) { // tapping a bin row selects it (its crop box shows on the video)
      const row = e.target.closest('.clb'), it = row && S.bin.find((x) => x.id === row.dataset.id);
      if (it) { if (it.mid !== CL.m.id) pickSource(mediaById(it.mid)); CL.sel = it.id; renderBin(); updCrop(); seekTo(it.a); }
      return;
    }
    const c = b.dataset.c, i = +b.dataset.i, row = b.closest('[data-id]'), it = row && S.bin.find((x) => x.id === row.dataset.id);
    if (c === 'loud') findLoud(); else if (c === 'speech') findSpeech(); else if (c === 'shots') findShots(); else if (c === 'ai') findAI();
    else if (c === 'jump') jumpCut();
    else if (c === 'stop' && CL.busy) CL.busy.stop();
    else if (c === 'prev') { CL.hot = CL.cands[i]; previewRange(CL.hot.start, CL.hot.end); }
    else if (c === 'take') { const x = CL.cands[i]; addClip(x.start, x.end, x.title, CL.candKind); b.textContent = 'Added'; b.disabled = true; }
    else if (c === 'addall') { for (const x of CL.cands) if (!S.bin.some((y) => y.mid === CL.m.id && Math.abs(y.a - x.start) < 0.05)) addClip(x.start, x.end, x.title, CL.candKind); renderFind(); }
    else if (it && c === 'bprev') { if (it.mid !== CL.m.id) pickSource(mediaById(it.mid)); CL.sel = it.id; renderBin(); updCrop(); previewRange(it.a, it.b); }
    else if (it && c === 'btl') toTimeline([it]);
    else if (it && c === 'bdel') { S.bin = S.bin.filter((x) => x !== it); if (CL.sel === it.id) CL.sel = null; renderBin(); saveSoon(); }
    else if (it && c === 'bname') { CL.sel = it.id; document.querySelectorAll('.clb').forEach((r) => r.classList.toggle('on', r === row)); updCrop(); } // keep focus in the name box
  });
  $('#clbin').addEventListener('input', (e) => { const row = e.target.closest('[data-id]'), it = row && S.bin.find((x) => x.id === row.dataset.id); if (it && e.target.dataset.c === 'bname') { it.name = e.target.value.slice(0, 80); saveSoon(); } });
  // Keys while the Clipper is open (captured first, so the editor's own shortcuts don't fire)
  addEventListener('keydown', (e) => {
    if (!CL.open) return;
    if (e.key === 'Escape') { e.stopImmediatePropagation(); closeClipper(); return; }
    if (e.target.closest('input,textarea,select') || e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key.toLowerCase(), fine = e.shiftKey ? 5 : 1;
    const act = { ' ': togglePlay, j: () => shuttle(-1), k: () => shuttle(0), l: () => shuttle(1), i: () => setIn(), o: () => setOut(), enter: () => addClip(),
      arrowleft: () => { stopShuttle(); seekTo(v.currentTime - fine); }, arrowright: () => { stopShuttle(); seekTo(v.currentTime + fine); },
      ',': () => { stopShuttle(); seekTo(v.currentTime - 1 / 30); }, '.': () => { stopShuttle(); seekTo(v.currentTime + 1 / 30); } }[k];
    if (act && !(k === ' ' && e.target.closest('button'))) { e.preventDefault(); e.stopImmediatePropagation(); act(); }
    else e.stopImmediatePropagation(); // the editor behind stays untouched
  }, true);
  document.addEventListener('lazy:project', () => { CL.m = null; if (CL.open) closeClipper(); });
}

