import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { S, newClip, newOverlay } from '../app/js/state.js';
import { audioPlan } from '../app/js/export-plan.js';

const require = createRequire(import.meta.url);
const { encoderArgs, atempo, volExpr, buildAudio, exportArgs } = require('../src/export-args.js');
const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;

/* ---------- audio plan (editor side) ---------- */
const media = (id, kind = 'video', path = '/f/' + id) => ({ id, kind, path, dur: 30 });
beforeEach(() => { S.media = []; S.clips = []; S.overlays = []; S.music = []; S.muteV = S.muteO = S.muteM = false; });

test('audio plan: clips, overlays and music, with keyframed volume', () => {
  S.media = [media('a'), media('b'), media('o'), media('s', 'audio'), media('img', 'image')];
  S.clips = [newClip(S.media[0], 1, 3), newClip(S.media[1], 0, 4, { speed: 2, kf: { vol: [{ t: 0, v: 1 }, { t: 2, v: 0 }] } }), newClip(S.media[4], 0, 3)];
  S.overlays = [newOverlay(S.media[2], 1, { in: 5, out: 9 })];
  S.music = [{ id: 'm', mid: 's', start: 0, in: 10, dur: 60, vol: 0.5, fade: true }];
  const { segs, missing } = audioPlan(7);
  assert.equal(missing, 0);
  assert.deepEqual(segs.map((s) => s.path), ['/f/a', '/f/b', '/f/o', '/f/s'], 'photos have no sound');
  assert.equal(segs[1].at, 2); assert.deepEqual(segs[1].volKeys, [{ t: 0, v: 1 }, { t: 2, v: 0 }]);
  assert.equal(segs[2].at, 1); assert.equal(segs[2].in, 5);
  assert.equal(segs[3].out - segs[3].in, 7, 'music is cut at the end of the video');
});

test('audio plan: mutes, silent clips and files without a known path', () => {
  S.media = [media('a'), media('b', 'video', null), media('s', 'audio')];
  S.clips = [newClip(S.media[0], 0, 2, { vol: 0 }), newClip(S.media[1], 0, 2)];
  S.music = [{ id: 'm', mid: 's', start: 0, in: 0, dur: 4, vol: 1, fade: false }];
  let r = audioPlan(4);
  assert.equal(r.segs.length, 1); assert.equal(r.missing, 1);
  S.muteM = true; r = audioPlan(4);
  assert.equal(r.segs.length, 0);
});

/* ---------- ffmpeg arguments (desktop side) ---------- */
test('atempo chains for big speed changes', () => {
  assert.deepEqual(atempo(1), []);
  assert.deepEqual(atempo(1.5), ['atempo=1.5000']);
  // Every factor stays in ffmpeg's 0.5..2 range and together they make the speed
  const product = (s) => atempo(s).map((f) => Number(f.split('=')[1])).reduce((a, b) => a * b, 1);
  for (const s of [4, 3, 0.25, 0.3, 8]) {
    assert.ok(atempo(s).every((f) => { const v = Number(f.split('=')[1]); return v >= 0.5 && v <= 2; }), `range for ${s}`);
    assert.ok(Math.abs(product(s) - s) < 1e-3, `product for ${s}`);
  }
});

test('encoder args per GPU vendor and quality', () => {
  assert.ok(encoderArgs('h264_nvenc', 'high').includes('h264_nvenc'));
  assert.deepEqual(encoderArgs('libx264', 'small').slice(-4), ['-crf', '28', '-pix_fmt', 'yuv420p']);
  assert.ok(encoderArgs('h264_qsv', 'balanced').includes('nv12'));
  assert.ok(encoderArgs('anything-else').includes('libx264'), 'unknown falls back to CPU');
});

test('volume keyframes become a piecewise expression', () => {
  const e = volExpr([{ t: 0, v: 1 }, { t: 2, v: 0 }], 1);
  const ev = (t) => Function('t', 'lt', 'if_', 'return ' + e.replace(/if\(/g, 'if_(').replace(/lt\(t,/g, 'lt(t,'))(t, (a, b) => (a < b ? 1 : 0), (c, a, b) => (c ? a : b));
  assert.equal(ev(0), 1); assert.equal(ev(1), 0.5); assert.equal(ev(5), 0);
  assert.equal(volExpr(null, 0.7), '0.7000');
});

test('the audio graph numbers inputs correctly and mixes them', async () => {
  const segs = [
    { path: '/a', in: 1, out: 3, speed: 2, vol: 1, volKeys: null, at: 0, fade: false },
    { path: '/silent', in: 0, out: 2, speed: 1, vol: 1, volKeys: null, at: 1, fade: false },
    { path: '/b', in: 0, out: 3.5, speed: 1, vol: 0.8, volKeys: [{ t: 0, v: 0 }, { t: 1, v: 1 }], at: 0.5, fade: true },
  ];
  const r = await buildAudio(segs, 4, async (p) => p !== '/silent', () => true);
  assert.deepEqual(r.inputs, ['-i', '/a', '-i', '/b']);
  assert.match(r.graph, /^\[1:a\]atrim/);
  assert.match(r.graph, /\[2:a\]atrim.*volume=eval=frame:volume='if\(/);
  assert.match(r.graph, /amix=inputs=2/);
  assert.equal(await buildAudio([], 4, async () => true, () => true), null);
  const args = exportArgs({ width: 360, height: 640, fps: 30, encoder: 'libx264', quality: 'balanced', duration: 4, out: '/o.mp4' }, r);
  assert.equal(args.at(-1), '/o.mp4');
  assert.ok(args.includes('-filter_complex'));
});

test('ffmpeg accepts the generated graph and keyframed volume works', { skip: !hasFfmpeg && 'ffmpeg not installed' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'lazyedit-'));
  const tone = join(dir, 'tone.wav'), out = join(dir, 'out.mp4');
  spawnSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=f=440:d=4', tone]);
  const segs = [{ path: tone, in: 0, out: 4, speed: 1, vol: 1, volKeys: [{ t: 0, v: 1 }, { t: 1, v: 1 }, { t: 2, v: 0 }], at: 0, fade: false }];
  const audio = await buildAudio(segs, 4, async () => true, existsSync);
  const W = 64, H = 64, fps = 10, frames = Buffer.alloc(W * H * 4 * fps * 4, 128);
  const args = exportArgs({ width: W, height: H, fps, encoder: 'libx264', quality: 'small', duration: 4, out }, audio);
  const p = spawnSync('ffmpeg', args, { input: frames });
  assert.equal(p.status, 0, String(p.stderr));
  const loud = (ss) => {
    const r = spawnSync('ffmpeg', ['-hide_banner', '-ss', String(ss), '-t', '0.5', '-i', out, '-af', 'volumedetect', '-f', 'null', '-'], { encoding: 'utf8' });
    return Number((r.stderr.match(/mean_volume: (-?[\d.]+)/) || [])[1] ?? -99);
  };
  assert.ok(loud(0.2) > -25, 'loud before the fade');
  assert.ok(loud(3) < -60, 'silent after the volume key goes to 0');
});
