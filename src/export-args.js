// ============================================================================
// ffmpeg argument builders for the desktop export. Pure functions, no Electron,
// so they're tested in test/export-args.test.mjs (with a real ffmpeg run when
// ffmpeg is installed).
// ============================================================================

/** Encoder settings for each quality level. Lower numbers = better quality, bigger file. */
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

/** atempo only accepts 0.5 to 2.0, so bigger speed changes are chained. */
function atempo(speed) {
  const out = [];
  let s = speed;
  while (s > 2) { out.push('atempo=2'); s /= 2; }
  while (s < 0.5) { out.push('atempo=0.5'); s /= 0.5; }
  if (Math.abs(s - 1) > 1e-3) out.push('atempo=' + s.toFixed(4));
  return out;
}

const n4 = (x) => Number(x).toFixed(4);
const clamp01 = (v) => Math.min(1, Math.max(0, Number(v) || 0));

/** Voice cleanup: cut rumble below 80 Hz and reduce steady background noise (fans, hum, hiss). */
function voiceFilters(level) {
  if (level === 'light') return ['highpass=f=80', 'afftdn=nf=-25'];
  if (level === 'strong') return ['highpass=f=90', 'afftdn=nf=-35:nr=20', 'acompressor=threshold=-20dB:ratio=3:attack=5:release=120'];
  return [];
}
/** Loudness targets in LUFS: what each platform plays back at. */
const LOUDNESS = { social: -14, youtube: -14, podcast: -16, broadcast: -23 };
function loudnormFilter(target) {
  const I = LOUDNESS[target]; if (I == null) return null;
  return `loudnorm=I=${I}:TP=-1.5:LRA=11,aresample=48000`;
}
/** Volume keyframes as an ffmpeg expression of t (seconds into the segment), straight lines between keys. */
function volExpr(keys, base) {
  if (!keys || !keys.length) return n4(base);
  let e = n4(keys[keys.length - 1].v);
  for (let i = keys.length - 2; i >= 0; i--) {
    const a = keys[i], b = keys[i + 1], span = Math.max(1e-3, b.t - a.t);
    e = `if(lt(t,${n4(b.t)}),${n4(a.v)}+(${n4(b.v - a.v)})*(t-${n4(a.t)})/${n4(span)},${e})`;
  }
  return `if(lt(t,${n4(keys[0].t)}),${n4(keys[0].v)},${e})`;
}

/**
 * Turn the editor's audio plan into ffmpeg inputs and a filter graph.
 * @param segs [{path, in, out, speed, vol, volKeys, at, fade}]
 * @param duration video length in seconds
 * @param hasAudio async (path) => boolean
 * @param exists (path) => boolean
 */
async function buildAudio(segs, duration, hasAudio, exists, { loudness } = {}) {
  const inputs = [], chains = [];
  for (const seg of segs || []) {
    if (!seg.path || !exists(seg.path) || !(await hasAudio(seg.path))) continue;
    const idx = inputs.length / 2 + 1; // input 0 is the video pipe; each input adds two args
    inputs.push('-i', seg.path);
    const segDur = (seg.out - seg.in) / seg.speed;
    const f = [
      `atrim=start=${n4(seg.in)}:end=${n4(seg.out)}`, 'asetpts=PTS-STARTPTS', ...atempo(seg.speed),
      'aformat=sample_rates=48000:channel_layouts=stereo',
      ...voiceFilters(seg.voice),
      seg.volKeys && seg.volKeys.length ? `volume=eval=frame:volume='${volExpr(seg.volKeys, seg.vol)}'` : `volume=${Number(seg.vol).toFixed(3)}`,
    ];
    if (seg.fade) {
      const fd = Math.min(1.5, segDur / 2);
      f.push(`afade=t=in:st=0:d=${n4(fd)}`, `afade=t=out:st=${n4(segDur - fd)}:d=${n4(fd)}`);
    }
    f.push(`adelay=delays=${Math.round(seg.at * 1000)}:all=1`);
    chains.push(`[${idx}:a]${f.join(',')}[a${chains.length}]`);
  }
  if (!chains.length) return null;
  const labels = chains.map((_, i) => `[a${i}]`).join('');
  const mix = chains.length > 1 ? `${labels}amix=inputs=${chains.length}:normalize=0:dropout_transition=0,` : labels;
  const ln = loudnormFilter(loudness);
  return { inputs, graph: `${chains.join(';')};${mix}apad,atrim=end=${n4(duration)}${ln ? ',' + ln : ''}[aout]` };
}

/** The whole ffmpeg command for one export (input 0 = raw RGBA frames on stdin). */
function exportArgs(o, audio) {
  return [
    '-y', '-hide_banner', '-loglevel', 'error',
    '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${o.width}x${o.height}`, '-r', String(o.fps), '-i', '-',
    ...(audio ? audio.inputs : []),
    ...(audio ? ['-filter_complex', audio.graph, '-map', '0:v', '-map', '[aout]', '-c:a', 'aac', '-b:a', '192k'] : ['-map', '0:v']),
    ...encoderArgs(o.encoder, o.quality),
    '-r', String(o.fps), '-t', n4(o.duration),
    '-movflags', '+faststart',
    o.out,
  ];
}

/* ---------- Clip export (Clipper): cut straight from the source file ---------- */
const FORMATS = { '9:16': [1080, 1920], '1:1': [1080, 1080], '4:5': [1080, 1350], '16:9': [1920, 1080] };

/**
 * Reframe to another shape. fill 'crop' keeps the part around (cx, cy) (0..1, 0.5 = centre);
 * fill 'blur' fits the whole picture over a blurred, zoomed copy of itself.
 * Returns null (keep as is), {vf} for a simple filter, or {complex} for a filter graph ending in [v].
 */
function reframe({ srcW, srcH, format, fill = 'crop', cx = 0.5, cy = 0.5 }) {
  if (!FORMATS[format] || !srcW || !srcH) return null;
  const [TW, TH] = FORMATS[format];
  if (fill === 'blur') {
    return { complex: `[0:v]split[a][b];[a]scale=${TW}:${TH}:force_original_aspect_ratio=increase,crop=${TW}:${TH},boxblur=24:2,eq=brightness=-0.08[bg];[b]scale=${TW}:${TH}:force_original_aspect_ratio=decrease:force_divisible_by=2[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2,setsar=1[v]` };
  }
  const tar = TW / TH, sar = srcW / srcH; let cw, ch, x, y;
  if (sar > tar) { ch = srcH - (srcH % 2); cw = Math.min(srcW, Math.round((ch * tar) / 2) * 2); x = Math.round((srcW - cw) * clamp01(cx)); y = 0; }
  else { cw = srcW - (srcW % 2); ch = Math.min(srcH, Math.round(cw / tar / 2) * 2); x = 0; y = Math.round((srcH - ch) * clamp01(cy)); }
  return { vf: `crop=${cw}:${ch}:${x}:${y},scale=${TW}:${TH},setsar=1` };
}

/**
 * One clip from a source file. fast: copy without re-encoding (instant, but the cut
 * snaps to the nearest keyframe; only when nothing else changes the picture or sound).
 */
function clipArgs(o) {
  const dur = o.b - o.a, rf = reframe(o), af = [...voiceFilters(o.voice)], ln = loudnormFilter(o.loudness);
  if (ln) af.push(ln);
  const head = ['-y', '-hide_banner', '-loglevel', 'error', '-nostats', '-progress', 'pipe:1', '-ss', n4(o.a), '-i', o.path, '-t', n4(dur)];
  if (o.fast && !rf && !af.length) return [...head, '-map', '0:v:0?', '-map', '0:a:0?', '-c', 'copy', '-avoid_negative_ts', 'make_zero', '-movflags', '+faststart', o.out];
  const args = [...head];
  if (rf && rf.complex) args.push('-filter_complex', rf.complex, '-map', '[v]', '-map', '0:a:0?');
  else { if (rf) args.push('-vf', rf.vf); args.push('-map', '0:v:0', '-map', '0:a:0?'); }
  if (af.length) args.push('-af', af.join(','));
  args.push(...encoderArgs(o.encoder, o.quality), '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', o.out);
  return args;
}

/* ---------- Preview copies (proxies) ----------
   small: 540p, a keyframe every half second, for smooth editing of 4K or long files
   full:  a playable H.264 copy at the original size, for phone formats the editor can't play (HEVC etc.) */
function proxyArgs(src, out, { full = false, encoder = 'libx264' } = {}) {
  const v = full
    ? ['-vf', "scale='min(3840,iw)':-2", ...encoderArgs(encoder, 'high'), '-g', '30']
    : ['-vf', 'scale=-2:540', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '26', '-pix_fmt', 'yuv420p', '-g', '15'];
  return ['-y', '-hide_banner', '-loglevel', 'error', '-nostats', '-progress', 'pipe:1', '-i', src, '-map', '0:v:0', '-map', '0:a:0?', ...v, '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', out];
}

/** Scene changes: ffmpeg compares each frame to the last; above the threshold counts as a cut. */
function sceneArgs(path, threshold = 0.32) {
  return ['-hide_banner', '-nostats', '-progress', 'pipe:1', '-i', path, '-an', '-sn', '-vf', `scale=320:-2,select='gt(scene,${threshold})',showinfo`, '-f', 'null', '-'];
}
/** Times (seconds) from showinfo's log lines. */
function parseScenes(stderr) {
  const out = [];
  for (const m of String(stderr).matchAll(/pts_time:\s*([\d.]+)/g)) out.push(Math.round(Number(m[1]) * 1000) / 1000);
  return out;
}
/** Seconds done, from ffmpeg's -progress output. */
function progressTime(chunk) {
  const m = String(chunk).match(/out_time_(?:us|ms)=(\d+)/g); if (!m) return null;
  const last = m[m.length - 1].split('=');
  return Number(last[1]) / 1e6; // both keys are reported in microseconds
}
/** Sound as mono float samples at sample rate sr (for waveforms, silences, beats). */
const pcmArgs = (path, sr) => ['-hide_banner', '-loglevel', 'error', '-i', path, '-vn', '-ac', '1', '-ar', String(sr), '-f', 'f32le', '-'];

/** Size, length and codec from ffmpeg's description of a file (stderr of `ffmpeg -i file`). */
function parseProbe(stderr) {
  const s = String(stderr), d = s.match(/Duration: (\d+):(\d+):([\d.]+)/), v = s.match(/Stream #\S+.*?: Video: (\w+)[^\n]*?, (\d{2,5})x(\d{2,5})/);
  const rot = s.match(/rotation of (-?[\d.]+) degrees|displaymatrix: rotation of (-?[\d.]+)/);
  return {
    dur: d ? +d[1] * 3600 + +d[2] * 60 + +d[3] : 0,
    vcodec: v ? v[1] : null, w: v ? +v[2] : 0, h: v ? +v[3] : 0,
    audio: /Stream #\S+.*?: Audio:/.test(s),
    rotated: !!(rot && Math.abs(Number(rot[1] || rot[2])) % 180 === 90),
  };
}

module.exports = { encoderArgs, atempo, volExpr, buildAudio, exportArgs, voiceFilters, loudnormFilter, LOUDNESS, FORMATS, reframe, clipArgs, proxyArgs, sceneArgs, parseScenes, progressTime, pcmArgs, parseProbe };
