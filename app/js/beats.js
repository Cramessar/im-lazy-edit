/* =====================================================================
   BEAT FINDER (no page code, fully tested)
   1. measure loudness every ~12 ms
   2. keep only the jumps in loudness (drum hits, onsets)
   3. try every tempo from 70 to 180 BPM and every starting offset, and keep
      the grid that lands on the most hits. That grid gives the cut points.
   4. sanity check: at least half the grid's beats must land on a real hit,
      otherwise it's noise or speech and there's no beat to cut to.
   ===================================================================== */

/**
 * @param {Float32Array} c0 left channel (or mono)
 * @param {Float32Array|null} c1 right channel, or null
 * @param {number} sr sample rate
 * @param {number} dur how far to list beats, in seconds
 * @returns {{bpm:number, offset:number, period:number, times:number[]}|null} null when there's no steady beat
 */
export function detectBeats(c0, c1, sr, dur) {
  const hop = 512, fps = sr / hop, n = Math.floor(Math.min(c0.length, sr * 150) / hop);
  if (n < 8) return null;
  const env = new Float32Array(n); let prev = 0, mean = 0;
  for (let i = 0; i < n; i++) {
    let e = 0;
    for (let j = i * hop, k = j + hop; j < k; j++) { const v = c1 ? (c0[j] + c1[j]) / 2 : c0[j]; e += v * v; }
    const lg = Math.log1p(Math.sqrt(e / hop) * 1000); env[i] = Math.max(0, lg - prev); prev = lg; mean += env[i];
  }
  mean /= n; if (!mean) return null;
  let best = 0, bpmB = 0, phB = 0;
  for (let bpm = 70; bpm <= 180; bpm += 0.25) {
    const P = (fps * 60) / bpm, prior = Math.exp(-(Math.log2(bpm / 120) ** 2) / (2 * 0.6 * 0.6)); // gently prefer ~120 BPM
    for (let ph = 0; ph < P; ph++) {
      let s = 0, c = 0;
      for (let x = ph; x < n; x += P) { s += env[Math.round(x)] || 0; c++; }
      const sc = (s / c) * prior; if (sc > best) { best = sc; bpmB = bpm; phB = ph; }
    }
  }
  if (best / mean < 1.35) return null; // no clear beat (speech, ambient music)
  // Does the grid actually land on hits? Real music: most beats do. Noise or speech: few do.
  let sd = 0; for (const v of env) sd += (v - mean) ** 2; sd = Math.sqrt(sd / n);
  const P = (fps * 60) / bpmB, th = mean + 1.5 * sd; let hits = 0, total = 0;
  for (let x = phB; x < n; x += P) { const i = Math.round(x); if (Math.max(env[i - 1] || 0, env[i] || 0, env[i + 1] || 0) > th) hits++; total++; }
  if (hits / total < 0.5) return null;
  const period = 60 / bpmB, offset = phB / fps, times = [];
  for (let t = offset; t < dur; t += period) times.push(t);
  return { bpm: bpmB, offset, period, times };
}

/** Where we are between two beats at time t (0 = on the beat). 120 BPM when no grid is known. */
export function beatPhase(t, grid) { const b = grid || { bpm: 120, off: 0 }; const x = (((t - b.off) * b.bpm) / 60) % 1; return x < 0 ? x + 1 : x; }
