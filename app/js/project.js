/* =====================================================================
   PROJECT FORMAT (no page code, fully tested)
   Saved projects carry a version number. When the format changes, migrate()
   upgrades older saves so they still open.
   v1: clips, texts, music
   v2: + overlays, keyframes (kf), clip pan (px, py), text opacity (op), caption words
   v3: + markers, the Clipper's clip bin, media paths and preview copies (proxies),
       project files (.lazyedit) you can save and open
   ===================================================================== */
export const PROJECT_VERSION = 3;

export function migrate(p) {
  p = { ...(p || {}) };
  const v = Number(p.v) || 1;
  p.clips = (p.clips || []).map((c) => ({ px: 0, py: 0, kf: {}, shake: 0, zoom: 1, voice: 'off', ...c }));
  p.texts = (p.texts || []).map((x) => ({ op: 1, kf: {}, ...x }));
  p.music = (p.music || []).map((m) => ({ kf: {}, ...m }));
  p.overlays = (p.overlays || []).map((o) => ({ kf: {}, opacity: 1, blend: 'normal', mask: 'rounded', voice: 'off', ...o }));
  p.markers = p.markers || [];
  p.bin = p.bin || [];
  if (v > PROJECT_VERSION) p.newer = true; // saved by a newer version of the app: open what we can
  p.v = PROJECT_VERSION;
  return p;
}

const strip = (k, v) => (k[0] === '_' ? undefined : v);

/** Everything needed to reopen a project, as plain JSON. Media is listed by name and path, never copied. */
export function serializeProject(S, { aspect, name } = {}) {
  return JSON.parse(JSON.stringify({
    app: 'im-lazy-edit', v: PROJECT_VERSION, name: name || 'Untitled', aspect,
    media: S.media.map((m) => ({ id: m.id, name: m.name, kind: m.kind, path: m.path || null, proxy: m.proxy || null, dur: Number.isFinite(m.dur) ? m.dur : null, w: m.w || null, h: m.h || null, card: m.card || null, sample: !!m.sample, sidx: m.sidx ?? null })),
    clips: S.clips, overlays: S.overlays, texts: S.texts, music: S.music, markers: S.markers || [], bin: S.bin || [],
    beat: S.beat || null, muteV: !!S.muteV, muteO: !!S.muteO, muteM: !!S.muteM,
  }, strip));
}

/** Is this text a project file we can open? Returns the parsed project or throws a readable error. */
export function parseProjectFile(text) {
  let p;
  try { p = JSON.parse(text); } catch { throw new Error("This file isn't a project file (it isn't valid JSON)."); }
  if (!p || p.app !== 'im-lazy-edit' || !Array.isArray(p.media)) throw new Error("This file isn't an im lazy edit for me project.");
  return migrate(p);
}

/** Highest id number used in a project, so new ids never clash. */
export function maxId(p) {
  let n = 0;
  JSON.stringify(p, (k, v) => { if (k === 'id' && typeof v === 'string' && /^i\d+$/.test(v)) n = Math.max(n, +v.slice(1)); return v; });
  return n + 1;
}
