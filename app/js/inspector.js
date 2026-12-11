/* =====================================================================
   INSPECTOR (right panel): settings for whatever is selected.
   Animatable settings have a ◆ button: tap it to add a keyframe at the
   playhead. Once a setting has keys, changing it adds or updates a key at
   the playhead automatically, like CapCut.
   ===================================================================== */
import { S, selObj, mediaById, commit, commitOnce, H } from './state.js';
import { FILTERS, FX, TRANS, ANIMS, SPEEDS, FONTS, STICKERS, KF_PROPS, BLENDS, MASKS, OV_ANIMS, CAPTION_STYLES, VOICE } from './constants.js';
import { len, layout, startOf, spanOf } from './timeline.js';
import { val, keysOf, hasKeyAt, setKey, removeKey, setProp, keyTimes, nextKey, clearKeys } from './keyframes.js';
import { spreadWords } from './captions-core.js';
import { $, esc, fmt, clamp } from './util.js';
import { chips, slider, check, fmtVal } from './widgets.js';
import { refresh, toast } from './ui.js';
import { ideasFor, ideasBox, checklist, runAct } from './guide.js';
import { canJoin, join, clipToOverlay, overlayToClip } from './edit.js';
import { renderTL } from './timeline-ui.js';
import { seek } from './playback.js';
import { saveSoon } from './storage.js';
import { autoDuck, unDuck, cutSilences } from './audio-tools.js';

/** Seconds into the selected item at the playhead, kept inside the item. */
function localNow(o, type) { layout(); return clamp(S.t - startOf(o, type), 0, spanOf(o, type)); }

/** A slider that can be animated: value at the playhead + a ◆ keyframe button. */
function kslider(type, o, p) {
  const [min, max, step, label] = KF_PROPS[type][p], v = val(o, p, localNow(o, type));
  return `<div class="ksl"><label class="sl"><span>${label}</span><input type="range" data-prop="${p}" data-kf min="${min}" max="${max}" step="${step}" value="${v}"><output>${fmtVal(v, step)}</output></label><button class="kb" data-key="${p}" title="Keyframe: animate ${label.toLowerCase()}" aria-label="Keyframe for ${label}">◆</button></div>`;
}
const kbar = () => `<div class="kbar"><button data-kn="-1" title="Previous keyframe">‹ Key</button><span id="kcount"></span><button data-kn="1" title="Next keyframe">Key ›</button><button data-kclear title="Remove all keyframes from this item">Clear</button></div><p class="mu" style="margin:4px 0 0">Tap ◆ to animate a setting. Then move the playhead and change it to add the next key.</p>`;

export function renderSide() {
  const o = selObj(), el = $('#insp');
  if (!o) {
    const cl = checklist();
    el.innerHTML = `<h3>Your video</h3><p class="mu" style="margin:0">${cl.filter((i) => i.ok).length} of ${cl.length} done. Tap a clip on the timeline for ideas about that part.</p>
    <ul class="chk">${cl.map((i) => `<li class="${i.ok ? 'ok' : ''}"><i>${i.ok ? '✓' : ''}</i><span>${i.t}</span>${i.ok ? '' : `<button data-na="${i.a}">${i.b}</button>`}</li>`).join('')}</ul>
    <h4>Shortcuts</h4><ul class="keys"><li><kbd>Space</kbd> play or pause</li><li><kbd>S</kbd> split at playhead</li><li><kbd>K</kbd> (stopped) keyframe the last setting you changed</li><li><kbd>Del</kbd> delete</li><li><kbd>Ctrl</kbd>+<kbd>Z</kbd> undo</li><li><kbd>Ctrl</kbd>+<kbd>D</kbd> duplicate</li><li><kbd>←</kbd> <kbd>→</kbd> step a frame</li><li><kbd>J</kbd> <kbd>K</kbd> <kbd>L</kbd> play backward, stop, forward (press again for faster)</li><li><kbd>Q</kbd> / <kbd>W</kbd> trim start / end to playhead</li><li><kbd>M</kbd> marker</li><li><kbd>I</kbd> / <kbd>O</kbd> select time from / to playhead; <kbd>Del</kbd> cuts it out of every track</li><li><kbd>Ctrl</kbd>/<kbd>Shift</kbd>+click to select several; <kbd>Alt</kbd>+<kbd>←</kbd><kbd>→</kbd> nudge</li><li><kbd>Ctrl</kbd>+<kbd>S</kbd> save · <kbd>Ctrl</kbd>+<kbd>O</kbd> open</li><li><kbd>Shift</kbd>+<kbd>Z</kbd> fit · <kbd>Ctrl</kbd>+scroll zooms</li></ul>
    <p class="mu">Drag clips to reorder, drag edges to trim. Blocks snap to the playhead and to each other.</p>`;
    return;
  }
  const k = S.sel.type;
  if (k === 'clip') {
    const m = mediaById(o.mid);
    el.innerHTML = `<h3>Clip</h3><p class="mu" style="margin:0">${esc(m.name)} · ${fmt(len(o))}</p>${ideasBox(ideasFor(o))}
    <h4>Filter</h4><div class="chips flt">${Object.keys(FILTERS).map((f) => `<button data-set="filter" data-v="${f}" class="${o.filter === f ? 'on' : ''}"><span style="background-image:url('${m.thumb}');filter:${FILTERS[f] || 'none'}"></span>${f}</button>`).join('')}</div>
    <h4>Adjust</h4>${kslider('clip', o, 'br')}${slider('co', 'Contrast', o.co, 0.3, 2, 0.05)}${slider('sa', 'Saturation', o.sa, 0, 3, 0.05)}
    <h4>Effect</h4>${chips('fx', FX, o.fx)}${slider('shake', 'Camera shake', o.shake || 0, 0, 1, 0.05)}
    <h4>Transition in</h4>${chips('trans', TRANS, o.trans)}
    <h4>Speed</h4>${chips('speed', SPEEDS, o.speed, true)}
    ${m.kind === 'video' ? '<h4>Sound</h4>' + kslider('clip', o, 'vol') + voiceChips(o) + '<div class="row"><button data-act="silence" title="Split this clip at its pauses and remove them">Cut out silences</button></div>' : ''}
    <h4>Frame and motion</h4>${chips('fit', ['fill', 'fit'], o.fit)}${kslider('clip', o, 'zoom')}${kslider('clip', o, 'px')}${kslider('clip', o, 'py')}
    <div class="row" style="margin-top:6px"><button data-act="rot">Rotate 90°</button><button data-act="flip">Flip</button></div>
    <h4>Keyframes</h4>${kbar()}
    <div class="row"><button data-act="all">Use this look on every clip</button>${canJoin(o) ? '<button data-act="join">Join with next</button>' : ''}<button data-act="toov">Make it an overlay</button></div>`;
  } else if (k === 'overlay') {
    const m = mediaById(o.mid);
    el.innerHTML = `<h3>Overlay</h3><p class="mu" style="margin:0">${esc(m ? m.name : '')} · ${fmt(len(o))} · picture-in-picture</p>
    <h4>Position and size</h4>${kslider('overlay', o, 'x')}${kslider('overlay', o, 'y')}${kslider('overlay', o, 'scale')}${kslider('overlay', o, 'rot')}${kslider('overlay', o, 'opacity')}
    <div class="row" style="margin-top:6px"><button data-act="ovcorner">Corner</button><button data-act="ovcenter">Centre</button><button data-act="ovfull">Full frame</button></div>
    <h4>Shape</h4>${chips('mask', MASKS, o.mask)}${check('shadow', 'Drop shadow', o.shadow)}
    <h4>Blend</h4>${chips('blend', Object.keys(BLENDS), o.blend)}
    <h4>Entrance</h4>${chips('anim', OV_ANIMS, o.anim)}
    <h4>Colour</h4>${chips('filter', Object.keys(FILTERS), o.filter)}${slider('br', 'Brightness', o.br, 0.3, 2, 0.05)}${slider('co', 'Contrast', o.co, 0.3, 2, 0.05)}${slider('sa', 'Saturation', o.sa, 0, 3, 0.05)}
    <h4>Speed</h4>${chips('speed', SPEEDS, o.speed, true)}
    ${m && m.kind === 'video' ? '<h4>Sound</h4>' + kslider('overlay', o, 'vol') + voiceChips(o) : ''}
    <h4>Keyframes</h4>${kbar()}
    <div class="row"><button data-act="tomain">Move to main track</button></div>`;
  } else if (k === 'text') {
    const cap = !!o.caption;
    el.innerHTML = `<h3>${o.sticker ? 'Sticker' : cap ? 'Caption' : 'Text'}</h3><p class="mu" style="margin:0 0 8px">${cap ? 'Fix the words here. Timing is spread evenly when you edit.' : 'Drag it on the preview to move it.'}</p>
    ${o.sticker ? `<div class="sgrid">${STICKERS.map((s) => `<button data-set="text" data-v="${s}">${s}</button>`).join('')}</div>` : `<textarea data-prop="text" rows="3" aria-label="Text">${esc(o.text)}</textarea>
    <h4>Font</h4><select data-prop="font" aria-label="Font">${FONTS.map((f) => `<option${f === o.font ? ' selected' : ''}>${f}</option>`).join('')}</select>`}
    ${cap ? `<h4>Caption look</h4><div class="chips">${Object.entries(CAPTION_STYLES).map(([id, st]) => `<button data-cst="${id}" class="${o.cstyle === id ? 'on' : ''}">${st.label}</button>`).join('')}</div>
      <label class="sl"><span>Highlight</span><input type="color" data-prop="hl" value="${o.hl || CAPTION_STYLES[o.cstyle || 'karaoke'].hl}" style="height:36px;width:100%;border:0;background:none"><output></output></label>` : ''}
    <h4>Style</h4>${kslider('text', o, 'size')}
    ${o.sticker ? '' : `<label class="sl"><span>Colour</span><input type="color" data-prop="color" value="${o.color}" style="height:36px;width:100%;border:0;background:none"><output></output></label>${check('stroke', 'Outline', o.stroke)}${check('bg', 'Background box', o.bg)}${cap ? '' : check('glow', 'Glow', o.glow)}`}
    <h4>Position</h4>${kslider('text', o, 'x')}${kslider('text', o, 'y')}${kslider('text', o, 'op')}
    ${cap ? '' : `<h4>Animation</h4>${chips('anim', ANIMS, o.anim)}`}
    <h4>Keyframes</h4>${kbar()}
    <div class="row"><button data-act="center">Centre it</button>${cap ? '<button data-act="capall">Use this look on every caption</button>' : ''}</div>`;
  } else {
    const m = mediaById(o.mid);
    el.innerHTML = `<h3>Music</h3><p class="mu" style="margin:0">${esc(m ? m.name : '')} · ${fmt(o.dur)} used</p>
    <h4>Sound</h4>${kslider('music', o, 'vol')}${check('fade', 'Fade in and out', o.fade)}
    <div class="row"><button data-act="fitmusic">Fit to video length</button></div>
    <h4>Duck under speech</h4><p class="mu" style="margin:0 0 6px">Lowers the song whenever someone talks in your clips, as volume keyframes you can adjust.</p>
    <div class="row"><button data-act="duck" data-lv="0.3">Duck</button><button data-act="duck" data-lv="0.12">Duck more</button>${keysOf(o, 'vol') ? '<button data-act="unduck">Remove</button>' : ''}</div>
    <h4>Keyframes</h4>${kbar()}
    <p class="mu">Drag the block's edges to trim the song. Anything past the dashed line is cut on export.</p>`;
  }
  updKeyUI();
}

/** Bring the animatable sliders and ◆ buttons in line with the playhead (no rebuild, keeps focus). */
const voiceChips = (o) => `<p class="mu" style="margin:8px 0 4px">Voice clean-up <small>(on desktop export)</small></p><div class="chips">${Object.entries(VOICE).map(([k, l]) => `<button data-set="voice" data-v="${k}" class="${(o.voice || 'off') === k ? 'on' : ''}">${l}</button>`).join('')}</div>`;

export function updKeyUI() {
  const o = selObj(); if (!o || !S.sel) return;
  const type = S.sel.type, local = localNow(o, type);
  document.querySelectorAll('#insp [data-kf]').forEach((inp) => {
    const p = inp.dataset.prop, v = val(o, p, local);
    if (document.activeElement !== inp) inp.value = v;
    const out = inp.parentElement.querySelector('output'); if (out) out.textContent = fmtVal(v, inp.step);
    const b = inp.closest('.ksl').querySelector('.kb');
    b.classList.toggle('has', !!keysOf(o, p)); b.classList.toggle('on', hasKeyAt(o, p, local));
  });
  const kc = $('#kcount'); if (kc) { const n = keyTimes(o).length; kc.textContent = n ? `${n} key time${n > 1 ? 's' : ''}` : 'no keys yet'; }
}

let lastProp = null; // for the K shortcut
/** K: add or remove a keyframe on the setting you last changed. */
export function keyLast() { if (lastProp) toggleKey(lastProp); else toast('Change a setting first, then press K to keyframe it'); }
function toggleKey(p) {
  const o = selObj(); if (!o || !KF_PROPS[S.sel.type] || !KF_PROPS[S.sel.type][p]) return;
  const local = localNow(o, S.sel.type); commit();
  if (hasKeyAt(o, p, local)) removeKey(o, p, local);
  else setKey(o, p, local, val(o, p, local));
  S.dirty = true; updKeyUI(); renderTL();
}

export function initInspector() {
  $('#insp').addEventListener('click', (e) => {
    const b = e.target.closest('[data-set],[data-act],[data-idea],[data-no],[data-na],[data-key],[data-kn],[data-kclear],[data-cst]'); if (!b) return;
    if (b.dataset.na) { runAct(b.dataset.na); return; }
    const o = selObj(); if (!o) return;
    const type = S.sel.type;
    if (b.dataset.key) { lastProp = b.dataset.key; toggleKey(b.dataset.key); return; }
    if (b.dataset.kn) { const t = nextKey(o, localNow(o, type), +b.dataset.kn); if (t == null) toast('No more keyframes that way'); else { layout(); seek(startOf(o, type) + t); } return; }
    if ('kclear' in b.dataset) { if (!keyTimes(o).length) return; commit(); for (const p of Object.keys(o.kf || {})) clearKeys(o, p, localNow(o, type)); refresh(); toast('Keyframes removed'); return; }
    if (b.dataset.idea) { const d = ideasFor(o).find((x) => x.k === b.dataset.idea); if (d) { commit(); d.f(); refresh(); toast('Done. Undo if you hate it.'); } return; }
    if (b.dataset.no) { o.no = (o.no || []).concat(b.dataset.no); refresh(); return; }
    if (b.dataset.cst) { commit(); const st = CAPTION_STYLES[b.dataset.cst]; Object.assign(o, { cstyle: b.dataset.cst, font: st.font, size: st.size, stroke: st.stroke, bg: st.bg, hl: st.hl }); refresh(); return; }
    if (b.dataset.set) { commit(); o[b.dataset.set] = 'n' in b.dataset ? +b.dataset.v : b.dataset.v; }
    else {
      const a = b.dataset.act;
      if (a === 'join') { join(o); return; }
      if (a === 'toov') { clipToOverlay(o); return; }
      if (a === 'tomain') { overlayToClip(o); return; }
      if (a === 'duck') { autoDuck(o, +b.dataset.lv); return; }
      if (a === 'unduck') { unDuck(o); return; }
      if (a === 'silence') { cutSilences(o); return; }
      commit();
      if (a === 'all') { S.clips.forEach((c, i) => { if (c === o) return; Object.assign(c, { filter: o.filter, br: o.br, co: o.co, sa: o.sa, fx: o.fx, fit: o.fit }); if (i) c.trans = o.trans; }); toast('Look copied to every clip'); }
      else if (a === 'center') { o.x = 0.5; o.y = 0.5; if (o.kf) { delete o.kf.x; delete o.kf.y; } }
      else if (a === 'rot') o.rot = ((o.rot || 0) + 1) % 4;
      else if (a === 'flip') o.flip = !o.flip;
      else if (a === 'ovcorner' || a === 'ovcenter' || a === 'ovfull') {
        const pos = { ovcorner: [0.72, 0.28, 0.42], ovcenter: [0.5, 0.5, 0.6], ovfull: [0.5, 0.5, 1] }[a];
        const local = localNow(o, 'overlay');
        ['x', 'y', 'scale'].forEach((p, i) => setProp(o, p, pos[i], local));
      } else if (a === 'capall') {
        const n = S.texts.filter((x) => x.caption && x !== o).map((x) => Object.assign(x, { cstyle: o.cstyle, font: o.font, size: o.size, color: o.color, stroke: o.stroke, bg: o.bg, hl: o.hl, y: o.y })).length;
        toast(`Look copied to ${n} other caption${n === 1 ? '' : 's'}`);
      } else if (a === 'fitmusic') { const m = mediaById(o.mid); o.start = 0; o.dur = Math.min(m.dur - o.in, layout() || o.dur); }
    }
    refresh();
  });
  $('#insp').addEventListener('input', (e) => {
    const el = e.target.closest('[data-prop]'); if (!el) return; const o = selObj(); if (!o) return;
    const p = el.dataset.prop, v = el.type === 'checkbox' ? el.checked : el.type === 'range' ? +el.value : el.value;
    lastProp = p;
    if ('kf' in el.dataset) {
      const local = localNow(o, S.sel.type);
      commitOnce(o.id + p + (keysOf(o, p) ? '@' + Math.round(local * 30) : ''));
      setProp(o, p, v, local); updKeyUI();
      if (keysOf(o, p)) renderTL();
    } else {
      commitOnce(o.id + p); o[p] = v;
      if (p === 'text' && o.caption) o.words = spreadWords(o.text, 0, o.dur);
    }
    const out = el.type === 'range' && el.parentElement.querySelector('output'); if (out) out.textContent = fmtVal(v, el.step);
    S.dirty = true; if (p === 'text') renderTL(); saveSoon();
  });
}
