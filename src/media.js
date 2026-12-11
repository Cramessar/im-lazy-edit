// ============================================================================
// Media jobs for the desktop app: anything that reads your files with ffmpeg.
//   media:probe     size, length and codec of a file
//   media:envelope  loudness every 20 ms (waveforms, silences, loud moments)
//   media:pcm       raw sound samples (beat detection for files opened by path)
//   media:scenes    scene changes
//   media:proxy     preview copies: 540p for smooth editing, or a playable full-size copy
//   clips:export    the Clipper's batch export, straight from the source files
//   project:save / project:open, dialog:folder, media:exists
// Long jobs report progress and can be cancelled.
// ============================================================================
const { app, ipcMain, dialog, BrowserWindow } = require('electron');
const { spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { FF } = require('./ffmpeg-path');
const { clipArgs, proxyArgs, sceneArgs, parseScenes, progressTime, pcmArgs, parseProbe } = require('./export-args');

const jobs = new Map(); // job id -> child process
const send = (e, ch, data) => { if (!e.sender.isDestroyed()) e.sender.send(ch, data); };
const win = (e) => BrowserWindow.fromWebContents(e.sender);

/** Run ffmpeg. onTime(seconds done) from -progress; returns {code, stderr}. */
function run(args, { job, onTime, stdout } = {}) {
  return new Promise((resolve, reject) => {
    let p;
    try { p = spawn(FF, args, { windowsHide: true }); } catch { return reject(new Error('ffmpeg could not be started')); }
    if (job) jobs.set(job, p);
    let err = '';
    p.stderr.on('data', (d) => { err = (err + d).slice(-200000); });
    p.stdout.on('data', (d) => { if (stdout) stdout(d); else if (onTime) { const t = progressTime(d); if (t != null) onTime(t); } });
    p.on('error', () => reject(new Error('ffmpeg could not be started')));
    p.on('close', (code, signal) => { if (job) jobs.delete(job); if (signal) return reject(new Error('cancelled')); resolve({ code, stderr: err }); });
  });
}
const lastLine = (s) => String(s).trim().split('\n').filter(Boolean).pop() || 'ffmpeg failed';

async function probe(file) {
  const r = await run(['-hide_banner', '-i', file]); // exits 1 with no output file; the info is in stderr
  return parseProbe(r.stderr);
}

/* ---------- Loudness envelope, streamed so long files never sit in memory ---------- */
const envCache = new Map();
async function envelope(file) {
  const st = fs.statSync(file), key = file + '|' + st.mtimeMs;
  if (envCache.has(key)) return envCache.get(key);
  const SR = 8000, N = 160; // 20 ms
  const out = []; let acc = 0, n = 0, rest = Buffer.alloc(0);
  const r = await run(pcmArgs(file, SR), {
    stdout: (d) => {
      const buf = rest.length ? Buffer.concat([rest, d]) : d, cnt = Math.floor(buf.length / 4);
      for (let i = 0; i < cnt; i++) { const v = buf.readFloatLE(i * 4); acc += v * v; if (++n === N) { out.push(Math.sqrt(acc / N)); acc = 0; n = 0; } }
      rest = buf.subarray(cnt * 4);
    },
  });
  if (r.code !== 0 && !out.length) {
    if (/does not contain any stream|matches no streams/i.test(r.stderr)) return { hop: 0.02, env: new Float32Array(0) };
    throw new Error(lastLine(r.stderr));
  }
  const res = { hop: 0.02, env: Float32Array.from(out) };
  envCache.set(key, res);
  return res;
}
async function pcm(file, sr) {
  const chunks = [];
  const r = await run(pcmArgs(file, sr), { stdout: (d) => chunks.push(d) });
  const buf = Buffer.concat(chunks);
  if (r.code !== 0 && !buf.length) throw new Error(lastLine(r.stderr));
  const out = new Float32Array(Math.floor(buf.length / 4)); Buffer.from(out.buffer).set(buf.subarray(0, out.length * 4));
  return out;
}

/* ---------- Preview copies, kept in the app folder and reused ---------- */
function proxyPath(file, full) {
  const st = fs.statSync(file);
  const h = crypto.createHash('sha1').update(file + '|' + st.size + '|' + st.mtimeMs).digest('hex').slice(0, 16);
  const dir = path.join(app.getPath('userData'), 'preview-copies'); fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, `${h}-${full ? 'full' : '540'}.mp4`);
}

ipcMain.handle('media:probe', (_e, file) => probe(String(file)));
ipcMain.handle('media:exists', (_e, files) => (files || []).map((f) => { try { return !!f && fs.statSync(f).isFile(); } catch { return false; } }));
ipcMain.handle('media:envelope', (_e, file) => envelope(String(file)));
ipcMain.handle('media:pcm', (_e, file, sr) => pcm(String(file), Number(sr) || 22050));
ipcMain.handle('media:cancel', (_e, job) => { const p = jobs.get(job); if (p) p.kill('SIGKILL'); });

ipcMain.handle('media:scenes', async (e, o) => {
  const info = await probe(o.path).catch(() => ({ dur: 0 }));
  const r = await run(sceneArgs(o.path, o.threshold || 0.32), { job: o.job, onTime: (t) => send(e, 'media:progress', { job: o.job, pct: info.dur ? Math.min(99, (t / info.dur) * 100) : null }) });
  if (r.code !== 0) throw new Error(lastLine(r.stderr));
  return parseScenes(r.stderr);
});

ipcMain.handle('media:proxy', async (e, o) => {
  const out = proxyPath(o.path, o.full);
  if (fs.existsSync(out) && fs.statSync(out).size > 1000) return out; // made before
  const info = await probe(o.path).catch(() => ({ dur: 0 }));
  const tmp = out + '.part.mp4';
  const r = await run(proxyArgs(o.path, tmp, { full: o.full, encoder: o.encoder }), { job: o.job, onTime: (t) => send(e, 'media:progress', { job: o.job, pct: info.dur ? Math.min(99, (t / info.dur) * 100) : null }) })
    .catch((err) => { fs.rm(tmp, { force: true }, () => {}); throw err; });
  if (r.code !== 0) { fs.rm(tmp, { force: true }, () => {}); throw new Error(lastLine(r.stderr)); }
  fs.renameSync(tmp, out);
  return out;
});

/* ---------- Clipper batch export ---------- */
const safeName = (s) => String(s || 'clip').replace(/[^\p{L}\p{N} ._-]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'clip';
ipcMain.handle('clips:export', async (e, o) => {
  const done = [];
  for (let i = 0; i < o.items.length; i++) {
    const it = o.items[i];
    let out = path.join(o.folder, `${String(i + 1).padStart(2, '0')} ${safeName(it.name)}.mp4`);
    const dur = it.b - it.a;
    const r = await run(clipArgs({ ...o, ...it, out }), { job: o.job, onTime: (t) => send(e, 'clips:progress', { job: o.job, i, n: o.items.length, pct: Math.min(100, (t / dur) * 100) }) });
    if (r.code !== 0) throw new Error(`Clip ${i + 1} (${it.name}): ${lastLine(r.stderr)}`);
    done.push(out);
    send(e, 'clips:progress', { job: o.job, i, n: o.items.length, pct: 100 });
  }
  return done;
});

/* ---------- Project files and folders ---------- */
ipcMain.handle('dialog:folder', async (e, title) => {
  const r = await dialog.showOpenDialog(win(e), { title: title || 'Choose a folder', defaultPath: app.getPath('videos'), properties: ['openDirectory', 'createDirectory'] });
  return r.canceled ? null : r.filePaths[0];
});
ipcMain.handle('project:save', async (e, o) => {
  let file = o.path;
  if (!file || o.saveAs) {
    const r = await dialog.showSaveDialog(win(e), { title: 'Save project', defaultPath: path.join(app.getPath('documents'), safeName(o.name) + '.lazyedit'), filters: [{ name: 'im lazy edit project', extensions: ['lazyedit'] }] });
    if (r.canceled) return null;
    file = r.filePath;
  }
  fs.writeFileSync(file + '.tmp', o.text); fs.renameSync(file + '.tmp', file); // never leave a half-written project
  return file;
});
ipcMain.handle('project:open', async (e) => {
  const r = await dialog.showOpenDialog(win(e), { title: 'Open project', defaultPath: app.getPath('documents'), filters: [{ name: 'im lazy edit project', extensions: ['lazyedit', 'json'] }], properties: ['openFile'] });
  if (r.canceled) return null;
  return { path: r.filePaths[0], text: fs.readFileSync(r.filePaths[0], 'utf8') };
});

module.exports = { probe, envelope };
