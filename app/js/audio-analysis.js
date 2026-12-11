/* =====================================================================
   AUDIO ANALYSIS (no page code, fully tested)
   Everything works on an "envelope": the loudness of the sound every
   `hop` seconds (50 per second by default). An hour of audio is only
   180,000 numbers, so even long streams are quick to analyse.
   ===================================================================== */

export const HOP = 0.02;

/** Loudness (RMS) every hop seconds. chans: one or more Float32Arrays of the same length. */
export function envelopeFromPcm(chans, sr, hop = HOP) {
  const n = Math.max(1, Math.round(sr * hop)), len = Math.floor(chans[0].length / n), out = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    let s = 0;
    for (const ch of chans) for (let j = i * n, k = j + n; j < k; j++) s += ch[j] * ch[j];
    out[i] = Math.sqrt(s / (n * chans.length));
  }
  return out;
}
export const toDb = (rms) => 20 * Math.log10(Math.max(rms, 1e-6));

function percentile(arr, p) {
  const a = Array.from(arr).sort((x, y) => x - y);
  return a.length ? a[Math.min(a.length - 1, Math.floor(p * a.length))] : -120;
}

/**
 * The parts with someone talking (or any sound), with silences removed.
 * threshold: dB below which it counts as silence ("auto" = 9 dB above the room's noise floor).
 * @returns {{segments: Array<{start:number,end:number}>, threshold:number}}
 */
export function speechSegments(env, hop = HOP, { threshold = 'auto', minSilence = 0.45, minSpeech = 0.2, pad = 0.1 } = {}) {
  const db = Array.from(env, toDb);
  const floor = percentile(db, 0.1), top = percentile(db, 0.95);
  const th = threshold === 'auto' ? Math.min(Math.max(floor + 9, -55), top - 6) : Number(threshold);
  const raw = []; let start = -1;
  for (let i = 0; i <= db.length; i++) {
    const on = i < db.length && db[i] > th;
    if (on && start < 0) start = i;
    if (!on && start >= 0) { raw.push({ start: start * hop, end: i * hop }); start = -1; }
  }
  // Close short gaps (a breath is not a silence), then drop tiny blips, then pad
  const merged = [];
  for (const s of raw) { const last = merged[merged.length - 1]; if (last && s.start - last.end < minSilence) last.end = s.end; else merged.push({ ...s }); }
  const total = db.length * hop;
  const segments = merged.filter((s) => s.end - s.start >= minSpeech).map((s) => ({ start: Math.max(0, s.start - pad), end: Math.min(total, s.end + pad) }));
  for (let i = 1; i < segments.length; i++) if (segments[i].start < segments[i - 1].end) { segments[i - 1].end = segments[i].end; segments.splice(i--, 1); }
  return { segments, threshold: th };
}

/**
 * The loudest stretches: shouting, laughing, hype moments in a stream or podcast.
 * Picks up to `count` windows of `len` seconds that don't overlap, best first, then
 * nudges each to start where someone starts talking.
 */
export function loudMoments(env, hop = HOP, { count = 8, len = 30, minGap = 5 } = {}) {
  const total = env.length * hop, w = Math.max(1, Math.round(len / hop));
  if (env.length < w) return env.length ? [{ start: 0, end: total, score: 1 }] : [];
  const db = Float32Array.from(env, toDb), p90 = percentile(db, 0.9), med = percentile(db, 0.5);
  // Score = average loudness above the median + share of very loud moments (sliding window sums)
  const above = new Float32Array(db.length + 1), hot = new Float32Array(db.length + 1);
  for (let i = 0; i < db.length; i++) { above[i + 1] = above[i] + Math.max(0, db[i] - med); hot[i + 1] = hot[i] + (db[i] >= p90 ? 1 : 0); }
  const step = Math.max(1, Math.round(1 / hop)), cand = [];
  for (let i = 0; i + w <= db.length; i += step) cand.push({ i, score: (above[i + w] - above[i]) / w + 12 * ((hot[i + w] - hot[i]) / w) });
  cand.sort((a, b) => b.score - a.score);
  const picked = [];
  for (const c of cand) {
    const s = c.i * hop, e = s + len;
    if (picked.some((p) => s < p.end + minGap && e > p.start - minGap)) continue;
    picked.push({ start: s, end: e, score: c.score });
    if (picked.length >= count) break;
  }
  const { segments } = speechSegments(env, hop);
  for (const p of picked) { // start on the beginning of a phrase, up to 3 s earlier
    const seg = segments.find((sg) => sg.start <= p.start && sg.end > p.start);
    if (seg && p.start - seg.start <= 3) { const d = p.start - seg.start; p.start -= d; p.end -= d; }
  }
  const best = picked.length ? picked[0].score || 1 : 1;
  return picked.map((p) => ({ start: Math.max(0, p.start), end: Math.min(total, p.end), score: Math.round((p.score / best) * 100) / 100 }));
}

/**
 * Turn ranges in each file's own time into timeline ranges, through the clips that show them.
 * items: [{mid, in, out, speed, _s}] (main clips laid out, or overlays with _s = start)
 */
export function mapRangesToTimeline(items, rangesByMedia) {
  const out = [];
  for (const c of items) {
    for (const r of rangesByMedia[c.mid] || []) {
      const a = Math.max(r.start, c.in), b = Math.min(r.end, c.out);
      if (b > a) out.push({ start: c._s + (a - c.in) / c.speed, end: c._s + (b - c.in) / c.speed });
    }
  }
  out.sort((a, b) => a.start - b.start);
  const merged = [];
  for (const r of out) { const l = merged[merged.length - 1]; if (l && r.start <= l.end + 0.05) l.end = Math.max(l.end, r.end); else merged.push({ ...r }); }
  return merged;
}

/**
 * Volume keyframes that dip a song under speech ("ducking").
 * ranges: timeline ranges with speech. music: {start, dur, vol}. level: share of the volume to keep while ducked.
 * Times in the result are relative to the song's start, ready for music.kf.vol.
 */
export function duckKeys(ranges, music, { level = 0.25, attack = 0.25, release = 0.6 } = {}) {
  const base = music.vol, low = base * level, keys = [], end = music.dur;
  const rs = ranges.map((r) => ({ start: r.start - music.start, end: r.end - music.start })).filter((r) => r.end > 0 && r.start < end);
  // Merge speech that's closer together than a fade out and back in
  const m = [];
  for (const r of rs) { const l = m[m.length - 1]; if (l && r.start - l.end < attack + release) l.end = Math.max(l.end, r.end); else m.push({ ...r }); }
  if (!m.length) return [];
  keys.push({ t: 0, v: m[0].start - attack <= 0 ? low : base });
  for (const r of m) {
    const a = Math.max(0, r.start - attack), b = Math.min(end, r.end + release);
    if (a > (keys[keys.length - 1].t || 0)) keys.push({ t: a, v: base });
    keys.push({ t: Math.max(a, Math.min(end, r.start)), v: low });
    keys.push({ t: Math.min(end, Math.max(r.start, r.end)), v: low });
    if (b < end) keys.push({ t: b, v: base });
  }
  // Round and drop duplicates in time
  const out = [];
  for (const k of keys) { const t = Math.round(k.t * 1000) / 1000, v = Math.round(k.v * 1000) / 1000; const l = out[out.length - 1]; if (l && Math.abs(l.t - t) < 1e-3) l.v = v; else out.push({ t, v }); }
  return out;
}
