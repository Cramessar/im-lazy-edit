/* =====================================================================
   WAVEFORMS AND LOUDNESS
   getEnvelope(m) measures a file's loudness every 20 ms (desktop: ffmpeg,
   any length; browser: decoded here, for files up to ~300 MB).
   drawWave() paints part of it into a canvas; drawTimelineWaves() fills
   the small canvases inside timeline blocks.
   ===================================================================== */
import { S, mediaById } from './state.js';
import { envelopeFromPcm, HOP } from './audio-analysis.js';
import { DESK } from './env.js';

const pending = new Map();
/** {hop, env} for a media item, measured once and kept. null if it has no sound or can't be read. */
export function getEnvelope(m) {
  if (!m || m.kind === 'image') return Promise.resolve(null);
  if (m.env) return Promise.resolve({ hop: m.envHop, env: m.env });
  if (pending.has(m.id)) return pending.get(m.id);
  const job = (async () => {
    try {
      let r = null;
      if (DESK && m.path) r = await DESK.media.envelope(m.path);
      else if (m.file && m.file.size < 300e6) {
        const ab = await new OfflineAudioContext(1, 1, 8000).decodeAudioData(await m.file.arrayBuffer());
        const chans = []; for (let c = 0; c < ab.numberOfChannels; c++) chans.push(ab.getChannelData(c));
        r = { hop: HOP, env: envelopeFromPcm(chans, ab.sampleRate, HOP) };
      }
      if (r && r.env && r.env.length) { m.env = r.env instanceof Float32Array ? r.env : Float32Array.from(r.env); m.envHop = r.hop; return { hop: m.envHop, env: m.env }; }
      m.env = new Float32Array(0); m.envHop = HOP; return null; // no sound track
    } catch { return null; } finally { pending.delete(m.id); }
  })();
  pending.set(m.id, job);
  return job;
}

/** Paint the loudness between file times a and b across the canvas (mirrored bars). */
export function drawWave(cv, env, hop, a, b, color = 'rgba(255,255,255,.85)') {
  const w = cv.width, h = cv.height, g = cv.getContext('2d');
  g.clearRect(0, 0, w, h);
  if (!env || !env.length || !(b > a)) return;
  let peak = 0; for (let i = 0; i < env.length; i += 7) peak = Math.max(peak, env[i]);
  const scale = 1 / Math.max(peak, 0.02);
  g.fillStyle = color;
  const per = (b - a) / hop / w;
  for (let x = 0; x < w; x++) {
    const i0 = Math.floor(a / hop + x * per), i1 = Math.max(i0 + 1, Math.floor(a / hop + (x + 1) * per));
    let v = 0; for (let i = i0; i < i1 && i < env.length; i++) v = Math.max(v, env[i] || 0);
    const bh = Math.max(1, Math.sqrt(v * scale) * h * 0.95); // square root: quiet speech still shows
    g.fillRect(x, (h - bh) / 2, 1, bh);
  }
}

/** Fill every waveform canvas on the timeline; fetch missing loudness and redraw when ready. */
export function drawTimelineWaves() {
  document.querySelectorAll('#tin canvas.wf').forEach((cv) => {
    const m = mediaById(cv.dataset.mid); if (!m) return;
    const W = Math.min(4000, Math.max(1, Math.round(cv.clientWidth))); if (cv.width !== W) cv.width = W;
    if (m.env) { drawWave(cv, m.env, m.envHop, +cv.dataset.a, +cv.dataset.b); return; }
    getEnvelope(m).then((r) => { if (r) { S.wavesReady = (S.wavesReady || 0) + 1; drawWave(cv, r.env, r.hop, +cv.dataset.a, +cv.dataset.b); } });
  });
}
