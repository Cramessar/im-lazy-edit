/* =====================================================================
   im lazy edit for me: start-up.
   Module map (app/js):
     util, constants, styles, state, timeline, keyframes, beats, plan,
     captions-core, project, export-plan   pure logic, tested in Node (test/)
     render       draws a frame on the canvas
     playback     the clock + keeping video/audio players in step
     media        importing files, audio graph, overlay players
     edit         add / split / delete / duplicate / undo
     timeline-ui  the timeline panel        inspector  the right panel
     stage        dragging things on the preview
     guide        ideas, checklist, Next bar
     lazy · ai · captions · exporter · storage   the bigger features
     clipper      cut clips from long videos     waveform  loudness + waveforms
     audio-analysis, ripple                      pure, tested
   ===================================================================== */
import { S, newClip, mkText, commit } from './state.js';
import { initRender } from './render.js';
import { initUI, refresh, toast } from './ui.js';
import { initMedia, renderMedia, sampleMedia, addCard } from './media.js';
import { initTimeline, updMute } from './timeline-ui.js';
import { initInspector } from './inspector.js';
import { initStage } from './stage.js';
import { initGuide } from './guide.js';
import { initLazy } from './lazy.js';
import { initAI } from './ai.js';
import { initCaptions } from './captions.js';
import { initExport } from './exporter.js';
import { initStore, saveProject, openProject } from './storage.js';
import { initClipper } from './clipper.js';
import { initAudioTools } from './audio-tools.js';
import { startLoop, updPlay } from './playback.js';
import { PRESETS, STICKERS, CARD_COLORS } from './constants.js';
import { $ } from './util.js';
import { addText } from './edit.js';

initRender();
initUI(); initMedia(); initTimeline(); initInspector(); initStage(); initGuide();
initLazy(); initAI(); initCaptions(); initExport(); initClipper(); initAudioTools();

// Left panel: text styles, stickers, blank cards
$('#tpre').innerHTML = Object.entries(PRESETS).map(([k, p]) => `<button class="tp" data-preset="${k}" style="font-family:'${p.font}',sans-serif;color:${p.color === '#ffffff' ? 'inherit' : p.color}">Aa<small>${p.label}</small></button>`).join('');
$('#tpre').addEventListener('click', (e) => { const b = e.target.closest('[data-preset]'); if (b) addText(PRESETS[b.dataset.preset]); });
$('#sgrid').innerHTML = STICKERS.map((s) => `<button data-st="${s}" aria-label="Sticker ${s}">${s}</button>`).join('');
$('#sgrid').addEventListener('click', (e) => { const b = e.target.closest('[data-st]'); if (b) addText({ text: b.dataset.st, font: 'Outfit', size: 130, color: '#ffffff', anim: 'bounce', y: 0.35 }, { sticker: true, x: 0.3 + Math.random() * 0.4 }); });
$('#cards').innerHTML = CARD_COLORS.map((c) => `<button data-card="${c}" style="background:${c};width:44px;padding:0;border-color:var(--ln)" aria-label="Add a ${c} card"></button>`).join('');
$('#cards').addEventListener('click', (e) => { const b = e.target.closest('[data-card]'); if (b) addCard(b.dataset.card); });
$('#newp').addEventListener('click', () => { commit(); S.clips = []; S.overlays = []; S.texts = []; S.music = []; S.markers = []; S.bin = []; S.sel = null; S.multi = []; S.range = null; S.t = 0; S.projPath = null; S.projName = 'Untitled'; refresh(); toast('Fresh start. Undo brings the old timeline back.'); });
$('#savep').addEventListener('click', (e) => saveProject(e.shiftKey));
$('#openp').addEventListener('click', openProject);
addEventListener('keydown', (e) => {
  if (!(e.ctrlKey || e.metaKey)) return;
  const k = e.key.toLowerCase();
  if (k === 's') { e.preventDefault(); saveProject(e.shiftKey); } else if (k === 'o') { e.preventDefault(); openProject(); }
});
// Anything that goes wrong shows a message instead of failing silently
const oops = (msg) => { if (!msg || /ResizeObserver|AbortError|The play\(\) request|interrupted by a call to pause/i.test(msg)) return; console.error(msg); toast('Something went wrong: ' + String(msg).slice(0, 140) + '. Your project is autosaved.'); };
addEventListener('error', (e) => oops(e.message));
addEventListener('unhandledrejection', (e) => oops(e.reason && (e.reason.message || e.reason)));

// Sample cards so the editor opens mid-use
for (let i = 0; i < 3; i++) S.media.push(sampleMedia(i));
S.clips = S.media.map((m, i) => newClip(m, 0, 2.5, { fx: i === 2 ? 'vignette' : 'none', trans: ['none', 'zoom', 'slide'][i] }));
S.texts = [
  mkText({ font: 'Anton', size: 84, stroke: true, anim: 'pop' }, { text: 'DROP YOUR CLIPS IN', y: 0.3, start: 0, dur: 3 }),
  mkText({ size: 150, anim: 'bounce' }, { text: '😴', y: 0.45, start: 3.2, dur: 3, sticker: true }),
];
renderMedia(); updMute(); refresh(); updPlay(); initStore();
if (document.fonts) document.fonts.ready.then(() => { S.dirty = true; });
startLoop();
