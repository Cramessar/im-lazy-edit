/* =====================================================================
   AUTO-CAPTIONS (desktop): Whisper listens to each video once, on your PC.
   The words are remembered per file, so re-trimming or re-ordering clips
   and pressing Generate again is instant. captions-core.js does the maths.
   ===================================================================== */
import { S, mediaById, mkText, commit } from './state.js';
import { CAPTION_STYLES, WHISPER_MODELS, CAPTION_LANGS } from './constants.js';
import { layout } from './timeline.js';
import { chunkSplits, whisperToWords, mapWordsToTimeline, groupWords } from './captions-core.js';
import { $, esc, cleanErr } from './util.js';
import { DESK } from './env.js';
import { refresh, toast } from './ui.js';
import { saveMedia } from './storage.js';

const CAP = { model: 'base', lang: 'auto', style: 'karaoke' };
let running = false, stopFlag = false, wordMode = true;
const SR = 16000;

function renderPanel() {
  const el = $('#capbox');
  if (!DESK) {
    el.innerHTML = `<h3>Auto captions</h3><p class="mu">Captions from speech run in the <b>desktop app</b>, where Whisper listens to your clips on your own PC. In the browser, use the Caption style above and type them in.</p>`;
    return;
  }
  el.innerHTML = `<h3>Auto captions</h3>
    <p class="mu" style="margin:0 0 8px">Whisper listens to your clips on your PC and writes captions word by word. The first run downloads the speech model once.</p>
    <label class="fld">Quality <select id="capm">${Object.entries(WHISPER_MODELS).map(([k, m]) => `<option value="${k}"${CAP.model === k ? ' selected' : ''}>${m.label} (${m.size})</option>`).join('')}</select></label>
    <label class="fld">Language <select id="capl">${Object.entries(CAPTION_LANGS).map(([k, l]) => `<option value="${k}"${CAP.lang === k ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
    <h4>Look</h4><div class="chips">${Object.entries(CAPTION_STYLES).map(([k, s]) => `<button data-cs="${k}" class="${CAP.style === k ? 'on' : ''}">${s.label}</button>`).join('')}</div>
    <button class="pri" id="capgo" style="width:100%;margin-top:12px;min-height:46px">Generate captions</button>
    <div id="capout" aria-live="polite"></div>`;
}

function working(on, msg) {
  const out = $('#capout'); $('#capgo').disabled = on; $('#capgo').textContent = on ? 'Working…' : 'Generate captions';
  if (on) {
    if (!$('#capws')) out.innerHTML = '<div class="aiw"><b>Making captions</b><p id="capws"></p><div class="aibar"><i></i></div><button id="capstop">Stop</button></div>';
    $('#capws').textContent = msg;
  }
}
function result(text, err) { const c = document.createElement('div'); c.className = 'aic' + (err ? ' err' : ''); c.textContent = text; $('#capout').replaceChildren(c); }

async function transcribe(m, language, say = (t) => working(true, t)) {
  say(`Reading the sound of ${m.name}…`);
  const pcm = await DESK.captions.pcm(m.path);
  if (!pcm || !pcm.length) return [];
  const pieces = chunkSplits(pcm, SR), words = [];
  for (let i = 0; i < pieces.length; i++) {
    if (stopFlag) throw new Error('stopped');
    const [a, b] = pieces[i];
    say(`Listening to ${m.name}${pieces.length > 1 ? `: part ${i + 1} of ${pieces.length}` : ''}…`);
    const samples = pcm.slice(a, b);
    let out;
    try { out = await DESK.captions.run({ samples, language, word: wordMode }); }
    catch (e) { if (!wordMode) throw e; wordMode = false; out = await DESK.captions.run({ samples, language, word: false }); } // fall back to phrase timings
    words.push(...whisperToWords(out, a / SR, (b - a) / SR));
  }
  return words;
}

async function generate() {
  if (running) return;
  layout();
  const items = [
    ...(S.muteV ? [] : S.clips.map((c) => ({ mid: c.mid, in: c.in, out: c.out, speed: c.speed, _s: c._s }))),
    ...(S.muteO ? [] : S.overlays.map((o) => ({ mid: o.mid, in: o.in, out: o.out, speed: o.speed, _s: o.start }))),
  ];
  const used = [...new Set(items.map((i) => i.mid))].map(mediaById).filter((m) => m && m.kind === 'video');
  if (!used.length) { toast('Add video clips with speech first'); return; }
  const withPath = used.filter((m) => m.path);
  if (!withPath.length) { result("These clips' original files couldn't be found. Re-import them from your PC, then try again.", true); return; }
  running = true; stopFlag = false;
  const modelId = WHISPER_MODELS[CAP.model].id, language = CAP.lang === 'auto' ? null : CAP.lang;
  const off = DESK.captions.onProgress((p) => {
    if (p && p.status === 'progress' && p.total) working(true, `Downloading the speech model (once): ${Math.round((p.loaded / p.total) * 100)}% of ${(p.total / 1048576).toFixed(0)} MB`);
  });
  try {
    working(true, 'Loading the speech model…');
    const info = await DESK.captions.load({ model: modelId });
    for (const m of withPath) {
      if (stopFlag) throw new Error('stopped');
      const key = CAP.model + '|' + CAP.lang;
      if (m.words && m.wordsKey === key) continue; // already heard this file
      m.words = await transcribe(m, language); m.wordsKey = key; saveMedia(m);
    }
    const byMedia = Object.fromEntries(withPath.map((m) => [m.id, m.words || []]));
    const words = mapWordsToTimeline(items.filter((i) => byMedia[i.mid]), byMedia);
    if (!words.length) { result('No speech was found in these clips.', true); return; }
    const st = CAPTION_STYLES[CAP.style], y = $('#aspect').value === '9:16' ? 0.74 : 0.84;
    const groups = groupWords(words, { maxWords: CAP.style === 'pop' ? 4 : 6, maxChars: CAP.style === 'bold' ? 20 : 28 });
    commit();
    S.texts = S.texts.filter((x) => !x.caption).concat(groups.map((g) => mkText(
      { font: st.font, size: st.size, color: st.color, stroke: st.stroke, bg: st.bg },
      { caption: true, cstyle: CAP.style, hl: st.hl, start: g.start, dur: Math.max(0.3, g.end - g.start), y,
        text: g.words.map((w) => w.w).join(' '), words: g.words.map((w) => ({ w: w.w, s: +(w.s - g.start).toFixed(3), e: +(w.e - g.start).toFixed(3) })) },
    )));
    refresh();
    result(`Added ${groups.length} captions (${words.length} words) using ${info && info.device ? info.device.toUpperCase() : 'your PC'}${wordMode ? '' : ', timed by phrase'}. Tap one to fix a word. Undo removes them all.`);
    toast('Captions added');
  } catch (e) {
    const msg = cleanErr(e);
    result(msg === 'stopped' ? 'Stopped. Nothing was changed.' : "Couldn't make captions: " + msg, msg !== 'stopped');
  } finally { off(); running = false; working(false); }
}

/** The words spoken in a file (with times in the file), heard once and kept. Used by the Clipper's AI search.
 *  say(text) gets progress messages; shouldStop() can end it early. */
export async function wordsFor(m, say, shouldStop = () => false) {
  const key = CAP.model + '|' + CAP.lang;
  if (m.words && m.wordsKey === key) return m.words;
  if (!DESK || !m.path) throw new Error('Speech search needs the desktop app and the original file');
  const off = DESK.captions.onProgress((p) => {
    if (p && p.status === 'progress' && p.total) say(`Downloading the speech model (once): ${Math.round((p.loaded / p.total) * 100)}%`);
  });
  try {
    say('Loading the speech model…');
    await DESK.captions.load({ model: WHISPER_MODELS[CAP.model].id });
    stopFlag = false; const chk = setInterval(() => { if (shouldStop()) stopFlag = true; }, 200);
    try { m.words = await transcribe(m, CAP.lang === 'auto' ? null : CAP.lang, say); } finally { clearInterval(chk); }
    m.wordsKey = key; saveMedia(m); return m.words;
  } finally { off(); }
}

export function initCaptions() {
  renderPanel();
  const el = $('#capbox');
  el.addEventListener('click', (e) => {
    const s = e.target.closest('[data-cs]');
    if (s) { CAP.style = s.dataset.cs; el.querySelectorAll('[data-cs]').forEach((b) => b.classList.toggle('on', b === s)); return; }
    if (e.target.closest('#capgo')) generate();
    if (e.target.closest('#capstop')) { stopFlag = true; working(true, 'Stopping after this part…'); }
  });
  el.addEventListener('change', (e) => { if (e.target.id === 'capm') CAP.model = e.target.value; if (e.target.id === 'capl') CAP.lang = e.target.value; });
}
