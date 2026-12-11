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
import { initStore } from './storage.js';
import { startLoop, updPlay } from './playback.js';
import { PRESETS, STICKERS, CARD_COLORS } from './constants.js';
import { $ } from './util.js';
import { addText } from './edit.js';

initRender();
initUI(); initMedia(); initTimeline(); initInspector(); initStage(); initGuide();
initLazy(); initAI(); initCaptions(); initExport();

// Left panel: text styles, stickers, blank cards
$('#tpre').innerHTML = Object.entries(PRESETS).map(([k, p]) => `<button class="tp" data-preset="${k}" style="font-family:'${p.font}',sans-serif;color:${p.color === '#ffffff' ? 'inherit' : p.color}">Aa<small>${p.label}</small></button>`).join('');
$('#tpre').addEventListener('click', (e) => { const b = e.target.closest('[data-preset]'); if (b) addText(PRESETS[b.dataset.preset]); });
$('#sgrid').innerHTML = STICKERS.map((s) => `<button data-st="${s}" aria-label="Sticker ${s}">${s}</button>`).join('');
$('#sgrid').addEventListener('click', (e) => { const b = e.target.closest('[data-st]'); if (b) addText({ text: b.dataset.st, font: 'Outfit', size: 130, color: '#ffffff', anim: 'bounce', y: 0.35 }, { sticker: true, x: 0.3 + Math.random() * 0.4 }); });
$('#cards').innerHTML = CARD_COLORS.map((c) => `<button data-card="${c}" style="background:${c};width:44px;padding:0;border-color:var(--ln)" aria-label="Add a ${c} card"></button>`).join('');
$('#cards').addEventListener('click', (e) => { const b = e.target.closest('[data-card]'); if (b) addCard(b.dataset.card); });
$('#newp').addEventListener('click', () => { commit(); S.clips = []; S.overlays = []; S.texts = []; S.music = []; S.sel = null; S.t = 0; refresh(); toast('Fresh start. Undo brings the old one back.'); });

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
