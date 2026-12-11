// The bridge between the editor page and the desktop app.
// The page only gets these few functions, never full access to your PC.
const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('lazyDesktop', {
  // Real file path of a dropped or picked file, so ffmpeg can read its sound
  pathFor: (file) => {
    try { return webUtils.getPathForFile(file) || null; } catch { return null; }
  },
  encoders: () => ipcRenderer.invoke('export:encoders'),
  chooseSave: (name) => ipcRenderer.invoke('dialog:save', name),
  start: (options) => ipcRenderer.invoke('export:start', options),
  frame: (id, pixels) => ipcRenderer.invoke('export:frame', id, pixels),
  finish: (id) => ipcRenderer.invoke('export:finish', id),
  cancel: (id) => ipcRenderer.invoke('export:cancel', id),
  reveal: (file) => ipcRenderer.invoke('shell:reveal', file),
  // Files and media jobs (ffmpeg)
  media: {
    probe: (file) => ipcRenderer.invoke('media:probe', file),
    exists: (files) => ipcRenderer.invoke('media:exists', files),
    envelope: (file) => ipcRenderer.invoke('media:envelope', file),
    pcm: (file, sr) => ipcRenderer.invoke('media:pcm', file, sr),
    scenes: (o) => ipcRenderer.invoke('media:scenes', o),
    proxy: (o) => ipcRenderer.invoke('media:proxy', o),
    cancel: (job) => ipcRenderer.invoke('media:cancel', job),
    exportClips: (o) => ipcRenderer.invoke('clips:export', o),
    chooseFolder: (title) => ipcRenderer.invoke('dialog:folder', title),
    onProgress: (cb) => { const f = (_e, p) => cb(p); ipcRenderer.on('media:progress', f); ipcRenderer.on('clips:progress', f); return () => { ipcRenderer.removeListener('media:progress', f); ipcRenderer.removeListener('clips:progress', f); }; },
  },
  project: {
    save: (o) => ipcRenderer.invoke('project:save', o),
    open: () => ipcRenderer.invoke('project:open'),
  },
  // Auto-captions: Whisper runs in the desktop app, not in the page
  captions: {
    pcm: (file) => ipcRenderer.invoke('captions:pcm', file),
    load: (o) => ipcRenderer.invoke('captions:load', o),
    run: (o) => ipcRenderer.invoke('captions:run', o),
    onProgress: (cb) => { const f = (_e, p) => cb(p); ipcRenderer.on('captions:progress', f); return () => ipcRenderer.removeListener('captions:progress', f); },
  },
  // AI: the page can use the AI and change settings, but can never read a saved key
  ai: {
    getConfig: () => ipcRenderer.invoke('ai:getConfig'),
    setConfig: (o) => ipcRenderer.invoke('ai:setConfig', o),
    models: (o) => ipcRenderer.invoke('ai:models', o),
    test: (o) => ipcRenderer.invoke('ai:test', o),
    chat: (o) => ipcRenderer.invoke('ai:chat', o),
  },
});
