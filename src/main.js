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

// ---------- Where is ffmpeg? ------------------------------------------------
// 1. FFMPEG_PATH env var, if you want to use your own build
// 2. the copy bundled by the ffmpeg-static package
// 3. plain "ffmpeg" from your PATH
function ffmpegPath() {
  if (process.env.FFMPEG_PATH) return process.env.FFMPEG_PATH;
  try {
    // Inside a packaged app the binary is unpacked next to app.asar
    return require('ffmpeg-static').replace('app.asar', 'app.asar.unpacked');
  } catch {
    return 'ffmpeg';
  }
}
const FF = ffmpegPath();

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

// Encoder settings for each quality level. Lower numbers = better quality, bigger file.
function encoderArgs(enc, quality) {
  const n = { high: 18, balanced: 23, small: 28 }[quality] ?? 23;
  switch (enc) {
    case 'h264_nvenc':
      return ['-c:v', 'h264_nvenc', '-preset', 'p5', '-rc', 'vbr', '-cq', String(n + 1), '-b:v', '0', '-pix_fmt', 'yuv420p'];
    case 'h264_amf':
      return ['-c:v', 'h264_amf', '-quality', 'quality', '-rc', 'cqp', '-qp_i', String(n), '-qp_p', String(n + 2), '-pix_fmt', 'yuv420p'];
    case 'h264_qsv':
      return ['-c:v', 'h264_qsv', '-global_quality', String(n + 2), '-pix_fmt', 'nv12'];
    case 'h264_videotoolbox':
      return ['-c:v', 'h264_videotoolbox', '-b:v', { high: '16M', balanced: '8M', small: '4M' }[quality] || '8M', '-pix_fmt', 'yuv420p'];
    default:
      return ['-c:v', 'libx264', '-preset', 'medium', '-crf', String(n), '-pix_fmt', 'yuv420p'];
  }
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

// atempo only accepts 0.5–2.0, so bigger speed changes are chained.
function atempo(speed) {
  const out = [];
  let s = speed;
  while (s > 2) { out.push('atempo=2'); s /= 2; }
  while (s < 0.5) { out.push('atempo=0.5'); s /= 0.5; }
  if (Math.abs(s - 1) > 1e-3) out.push('atempo=' + s.toFixed(4));
  return out;
}

// Turns the editor's audio plan into ffmpeg inputs and a filter graph.
async function buildAudio(segs, duration) {
  const inputs = [];
  const chains = [];
  for (const seg of segs) {
    if (!seg.path || !fs.existsSync(seg.path) || !(await hasAudio(seg.path))) continue;
    const idx = inputs.length / 2 + 1; // input 0 is the video pipe; each input adds two args
    inputs.push('-i', seg.path);
    const segDur = (seg.out - seg.in) / seg.speed;
    const f = [
      `atrim=start=${seg.in.toFixed(4)}:end=${seg.out.toFixed(4)}`,
      'asetpts=PTS-STARTPTS',
      ...atempo(seg.speed),
      'aformat=sample_rates=48000:channel_layouts=stereo',
      `volume=${seg.vol.toFixed(3)}`,
    ];
    if (seg.fade) {
      const fd = Math.min(1.5, segDur / 2).toFixed(3);
      f.push(`afade=t=in:st=0:d=${fd}`, `afade=t=out:st=${(segDur - fd).toFixed(3)}:d=${fd}`);
    }
    f.push(`adelay=delays=${Math.round(seg.at * 1000)}:all=1`);
    chains.push(`[${idx}:a]${f.join(',')}[a${chains.length}]`);
  }
  if (!chains.length) return null;
  const labels = chains.map((_, i) => `[a${i}]`).join('');
  const mix = chains.length > 1
    ? `${labels}amix=inputs=${chains.length}:normalize=0:dropout_transition=0,`
    : `${labels}`;
  const graph = `${chains.join(';')};${mix}apad,atrim=end=${duration.toFixed(4)}[aout]`;
  return { inputs, graph };
}

// ---------- Export jobs -----------------------------------------------------
const jobs = new Map();
let nextJob = 1;

async function startJob(o) {
  const audio = await buildAudio(o.audio || [], o.duration);
  const args = [
    '-y', '-hide_banner', '-loglevel', 'error',
    // input 0: raw frames from the editor
    '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${o.width}x${o.height}`, '-r', String(o.fps), '-i', '-',
    ...(audio ? audio.inputs : []),
    ...(audio ? ['-filter_complex', audio.graph, '-map', '0:v', '-map', '[aout]', '-c:a', 'aac', '-b:a', '192k'] : ['-map', '0:v']),
    ...encoderArgs(o.encoder, o.quality),
    '-r', String(o.fps), '-t', o.duration.toFixed(4),
    '-movflags', '+faststart',
    o.out,
  ];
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
