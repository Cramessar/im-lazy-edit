/* =====================================================================
   AI EDIT PLANS (no page code, fully tested)
   The AI never touches the timeline directly. It answers with a JSON plan;
   these functions read it and apply only values they understand.
   ===================================================================== */
import { S, mkText } from './state.js';
import { FILTERS, FX, TRANS, PRESETS } from './constants.js';
import { SHAKE, FXP } from './styles.js';
import { clamp, num } from './util.js';
import { layout } from './timeline.js';

/** Pull the JSON object out of a model's answer (it may add words or ``` fences around it). */
export function parsePlan(t) {
  t = String(t || '').trim();
  const f = t.match(/```(?:json)?\s*([\s\S]*?)```/); if (f) t = f[1];
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a < 0 || b < a) throw new Error("The AI didn't answer with an edit plan. Try again, or try another model.");
  try { return JSON.parse(t.slice(a, b + 1)); } catch { throw new Error("The AI's plan wasn't valid JSON. Try again, or try another model."); }
}

/** Copy the plan's Lazy mode settings into L, keeping only valid values. */
export function applySettings(L, s) {
  s = s || {};
  if (s.pace != null) L.pace = num(s.pace, 0.5, 2, 1);
  if (s.music != null) L.music = num(s.music, 0, 1, L.music);
  if (s.clipSound != null) L.clip = num(s.clipSound, 0, 1, L.clip);
  if (SHAKE[s.shake] != null) L.shake = s.shake;
  if (FXP[s.effects] != null) L.fxl = s.effects;
  if (typeof s.beat === 'boolean') L.beat = s.beat;
  if ([15, 30, 60, 0].includes(Number(s.length))) L.max = Number(s.length);
  if (s.order === 'import' || s.order === 'shuffle') L.order = s.order;
  return L;
}

const MAP = {
  filter: ['filter', (v) => (FILTERS[v] != null ? v : null)], fx: ['fx', (v) => (FX.includes(v) ? v : null)],
  transition: ['trans', (v) => (TRANS.includes(v) ? v : null)], speed: ['speed', (v) => num(v, 0.25, 4, null)],
  shake: ['shake', (v) => num(v, 0, 1, null)], volume: ['vol', (v) => num(v, 0, 2, null)], brightness: ['br', (v) => num(v, 0.3, 2, null)],
  contrast: ['co', (v) => num(v, 0.3, 2, null)], saturation: ['sa', (v) => num(v, 0, 3, null)], zoom: ['zoom', (v) => num(v, 1, 3, null)],
};

/** Apply the plan's ops to S. Clips and texts are numbered from 1 as the AI saw them. Returns lines for the change log. */
export function applyOps(ops, log = []) {
  layout();
  const C0 = [...S.clips], T0 = [...S.texts], delC = new Set(), delT = new Set();
  const clipN = (n) => C0[Math.round(Number(n)) - 1], textN = (n) => T0[Math.round(Number(n)) - 1];
  for (const o of (Array.isArray(ops) ? ops : []).slice(0, 80)) {
    if (!o || typeof o !== 'object') continue;
    if (o.op === 'clip') {
      const tg = o.clip === 'all' ? S.clips : [clipN(o.clip)].filter(Boolean), done = [];
      for (const [k, v] of Object.entries(o.set || {})) {
        const m = MAP[k]; if (!m) continue; const val = m[1](v); if (val == null) continue;
        tg.forEach((c) => { c[m[0]] = val; if (c.kf) delete c.kf[m[0]]; }); done.push(k);
      }
      if (tg.length && done.length) log.push(`${o.clip === 'all' ? 'Every clip' : 'Clip ' + o.clip}: ${done.join(', ')}`);
    } else if (o.op === 'delete_clip') { const c = clipN(o.clip); if (c) { delC.add(c); log.push(`Removed clip ${o.clip}`); } }
    else if (o.op === 'move_clip') {
      const c = clipN(o.clip);
      if (c) { S.clips.splice(S.clips.indexOf(c), 1); const to = clamp(Math.round(num(o.to, 1, 999, 1)) - 1, 0, S.clips.length); S.clips.splice(to, 0, c); log.push(`Moved clip ${o.clip} to spot ${to + 1}`); }
    } else if (o.op === 'add_text' && typeof o.text === 'string' && o.text.trim()) {
      const pr = PRESETS[o.style] || PRESETS.sub, tx = o.text.trim().slice(0, 120);
      const { label, ...spec } = pr;
      S.texts.push(mkText(spec, { text: tx, start: num(o.start, 0, 3600, 0), dur: num(o.duration, 0.3, 60, 3), y: num(o.y, 0, 1, pr.y ?? 0.5) }));
      log.push(`Added text "${tx.slice(0, 40)}"`);
    } else if (o.op === 'edit_text') {
      const x = textN(o.text_id);
      if (x) {
        if (typeof o.text === 'string' && o.text.trim()) x.text = o.text.trim().slice(0, 120);
        if (o.start != null) x.start = num(o.start, 0, 3600, x.start);
        if (o.duration != null) x.dur = num(o.duration, 0.3, 60, x.dur);
        log.push(`Edited text ${o.text_id}`);
      }
    } else if (o.op === 'delete_text') { const x = textN(o.text_id); if (x) { delT.add(x); log.push(`Removed text ${o.text_id}`); } }
    else if (o.op === 'music' && S.music.length) {
      S.music.forEach((a) => { if (o.volume != null) a.vol = num(o.volume, 0, 1.5, a.vol); if (typeof o.fade === 'boolean') a.fade = o.fade; });
      log.push('Changed the music');
    }
  }
  S.clips = S.clips.filter((c) => !delC.has(c)); S.texts = S.texts.filter((x) => !delT.has(x));
  return log;
}

/**
 * Clip ideas from the AI ("best moments"): keep only usable ones.
 * Each becomes {start, end, title, why}, inside the video, 5 to 90 s long, not overlapping.
 */
export function validateClipSuggestions(list, dur, { min = 5, max = 90 } = {}) {
  const out = [];
  for (const c of Array.isArray(list) ? list : []) {
    if (!c || typeof c !== 'object') continue;
    let s = Number(c.start), e = Number(c.end);
    if (!Number.isFinite(s) || !Number.isFinite(e)) continue;
    s = clamp(s, 0, dur); e = clamp(e, 0, dur);
    if (e - s < min) continue;
    if (e - s > max) e = s + max;
    if (out.some((o) => s < o.end && e > o.start)) continue;
    out.push({ start: Math.round(s * 100) / 100, end: Math.round(e * 100) / 100, title: String(c.title || 'Clip').trim().slice(0, 60) || 'Clip', why: String(c.why || '').trim().slice(0, 160) });
  }
  return out.sort((a, b) => a.start - b.start);
}
