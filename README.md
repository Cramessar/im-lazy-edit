# im lazy edit for me

A short-video editor for your desktop. Cut, trim and split clips on a timeline, then add filters, effects, transitions, animated text, stickers and music. Lazy mode builds a whole edit for you.

**Lazy mode styles:** Hype, Action, Dance, Intrigue, Podcast, Vlog, Chill, Cinematic. Each one sets the pace, camera shake, effects, transitions, colour and the music/voice balance. The fast styles find your song's tempo and cut on the beat. To change a style, edit its numbers in the `STYLES` list in `app/index.html`.

**AI assistant (AI tab and the AI setup button):** describe the video you want, and the AI picks a Lazy mode style, tunes it, and changes clips, text and music. Works with:

| Provider | What you need |
|---|---|
| Claude (Anthropic) | API key from platform.claude.com |
| ChatGPT (OpenAI) | API key from platform.openai.com |
| Gemini (Google) | API key from aistudio.google.com |
| Ollama (local, free) | Ollama installed and a model pulled, e.g. `ollama pull llama3.1` |
| OpenAI-compatible | LM Studio, OpenRouter, vLLM, etc.: a server address and an optional key |

Keys are encrypted with your system keychain (`src/ai.js`) and never handed to the editor page. The AI only sees a summary (file names, lengths, brightness, tempo), not your footage. It answers with a JSON edit plan that the app checks value by value before applying, and Undo reverts it. To change how the AI is briefed, edit `aiSystem()` in `app/index.html`.

The desktop app exports with **ffmpeg** on your **graphics card** (NVIDIA, AMD or Intel) when it can, and on your **CPU** when it can't.

## Run it on your PC

1. Install **Node.js LTS** (version 20 or newer) from <https://nodejs.org>.
2. Open a terminal in this folder. On Windows: right-click the folder → *Open in Terminal*.
3. Run:

   ```
   npm install
   npm start
   ```

`npm install` also downloads a copy of ffmpeg for your system, so you don't need to install it yourself.

## Make an installer

```
npm run dist
```

The installer is written to `dist/`: an `.exe` on Windows, a `.dmg` on Mac, an `.AppImage` on Linux. You can only build for the system you're on. To get all three, push this repo to GitHub and run the **Build desktop app** workflow from the Actions tab.

The installers aren't code-signed, so Windows SmartScreen will warn the first time. Click *More info → Run anyway*. Signing needs a paid certificate; electron-builder's docs cover how to add one.

## How exporting works

```
editor (canvas)  ──frame N as raw pixels──►  Electron main process  ──stdin──►  ffmpeg
                                                                                  │  + reads your original video/music files
                                                                                  │  + mixes the sound (trim, speed, volume, fades)
                                                                                  ▼
                                                                         GPU or CPU encoder ─► .mp4
```

* The editor steps through the video **one frame at a time**: seek, draw, send. It never drops frames, and speed depends on your PC rather than real time.
* When you open the export window, the app **tests each GPU encoder** by encoding 3 tiny frames. Only the ones that work on your machine are listed:

  | Option | Hardware |
  |---|---|
  | NVIDIA GPU (NVENC) | GeForce / RTX / Quadro |
  | AMD GPU (AMF) | Radeon (Windows) |
  | Intel GPU (Quick Sync) | Intel integrated / Arc |
  | Apple GPU (VideoToolbox) | Macs |
  | CPU (x264) | Every computer: slowest, but always works |

* The canvas drawing (filters, effects, text) runs on the GPU too, through Chromium's accelerated canvas.

If a GPU you own isn't listed, update its graphics driver. To use your own ffmpeg build, set the `FFMPEG_PATH` environment variable to its path before `npm start`.

## Project layout

```
app/index.html     the editor: same code as the web version (works in a browser too)
src/main.js        desktop side: window, save dialogs, GPU detection, ffmpeg export
src/ai.js          AI providers: API calls, model lists, encrypted key storage
src/preload.js     the small, safe bridge between the editor and the desktop side
build/icon.png     app icon
.github/workflows  builds installers on GitHub
```

Inside `app/index.html` the script is split into numbered parts: 1 state, 2 render, 3 sync, 4 browser export, 5 ideas, snapping and autosave, 6 desktop export, 7 AI assistant.

## Known limits

* Video formats are limited to what Chromium can play: MP4 (H.264), WebM and MOV with H.264 work. HEVC depends on your hardware. ProRes and some phone formats won't open. Convert those first.
* Each frame goes from the editor to ffmpeg as raw pixels. At 1080×1920 that's about 8 MB per frame, so very long HD exports are limited by that transfer more than by the GPU.
* Text styles use Google Fonts. Offline, they fall back to system fonts.
* Autosave keeps projects in the app's own storage on this PC.

## Ideas for later

* Decode video with WebCodecs instead of seeking, for faster exports.
* Let ffmpeg do the compositing as well, so exports skip the canvas.
* Add a headless render server (this is where a Docker container would make sense).
* Add project files you can save and open (`.lazyedit`).

## License

MIT
