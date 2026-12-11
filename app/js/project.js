/* =====================================================================
   PROJECT FORMAT (no page code, fully tested)
   Saved projects carry a version number. When the format changes, migrate()
   upgrades older saves so they still open.
   v1: clips, texts, music
   v2: + overlays, keyframes (kf), clip pan (px, py), text opacity (op), caption words
   ===================================================================== */
export const PROJECT_VERSION = 2;

export function migrate(p) {
  p = { ...(p || {}) };
  const v = Number(p.v) || 1;
  p.clips = (p.clips || []).map((c) => ({ px: 0, py: 0, kf: {}, shake: 0, zoom: 1, ...c }));
  p.texts = (p.texts || []).map((x) => ({ op: 1, kf: {}, ...x }));
  p.music = p.music || [];
  p.overlays = (p.overlays || []).map((o) => ({ kf: {}, opacity: 1, blend: 'normal', mask: 'rounded', ...o }));
  if (v > PROJECT_VERSION) p.newer = true; // saved by a newer version of the app: open what we can
  p.v = PROJECT_VERSION;
  return p;
}
