// ============================================================================
// im lazy edit for me: desktop app, main process
//
// The editor itself (app/index.html) is the same page as the web version.
// This file adds what a web page can't do:
//   - opens it in a native window
//   - shows native "Save as" dialogs
//   - runs ffmpeg so exports are encoded on your GPU (or CPU)
//
// Export pipeline:
//   editor draws frame N on a canvas -> raw RGBA pixels over IPC -> ffmpeg stdin
//   ffmpeg also reads your original video/music files and mixes the sound,
//   then writes one MP4.
// ============================================================================
const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const { spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
require('./ai'); // AI providers: API keys, Ollama, OpenAI-compatible servers
require('./captions'); // auto-captions with Whisper, on this PC
require('./media'); // waveforms, silences, scenes, preview copies, Clipper export, project files
const { encoderArgs, buildAudio, exportArgs } = require('./export-args');

const { FF } = require('./ffmpeg-path'); // which ffmpeg to run (bundled, or FFMPEG_PATH)

// ---------- Window ----------------------------------------------------------
let win = null;
function createWindow() {
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 960,
    minHeight: 640,
    backgroundColor: '#121115',
    title: 'im lazy edit for me',
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, // page can't touch Node directly
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.loadFile(path.join(__dirname, '..', 'app', 'index.html'));

  // Links open in the normal browser, never inside the app
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
}

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});
app.on('window-all-closed', () => {
  for (const job of jobs.values()) job.proc.kill('SIGKILL');
  if (process.platform !== 'darwin') app.quit();
});

// ---------- Small helpers ---------------------------------------------------
function run(args, timeoutMs = 10000) {
  return new Promise((resolve) => {
    let err = '';
    let p;
    try {
      p = spawn(FF, args, { windowsHide: true });
    } catch {
      return resolve({ code: -1, err: 'ffmpeg not found' });
    }
    const t = setTimeout(() => p.kill('SIGKILL'), timeoutMs);
    p.stderr.on('data', (d) => { err += d; });
    p.on('error', () => { clearTimeout(t); resolve({ code: -1, err: 'ffmpeg not found' }); });
    p.on('close', (code) => { clearTimeout(t); resolve({ code, err }); });
  });
}

// ---------- Which encoders actually work on this PC? -------------------------
// ffmpeg can list an encoder that still fails (old driver, no such GPU),
// so each one is tested by encoding three tiny frames.
const CANDIDATES = [
  { id: 'h264_nvenc', label: 'NVIDIA GPU (NVENC)', pix: 'yuv420p' },
  { id: 'h264_amf', label: 'AMD GPU (AMF)', pix: 'yuv420p' },
  { id: 'h264_qsv', label: 'Intel GPU (Quick Sync)', pix: 'nv12' },
  { id: 'h264_videotoolbox', label: 'Apple GPU (VideoToolbox)', pix: 'yuv420p' },
];
let encoderCache = null;
async function probeEncoders() {
  if (encoderCache) return encoderCache;
  const found = [];
  for (const c of CANDIDATES) {
    if (c.id === 'h264_videotoolbox' && process.platform !== 'darwin') continue;
    if (c.id !== 'h264_videotoolbox' && process.platform === 'darwin') continue;
    const r = await run(['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=black:s=256x256:d=0.2',
      '-frames:v', '3', '-pix_fmt', c.pix, '-c:v', c.id, '-f', 'null', '-'], 15000);
    if (r.code === 0) found.push({ id: c.id, label: c.label, gpu: true });
  }
  found.push({ id: 'libx264', label: 'CPU (x264)', gpu: false });
  encoderCache = found;
  return found;
}

// Does this file have a sound track? (Asking for [n:a] on a file without one makes ffmpeg fail.)
const audioCache = new Map();
async function hasAudio(file) {
  if (audioCache.has(file)) return audioCache.get(file);
  const r = await run(['-hide_banner', '-i', file], 10000);
  const yes = /Stream #.*Audio:/.test(r.err);
  audioCache.set(file, yes);
  return yes;
}

// ---------- Export jobs -----------------------------------------------------
const jobs = new Map();
let nextJob = 1;

async function startJob(o) {
  const audio = await buildAudio(o.audio || [], o.duration, hasAudio, (p) => fs.existsSync(p), { loudness: o.loudness || null });
  const args = exportArgs(o, audio);
  const proc = spawn(FF, args, { windowsHide: true });
  const job = { proc, out: o.out, err: '' };
  job.done = new Promise((resolve) => {
    proc.on('close', (code) => resolve(code));
    proc.on('error', (e) => { job.err += String(e); resolve(-1); });
  });
  proc.stderr.on('data', (d) => { job.err = (job.err + d).slice(-4000); });
  proc.stdin.on('error', () => {}); // reported through job.done instead
  const id = nextJob++;
  jobs.set(id, job);
  return id;
}

function failText(job) {
  const lines = job.err.trim().split('\n').filter(Boolean);
  return lines.slice(-3).join(' ') || 'ffmpeg stopped unexpectedly.';
}

ipcMain.handle('export:encoders', () => probeEncoders());

ipcMain.handle('export:start', (_e, options) => startJob(options));

// One frame of raw pixels. Waits if ffmpeg is busy, so memory stays flat.
ipcMain.handle('export:frame', async (_e, id, pixels) => {
  const job = jobs.get(id);
  if (!job) throw new Error('Export was stopped.');
  const buf = Buffer.from(pixels.buffer, pixels.byteOffset, pixels.byteLength);
  if (!job.proc.stdin.write(buf)) {
    await Promise.race([
      new Promise((r) => job.proc.stdin.once('drain', r)),
      job.done.then(() => { throw new Error(failText(job)); }),
    ]);
  }
});

ipcMain.handle('export:finish', async (_e, id) => {
  const job = jobs.get(id);
  if (!job) throw new Error('Export was stopped.');
  job.proc.stdin.end();
  const code = await job.done;
  jobs.delete(id);
  if (code !== 0) throw new Error(failText(job));
  return job.out;
});

ipcMain.handle('export:cancel', async (_e, id) => {
  const job = jobs.get(id);
  if (!job) return;
  jobs.delete(id);
  job.proc.kill('SIGKILL');
  await job.done;
  fs.rm(job.out, { force: true }, () => {}); // remove the half-written file
});

// ---------- Native dialogs --------------------------------------------------
ipcMain.handle('dialog:save', async (_e, name) => {
  const r = await dialog.showSaveDialog(win, {
    title: 'Save your video',
    defaultPath: path.join(app.getPath('videos'), name || 'im-lazy-edit.mp4'),
    filters: [{ name: 'MP4 video', extensions: ['mp4'] }],
  });
  return r.canceled ? null : r.filePath;
});

ipcMain.handle('shell:reveal', (_e, file) => {
  if (typeof file === 'string' && fs.existsSync(file)) shell.showItemInFolder(file);
});
