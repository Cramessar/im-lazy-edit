/* =====================================================================
   UI GLUE: toast messages, redrawing the panels, tabs, the toolbar,
   keyboard shortcuts and drag-and-drop import.
   ===================================================================== */
import { S } from './state.js';
import { SIZES } from './constants.js';
import { $ } from './util.js';
import { renderTL, zoom, closePop, popOpen } from './timeline-ui.js';
import { renderSide, keyLast } from './inspector.js';
import { renderNext } from './guide.js';
import { renderTune } from './lazy.js';
import { cv } from './render.js';
import { toggle, seek } from './playback.js';
import { undo, redo, split, dup, del } from './edit.js';
import { importFiles } from './media.js';

let tt = 0;
export function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(tt); tt = setTimeout(() => t.classList.remove('on'), 2800); }

/** Redraw everything that depends on the timeline. */
export function refresh() { renderTL(); renderSide(); renderNext(); $('#empty').hidden = S.clips.length > 0; S.dirty = true; }

export function tab(name) {
  if (name === 'lazy') renderTune();
  document.querySelectorAll('[data-tab]').forEach((b) => b.classList.toggle('on', b.dataset.tab === name));
  document.querySelectorAll('[data-pane]').forEach((p) => { p.hidden = p.dataset.pane !== name; });
}

export function initUI() {
  document.querySelector('.tabs').addEventListener('click', (e) => { const b = e.target.closest('[data-tab]'); if (b) tab(b.dataset.tab); });
  $('#play').addEventListener('click', toggle);
  $('#back').addEventListener('click', () => { seek(0); $('#tl').scrollLeft = 0; });
  $('#fb').addEventListener('click', () => seek(S.t - 1 / 30));
  $('#ff').addEventListener('click', () => seek(S.t + 1 / 30));
  $('#undo').addEventListener('click', undo); $('#redo').addEventListener('click', redo);
  $('#split').addEventListener('click', split); $('#dup').addEventListener('click', dup); $('#del').addEventListener('click', del);
  $('#zin').addEventListener('click', () => zoom(1.4)); $('#zout').addEventListener('click', () => zoom(1 / 1.4));
  $('#aspect').addEventListener('change', (e) => { const [w, h] = SIZES[e.target.value]; cv.width = w; cv.height = h; S.dirty = true; });
  $('#lazyTop').addEventListener('click', () => { tab('lazy'); $('#left').scrollIntoView({ block: 'nearest' }); });
  addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && popOpen()) { closePop(); return; }
    if (S.exporting || e.target.closest('input,textarea,select')) return;
    const k = e.key.toLowerCase(), mod = e.ctrlKey || e.metaKey;
    if (k === ' ') { if (e.target.closest('button')) return; e.preventDefault(); toggle(); }
    else if (mod && k === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
    else if (mod && k === 'y') { e.preventDefault(); redo(); }
    else if (mod && k === 'd') { e.preventDefault(); dup(); }
    else if (k === 's' && !mod) split();
    else if (k === 'k' && !mod) keyLast();
    else if (k === 'delete' || k === 'backspace') { e.preventDefault(); del(); }
    else if (k === 'arrowleft') { e.preventDefault(); seek(S.t - (e.shiftKey ? 1 : 1 / 30)); }
    else if (k === 'arrowright') { e.preventDefault(); seek(S.t + (e.shiftKey ? 1 : 1 / 30)); }
  });
  addEventListener('dragover', (e) => { e.preventDefault(); document.body.classList.add('drop'); });
  addEventListener('dragleave', (e) => { if (!e.relatedTarget) document.body.classList.remove('drop'); });
  addEventListener('drop', (e) => { e.preventDefault(); document.body.classList.remove('drop'); if (e.dataTransfer.files.length) importFiles([...e.dataTransfer.files]); });
  addEventListener('resize', renderTL);
}
