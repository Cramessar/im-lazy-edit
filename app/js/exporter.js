/* =====================================================================
   EXPORT
   Browser: record the canvas + mixed audio while it plays (real time).
   Desktop: step through frame by frame, send pixels to ffmpeg, which
   encodes on your GPU (NVENC / AMF / Quick Sync / VideoToolbox) or CPU
   and mixes the sound from your original files. No frames are dropped.
   ===================================================================== */
import { S } from './state.js';
import { SIZES } from './constants.js';
import { duration } from './timeline.js';
import { $, esc, fmt, cleanErr } from './util.js';
import { DESK } from './env.js';
import { cv, ctx, draw } from './render.js';
import { ensureAudio, audioStream, useOriginals } from './media.js';
import { pause, play, seek, prepareFrame } from './playback.js';
import { toast } from './ui.js';
import { renderNext } from './guide.js';
import { audioPlan } from './export-plan.js';

export function exportAny() { if (DESK) openDesktopExport(); else startBrowserExport(); }

/* ---------- Browser: real-time recording ---------- */
let rec = null, chunks = [], ext = 'webm', mime = '', outBlob = null, cancelled = false, dl = null, offCancel = false, encList = null, lastOut = '';
async function startBrowserExport() {
  if (duration() <= 0) return toast('Nothing to export yet');
  if (!window.MediaRecorder || !cv.captureStream) return toast("This browser can't record video. Try Chrome or Edge.");
  ensureAudio(); pause();
  const types = ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
  mime = types.find((t) => MediaRecorder.isTypeSupported(t)) || ''; ext = mime.includes('mp4') ? 'mp4' : 'webm';
  const as = audioStream();
  const stream = new MediaStream([...cv.captureStream(30).getVideoTracks(), ...(as ? as.getAudioTracks() : [])]);
  chunks = []; cancelled = false;
  rec = new MediaRecorder(stream, mime ? { mimeType: mime, videoBitsPerSecond: 8e6 } : {});
  rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  rec.onstop = onRecStop;
  S.exporting = true; S.sel = null; renderNext();
  $('#mh').textContent = 'Exporting…'; $('#mbar').style.width = '0'; $('#mbar').parentElement.hidden = false; $('#dset').hidden = true; $('#dshow').hidden = true; $('#mout').hidden = true; $('#msave').hidden = true; $('#mclose').textContent = 'Cancel';
  $('#mtxt').textContent = 'Export records in real time, so a 30-second video takes about 30 seconds. Keep this tab open and in front.';
  $('#modal').hidden = false;
  seek(0); S.dirty = true;
  await new Promise((r) => setTimeout(r, 400)); // give the first frame time to load
  if (cancelled) return;
  rec.start(250); play();
}
export function finishBrowserExport() { if (rec && rec.state !== 'inactive') rec.stop(); }
function onRecStop() {
  S.exporting = false; S.dirty = true; renderNext();
  if (cancelled) return;
  outBlob = new Blob(chunks, { type: mime || 'video/webm' });
  const v = $('#mout'); v.src = URL.createObjectURL(outBlob); v.hidden = false;
  $('#mh').textContent = 'Your video is ready'; $('#mbar').style.width = '100%';
  $('#mtxt').textContent = `${(outBlob.size / 1048576).toFixed(1)} MB ${ext.toUpperCase()}.` + (dl ? '' : ' Saving files only works when this page is open in claude.ai in a browser.');
  $('#msave').hidden = !dl; $('#mclose').textContent = 'Close';
}

/* ---------- Desktop: frame by frame through ffmpeg ---------- */
function outSize(hd) { const [w, h] = SIZES[$('#aspect').value]; return hd ? [Math.round((w * 1.5) / 2) * 2, Math.round((h * 1.5) / 2) * 2] : [w, h]; }
async function openDesktopExport() {
  if (duration() <= 0) return toast('Nothing to export yet');
  pause();
  $('#mh').textContent = 'Export video'; $('#mbar').parentElement.hidden = true; $('#mout').hidden = true; $('#msave').hidden = true; $('#dshow').hidden = true;
  $('#mtxt').textContent = 'Length ' + fmt(duration()) + '. GPU options appear when your graphics card and driver support them.';
  $('#mclose').textContent = 'Close'; $('#dset').hidden = false; $('#modal').hidden = false;
  const [a, b] = outSize(false), [c, d] = outSize(true);
  $('#dres').innerHTML = `<option value="std">${a} × ${b}</option><option value="hd">${c} × ${d} (HD)</option>`;
  if (!encList) {
    $('#denc').innerHTML = '<option>Checking your hardware…</option>'; $('#dgo').disabled = true;
    try { encList = await DESK.encoders(); } catch { encList = [{ id: 'libx264', label: 'CPU (x264)' }]; }
    $('#dgo').disabled = false;
  }
  $('#denc').innerHTML = `<option value="auto">Auto: ${esc(encList[0].label)}</option>` + encList.map((e) => `<option value="${e.id}">${esc(e.label)}</option>`).join('');
}
async function runDesktopExport() {
  const encId = $('#denc').value === 'auto' ? encList[0].id : $('#denc').value, enc = encList.find((e) => e.id === encId) || encList[0];
  const q = $('#dq').value, fps = +$('#dfps').value, hd = $('#dres').value === 'hd';
  const out = await DESK.chooseSave('im-lazy-edit.mp4'); if (!out) return;
  const [W, H] = outSize(hd), prev = [cv.width, cv.height], d = duration(), N = Math.max(1, Math.round(d * fps));
  const { segs, missing } = audioPlan(d);
  $('#dset').hidden = true; $('#mbar').parentElement.hidden = false; $('#mbar').style.width = '0'; $('#mh').textContent = 'Exporting…'; $('#mclose').textContent = 'Cancel';
  for (const m of S.media) if (m.el && m.el.pause) m.el.pause();
  S.offline = true; S.exporting = true; S.sel = null; offCancel = false; cv.width = W; cv.height = H;
  let job = null;
  try {
    if (S.media.some((m) => m.proxy)) { $('#mtxt').textContent = 'Switching to your original files…'; await useOriginals(true); }
    const loud = $('#dloud').value;
    job = await DESK.start({ out, width: W, height: H, fps, encoder: enc.id, quality: q, duration: d, audio: segs, loudness: loud === 'off' ? null : loud });
    const t0 = performance.now();
    for (let f = 0; f < N; f++) {
      if (offCancel) throw new Error('cancelled');
      S.t = f / fps; await prepareFrame(S.t); draw();
      await DESK.frame(job, ctx.getImageData(0, 0, W, H).data);
      if (f % 6 === 0 || f === N - 1) {
        const sec = (performance.now() - t0) / 1000, rate = f ? f / fps / sec : 0, left = rate ? (d - f / fps) / rate : 0;
        $('#mbar').style.width = ((f + 1) / N) * 100 + '%';
        $('#mtxt').textContent = `Frame ${f + 1} of ${N} on ${enc.label}` + (rate ? ` · ${rate.toFixed(1)}x real time · about ${Math.ceil(left)}s left` : '');
      }
    }
    $('#mtxt').textContent = 'Finishing up and mixing the sound…';
    await DESK.finish(job); job = null; lastOut = out;
    const sec = (performance.now() - t0) / 1000;
    $('#mh').textContent = 'Your video is ready'; $('#mbar').style.width = '100%';
    $('#mtxt').textContent = `Saved to ${out}. Rendered on ${enc.label} at ${(d / sec).toFixed(1)}x real time.` + (missing ? ` ${missing} sound clip(s) were left out because their original file couldn't be found; re-import them.` : '');
    $('#dshow').hidden = false; $('#mclose').textContent = 'Close';
  } catch (e) {
    if (job) DESK.cancel(job).catch(() => {});
    const msg = String((e && e.message) || e);
    $('#mh').textContent = msg.includes('cancelled') ? 'Export cancelled' : 'Export failed';
    $('#mtxt').textContent = msg.includes('cancelled') ? 'Nothing was saved.' : cleanErr(e) + (enc.id !== 'libx264' ? ' Try the CPU option instead.' : '');
    $('#mclose').textContent = 'Close';
  } finally { useOriginals(false); S.offline = false; S.exporting = false; cv.width = prev[0]; cv.height = prev[1]; S.t = 0; S.dirty = true; renderNext(); }
}

export function initExport() {
  (async () => { try { if (window.claude && window.claude.use) dl = await window.claude.use('downloads'); } catch { dl = null; } })();
  $('#exp').addEventListener('click', exportAny);
  $('#msave').addEventListener('click', async () => {
    if (!dl || !outBlob) return;
    try { await dl.save({ filename: 'im-lazy-edit.' + ext, data: outBlob }); toast('Saved'); }
    catch (e) { toast(e && e.code === 'declined' ? 'Save cancelled' : 'Could not save: ' + ((e && (e.message || e.code)) || 'unknown error')); }
  });
  $('#mclose').addEventListener('click', () => {
    if (S.offline) { offCancel = true; return; }
    if (S.exporting) { cancelled = true; pause(); if (rec && rec.state !== 'inactive') rec.stop(); S.exporting = false; renderNext(); }
    $('#modal').hidden = true; S.dirty = true;
  });
  if (DESK) { $('#dgo').addEventListener('click', runDesktopExport); $('#dshow').addEventListener('click', () => { if (lastOut) DESK.reveal(lastOut); }); }
}
