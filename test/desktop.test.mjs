// Desktop back end (src/) with Electron replaced by a small stand-in.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const Module = require('node:module');
const ud = mkdtempSync(join(tmpdir(), 'lazyedit-ud-'));
const handlers = {};
const fakeElectron = {
  app: { getPath: () => ud, whenReady: () => new Promise(() => {}), on() {} },
  ipcMain: { handle: (n, f) => { handlers[n] = f; } },
  safeStorage: { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from('ENC:' + Buffer.from(s).toString('base64')), decryptString: (b) => Buffer.from(b.toString().slice(4), 'base64').toString() },
  BrowserWindow: Object.assign(function () {}, { fromWebContents: () => null }), dialog: { showSaveDialog: async () => ({ canceled: true }) }, shell: {},
};
const load0 = Module._load;
Module._load = function (r, ...a) { return r === 'electron' ? fakeElectron : load0.call(this, r, ...a); };
process.env.FFMPEG_PATH = 'ffmpeg';
const { pcm } = require('../src/captions.js');
require('../src/ai.js');
require('../src/media.js');
const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;

test('captions: decodes a file to 16 kHz mono samples', { skip: !hasFfmpeg && 'ffmpeg not installed' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'lazyedit-'));
  const withSound = join(dir, 'a.mp4'), silent = join(dir, 'b.mp4');
  spawnSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=s=64x64:d=2', '-f', 'lavfi', '-i', 'sine=f=300:d=2', '-shortest', '-c:v', 'libx264', '-c:a', 'aac', withSound]);
  spawnSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=s=64x64:d=1', '-c:v', 'libx264', silent]);
  const a = await pcm(withSound);
  assert.ok(a instanceof Float32Array);
  assert.ok(Math.abs(a.length - 32000) < 2000, `got ${a.length} samples`);
  assert.ok(Math.max(...a.subarray(8000, 9000)) > 0.1, 'has sound');
  assert.equal((await pcm(silent)).length, 0, 'a video with no sound track gives no samples');
  await assert.rejects(pcm(join(dir, 'missing.mp4')));
});

test('AI: request shapes, model lists, and keys that never reach the page or disk in plain text', async () => {
  const seen = []; const realFetch = global.fetch;
  global.fetch = async (url, init) => {
    seen.push({ url, headers: init.headers, body: init.body && JSON.parse(init.body) });
    const ok = (j) => new Response(JSON.stringify(j), { status: 200 });
    if (url.includes('anthropic.com/v1/messages')) return ok({ content: [{ type: 'text', text: '{"ok":true}' }] });
    if (url.includes('openai.com/v1/models')) return ok({ data: [{ id: 'gpt-x' }, { id: 'whisper-1' }, { id: 'text-embedding-3' }] });
    if (url.includes(':generateContent')) return ok({ candidates: [{ content: { parts: [{ text: '{"ok":true}' }] } }] });
    if (url.includes('localhost:11434/api/tags')) return ok({ models: [{ name: 'qwen2.5:7b' }] });
    if (url.includes('localhost:1')) throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
    return new Response('{"error":{"message":"bad key"}}', { status: 401 });
  };
  try {
    await handlers['ai:test'](null, { provider: 'anthropic', key: 'sk-1', model: 'claude-x' });
    const a = seen.at(-1);
    assert.equal(a.headers['anthropic-version'], '2026-10-21');
    assert.equal(a.headers['x-api-key'], 'sk-1');
    assert.equal(a.body.temperature, undefined, 'no temperature (rejected by the 2026-10-21 API)');
    assert.deepEqual(await handlers['ai:models'](null, { provider: 'openai', key: 'k' }), ['gpt-x'], 'speech and embedding models are hidden');
    await handlers['ai:test'](null, { provider: 'gemini', key: 'g', model: 'gemini-x' });
    assert.equal(seen.at(-1).headers['x-goog-api-key'], 'g');
    assert.deepEqual(await handlers['ai:models'](null, { provider: 'ollama' }), ['qwen2.5:7b']);
    await assert.rejects(handlers['ai:test'](null, { provider: 'openai', key: 'bad', model: 'm' }), /API key was rejected/);
    await assert.rejects(handlers['ai:models'](null, { provider: 'compat', base: 'http://localhost:1' }), /Can't reach that server/);
    const cfg = await handlers['ai:setConfig'](null, { provider: 'anthropic', model: 'claude-x', key: 'sk-ant-SECRET-9876' });
    assert.equal(cfg.providers.anthropic.keyHint, '9876');
    assert.ok(!JSON.stringify(cfg).includes('SECRET'), 'the page only sees the last 4 characters');
    assert.ok(!readFileSync(join(ud, 'ai-settings.json'), 'utf8').includes('SECRET'), 'not stored in plain text');
  } finally { global.fetch = realFetch; }
});

test('media jobs: probe, loudness envelope, scenes, preview copy, clip export, project save', { skip: !hasFfmpeg && 'ffmpeg not installed' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'lazyedit-media-')), src = join(dir, 'show.mp4');
  // 6 s: 2 s red + silence, 2 s blue + tone, 2 s green + silence
  spawnSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=red:s=320x180:d=2', '-f', 'lavfi', '-i', 'color=blue:s=320x180:d=2', '-f', 'lavfi', '-i', 'color=green:s=320x180:d=2',
    '-f', 'lavfi', '-i', "aevalsrc='0.5*sin(2*PI*300*t)*between(t,2,4)':s=44100:d=6", '-filter_complex', '[0:v][1:v][2:v]concat=n=3:v=1[v]', '-map', '[v]', '-map', '3:a', '-c:v', 'libx264', '-c:a', 'aac', src]);
  const events = [], e = { sender: { isDestroyed: () => false, send: (ch, d) => events.push([ch, d]) } };
  const info = await handlers['media:probe'](e, src);
  assert.equal(info.w, 320); assert.ok(Math.abs(info.dur - 6) < 0.1); assert.ok(info.audio);
  const { hop, env } = await handlers['media:envelope'](e, src);
  assert.equal(hop, 0.02); assert.ok(Math.abs(env.length - 300) < 5);
  assert.ok(env[150] > 0.1 && env[50] < 0.01 && env[250] < 0.01, 'loud only in the middle');
  const cuts = await handlers['media:scenes'](e, { path: src, job: 'j1' });
  assert.deepEqual(cuts.map(Math.round), [2, 4]);
  const proxy = await handlers['media:proxy'](e, { path: src, job: 'j2' });
  assert.ok(proxy.endsWith('-540.mp4')); assert.equal(await handlers['media:proxy'](e, { path: src, job: 'j3' }), proxy, 'made once, then reused');
  const outs = await handlers['clips:export'](e, { job: 'j4', folder: dir, format: '9:16', fill: 'crop', encoder: 'libx264', quality: 'small',
    items: [{ path: src, a: 0.5, b: 2.5, srcW: 320, srcH: 180, cx: 0.5, name: 'First / "best" bit' }, { path: src, a: 3, b: 5, srcW: 320, srcH: 180, name: 'Second' }] });
  assert.equal(outs.length, 2); assert.ok(outs[0].endsWith('01 First best bit.mp4'), outs[0]);
  assert.ok(events.some(([ch, d]) => ch === 'clips:progress' && d.i === 1 && d.pct === 100));
  const saved = await handlers['project:save'](e, { path: join(dir, 'p.lazyedit'), text: '{"app":"im-lazy-edit"}' });
  assert.equal(readFileSync(saved, 'utf8'), '{"app":"im-lazy-edit"}');
  assert.deepEqual(await handlers['media:exists'](e, [src, join(dir, 'nope.mp4'), null]), [true, false, false]);
});
