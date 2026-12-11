/* =====================================================================
   AI ASSISTANT
   The AI answers with a small JSON "edit plan" (pick a style, tune it, then
   a list of ops). plan.js checks every value and applies only what it
   understands. The STYLES list is the AI's playbook.
   Desktop: Claude / ChatGPT / Gemini with your key, Ollama, or any
   OpenAI-compatible server. Web: Claude through your Claude account.
   ===================================================================== */
import { S, mediaById, commit, selObj } from './state.js';
import { FILTERS, FX, TRANS, PRESETS } from './constants.js';
import { STYLES } from './styles.js';
import { len, layout, duration } from './timeline.js';
import { parsePlan, applySettings, applyOps } from './plan.js';
import { $, esc, cleanErr } from './util.js';
import { DESK } from './env.js';
import { refresh, toast } from './ui.js';
import { undo } from './edit.js';
import { L, applyStyle, autoEdit, renderStyles, renderTune } from './lazy.js';

let AIC = null, sampleFn = null, aiRun = 0, aiCtl = null, aiTick = 0, aiPhase = '';

export function aiReady() {
  if (DESK) { const p = AIC && AIC.providers[AIC.provider]; return !!(p && p.model && (!p.needsKey || p.hasKey)); }
  return !!sampleFn;
}
export function aiLabel() {
  if (DESK) { const p = AIC && AIC.providers[AIC.provider]; return p ? `${p.label} · ${p.model || 'no model'}` : 'Not set up'; }
  return sampleFn ? 'Claude (through your Claude account)' : 'Not available in this view';
}
function renderAIStatus() {
  const el = $('#aistat'); if (!el) return;
  el.innerHTML = `<i class="${aiReady() ? 'ok' : ''}"></i><span></span><button id="aichg">${aiReady() ? 'Change' : 'Set up'}</button>`;
  el.querySelector('span').textContent = aiLabel();
}
async function refreshAIConfig() { if (DESK) { try { AIC = await DESK.ai.getConfig(); } catch { AIC = null; } } renderAIStatus(); }

/* ---------- What the AI is told ---------- */
export function aiSystem() {
  const styles = Object.entries(STYLES).map(([k, s]) => `- "${k}" (${s.name}): ${s.desc}. ` +
    (s.beat ? `Cuts on the song's beat, ${Array.isArray(s.beats) ? s.beats.join(' or ') : s.beats} beats per cut` : `About ${s.len}s per cut`) +
    `; camera shake ${s.shake}; effects ${s.fxl}${s.fx.length ? ' (' + [...new Set(s.fx)].join(', ') + ')' : ''}${s.fxAll ? ', ' + s.fxAll + ' on every cut' : ''}` +
    `; transitions ${[...new Set(s.trans)].join('/')}; filter ${s.filter}; music ${Math.round(s.music * 100)}%, clip sound ${Math.round(s.clip * 100)}%` +
    `${s.keepAll ? '; keeps whole takes in order' : ''}${s.speeds.some((v) => v !== 1) ? '; speeds ' + s.speeds.join('/') : ''}.`).join('\n');
  return `You are the AI editor inside "im lazy edit for me", a short-video editor. You plan edits and change the timeline.
You cannot see or hear the footage. You only get a project summary: file names, lengths, brightness (0 dark to 1 bright), colourfulness (0 grey to 1 vivid) and the song tempo.

STYLES (recipes the app builds automatically; this is your playbook):
${styles}

ALLOWED VALUES
filters: ${Object.keys(FILTERS).join(', ')}
effects: ${FX.join(', ')} (punch = zoom hit at the cut; pulse and flicker hit on the beat)
transitions (into a clip): ${TRANS.join(', ')}
text styles: ${Object.keys(PRESETS).join(', ')}
per clip: speed 0.25-4, shake 0-1, volume 0-2, brightness 0.3-2, contrast 0.3-2, saturation 0-3, zoom 1-3

ANSWER FORMAT: one JSON object and nothing else.
Fields:
- "reply": one or two friendly sentences for the user: what you did and why.
- "rebuild": true to build a new edit from a style, false to change the current timeline.
- "style": a style key from the list (required when rebuild is true).
- "settings": {"pace": 0.5-2, "music": 0-1, "clipSound": 0-1, "shake": "off"|"subtle"|"strong", "effects": "off"|"some"|"lots", "beat": true|false, "length": 15|30|60|0 (0 = any), "order": "import"|"shuffle"}. Only include what you want to change from the style's defaults.
- "title": short title text. "outro": short ending text, or "" for none.
- "ops": a list of changes applied after any rebuild. Clips and texts are numbered from 1 as in the summary. After a rebuild the new clip numbers are unknown, so use "all".
  {"op":"clip","clip":3 or "all","set":{"filter":"…","fx":"…","transition":"…","speed":1,"shake":0.3,"volume":1,"brightness":1,"contrast":1,"saturation":1,"zoom":1}}
  {"op":"delete_clip","clip":2}
  {"op":"move_clip","clip":4,"to":1}
  {"op":"add_text","text":"…","start":0,"duration":3,"style":"sub","y":0.8}
  {"op":"edit_text","text_id":1,"text":"…","start":0,"duration":3}
  {"op":"delete_text","text_id":1}
  {"op":"music","volume":0.8,"fade":true}

Example: {"reply":"Went with Hype at a quicker pace and strong shake for your gym clips.","rebuild":true,"style":"hype","settings":{"pace":1.3,"shake":"strong","length":30},"title":"LEG DAY","outro":"see you tomorrow","ops":[]}

RULES
- Pick the style whose recipe best fits the request and the footage. Tune it with settings and ops; don't invent new values.
- With no timeline yet, or when asked for a new edit, set "rebuild": true. For small changes, set "rebuild": false and use ops.
- Keep text short (under 8 words) and in the user's language.
- Captions from speech are made with the Auto captions button in the Text tab, not by you. Picture-in-picture overlays are added from the Overlay track.
- If asked for something the app can't do (removing backgrounds, changing what's in the footage), say so in "reply" and do what you can.`;
}
export function projectSummary() {
  layout();
  const r = (v) => Math.round(v * 100) / 100;
  let media = S.media.filter((m) => !m.sample); if (!media.length) media = S.media;
  const texts = S.texts.filter((x) => !x.caption), caps = S.texts.length - texts.length;
  return {
    aspect: $('#aspect').value, length_seconds: r(duration()), song_tempo_bpm: S.beat ? Math.round(S.beat.bpm) : null, lazy_mode_style: L.style,
    media: media.map((m) => ({ name: m.name, kind: m.card ? 'blank card' : m.kind, seconds: m.kind === 'image' ? null : r(m.dur), brightness: m.lum != null ? r(m.lum) : undefined, colourfulness: m.sat != null ? r(m.sat) : undefined })),
    clips: S.clips.map((c, i) => { const m = mediaById(c.mid); return { clip: i + 1, source: m ? m.name : '?', start: r(c._s), seconds: r(len(c)), filter: c.filter, fx: c.fx, transition: c.trans, speed: c.speed, shake: r(c.shake || 0), volume: r(c.vol) }; }),
    texts: S.texts.map((x, i) => (x.caption ? null : { text_id: i + 1, text: x.text, start: r(x.start), seconds: r(x.dur) })).filter(Boolean),
    auto_captions: caps, overlays: S.overlays.length,
    music: S.music.map((a) => ({ song: (mediaById(a.mid) || {}).name, start: r(a.start), seconds: r(a.dur), volume: r(a.vol) })),
  };
}

/** Run a plan: optional rebuild from a style, then ops. Returns the change log. */
async function applyPlan(p) {
  const log = []; let rebuilt = false;
  if (p && p.rebuild && STYLES[p.style]) {
    applyStyle(p.style); applySettings(L, p.settings);
    if (typeof p.title === 'string' && p.title.trim()) $('#ltitle').value = p.title.trim().slice(0, 60);
    renderStyles(); renderTune();
    if (await autoEdit(false, { outro: typeof p.outro === 'string' ? p.outro.trim().slice(0, 40) : undefined })) { rebuilt = true; log.push(`Built ${/^[AEIOU]/.test(STYLES[p.style].name) ? 'an' : 'a'} ${STYLES[p.style].name} edit`); }
  }
  const ops = p && Array.isArray(p.ops) ? p.ops : [];
  if (ops.length) { if (!rebuilt) commit(); applyOps(ops, log); if (S.sel && !selObj()) S.sel = null; refresh(); }
  return log;
}

/* ---------- Asking ---------- */
export async function aiAsk(system, user) {
  if (DESK) return DESK.ai.chat({ system, user });
  if (sampleFn) { aiCtl = new AbortController(); const r = await sampleFn(system + '\n\n' + user, { signal: aiCtl.signal, cache: false }); return r.text; }
  throw new Error('AI is not available here.');
}
const SAMPLE_ERR = { not_granted: 'You chose not to let this page use Claude. Reload the page to be asked again.', rate_limited: "You've hit a usage limit. Try again in a bit.", session_expired: 'Sign in to Claude again, then retry.', sampling_disabled: "Claude isn't available for this account.", refused: 'Claude declined that request. Try rewording it.' };

function aiWorking(on) {
  clearInterval(aiTick);
  $('#aibusy').hidden = !on; $('#aigo').disabled = on; $('#aigo').textContent = on ? 'Working…' : 'Ask AI';
  if (!on) return;
  const t0 = Date.now(), who = aiLabel(), local = DESK && AIC && (AIC.provider === 'ollama' || AIC.provider === 'compat');
  $('#aiout').innerHTML = '<div class="aiw"><b>AI is working on your edit</b><p id="aiws"></p><div class="aibar"><i></i></div><button id="aistop">Stop</button></div>';
  const upd = () => {
    const s = Math.floor((Date.now() - t0) / 1000), phase = aiPhase || 'Waiting for ' + who;
    const tip = s >= 15 && !aiPhase ? (local ? ' · local models can take a minute or two' : ' · bigger requests take longer') : '';
    $('#aiws').textContent = `${phase} · ${s}s${tip}`; $('#aibt').textContent = `${aiPhase || 'AI is working'}… ${s}s`;
  };
  upd(); aiTick = setInterval(upd, 500);
  // Bring the card into view by scrolling only the side panel (scrolling the page would shift the editor)
  const side = $('#left'), o = $('#aiout');
  if (matchMedia('(max-width:960px)').matches) o.scrollIntoView({ block: 'nearest' });
  else { const r = o.getBoundingClientRect(), sr = side.getBoundingClientRect(); if (r.bottom > sr.bottom) side.scrollTop += r.bottom - sr.bottom + 12; }
}
function stopAI() { aiRun++; if (aiCtl) aiCtl.abort(); aiPhase = ''; aiWorking(false); const c = document.createElement('div'); c.className = 'aic'; c.textContent = 'Stopped. Nothing was changed.'; $('#aiout').replaceChildren(c); }
async function aiSend(text) {
  text = String(text || '').trim(); if (!text) return;
  if (!aiReady()) { openAISetup(); toast('Set up an AI provider first'); return; }
  const my = ++aiRun, out = $('#aiout');
  aiPhase = ''; aiWorking(true);
  try {
    const raw = await aiAsk(aiSystem(), 'PROJECT SUMMARY:\n' + JSON.stringify(projectSummary()) + '\n\nUSER REQUEST:\n' + text);
    if (my !== aiRun) return;
    aiPhase = 'Applying the changes';
    const plan = parsePlan(raw), log = await applyPlan(plan);
    if (my !== aiRun) return;
    const card = document.createElement('div'); card.className = 'aic';
    const p = document.createElement('p'); p.textContent = typeof plan.reply === 'string' && plan.reply.trim() ? plan.reply.trim() : 'Done.'; card.append(p);
    if (log.length) {
      const ul = document.createElement('ul'); log.forEach((l) => { const li = document.createElement('li'); li.textContent = l; ul.append(li); }); card.append(ul);
      const u = document.createElement('button'); u.textContent = 'Undo these changes'; u.onclick = () => { undo(); u.disabled = true; u.textContent = 'Undone'; }; card.append(u);
    } else { const n = document.createElement('p'); n.className = 'mu'; n.textContent = 'No changes were made.'; card.append(n); }
    aiWorking(false); out.replaceChildren(card); toast('AI edit done');
  } catch (e) {
    if (my !== aiRun) return;
    const msg = (e && e.code && SAMPLE_ERR[e.code]) || cleanErr(e);
    aiWorking(false); const card = document.createElement('div'); card.className = 'aic err'; card.textContent = msg; out.replaceChildren(card);
  } finally { if (my === aiRun) { aiPhase = ''; clearInterval(aiTick); $('#aibusy').hidden = true; $('#aigo').disabled = false; $('#aigo').textContent = 'Ask AI'; } }
}

/* ---------- Setup window ---------- */
let setP = null; const modelCache = {};
function openAISetup() {
  const box = $('#aibox'); $('#aimodal').hidden = false;
  if (!DESK) {
    box.innerHTML = `<h3>AI setup</h3>
      <p>In the web version, the AI is <b>Claude, through your Claude account</b>. There's no key to enter, and Claude asks your permission the first time.</p>
      <p class="mu">API keys for Claude, ChatGPT or Gemini, and free local models through Ollama, work in the <b>desktop app</b>. A web page isn't allowed to contact other servers.</p>
      <p class="aist"><i class="${sampleFn ? 'ok' : ''}"></i><span>${sampleFn ? 'Claude is available here' : 'AI is not available in this view'}</span></p>
      <div class="row"><button class="pri" data-ai="close">Done</button></div>`;
    return;
  }
  setP = AIC ? AIC.provider : 'anthropic'; renderSetup();
}
function renderSetup(msg, ok) {
  const box = $('#aibox'), P = AIC.providers, p = P[setP];
  box.innerHTML = `<h3>AI setup</h3>
    <div class="provs">${Object.entries(P).map(([id, x]) => `<button data-prov="${id}" class="${id === setP ? 'on' : ''}"><b>${esc(x.label)}</b><small>${x.needsKey ? (x.hasKey ? 'key saved ••••' + esc(x.keyHint) : 'needs an API key') : id === 'ollama' ? 'runs on your PC' : 'LM Studio, OpenRouter, vLLM…'}</small></button>`).join('')}</div>
    ${p.needsKey || setP === 'compat' ? `<label class="fld">API key <input id="aikey" type="password" autocomplete="off" spellcheck="false" placeholder="${p.hasKey ? 'Saved ••••' + esc(p.keyHint) + ' (type to replace)' : setP === 'compat' ? 'Optional' : 'Paste your key'}"></label>` : ''}
    ${p.base != null ? `<label class="fld">Server <input id="aibase" value="${esc(p.base)}" spellcheck="false"></label>` : ''}
    <label class="fld">Model <span class="mrow"><select id="aimsel" aria-label="Model"></select><button data-ai="models" title="Look for models again">Refresh</button></span></label>
    <label class="fld" id="aiother" hidden>Model name <input id="aimodel" spellcheck="false" placeholder="type the exact model name"></label>
    <p class="mu" id="aimsg"></p>
    ${p.keyUrl ? `<p class="mu">Get a key: <a href="${p.keyUrl}" target="_blank" rel="noopener">${p.keyUrl.replace('https://', '')}</a>. Usage is billed by the provider.</p>` : ''}
    ${setP === 'ollama' ? '<p class="mu">Install Ollama from <a href="https://ollama.com" target="_blank" rel="noopener">ollama.com</a>, then run <code>ollama pull llama3.1</code> (or another model). Models that are good at JSON, like Llama 3.1 or Qwen, work best. Everything stays on your PC.</p>' : ''}
    <p class="mu">${AIC.encrypted ? 'Keys are encrypted with your system keychain and only sent to the provider you pick.' : "This system can't encrypt keys, so a key you enter is kept only until the app closes."}</p>
    <div class="row">${p.hasKey ? '<button data-ai="forget">Remove key</button>' : ''}<button data-ai="test">Test</button><button class="pri" data-ai="save">Save and use</button><button data-ai="close">Close</button></div>`;
  if (msg) { const m = $('#aimsg'); m.textContent = msg; m.className = ok ? 'okmsg' : 'errmsg'; }
  fillModels(modelCache[setP] || [], p.model);
  if (!modelCache[setP] && (setP === 'ollama' || setP === 'compat' || p.hasKey)) loadModels(); // look up installed / available models straight away
}
function fillModels(list, want) {
  const sel = $('#aimsel'); if (!sel) return;
  const cur = want !== undefined ? want : sel.value === '__other' ? $('#aimodel').value.trim() : sel.value;
  const all = [...new Set([...(cur ? [cur] : []), ...list])];
  sel.innerHTML = all.map((m) => `<option value="${esc(m)}">${esc(m)}${list.length && !list.includes(m) ? ' (not found)' : ''}</option>`).join('') + '<option value="__other">Other: type a name…</option>';
  sel.value = all.length ? cur || all[0] : '__other';
  $('#aiother').hidden = sel.value !== '__other';
}
async function loadModels() {
  const prov = setP, msg = $('#aimsg');
  msg.className = 'mu'; msg.textContent = prov === 'ollama' ? 'Looking for models installed in Ollama…' : 'Looking for models…';
  try {
    const list = await DESK.ai.models(formVals()); if (prov !== setP) return;
    modelCache[prov] = list; fillModels(list);
    const sel = $('#aimsel'), was = sel.value, swap = list.length && was !== '__other' && !list.includes(was);
    if (swap) { sel.value = list[0]; $('#aiother').hidden = true; } // the saved model isn't there: pick one that is
    msg.className = list.length ? 'okmsg' : 'errmsg';
    msg.textContent = swap ? `${was} isn't available here, so ${list[0]} is selected. ${list.length} model${list.length > 1 ? 's' : ''} found.` : list.length ? `Found ${list.length} model${list.length > 1 ? 's' : ''}. Pick one from the list.` : prov === 'ollama' ? 'Ollama has no models yet. Run ollama pull llama3.1 in a terminal, then Refresh.' : 'No models found.';
  } catch (err) { if (prov !== setP) return; msg.className = 'errmsg'; msg.textContent = cleanErr(err); }
}
const formVals = () => { const sel = $('#aimsel'); return { provider: setP, key: $('#aikey') ? $('#aikey').value.trim() : '', model: (!sel || sel.value === '__other' ? $('#aimodel').value : sel.value).trim(), base: $('#aibase') ? $('#aibase').value.trim() : undefined }; };

const QUICK = ['Plan an edit for my clips', 'Pick the best style for my footage', 'Make it more dramatic', 'Shorter and punchier', 'Calmer, less shake', 'Add a title and an ending'];
export function initAI() {
  $('#aiq').innerHTML = QUICK.map((q) => `<button data-q="${esc(q)}">${esc(q)}</button>`).join('');
  $('#aiq').addEventListener('click', (e) => { const b = e.target.closest('[data-q]'); if (b) { $('#aiin').value = b.dataset.q; aiSend(b.dataset.q); } });
  $('#aigo').addEventListener('click', () => aiSend($('#aiin').value));
  $('#aiin').addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); aiSend($('#aiin').value); } });
  $('#aiout').addEventListener('click', (e) => { if (e.target.closest('#aistop')) stopAI(); });
  $('#aistop2').addEventListener('click', stopAI);
  $('#aistat').addEventListener('click', (e) => { if (e.target.closest('#aichg')) openAISetup(); });
  $('#aiset').addEventListener('click', openAISetup);
  $('#aibox').addEventListener('change', (e) => {
    if (e.target.id === 'aibase' || e.target.id === 'aikey') { modelCache[setP] = null; loadModels(); return; }
    if (e.target.id === 'aimsel') { $('#aiother').hidden = e.target.value !== '__other'; if (e.target.value === '__other') $('#aimodel').focus(); }
  });
  $('#aibox').addEventListener('click', async (e) => {
    const pv = e.target.closest('[data-prov]'), b = e.target.closest('[data-ai]');
    if (pv) { setP = pv.dataset.prov; renderSetup(); return; }
    if (!b) return; const a = b.dataset.ai;
    if (a === 'close') { $('#aimodal').hidden = true; return; }
    if (!DESK) return;
    const v = formVals(), msg = $('#aimsg');
    try {
      if (a === 'models') { modelCache[setP] = null; await loadModels(); }
      else if (a === 'test') { msg.className = 'mu'; msg.textContent = 'Testing…'; const r = await DESK.ai.test(v); msg.className = 'okmsg'; msg.textContent = `It works. The model answered in ${(r.ms / 1000).toFixed(1)}s.`; }
      else if (a === 'save') { AIC = await DESK.ai.setConfig({ provider: v.provider, model: v.model, base: v.base, key: v.key || undefined }); renderAIStatus(); $('#aimodal').hidden = true; toast('AI set up: ' + aiLabel()); }
      else if (a === 'forget') { AIC = await DESK.ai.setConfig({ provider: setP, clearKey: true }); renderAIStatus(); renderSetup('Key removed.', true); }
    } catch (err) { msg.className = 'errmsg'; msg.textContent = cleanErr(err); }
  });
  if (DESK) refreshAIConfig();
  else (async () => { try { if (window.claude && window.claude.use) sampleFn = await window.claude.use('sample'); } catch { sampleFn = null; } renderAIStatus(); })();
  renderAIStatus();
}
