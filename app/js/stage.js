/* =====================================================================
   PREVIEW INTERACTION: tap to select; drag text or an overlay to move it;
   drag an overlay's corner handle to resize it. If the position or size
   has keyframes, dragging sets a key at the playhead.
   ===================================================================== */
import { S, snap, pushBefore } from './state.js';
import { clipAt, layout } from './timeline.js';
import { setProp, val } from './keyframes.js';
import { clamp } from './util.js';
import { drag } from './widgets.js';
import { cv, hitText, hitOverlay } from './render.js';
import { renderSide, updKeyUI } from './inspector.js';
import { renderTL } from './timeline-ui.js';
import { saveSoon } from './storage.js';

const toCanvas = (ev) => { const r = cv.getBoundingClientRect(); return [((ev.clientX - r.left) * cv.width) / r.width, ((ev.clientY - r.top) * cv.height) / r.height]; };

function onDown(e) {
  if (S.exporting) return;
  const [px, py] = toCanvas(e);
  const txt = hitText(px, py), ov = txt ? null : hitOverlay(px, py);
  const item = txt || (ov && ov.o), type = txt ? 'text' : 'overlay';
  if (!item) { layout(); const c = clipAt(S.t); S.sel = c ? { type: 'clip', id: c.id } : null; S.dirty = true; renderSide(); renderTL(); return; }
  e.preventDefault(); S.sel = { type, id: item.id };
  const local = Math.max(0, S.t - item.start), before = snap(); let moved = false;
  const x0 = val(item, 'x', local), y0 = val(item, 'y', local), s0 = type === 'overlay' ? val(item, 'scale', local) : 0;
  const [sx, sy] = [px, py], b = item._box || {};
  drag((ev) => {
    const [qx, qy] = toCanvas(ev);
    if (!moved) { if (Math.hypot(qx - sx, qy - sy) < 3) return; pushBefore(before); moved = true; }
    if (ov && ov.part === 'handle') { // resize from the centre: size follows the distance to the pointer
      const d0 = Math.hypot(sx - b.cx, sy - b.cy) || 1, d1 = Math.hypot(qx - b.cx, qy - b.cy);
      setProp(item, 'scale', clamp(s0 * (d1 / d0), 0.05, 1.5), local);
    } else {
      setProp(item, 'x', clamp(x0 + (qx - sx) / cv.width, 0, 1), local);
      setProp(item, 'y', clamp(y0 + (qy - sy) / cv.height, 0, 1), local);
    }
    S.dirty = true; updKeyUI();
  }, () => { if (moved) { renderTL(); saveSoon(); } });
  S.dirty = true; renderSide(); renderTL();
}
/** The cursor shows what a drag will do. */
function onHover(e) {
  if (e.buttons) return;
  const [px, py] = toCanvas(e), ov = hitText(px, py) ? null : hitOverlay(px, py);
  cv.style.cursor = ov && ov.part === 'handle' ? 'nwse-resize' : ov || hitText(px, py) ? 'move' : 'pointer';
}
export function initStage() { cv.addEventListener('pointerdown', onDown); cv.addEventListener('pointermove', onHover); }
