/* =====================================================================
   AUTOSAVE (IndexedDB). Files are kept as Blobs, so a restored project
   still has its videos and songs. Projects carry a version (project.js).
   ===================================================================== */
import { S, H, getNid, bumpNid } from './state.js';
import { SIZES } from './constants.js';
import { $ } from './util.js';
import { DESK } from './env.js';
import { migrate, PROJECT_VERSION } from './project.js';
import { cv } from './render.js';
import { ensureAudio, loadMedia, sampleMedia, cardMedia, renderMedia, pruneOverlayEls } from './media.js';
import { refresh, toast } from './ui.js';
import { renderNext } from './guide.js';
import { updMute } from './timeline-ui.js';

let db = null, ready = false, pending = null, stT = 0;
export const hasPending = () => !!pending;

function idb() {
  return new Promise((res, rej) => {
    try { const r = indexedDB.open('im-lazy-edit', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); } catch (e) { rej(e); }
  });
}
function kv(mode, fn) {
  if (!db) return Promise.reject(new Error('no storage'));
  return new Promise((res, rej) => {
    try { const tx = db.transaction('kv', mode), rq = fn(tx.objectStore('kv')); tx.oncomplete = () => res(rq && rq.result); tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error); } catch (e) { rej(e); }
  });
}
const getK = (k) => kv('readonly', (st) => st.get(k));

/** Save one imported file (and its caption words, once transcribed). */
export function saveMedia(m) {
  if (!db || !ready || m.sample) return;
  kv('readwrite', (st) => st.put({ id: m.id, name: m.name, kind: m.kind, file: m.file || null, path: m.path || null, card: m.card || null, words: m.words || null }, 'm:' + m.id))
    .catch(() => { $('#saved').textContent = "Couldn't save (storage full?)"; });
}
function saveAll() { for (const m of S.media) saveMedia(m); saveSoon(); }
/** Save the project a moment after the last change. */
export function saveSoon() {
  if (!db || !ready) return;
  clearTimeout(stT);
  stT = setTimeout(() => {
    const p = { v: PROJECT_VERSION, nid: getNid(), aspect: $('#aspect').value, muteV: !!S.muteV, muteO: !!S.muteO, muteM: !!S.muteM,
      media: S.media.map((m) => m.id), samples: S.media.filter((m) => m.sample).map((m) => [m.id, m.sidx]),
      clips: S.clips, overlays: S.overlays, texts: S.texts, music: S.music, beat: S.beat || null };
    kv('readwrite', (st) => st.put(JSON.parse(JSON.stringify(p, (k, v) => (k[0] === '_' ? undefined : v))), 'proj'))
      .then(() => { $('#saved').textContent = DESK ? 'Autosaved' : 'Saved in this browser'; })
      .catch(() => { $('#saved').textContent = "Couldn't save"; });
  }, 700);
}

async function restoreProj(raw) {
  ensureAudio(); toast('Loading your project…');
  const p = migrate(raw);
  if (p.aspect && SIZES[p.aspect]) { $('#aspect').value = p.aspect; [cv.width, cv.height] = SIZES[p.aspect]; }
  const media = [];
  for (const id of p.media || []) {
    const sm = (p.samples || []).find((s) => s[0] === id);
    if (sm) { media.push(sampleMedia(sm[1], id)); continue; }
    let r = null; try { r = await getK('m:' + id); } catch { /* missing */ }
    if (!r) continue;
    if (r.card) media.push(cardMedia(r.card, id, r.name));
    else if (r.file) {
      const m = { id, name: r.name, kind: r.kind, url: URL.createObjectURL(r.file), file: r.file, path: r.path || null, words: r.words || null, dur: 0, el: null, thumb: '' };
      try { await loadMedia(m); media.push(m); } catch { /* file no longer readable */ }
    }
  }
  for (const m of S.media) if (m.el && m.el.pause) m.el.pause();
  const ids = new Set(media.map((m) => m.id));
  S.media = media; S.clips = p.clips.filter((c) => ids.has(c.mid)); S.overlays = p.overlays.filter((o) => ids.has(o.mid));
  S.texts = p.texts; S.music = p.music.filter((a) => ids.has(a.mid));
  S.muteV = !!p.muteV; S.muteO = !!p.muteO; S.muteM = !!p.muteM; S.beat = p.beat || null; bumpNid(p.nid);
  S.sel = null; S.t = 0; H.u = []; H.r = [];
  pruneOverlayEls(); updMute(); renderMedia(); refresh();
  toast(p.newer ? 'Restored. This project came from a newer version, so some settings may be missing.' : 'Welcome back. Project restored.');
}
export function restorePending() { const p = pending; pending = null; renderNext(); restoreProj(p).finally(() => { ready = true; saveAll(); }); }
export function startFresh() { pending = null; kv('readwrite', (st) => st.clear()).catch(() => {}).finally(() => { ready = true; saveAll(); }); renderNext(); }

export async function initStore() {
  try {
    db = await idb();
    const p = await getK('proj');
    if (p && ((p.clips && p.clips.length) || (p.texts && p.texts.length))) { pending = p; renderNext(); return; }
  } catch { db = null; }
  ready = true; saveAll();
}
