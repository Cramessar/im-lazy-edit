/* =====================================================================
   SAVING
   - Autosave (IndexedDB) after every change. In the browser files are kept
     as Blobs so a restored project still has its videos. In the desktop app
     only the file's path is kept (never a copy of a 10 GB stream).
   - Project files (.lazyedit, plain JSON): Save / Save as / Open, Ctrl+S / Ctrl+O.
     Media is referenced by path; anything missing opens as a "missing file"
     placeholder you can relink, so the edit is never lost.
   ===================================================================== */
import { S, H, getNid, bumpNid } from './state.js';
import { SIZES } from './constants.js';
import { $, cleanErr } from './util.js';
import { DESK } from './env.js';
import { migrate, PROJECT_VERSION, serializeProject, parseProjectFile, maxId } from './project.js';
import { cv } from './render.js';
import { ensureAudio, loadMedia, loadFromPath, sampleMedia, cardMedia, offlineMedia, renderMedia, pruneOverlayEls } from './media.js';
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

/** Save one imported file's record (and its caption words, once transcribed). */
export function saveMedia(m) {
  if (!db || !ready || m.sample || m.offline) return;
  const file = DESK && m.path ? null : m.file || null; // desktop: the path is enough
  kv('readwrite', (st) => st.put({ id: m.id, name: m.name, kind: m.kind, file, path: m.path || null, proxy: m.proxy || null, playable: m.playable || null, card: m.card || null, words: m.words || null, wordsKey: m.wordsKey || null }, 'm:' + m.id))
    .catch(() => { $('#saved').textContent = "Couldn't save (storage full?)"; });
}
function saveAll() { for (const m of S.media) saveMedia(m); saveSoon(); }
/** Save the project a moment after the last change. */
export function saveSoon() {
  S.unsaved = true; updTitle();
  if (!db || !ready) return;
  clearTimeout(stT);
  stT = setTimeout(() => {
    const p = { v: PROJECT_VERSION, nid: getNid(), aspect: $('#aspect').value, muteV: !!S.muteV, muteO: !!S.muteO, muteM: !!S.muteM,
      media: S.media.map((m) => m.id), samples: S.media.filter((m) => m.sample).map((m) => [m.id, m.sidx]),
      offline: S.media.filter((m) => m.offline).map((m) => ({ id: m.id, name: m.name, kind: m.kind, path: m.path, dur: m.dur, w: m.w, h: m.h })),
      clips: S.clips, overlays: S.overlays, texts: S.texts, music: S.music, beat: S.beat || null, markers: S.markers, bin: S.bin,
      projPath: S.projPath, projName: S.projName };
    kv('readwrite', (st) => st.put(JSON.parse(JSON.stringify(p, (k, v) => (k[0] === '_' ? undefined : v))), 'proj'))
      .then(() => { $('#saved').textContent = DESK ? 'Autosaved' : 'Saved in this browser'; })
      .catch(() => { $('#saved').textContent = "Couldn't save"; });
  }, 700);
}

/* ---------- Loading a project (autosave or file) ---------- */
/** Make a media item from a saved record. Never throws: a file that can't be read becomes a placeholder. */
async function mediaFrom(r) {
  if (r.sample) return sampleMedia(r.sidx || 0, r.id);
  if (r.card) return cardMedia(r.card, r.id, r.name);
  if (DESK && r.path) {
    const m = { id: r.id, name: r.name, kind: r.kind, path: r.path, proxy: r.proxy || null, playable: r.playable || null, words: r.words || null, wordsKey: r.wordsKey || null, dur: 0, el: null, thumb: '' };
    try {
      const [has, hasProxy, hasPlayable] = await DESK.media.exists([m.path, m.proxy, m.playable]);
      if (!hasProxy) m.proxy = null;
      if (!hasPlayable) m.playable = null;
      if (!has) return offlineMedia(r);
      await loadFromPath(m); return m;
    } catch { return offlineMedia(r); }
  }
  if (r.file) {
    const m = { id: r.id, name: r.name, kind: r.kind, file: r.file, path: r.path || null, words: r.words || null, wordsKey: r.wordsKey || null, url: URL.createObjectURL(r.file), dur: 0, el: null, thumb: '' };
    m.origUrl = m.url;
    try { await loadMedia(m); return m; } catch { return offlineMedia(r); }
  }
  return offlineMedia(r);
}

async function applyProject(p, records, note) {
  ensureAudio(); toast('Loading your project…');
  if (p.aspect && SIZES[p.aspect]) { $('#aspect').value = p.aspect; [cv.width, cv.height] = SIZES[p.aspect]; }
  const media = [];
  for (const r of records) { if (r) media.push(await mediaFrom(r)); }
  for (const m of S.media) if (m.el && m.el.pause) m.el.pause();
  const ids = new Set(media.map((m) => m.id));
  S.media = media; S.clips = p.clips.filter((c) => ids.has(c.mid)); S.overlays = p.overlays.filter((o) => ids.has(o.mid));
  S.texts = p.texts; S.music = p.music.filter((a) => ids.has(a.mid)); S.markers = p.markers || []; S.bin = (p.bin || []).filter((b) => ids.has(b.mid));
  S.muteV = !!p.muteV; S.muteO = !!p.muteO; S.muteM = !!p.muteM; S.beat = p.beat || null;
  bumpNid(Math.max(Number(p.nid) || 0, maxId(p)));
  S.sel = null; S.multi = []; S.range = null; S.t = 0; H.u = []; H.r = [];
  pruneOverlayEls(); updMute(); renderMedia(); refresh();
  const missing = media.filter((m) => m.offline).length;
  toast(missing ? `${note} ${missing} file${missing > 1 ? 's are' : ' is'} missing: find ${missing > 1 ? 'them' : 'it'} in Media.` : p.newer ? `${note} It came from a newer version, so some settings may be missing.` : note);
  document.dispatchEvent(new CustomEvent('lazy:project'));
}

async function restoreProj(raw) {
  const p = migrate(raw);
  const recs = [];
  for (const id of p.media || []) {
    const sm = (p.samples || []).find((s) => s[0] === id);
    if (sm) { recs.push({ id, sample: true, sidx: sm[1] }); continue; }
    const off = (raw.offline || []).find((o) => o.id === id);
    let r = null; try { r = await getK('m:' + id); } catch { /* missing */ }
    recs.push(r || off || null);
  }
  S.projPath = raw.projPath || null; S.projName = raw.projName || 'Untitled';
  await applyProject(p, recs, 'Welcome back. Project restored.');
  S.unsaved = false; updTitle();
}
export function restorePending() { const p = pending; pending = null; renderNext(); restoreProj(p).finally(() => { ready = true; saveAll(); }); }
export function startFresh() { pending = null; kv('readwrite', (st) => st.clear()).catch(() => {}).finally(() => { ready = true; saveAll(); }); renderNext(); }

/* ---------- Project files ---------- */
function updTitle() {
  const el = $('#projname'); if (el) el.textContent = (S.unsaved && S.projPath ? '• ' : '') + S.projName;
  document.title = `${S.projName} · im lazy edit for me`;
}
export async function saveProject(saveAs) {
  const name = S.projName && S.projName !== 'Untitled' ? S.projName : 'My edit';
  const text = JSON.stringify(serializeProject(S, { aspect: $('#aspect').value, name }), null, 1);
  try {
    if (DESK) {
      const r = await DESK.project.save({ path: saveAs ? null : S.projPath, saveAs: saveAs || !S.projPath, name, text });
      if (!r) return; // cancelled
      S.projPath = r; S.projName = r.split(/[\\/]/).pop().replace(/\.lazyedit$/i, '') || name;
    } else {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' })); a.download = name.replace(/[^\p{L}\p{N} ._-]+/gu, ' ').trim() + '.lazyedit.json'; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      S.projName = name;
    }
    saveSoon(); S.unsaved = false; updTitle();
    toast(DESK ? 'Project saved' : 'Project file downloaded. Your videos stay where they are: open the project here and re-import them to reconnect.');
  } catch (e) { toast("Couldn't save the project: " + cleanErr(e)); }
}
async function openText(text, path) {
  let p; try { p = parseProjectFile(text); } catch (e) { toast(e.message); return; }
  if ((S.clips.length || S.texts.length) && S.unsaved && !confirm('Open this project? Unsaved changes to the current one will be lost (Undo won\'t bring them back).')) return;
  S.projPath = path || null; S.projName = (path && path.split(/[\\/]/).pop().replace(/\.lazyedit$/i, '')) || p.name || 'Untitled';
  await applyProject(p, p.media, `Opened ${S.projName}.`);
  ready = true; saveAll(); S.unsaved = false; updTitle();
}
export async function openProject() {
  if (DESK) {
    try { const r = await DESK.project.open(); if (r) await openText(r.text, r.path); } catch (e) { toast("Couldn't open the project: " + cleanErr(e)); }
  } else $('#projfile').click();
}

export async function initStore() {
  $('#projfile').addEventListener('change', async (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) openText(await f.text(), null); });
  try {
    db = await idb();
    const p = await getK('proj');
    if (p && ((p.clips && p.clips.length) || (p.texts && p.texts.length))) { pending = p; renderNext(); return; }
  } catch { db = null; }
  ready = true; saveAll();
}
