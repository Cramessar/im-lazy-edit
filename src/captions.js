// ============================================================================
// Auto-captions: Whisper speech recognition, running on this PC.
//
// Uses Transformers.js (Node build) with ONNX Runtime. On Windows it tries the
// GPU first through DirectML, then falls back to the CPU. The speech model is
// downloaded from Hugging Face the first time and cached in the app's folder.
//
// The editor page does the planning (splitting audio into pieces, placing words
// on the timeline). This file only does what a page can't:
//   captions:pcm   decode a file's sound to 16 kHz mono samples (ffmpeg)
//   captions:load  load a Whisper model (progress events while downloading)
//   captions:run   transcribe one piece of audio
// ============================================================================
const { app, ipcMain } = require('electron');
const { spawn } = require('node:child_process');
const path = require('node:path');
const { FF } = require('./ffmpeg-path');

let tf = null, pipe = null, pipeKey = '', device = 'cpu';

/** 16 kHz mono float samples of a file's sound track. */
function pcm(file) {
  return new Promise((resolve, reject) => {
    const p = spawn(FF, ['-hide_banner', '-loglevel', 'error', '-i', file, '-vn', '-ac', '1', '-ar', '16000', '-f', 'f32le', '-'], { windowsHide: true });
    const chunks = []; let err = '';
    p.stdout.on('data', (d) => chunks.push(d));
    p.stderr.on('data', (d) => { err += d; });
    p.on('error', () => reject(new Error('ffmpeg could not be started')));
    p.on('close', (code) => {
      const buf = Buffer.concat(chunks);
      if (code !== 0 && !buf.length) {
        if (/does not contain any stream|Output file #0 does not contain/i.test(err)) return resolve(new Float32Array(0)); // no sound track
        return reject(new Error(err.trim().split('\n').pop() || 'Could not read the sound'));
      }
      const out = new Float32Array(Math.floor(buf.length / 4));
      Buffer.from(out.buffer).set(buf.subarray(0, out.length * 4));
      resolve(out);
    });
  });
}

async function load(model, onProgress) {
  if (!tf) {
    tf = require('@huggingface/transformers');
    tf.env.cacheDir = path.join(app.getPath('userData'), 'speech-models');
    tf.env.allowLocalModels = false;
  }
  if (pipe && pipeKey === model) return { device };
  if (pipe && pipe.dispose) await pipe.dispose().catch(() => {});
  pipe = null;
  // GPU first where Transformers.js supports it on this system, then CPU.
  const tries = [];
  if (process.platform === 'win32') tries.push({ device: 'dml', dtype: { encoder_model: 'fp32', decoder_model_merged: 'q4' } });
  tries.push({ device: 'cpu', dtype: { encoder_model: 'fp32', decoder_model_merged: 'q4' } }, { device: 'cpu' });
  let last = null;
  for (const t of tries) {
    try {
      pipe = await tf.pipeline('automatic-speech-recognition', model, { ...t, progress_callback: onProgress });
      device = t.device; pipeKey = model;
      return { device };
    } catch (e) { last = e; }
  }
  throw new Error('Could not load the speech model: ' + (last && last.message ? last.message : last) + '. Check your internet connection for the first download.');
}

ipcMain.handle('captions:pcm', (_e, file) => pcm(String(file)));

ipcMain.handle('captions:load', (e, o) => load(String(o.model), (p) => {
  // Download progress: only the useful bits go to the page
  if (!e.sender.isDestroyed()) e.sender.send('captions:progress', { status: p.status, file: p.file, loaded: p.loaded, total: p.total });
}));

ipcMain.handle('captions:run', async (_e, o) => {
  if (!pipe) throw new Error('The speech model is not loaded');
  const samples = o.samples instanceof Float32Array ? o.samples : new Float32Array(o.samples);
  const out = await pipe(samples, {
    return_timestamps: o.word ? 'word' : true,
    ...(o.language ? { language: o.language } : {}),
    task: 'transcribe',
  });
  // Only plain data goes back to the page
  return { text: out.text, chunks: (out.chunks || []).map((c) => ({ text: c.text, timestamp: c.timestamp })) };
});

module.exports = { pcm };
