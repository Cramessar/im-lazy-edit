/* =====================================================================
   AUDIO TOOLS
   - Auto-duck: lowers the music while anyone talks (volume keyframes on the
     song, so you can see and adjust every dip).
   - Cut out silences: splits a clip at its pauses and removes them (jump cut).
   - Voice clean-up and loudness are applied by ffmpeg on desktop export
     (export-args.js); here they're just settings on the clip.
   ===================================================================== */
import { S, mediaById, newClip, commit } from './state.js';
import { layout } from './timeline.js';
import { speechSegments, mapRangesToTimeline, duckKeys } from './audio-analysis.js';
import { getEnvelope } from './waveform.js';
import { fmt } from './util.js';
import { refresh, toast } from './ui.js';

/** Speech in each video file used on the main and overlay tracks, mapped to timeline time. */
async function speechOnTimeline() {
  layout();
  const items = [
    ...(S.muteV ? [] : S.clips.filter((c) => c.vol > 0).map((c) => ({ mid: c.mid, in: c.in, out: c.out, speed: c.speed, _s: c._s }))),
    ...(S.muteO ? [] : S.overlays.filter((o) => o.vol > 0).map((o) => ({ mid: o.mid, in: o.in, out: o.out, speed: o.speed, _s: o.start }))),
  ];
  const mids = [...new Set(items.map((i) => i.mid))].filter((id) => { const m = mediaById(id); return m && m.kind === 'video'; });
  const byMedia = {};
  for (const id of mids) {
    const r = await getEnvelope(mediaById(id));
    if (r && r.env.length) byMedia[id] = speechSegments(r.env, r.hop).segments;
  }
  return mapRangesToTimeline(items.filter((i) => byMedia[i.mid]), byMedia);
}

/** Lower song o under every stretch of speech. level = music volume while talking, as a share of normal. */
export async function autoDuck(o, level = 0.25) {
  toast('Listening for speech…');
  const ranges = await speechOnTimeline();
  if (!ranges.length) { toast('No speech found in your clips (or their sound is muted)'); return; }
  const keys = duckKeys(ranges, { start: o.start, dur: o.dur, vol: o.vol }, { level });
  if (!keys.length) { toast('No speech overlaps this song'); return; }
  commit();
  o.kf = { ...(o.kf || {}), vol: keys };
  refresh();
  toast(`Music dips under ${ranges.length} stretch${ranges.length > 1 ? 'es' : ''} of speech. Drag the volume slider at any ◆ to adjust; Undo removes it.`);
}
export function unDuck(o) {
  if (!o.kf || !o.kf.vol) return;
  commit(); delete o.kf.vol; refresh(); toast('Ducking removed');
}

/** Split a main-track clip at its pauses and keep only the talking. */
export async function cutSilences(c) {
  const m = mediaById(c.mid);
  if (!m || m.kind !== 'video') { toast('Cut out silences works on video clips with sound'); return; }
  toast('Finding the pauses…');
  const r = await getEnvelope(m);
  if (!r || !r.env.length) { toast("Couldn't read this clip's sound"); return; }
  const segs = speechSegments(r.env, r.hop).segments
    .map((s) => ({ start: Math.max(c.in, s.start), end: Math.min(c.out, s.end) }))
    .filter((s) => s.end - s.start > 0.2);
  if (!segs.length) { toast('No speech found in this clip'); return; }
  const kept = segs.reduce((t, s) => t + s.end - s.start, 0), cut = (c.out - c.in) - kept;
  if (cut < 0.3) { toast('This clip has no real pauses to cut'); return; }
  commit();
  const i = S.clips.indexOf(c);
  const parts = segs.map((s, k) => newClip(m, s.start, s.end, { ...cloneLook(c), trans: k === 0 ? c.trans : 'none' }));
  S.clips.splice(i, 1, ...parts);
  S.sel = { type: 'clip', id: parts[0].id };
  refresh();
  toast(`Removed ${fmt(cut / c.speed)} of pauses: ${parts.length} pieces now. Undo puts the clip back.`);
}
/** The look of a clip (filters, speed, sound) without its id, times or keyframes. */
function cloneLook(c) {
  const { id, mid, in: a, out: b, kf, _s, ...look } = c; // eslint-disable-line no-unused-vars
  return JSON.parse(JSON.stringify(look));
}

export function initAudioTools() { /* actions are called from the inspector */ }
