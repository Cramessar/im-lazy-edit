// ============================================================================
// AI providers for the desktop app.
//
// The editor page never sees your API keys. It asks this file (through the
// preload bridge) to "chat", and this file talks to the provider you picked.
// Keys are encrypted with your system keychain (Electron safeStorage)
// and saved in the app's settings folder. Requests go only to the provider you chose.
// ============================================================================
const { app, ipcMain, safeStorage } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

// Default models are only a starting point: "Load models" in the app lists
// what your key or Ollama install actually has.
const PROVIDERS = {
  anthropic: { label: 'Claude (Anthropic)', needsKey: true, model: 'claude-sonnet-5-5', keyUrl: 'https://platform.claude.com' },
  openai: { label: 'ChatGPT (OpenAI)', needsKey: true, model: 'gpt-6.2-sol', keyUrl: 'https://platform.openai.com/api-keys' },
  gemini: { label: 'Gemini (Google)', needsKey: true, model: 'gemini-3.8-flash', keyUrl: 'https://aistudio.google.com/apikey' },
  ollama: { label: 'Ollama (local, free)', needsKey: false, model: 'llama3.1', base: 'http://localhost:11434' },
  compat: { label: 'OpenAI-compatible server', needsKey: false, model: '', base: 'http://localhost:1234/v1' },
};

// ---------- Settings file ---------------------------------------------------
const file = () => path.join(app.getPath('userData'), 'ai-settings.json');
const memoryKeys = {}; // used only when the system can't encrypt (some Linux setups)
let cfg = null;

function load() {
  if (cfg) return cfg;
  try { cfg = JSON.parse(fs.readFileSync(file(), 'utf8')); } catch { cfg = {}; }
  cfg.provider = PROVIDERS[cfg.provider] ? cfg.provider : 'anthropic';
  cfg.models = cfg.models || {};
  cfg.bases = cfg.bases || {};
  cfg.keys = cfg.keys || {};
  return cfg;
}
function save() {
  fs.mkdirSync(path.dirname(file()), { recursive: true });
  fs.writeFileSync(file(), JSON.stringify(cfg, null, 2));
}
function getKey(p) {
  const c = load();
  if (memoryKeys[p]) return memoryKeys[p];
  if (!c.keys[p]) return '';
  try { return safeStorage.decryptString(Buffer.from(c.keys[p], 'base64')); } catch { return ''; }
}
function setKey(p, key) {
  const c = load();
  if (!key) { delete c.keys[p]; delete memoryKeys[p]; return; }
  if (safeStorage.isEncryptionAvailable()) {
    c.keys[p] = safeStorage.encryptString(key).toString('base64');
  } else {
    memoryKeys[p] = key; // kept until the app closes, never written to disk
  }
}
const modelOf = (p) => load().models[p] ?? PROVIDERS[p].model;
const baseOf = (p) => (load().bases[p] || PROVIDERS[p].base || '').replace(/\/+$/, '');

// What the page is allowed to know: no keys, only the last 4 characters.
function publicConfig() {
  const c = load();
  const providers = {};
  for (const [id, p] of Object.entries(PROVIDERS)) {
    const k = getKey(id);
    providers[id] = { label: p.label, needsKey: p.needsKey, keyUrl: p.keyUrl || null, model: modelOf(id), base: p.base ? baseOf(id) : null, hasKey: !!k, keyHint: k ? k.slice(-4) : '' };
  }
  return { provider: c.provider, providers, encrypted: safeStorage.isEncryptionAvailable() };
}

// ---------- HTTP helpers ----------------------------------------------------
function friendly(p, e) {
  if (e && e.name === 'TimeoutError') return 'The AI took too long to answer. Try again, or a faster model.';
  // fetch throws a TypeError for any network-level failure (refused, DNS, offline)
  if (e && (e.name === 'TypeError' || (e.cause && /ECONN|ENOTFOUND|EAI_AGAIN/.test(String(e.cause.code))))) {
    if (p === 'ollama') return "Can't reach Ollama. Make sure it's installed and running (it starts with the Ollama app).";
    if (p === 'compat') return "Can't reach that server. Check the address and that the server is running.";
    return "Can't reach the provider. Check your internet connection.";
  }
  return (e && e.message) || 'Something went wrong talking to the AI.';
}
async function http(p, method, url, headers, body, ms) {
  let res;
  try {
    res = await fetch(url, {
      method,
      headers: { 'content-type': 'application/json', ...headers },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(ms),
    });
  } catch (e) {
    throw new Error(friendly(p, e));
  }
  const txt = await res.text();
  let j = null;
  try { j = JSON.parse(txt); } catch { /* not JSON */ }
  if (!res.ok) {
    const msg = (j && (j.error && (j.error.message || j.error))) || txt.slice(0, 300) || res.statusText;
    if (res.status === 401 || res.status === 403) throw new Error('The API key was rejected: ' + msg);
    if (res.status === 404) throw new Error('Not found. Check the model name: ' + msg);
    if (res.status === 429) throw new Error('Rate limit or no credit left on this key: ' + msg);
    throw new Error(`${res.status}: ${msg}`);
  }
  return j;
}

// ---------- The four API shapes ---------------------------------------------
async function chat(p, system, user, opts = {}) {
  const key = opts.key || getKey(p);
  const model = opts.model || modelOf(p);
  const base = opts.base ? opts.base.replace(/\/+$/, '') : baseOf(p);
  if (PROVIDERS[p].needsKey && !key) throw new Error('Add your API key first.');
  if (!model) throw new Error('Pick a model first.');
  const slow = p === 'ollama' || p === 'compat' ? 300000 : 120000; // local models can be slow

  if (p === 'anthropic') {
    const j = await http(p, 'POST', 'https://api.anthropic.com/v1/messages',
      { 'x-api-key': key, 'anthropic-version': '2026-10-21' },
      { model, max_tokens: 4096, system, messages: [{ role: 'user', content: user }] }, slow);
    return (j.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
  }
  if (p === 'openai' || p === 'compat') {
    const j = await http(p, 'POST', (p === 'openai' ? 'https://api.openai.com/v1' : base) + '/chat/completions',
      key ? { Authorization: 'Bearer ' + key } : {},
      {
        model,
        messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
        ...(p === 'openai' ? { response_format: { type: 'json_object' } } : {}),
      }, slow);
    return j.choices && j.choices[0] && j.choices[0].message ? j.choices[0].message.content : '';
  }
  if (p === 'gemini') {
    const j = await http(p, 'POST', `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      { 'x-goog-api-key': key },
      {
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: [{ text: user }] }],
        generationConfig: { responseMimeType: 'application/json' },
      }, slow);
    const parts = j.candidates && j.candidates[0] && j.candidates[0].content ? j.candidates[0].content.parts : [];
    return (parts || []).map((x) => x.text || '').join('');
  }
  if (p === 'ollama') {
    const j = await http(p, 'POST', base + '/api/chat', {},
      { model, stream: false, format: 'json', messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }, slow);
    return j.message ? j.message.content : '';
  }
  throw new Error('Unknown provider');
}

async function listModels(p, key, base) {
  key = key || getKey(p);
  base = (base || baseOf(p)).replace(/\/+$/, '');
  if (PROVIDERS[p].needsKey && !key) throw new Error('Add your API key first.');
  if (p === 'anthropic') {
    const j = await http(p, 'GET', 'https://api.anthropic.com/v1/models?limit=100', { 'x-api-key': key, 'anthropic-version': '2026-10-21' }, null, 20000);
    return (j.data || []).map((m) => m.id);
  }
  if (p === 'openai' || p === 'compat') {
    const j = await http(p, 'GET', (p === 'openai' ? 'https://api.openai.com/v1' : base) + '/models', key ? { Authorization: 'Bearer ' + key } : {}, null, 20000);
    const skip = /(embed|tts|whisper|dall-e|image|audio|realtime|moderation|transcribe|search|babbage|davinci)/i;
    return (j.data || []).map((m) => m.id).filter((id) => p === 'compat' || !skip.test(id)).sort();
  }
  if (p === 'gemini') {
    const j = await http(p, 'GET', 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', { 'x-goog-api-key': key }, null, 20000);
    return (j.models || []).filter((m) => (m.supportedGenerationMethods || []).includes('generateContent')).map((m) => m.name.replace(/^models\//, ''));
  }
  if (p === 'ollama') {
    const j = await http(p, 'GET', base + '/api/tags', {}, null, 10000);
    return (j.models || []).map((m) => m.name);
  }
  return [];
}

// ---------- IPC -------------------------------------------------------------
ipcMain.handle('ai:getConfig', () => publicConfig());

ipcMain.handle('ai:setConfig', (_e, o) => {
  const c = load();
  if (!o || !PROVIDERS[o.provider]) throw new Error('Unknown provider');
  c.provider = o.provider;
  if (typeof o.model === 'string') c.models[o.provider] = o.model.trim();
  if (typeof o.base === 'string' && PROVIDERS[o.provider].base) c.bases[o.provider] = o.base.trim();
  if (o.clearKey) setKey(o.provider, '');
  else if (typeof o.key === 'string' && o.key.trim()) setKey(o.provider, o.key.trim());
  save();
  return publicConfig();
});

ipcMain.handle('ai:models', (_e, o) => listModels(o.provider, o.key, o.base));

ipcMain.handle('ai:test', async (_e, o) => {
  const t0 = Date.now();
  const text = await chat(o.provider, 'You are a connection test. Reply with JSON only.', 'Reply with exactly {"ok":true}', { key: o.key, model: o.model, base: o.base });
  if (!/ok/i.test(text || '')) throw new Error('Connected, but the model gave an empty or odd answer: ' + String(text).slice(0, 120));
  return { ms: Date.now() - t0 };
});

ipcMain.handle('ai:chat', (_e, o) => chat(load().provider, String(o.system || ''), String(o.user || '')));

module.exports = { PROVIDERS };
