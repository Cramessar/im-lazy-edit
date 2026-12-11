/* =====================================================================
   TIMELINE PANEL: draws the tracks as positioned blocks, and handles
   dragging (move, trim, reorder), snapping, the + menus and track mutes.
   Tracks: Video (main) · Overlay · Text · Music
   ===================================================================== */
import { S, snap, pushBefore, arrOf, mediaById, commit } from './state.js';
import { TRANS, PRESETS } from './constants.js';
import { len, layout, duration, lanes, snapPoints, nearest } from './timeline.js';
import { keyTimes, shiftKeys } from './keyframes.js';
import { $, esc, clamp, fmt } from './util.js';
import { chips, drag } from './widgets.js';
import { refresh, toast } from './ui.js';
import { seek, updTime } from './playback.js';
import { renderSide } from './inspector.js';
import { ideasFor, runAct } from './guide.js';
import { addFromMedia, addOverlayFromMedia, addText } from './edit.js';
import { saveSoon } from './storage.js';
import { drawTimelineWaves } from './waveform.js';

const wf = (m, a, b) => (m && !m.offline && (m.kind === 'video' || m.kind === 'audio') ? `<canvas class="wf" data-mid="${m.id}" data-a="${a}" data-b="${b}" height="28"></canvas>` : '');
let waveRaf = 0;
const kd = (o, pps) => keyTimes(o).map((t) => `<i class="kd" style="left:${t * pps}px"></i>`).join('');

export function renderTL() {
  const d = duration(), pps = S.pps;
  let far = d; for (const a of S.music) far = Math.max(far, a.start + a.dur);
  const W = Math.max($('#tl').clientWidth, (far + 4) * pps);
  $('#tin').style.width = W + 'px';
  const step = pps >= 90 ? 1 : pps >= 40 ? 2 : pps >= 18 ? 5 : 10; let r = '';
  for (let s = 0; s * pps < W; s += step) r += `<span style="left:${s * pps}px">${fmt(s).replace(/\.0$/, '')}</span>`;
  r += (S.markers || []).map((mk, i) => `<i class="mk" data-mk="${i}" style="left:${mk.t * pps}px" title="Marker ${i + 1} at ${fmt(mk.t)}${mk.label ? ': ' + esc(mk.label) : ''} (click to jump, double-click to remove)"></i>`).join('');
  $('#ruler').innerHTML = r;
  const rg = $('#rng'); if (S.range && S.range.b - S.range.a > 0.01) { rg.hidden = false; rg.style.left = S.range.a * pps + 'px'; rg.style.width = (S.range.b - S.range.a) * pps + 'px'; } else rg.hidden = true;
  $('#rngbar').hidden = !(S.range && S.range.b - S.range.a > 0.01);
  if (!$('#rngbar').hidden) $('#rnglen').textContent = fmt(S.range.b - S.range.a) + ' selected';
  const on = (o) => (S.sel && S.sel.id === o.id ? ' on' : S.multi.some((x) => x.id === o.id) ? ' on multi' : '');
  const end = layout();

  // Video (main track)
  $('#tv').innerHTML = S.clips.map((c) => {
    const m = mediaById(c.mid), n = ideasFor(c).length;
    return `<div class="blk v${on(c)}" data-k="clip" data-id="${c.id}" style="left:${c._s * pps}px;width:${len(c) * pps}px;background-image:url('${m ? m.thumb : ''}')"><i class="h l"></i><span>${esc(m ? m.name : '?')}${c.speed !== 1 ? ' · ' + c.speed + 'x' : ''}</span>${n && len(c) * pps >= 40 ? `<b class="idea" title="${n} idea${n > 1 ? 's' : ''} for this clip">${n}</b>` : ''}${wf(m, c.in, c.out)}${kd(c, pps)}<i class="h r"></i></div>`;
  }).join('')
    + S.clips.slice(1).filter((c, i) => (pps * Math.min(len(c), len(S.clips[i]))) >= 34).map((c) => `<button class="jn${c.trans !== 'none' ? ' set' : ''}" data-jn="${c.id}" style="left:${c._s * pps}px" title="Transition: ${c.trans}" aria-label="Transition: ${c.trans}">${c.trans === 'none' ? '+' : '⇄'}</button>`).join('')
    + `<button class="add" data-addto="clip" style="left:${end * pps + (S.clips.length ? 8 : 0)}px">+ Add clip</button>`;

  // Overlay track: overlapping windows get their own rows
  const ol = lanes(S.overlays, (o) => o.start, (o) => o.start + len(o)), OH = ol.count > 1 ? 34 : 44;
  $('#to').style.height = $('#hov').style.height = ol.count * OH + (ol.count - 1) * 4 + 'px';
  const oEnd = S.overlays.reduce((a, o) => Math.max(a, o.start + len(o)), 0);
  $('#to').innerHTML = S.overlays.map((o) => {
    const m = mediaById(o.mid);
    return `<div class="blk o${on(o)}" data-k="overlay" data-id="${o.id}" style="left:${o.start * pps}px;width:${len(o) * pps}px;top:${ol.lane.get(o) * (OH + 4)}px;height:${OH}px;bottom:auto;background-image:url('${m ? m.thumb : ''}')"><i class="h l"></i><span>${esc(m ? m.name : '?')}</span>${OH > 40 ? wf(m, o.in, o.out) : ''}${kd(o, pps)}<i class="h r"></i></div>`;
  }).join('') + `<button class="add" data-addto="overlay" style="left:${oEnd * pps + (S.overlays.length ? 8 : 0)}px">+ Add overlay</button>`;

  // Text track: overlapping texts get their own rows
  const tl = lanes(S.texts, (x) => x.start, (x) => x.start + x.dur), LH = tl.count > 1 ? 30 : 40;
  $('#tx').style.height = $('#htx').style.height = tl.count * LH + (tl.count - 1) * 4 + 'px';
  const tEnd = S.texts.reduce((a, x) => Math.max(a, x.start + x.dur), 0);
  $('#tx').innerHTML = S.texts.map((x) => `<div class="blk x${x.caption ? ' cap' : ''}${on(x)}" data-k="text" data-id="${x.id}" style="left:${x.start * pps}px;width:${x.dur * pps}px;top:${tl.lane.get(x) * (LH + 4)}px;height:${LH}px;bottom:auto"><i class="h l"></i><span>${esc(x.text)}</span>${kd(x, pps)}<i class="h r"></i></div>`).join('')
    + `<button class="add" data-addto="text" style="left:${tEnd * pps + (S.texts.length ? 8 : 0)}px">+ Add text</button>`;

  // Music
  const mEnd = S.music.reduce((a, x) => Math.max(a, x.start + x.dur), 0);
  $('#ta').innerHTML = S.music.map((a) => { const m = mediaById(a.mid); return `<div class="blk a${on(a)}" data-k="music" data-id="${a.id}" style="left:${a.start * pps}px;width:${a.dur * pps}px"><i class="h l"></i>${wf(m, a.in, a.in + a.dur)}<span>♪ ${esc(m ? m.name : '')}</span>${kd(a, pps)}<i class="h r"></i></div>`; }).join('')
    + `<button class="add" data-addto="music" style="left:${mEnd * pps + (S.music.length ? 8 : 0)}px">+ Add music</button>`;

  saveSoon();
  cancelAnimationFrame(waveRaf); waveRaf = requestAnimationFrame(drawTimelineWaves);
  const e = $('#end'); e.style.left = d * pps + 'px'; e.style.display = far > d + 0.01 ? 'block' : 'none';
  updTime();
}

/* ---------- Snapping, with a yellow guide line ---------- */
export function snapT(t, ex, clipsToo) {
  const best = nearest(t, snapPoints(ex, clipsToo), 8 / S.pps), sn = $('#snap');
  if (best === null) { sn.style.display = 'none'; return t; }
  sn.style.display = 'block'; sn.style.left = best * S.pps + 'px'; return best;
}
const tAt = (ev) => (ev.clientX - $('#tin').getBoundingClientRect().left) / S.pps;
export function zoom(f) { S.pps = clamp(S.pps * f, 2, 400); renderTL(); }
/** Zoom so the whole edit fits the timeline's width. */
export function zoomFit() {
  let far = duration(); for (const a of S.music) far = Math.max(far, a.start + a.dur);
  S.pps = clamp(($('#tl').clientWidth - 140) / Math.max(1, far), 2, 400); $('#tl').scrollLeft = 0; renderTL();
}

/* ---------- Pop-up menus for the + buttons and transition dots ---------- */
let pop;
export function openPop(anchor, html) {
  pop.innerHTML = html; pop.hidden = false;
  const r = anchor.getBoundingClientRect(), pw = pop.offsetWidth, ph = pop.offsetHeight;
  let y = r.top - ph - 8; if (y < 12) y = Math.min(r.bottom + 8, innerHeight - ph - 12);
  pop.style.left = clamp(r.left + r.width / 2 - pw / 2, 12, innerWidth - pw - 12) + 'px'; pop.style.top = Math.max(12, y) + 'px';
}
export function closePop() { if (pop) pop.hidden = true; }
export const popOpen = () => pop && !pop.hidden;
function addMenu(k) {
  const vis = S.media.filter((m) => m.kind !== 'audio');
  const grid = (list) => `<div class="pm">${list.map((m) => `<button data-pm="${m.id}" data-to="${k}"><i style="background-image:url('${m.thumb}')"></i>${esc(m.name)}</button>`).join('')}</div>`;
  if (k === 'clip') return `<h4>Add to the end of the video</h4>${vis.length ? grid(vis) : ''}<div class="row" style="margin:0"><button class="pri" data-pa="pickV">Import from device</button><button data-pa="card">Blank card</button></div>`;
  if (k === 'overlay') return `<h4>Picture-in-picture at the playhead</h4><p class="mu" style="margin:0 0 8px">Plays on top of the main video. Drag it on the preview to place it.</p>${vis.length ? grid(vis) : ''}<button class="pri" data-pa="pickO" style="width:100%">Import from device</button>`;
  if (k === 'text') return `<h4>Add text at the playhead</h4><div class="pm">${Object.entries(PRESETS).map(([key, p]) => `<button data-pp="${key}" style="font-family:'${p.font}',sans-serif;font-size:14px;min-height:48px">${p.label}</button>`).join('')}</div><div class="row" style="margin:0"><button data-pa="captions">Auto captions</button><button data-pa="stickers">Stickers</button></div>`;
  const au = S.media.filter((m) => m.kind === 'audio');
  return `<h4>Add music at the playhead</h4>${au.length ? `<div class="pm">${au.map((m) => `<button data-pm="${m.id}" data-to="music"><i style="background:var(--bl);display:grid;place-items:center;color:#fff;font-style:normal;font-size:20px">♪</i>${esc(m.name)}</button>`).join('')}</div>` : '<p class="mu" style="margin-top:0">No songs imported yet.</p>'}<button class="pri" data-pa="pickA" style="width:100%">Import from device</button>`;
}

/* ---------- Mute buttons on the track headers ---------- */
export function updMute() {
  document.querySelectorAll('[data-mute]').forEach((b) => { const on = !!S[b.dataset.mute]; b.setAttribute('aria-pressed', String(on)); b.title = on ? 'Unmute' : 'Mute'; });
}

/* ---------- Pointer handling ---------- */
function onPointerDown(e) {
  if (S.exporting || e.target.closest('button')) return;
  const mk = e.target.closest('[data-mk]');
  if (mk) { const m = S.markers[+mk.dataset.mk]; if (m) seek(m.t); return; }
  const b = e.target.closest('.blk');
  if (!b) {
    if (e.target.closest('.trk') || e.target.closest('#rng')) { S.sel = null; S.multi = []; renderSide(); renderTL(); }
    if (e.shiftKey && e.target.closest('#ruler,#rng')) { // Shift-drag on the ruler: select a stretch of time
      e.preventDefault();
      const t0 = snapT(Math.max(0, tAt(e)), null, true);
      drag((ev) => { const t1 = snapT(Math.max(0, tAt(ev)), null, true); S.range = { a: Math.min(t0, t1), b: Math.max(t0, t1) }; renderTL(); }, () => { $('#snap').style.display = 'none'; });
      return;
    }
    if (e.target.closest('#ruler') || e.pointerType === 'mouse') { if (S.range && !e.target.closest('#rng')) { S.range = null; renderTL(); } seek(tAt(e)); drag((ev) => seek(tAt(ev))); }
    return;
  }
  e.preventDefault();
  const k = b.dataset.k, o = arrOf(k).find((x) => x.id === b.dataset.id); if (!o) return;
  if (e.ctrlKey || e.metaKey || e.shiftKey) { // add to / remove from a multi-selection
    const all = [...S.multi, ...(S.sel && !S.multi.some((x) => x.id === S.sel.id) ? [S.sel] : [])];
    const i = all.findIndex((x) => x.id === o.id);
    if (i >= 0) all.splice(i, 1); else all.push({ type: k, id: o.id });
    S.multi = all.length > 1 ? all : []; S.sel = all.length ? all[all.length - 1] : null;
    renderSide(); renderTL(); return;
  }
  S.multi = [];
  S.sel = { type: k, id: o.id };
  const mode = e.target.classList.contains('l') ? 'l' : e.target.classList.contains('r') ? 'r' : 'move';
  const x0 = e.clientX, orig = JSON.parse(JSON.stringify(o, (kk, v) => (kk[0] === '_' ? undefined : v))), before = snap(); let moved = false;
  drag((ev) => {
    if (!moved) { if (Math.abs(ev.clientX - x0) < 4) return; pushBefore(before); moved = true; }
    const dt = (ev.clientX - x0) / S.pps;
    // Line a block's start or end up with the playhead or other blocks
    const snapMove = (st, d) => { st = Math.max(0, st); const a = snapT(st, o, true); if (a !== st) return a; return Math.max(0, snapT(st + d, o, true) - d); };
    if (k === 'clip') {
      const m = mediaById(o.mid);
      if (mode === 'l') { o.in = clamp(orig.in + dt * o.speed, 0, orig.out - 0.2); o.kf = shiftKeys(orig.kf, (o.in - orig.in) / o.speed); }
      else if (mode === 'r') { const mx = m.kind === 'image' ? 60 : m.dur, out = clamp(orig.out + dt * o.speed, orig.in + 0.2, mx), e2 = snapT(o._s + (out - o.in) / o.speed, o, false); o.out = clamp(o.in + (e2 - o._s) * o.speed, o.in + 0.2, mx); }
      else { // reorder: drop before the first clip whose middle is right of the pointer
        const tp = tAt(ev), rest = S.clips.filter((c) => c !== o); let s = 0, idx = rest.length;
        for (let i = 0; i < rest.length; i++) { const L = len(rest[i]); if (tp < s + L / 2) { idx = i; break; } s += L; }
        rest.splice(idx, 0, o); S.clips = rest;
      }
    } else if (k === 'overlay') {
      const m = mediaById(o.mid), mx = m.kind === 'image' ? 600 : m.dur;
      if (mode === 'move') o.start = snapMove(orig.start + dt, len(o));
      else if (mode === 'l') {
        const d2 = clamp(dt, Math.max(-orig.in / o.speed, -orig.start), len(orig) - 0.2);
        o.start = orig.start + d2; o.in = orig.in + d2 * o.speed; o.kf = shiftKeys(orig.kf, d2);
      } else { const e2 = snapT(o.start + len(orig) + dt, o, true); o.out = clamp(o.in + (e2 - o.start) * o.speed, o.in + 0.2, mx); }
    } else if (k === 'text') {
      if (mode === 'move') o.start = snapMove(orig.start + dt, o.dur);
      else if (mode === 'l') { o.start = clamp(snapT(orig.start + dt, o, true), 0, orig.start + orig.dur - 0.2); o.dur = orig.dur - (o.start - orig.start); o.kf = shiftKeys(orig.kf, o.start - orig.start); }
      else o.dur = Math.max(0.2, snapT(orig.start + orig.dur + dt, o, true) - o.start);
    } else {
      const m = mediaById(o.mid);
      if (mode === 'move') o.start = snapMove(orig.start + dt, o.dur);
      else if (mode === 'l') { const d2 = clamp(dt, Math.max(-orig.in, -orig.start), orig.dur - 0.3); o.start = orig.start + d2; o.in = orig.in + d2; o.dur = orig.dur - d2; }
      else o.dur = clamp(snapT(o.start + orig.dur + dt, o, true) - o.start, 0.3, m.dur - o.in);
    }
    S.dirty = true; renderTL();
  }, () => { $('#snap').style.display = 'none'; if (!moved) seek(tAt(e)); renderSide(); renderTL(); });
  renderSide(); renderTL();
}

export function initTimeline() {
  pop = $('#pop');
  $('#tin').addEventListener('pointerdown', onPointerDown);
  $('#tin').addEventListener('dblclick', (e) => { const mk = e.target.closest('[data-mk]'); if (mk) { commit(); S.markers.splice(+mk.dataset.mk, 1); renderTL(); toast('Marker removed'); } });
  $('#tl').addEventListener('wheel', (e) => { if (e.ctrlKey || e.metaKey) { e.preventDefault(); zoom(e.deltaY < 0 ? 1.25 : 0.8); } }, { passive: false });
  $('#tl').addEventListener('scroll', () => { $('#heads').scrollTop = $('#tl').scrollTop; });
  $('#tin').addEventListener('click', (e) => {
    const a = e.target.closest('[data-addto]'), j = e.target.closest('[data-jn]');
    if (a) openPop(a, addMenu(a.dataset.addto));
    else if (j) {
      const c = S.clips.find((x) => x.id === j.dataset.jn); if (!c) return; pop.dataset.cid = c.id;
      openPop(j, `<h4>Transition into this clip</h4>${chips('trans', TRANS, c.trans)}<div class="row" style="margin-top:10px"><button data-pa="transall">Use on every cut</button></div>`);
    }
  });
  addEventListener('pointerdown', (e) => { if (!pop.hidden && !e.target.closest('#pop,[data-addto],[data-jn]')) closePop(); }, true);
  pop.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.pm) { const m = mediaById(b.dataset.pm); if (b.dataset.to === 'overlay') addOverlayFromMedia(m); else addFromMedia(m); }
    else if (b.dataset.pp) addText(PRESETS[b.dataset.pp]);
    else if (b.dataset.set) { const c = S.clips.find((x) => x.id === pop.dataset.cid); if (c) { commit(); c.trans = b.dataset.v; S.sel = { type: 'clip', id: c.id }; refresh(); seek(Math.max(0, c._s - 0.3)); } }
    else if (b.dataset.pa) runAct(b.dataset.pa, pop.dataset.cid);
    closePop();
  });
  $('#heads').addEventListener('click', (e) => {
    const b = e.target.closest('[data-mute]'); if (!b) return;
    S[b.dataset.mute] = !S[b.dataset.mute]; updMute(); saveSoon(); renderTL();
    toast(({ muteV: 'Clip sound ', muteO: 'Overlay sound ', muteM: 'Music ' })[b.dataset.mute] + (S[b.dataset.mute] ? 'muted' : 'on'));
  });
}
