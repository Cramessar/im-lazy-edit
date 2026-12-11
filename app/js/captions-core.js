/* =====================================================================
   AUTO-CAPTIONS: THE MATHS (no page code, fully tested)
   Whisper hears each video file once and gives word timings in that file's
   own time. These functions place those words on the timeline (so trimming,
   speed changes and reordering just work), group them into short captions,
   and cut long audio into pieces Whisper can handle.
   ===================================================================== */

/**
 * Split audio into pieces of at most maxS seconds, cutting in the quietest
 * spot between minS and maxS so no word is cut in half.
 * @param {Float32Array} pcm mono samples
 * @returns {Array<[number, number]>} [start, end] sample ranges
 */
export function chunkSplits(pcm, sr, maxS = 28, minS = 20) {
  const out = [], n = pcm.length, win = Math.floor(sr * 0.05);
  let a = 0;
  while (n - a > maxS * sr) {
    let best = a + maxS * sr, bestE = Infinity;
    for (let s = a + minS * sr; s + win < a + maxS * sr; s += win) {
      let e = 0; for (let i = s; i < s + win; i++) e += pcm[i] * pcm[i];
      if (e < bestE) { bestE = e; best = s + Math.floor(win / 2); }
    }
    best = Math.floor(best); out.push([a, best]); a = best;
  }
  if (n - a > sr * 0.2 || !out.length) out.push([a, n]);
  return out;
}

/**
 * Turn Whisper's output into words with times in the file's own seconds.
 * Word mode gives one chunk per word; sentence mode gives a chunk per phrase,
 * which is spread across its words by length.
 * @param {{chunks?: Array<{text:string, timestamp:[number, number|null]}>, text?:string}} out
 * @param {number} offset seconds to add (where this piece starts in the file)
 * @param {number} pieceDur length of the piece, used when Whisper leaves an end time empty
 */
export function whisperToWords(out, offset = 0, pieceDur = 0) {
  const words = [];
  const chunks = (out && out.chunks) || [];
  for (let i = 0; i < chunks.length; i++) {
    const ch = chunks[i], txt = String(ch.text || '').trim(); if (!txt) continue;
    let [s, e] = ch.timestamp || [0, null];
    if (s == null) s = 0;
    if (e == null || e < s) e = chunks[i + 1] && chunks[i + 1].timestamp ? chunks[i + 1].timestamp[0] : pieceDur || s + 0.5;
    const parts = txt.split(/\s+/);
    if (parts.length === 1) words.push({ w: parts[0], s: s + offset, e: Math.max(e, s + 0.05) + offset });
    else words.push(...spreadWords(txt, s + offset, e + offset));
  }
  return words;
}

/** Give each word of a line a share of [start, end] that matches its length. */
export function spreadWords(text, start, end) {
  const parts = String(text).trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return [];
  const total = parts.reduce((a, w) => a + w.length + 1, 0), span = Math.max(0.05, end - start);
  let t = start;
  return parts.map((w) => { const d = (span * (w.length + 1)) / total; const r = { w, s: t, e: t + d }; t += d; return r; });
}

/**
 * Place file-time words onto the timeline through each clip that shows that file.
 * A word appears in a clip if its middle falls inside the clip's trimmed range.
 * @param {Array<{mid:string, in:number, out:number, speed:number, _s:number}>} clips laid-out clips
 * @param {Record<string, Array<{w:string,s:number,e:number}>>} wordsByMedia
 */
export function mapWordsToTimeline(clips, wordsByMedia) {
  const out = [];
  for (const c of clips) {
    const ws = wordsByMedia[c.mid]; if (!ws) continue;
    for (const w of ws) {
      const mid = (w.s + w.e) / 2; if (mid < c.in || mid >= c.out) continue;
      const s = Math.max(w.s, c.in), e = Math.min(w.e, c.out);
      out.push({ w: w.w, s: c._s + (s - c.in) / c.speed, e: c._s + (e - c.in) / c.speed });
    }
  }
  return out.sort((a, b) => a.s - b.s);
}

/**
 * Group timed words into short captions: a new caption starts after a pause,
 * after sentence punctuation, or when the line gets too long.
 */
export function groupWords(words, { maxWords = 6, maxChars = 28, gap = 0.6 } = {}) {
  const groups = []; let cur = null;
  for (const w of words) {
    const text = cur ? cur.words.map((x) => x.w).join(' ') + ' ' + w.w : w.w;
    const last = cur && cur.words[cur.words.length - 1];
    const brk = !cur || w.s - cur.end > gap || cur.words.length >= maxWords || text.length > maxChars || /[.!?]$/.test(last.w);
    if (brk) { cur = { start: w.s, end: w.e, words: [] }; groups.push(cur); }
    cur.words.push({ ...w }); cur.end = Math.max(cur.end, w.e);
  }
  // Hold each caption until the next begins (up to 0.4 s) so it doesn't blink off between words
  for (let i = 0; i < groups.length - 1; i++) groups[i].end = Math.min(groups[i + 1].start, groups[i].end + 0.4);
  return groups;
}

/**
 * A transcript with times for the AI: one line per pause (or every ~12 s), "[seconds] words".
 * Long files are thinned evenly to fit maxChars, so the whole stream is still covered.
 */
export function transcriptOf(words, maxChars = 60000) {
  const lines = []; let cur = null;
  for (const w of words) {
    if (!cur || w.s - cur.e > 0.8 || w.s - cur.s > 12) { cur = { s: w.s, e: w.e, t: [] }; lines.push(cur); }
    cur.t.push(w.w); cur.e = w.e;
  }
  let out = lines.map((l) => `[${l.s.toFixed(1)}] ${l.t.join(' ').replace(/\s+/g, ' ').trim()}`);
  const size = out.join('\n').length;
  if (size > maxChars) {
    const keep = Math.max(1, Math.floor(out.length * (maxChars / size))), step = out.length / keep;
    out = Array.from({ length: keep }, (_, i) => out[Math.floor(i * step)]);
  }
  return out.join('\n');
}
