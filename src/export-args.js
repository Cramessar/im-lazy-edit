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
async function buildAudio(segs, duration, hasAudio, exists) {
  const inputs = [], chains = [];
  for (const seg of segs || []) {
    if (!seg.path || !exists(seg.path) || !(await hasAudio(seg.path))) continue;
    const idx = inputs.length / 2 + 1; // input 0 is the video pipe; each input adds two args
    inputs.push('-i', seg.path);
    const segDur = (seg.out - seg.in) / seg.speed;
    const f = [
      `atrim=start=${n4(seg.in)}:end=${n4(seg.out)}`, 'asetpts=PTS-STARTPTS', ...atempo(seg.speed),
      'aformat=sample_rates=48000:channel_layouts=stereo',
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
  return { inputs, graph: `${chains.join(';')};${mix}apad,atrim=end=${n4(duration)}[aout]` };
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

module.exports = { encoderArgs, atempo, volExpr, buildAudio, exportArgs };
