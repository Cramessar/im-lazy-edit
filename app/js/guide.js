/* =====================================================================
   GUIDANCE: the ideas engine (per-clip suggestions), the project checklist,
   the "Next" bar under the preview, and the shared one-tap actions.
   ===================================================================== */
import { S, H, mediaById, commit } from './state.js';
import { PRESETS, CARD_COLORS } from './constants.js';
import { len, layout } from './timeline.js';
import { $ } from './util.js';
import { addText } from './edit.js';
import { refresh, toast, tab } from './ui.js';
import { seek } from './playback.js';
import { addCard } from './media.js';
import { exportAny } from './exporter.js';
import { restorePending, startFresh, hasPending } from './storage.js';

/** Simple rules that look at one clip and suggest a fix.
 *  Each idea = {k: key, t: why, b: button label, f: what it does}. "Not now" stores the key in clip.no. */
export function ideasFor(c) {
  const m = mediaById(c.mid); if (!m) return [];
  const i = S.clips.indexOf(c), no = c.no || [], out = [], end = layout();
  const add = (k, t, b, f) => { if (!no.includes(k)) out.push({ k, t, b, f }); };
  if (m.kind === 'video' && len(c) > 6 && c.speed < 1.5) add('long', `This shot runs ${Math.round(len(c))} seconds. Long shots lose viewers.`, 'Speed up 1.5x', () => { c.speed = 1.5; });
  if (i > 0 && c.trans === 'none') add('cut', 'Hard cut from the clip before.', 'Add a fade', () => { c.trans = 'fade'; });
  if (!m.card && m.lum != null && m.lum < 0.33 && c.br <= 1) add('dark', 'This shot looks dark.', 'Brighten it', () => { c.br = 1.3; c.co = 1.05; });
  if (!m.card && m.lum != null && m.lum > 0.8 && c.co <= 1) add('bright', 'This shot looks washed out.', 'Add contrast', () => { c.co = 1.25; c.br = 0.92; });
  if (!m.card && m.sat != null && m.sat < 0.2 && c.filter === 'none' && c.sa <= 1) add('flat', 'The colours look flat.', 'Make it vivid', () => { c.filter = 'vivid'; });
  if (m.kind === 'image' && !m.card && c.fx === 'none' && !(c.kf && c.kf.zoom)) add('still', 'Photos can feel static.', 'Slow zoom in', () => { c.kf = c.kf || {}; c.kf.zoom = [{ t: 0, v: 1 }, { t: len(c), v: 1.25 }]; });
  if (m.card && !S.texts.some((x) => x.start < c._s + len(c) && x.start + x.dur > c._s)) add('cardtxt', 'A blank card needs words on it.', 'Add text here', () => { H.u.pop(); seek(c._s + 0.05); addText(PRESETS.title, { start: c._s, dur: len(c), text: 'CHAPTER ONE', y: 0.5 }); });
  if (i === 0 && !S.texts.some((x) => !x.sticker && !x.caption && x.start < 1.5)) add('title', "Nothing tells people what they're watching.", 'Add a title', () => { H.u.pop(); addText(PRESETS.title, { start: 0, text: 'MY VIDEO' }); });
  if (i === S.clips.length - 1 && S.clips.length > 1 && !S.texts.some((x) => x.start + x.dur > end - 0.3)) add('end', 'The video just stops.', 'Add an ending', () => { H.u.pop(); addText(PRESETS.sub, { start: Math.max(0, end - 2), dur: Math.min(2, end), text: 'thanks for watching' }); });
  if (m.kind === 'video' && S.music.length && c.vol > 0.5 && !S.muteV) add('duck', 'Clip sound will fight the music.', 'Lower to 30%', () => { c.vol = 0.3; if (c.kf) delete c.kf.vol; });
  return out;
}
export function ideasBox(list) {
  if (!list.length) return '';
  return `<div class="ideas"><h4>Ideas for this clip</h4>${list.map((d) => `<div class="idc"><span>${d.t}</span><div><button class="go" data-idea="${d.k}">${d.b}</button><button data-no="${d.k}">Not now</button></div></div>`).join('')}</div>`;
}

/** Project checklist: drives the "Next" bar and the empty inspector. */
export function checklist() {
  const end = layout();
  return [
    { ok: S.media.some((m) => !m.sample && !m.card && m.kind !== 'audio'), t: 'Import your own clips', b: 'Add clips', a: 'pickV' },
    { ok: S.clips.length < 2 || S.clips.slice(1).every((c) => c.trans !== 'none'), t: 'Smooth the cuts with transitions', b: 'Add fades', a: 'allfade' },
    { ok: S.texts.some((x) => !x.sticker), t: 'Add a title or caption', b: 'Add title', a: 'title' },
    { ok: S.music.length > 0, t: 'Add music', b: 'Add music', a: 'pickA' },
    { ok: S.clips.some((c) => c.filter !== 'none'), t: 'Give it a colour look', b: 'Make it vivid', a: 'look' },
    { ok: end <= 60, t: 'Keep it under a minute', b: 'Try Lazy mode', a: 'lazy' },
  ];
}

/** One-tap actions shared by the Next bar, the checklist and the pop-up menus. */
export function runAct(a, cid) {
  const acts = {
    pickV: () => $('#fileV').click(),
    pickO: () => $('#fileO').click(),
    pickA: () => $('#fileA').click(),
    card: () => addCard(CARD_COLORS[0]),
    stickers: () => { tab('stk'); $('#left').scrollIntoView({ block: 'nearest' }); },
    captions: () => { tab('text'); $('#left').scrollIntoView({ block: 'nearest' }); },
    lazy: () => { tab('lazy'); $('#left').scrollIntoView({ block: 'nearest' }); },
    allfade: () => { commit(); S.clips.forEach((c, i) => { if (i && c.trans === 'none') c.trans = 'fade'; }); refresh(); toast('Fades added between every clip'); },
    transall: () => { const c = S.clips.find((x) => x.id === cid); if (!c) return; commit(); const tr = c.trans === 'none' ? 'fade' : c.trans; S.clips.forEach((x, i) => { if (i) x.trans = tr; }); refresh(); toast('Every cut now uses ' + tr); },
    title: () => { addText(PRESETS.title, { start: 0, text: 'MY VIDEO' }); seek(0); },
    look: () => { commit(); S.clips.forEach((c) => { if (!mediaById(c.mid)?.card) c.filter = 'vivid'; }); refresh(); },
    exp: () => exportAny(),
  };
  (acts[a] || (() => {}))();
}

/* ---------- The "Next" bar under the preview ---------- */
export function renderNext() {
  const el = $('#next');
  if (hasPending()) { el.hidden = false; el.innerHTML = '<span><b>Welcome back.</b> Pick up your last project?</span><button class="pri" data-na="restore">Restore</button><button data-na="fresh">Start fresh</button>'; return; }
  if (S.hideNext || S.exporting) { el.hidden = true; return; }
  const it = checklist().find((i) => !i.ok); el.hidden = false;
  el.innerHTML = it ? `<span><b>Next:</b> ${it.t.toLowerCase()}</span><button class="pri" data-na="${it.a}">${it.b}</button><button class="x" data-na="hide">Hide</button>`
    : '<span><b>Ready.</b> Your video has everything.</span><button class="pri" data-na="exp">Export</button>';
}
export function initGuide() {
  $('#next').addEventListener('click', (e) => {
    const b = e.target.closest('[data-na]'); if (!b) return; const a = b.dataset.na;
    if (a === 'hide') { S.hideNext = true; renderNext(); }
    else if (a === 'restore') restorePending();
    else if (a === 'fresh') startFresh();
    else runAct(a);
  });
}
