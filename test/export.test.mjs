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

/* ---------- Clipper exports, preview copies, scenes, loudness (real ffmpeg) ---------- */
const { clipArgs, proxyArgs, sceneArgs, parseScenes, reframe, loudnormFilter, voiceFilters } = require('../src/export-args.js');
const probe = (f) => {
  const r = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,width,height:format=duration', '-of', 'json', f], { encoding: 'utf8' });
  const j = JSON.parse(r.stdout); const v = j.streams.find((s) => s.codec_type === 'video'), a = j.streams.find((s) => s.codec_type === 'audio');
  return { w: v && v.width, h: v && v.height, audio: !!a, dur: Number(j.format.duration) };
};
let SRC = null;
const src = () => {
  if (SRC) return SRC;
  const dir = mkdtempSync(join(tmpdir(), 'lazyclip-'));
  SRC = { dir, file: join(dir, 'wide.mp4') };
  // 12 s, 640x360, three different colour scenes, quiet tone
  spawnSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=red:s=640x360:d=4', '-f', 'lavfi', '-i', 'color=blue:s=640x360:d=4', '-f', 'lavfi', '-i', 'color=green:s=640x360:d=4',
    '-f', 'lavfi', '-i', 'sine=f=300:d=12', '-filter_complex', '[0:v][1:v][2:v]concat=n=3:v=1[v];[3:a]volume=0.05[a]', '-map', '[v]', '-map', '[a]', '-c:v', 'libx264', '-g', '48', '-c:a', 'aac', SRC.file]);
  return SRC;
};
const run = (args) => { const r = spawnSync('ffmpeg', args, { encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r; };

test('reframe picks the right crop for wide and tall sources', () => {
  assert.equal(reframe({ srcW: 1920, srcH: 1080, format: '9:16', cx: 0 }).vf, 'crop=608:1080:0:0,scale=1080:1920,setsar=1');
  assert.equal(reframe({ srcW: 1920, srcH: 1080, format: '9:16', cx: 1 }).vf, 'crop=608:1080:1312:0,scale=1080:1920,setsar=1');
  assert.match(reframe({ srcW: 1080, srcH: 1920, format: '16:9' }).vf, /^crop=1080:608:0:656/);
  assert.equal(reframe({ srcW: 1920, srcH: 1080, format: 'original' }), null);
  assert.ok(reframe({ srcW: 1920, srcH: 1080, format: '1:1', fill: 'blur' }).complex.includes('boxblur'));
  assert.equal(loudnormFilter('nope'), null); assert.deepEqual(voiceFilters('off'), []);
});

test('clip export: vertical crop, blurred fill, square, fast copy', { skip: !hasFfmpeg && 'ffmpeg not installed' }, () => {
  const { dir, file } = src(), base = { path: file, a: 2, b: 7, srcW: 640, srcH: 360, encoder: 'libx264', quality: 'small' };
  const cases = [
    [{ format: '9:16', fill: 'crop', cx: 0.25 }, 1080, 1920],
    [{ format: '9:16', fill: 'blur' }, 1080, 1920],
    [{ format: '1:1' }, 1080, 1080],
    [{ format: 'original' }, 640, 360],
  ];
  cases.forEach(([o, w, h], i) => {
    const out = join(dir, `c${i}.mp4`); run(clipArgs({ ...base, ...o, out }));
    const p = probe(out);
    assert.equal(p.w, w); assert.equal(p.h, h); assert.ok(p.audio, 'keeps the sound'); assert.ok(Math.abs(p.dur - 5) < 0.15, `duration ${p.dur}`);
  });
  const fast = join(dir, 'fast.mp4'), args = clipArgs({ ...base, format: 'original', fast: true, out: fast });
  assert.ok(args.includes('copy')); run(args);
  assert.ok(Math.abs(probe(fast).dur - 5) < 2.2, 'copy cuts land near the request (on a keyframe)');
});

test('loudness target and voice cleanup reach the file', { skip: !hasFfmpeg && 'ffmpeg not installed' }, () => {
  const { dir, file } = src(), out = join(dir, 'loud.mp4');
  run(clipArgs({ path: file, a: 0, b: 10, srcW: 640, srcH: 360, format: 'original', encoder: 'libx264', quality: 'small', loudness: 'social', voice: 'light', out }));
  const r = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-i', out, '-af', 'ebur128', '-f', 'null', '-'], { encoding: 'utf8' });
  const I = Number((r.stderr.match(/Summary:[\s\S]*?I:\s*(-?[\d.]+) LUFS/) || [])[1]);
  assert.ok(Math.abs(I - -14) < 3, `integrated loudness ${I} LUFS, target -14`);
});

test('preview copies: small 540p proxy and a full playable copy', { skip: !hasFfmpeg && 'ffmpeg not installed' }, () => {
  const { dir, file } = src();
  run(proxyArgs(file, join(dir, 'proxy.mp4')));
  const p = probe(join(dir, 'proxy.mp4')); assert.equal(p.h, 540); assert.equal(p.w, 960); assert.ok(p.audio);
  run(proxyArgs(file, join(dir, 'full.mp4'), { full: true }));
  assert.equal(probe(join(dir, 'full.mp4')).w, 640, 'full copy keeps the size');
});

test('scene detection finds the two cuts', { skip: !hasFfmpeg && 'ffmpeg not installed' }, () => {
  const { file } = src(), r = spawnSync('ffmpeg', sceneArgs(file), { encoding: 'utf8' });
  assert.equal(r.status, 0);
  const cuts = parseScenes(r.stderr);
  assert.equal(cuts.length, 2, `cuts ${cuts}`);
  assert.ok(Math.abs(cuts[0] - 4) < 0.1 && Math.abs(cuts[1] - 8) < 0.1);
});
