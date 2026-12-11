# im lazy edit for me

A short-video editor for your desktop. Cut, trim and split clips on a timeline, stack **picture-in-picture overlays**, animate anything with **keyframes**, add filters, effects, transitions, text, stickers, music and **auto-captions**, and export on your **GPU**. Lazy mode builds a whole edit from a style, and the AI assistant makes edits from a plain request.

## Run it on your PC

1. Install **Node.js LTS** (version 20 or newer) from <https://nodejs.org>.
2. Open a terminal in this folder. On Windows: right-click the folder → *Open in Terminal*.
3. Run:

   ```
   npm install
   npm start
   ```

`npm install` also downloads ffmpeg and the speech-recognition engine for your system. Nothing else needs installing.

| Command | What it does |
|---|---|
| `npm start` | Open the desktop app |
| `npm test` | Run the test suite (no install needed) |
| `npm run serve` | Open the editor in a browser at http://localhost:5173. Handy while changing the interface. The desktop-only features are switched off there. |
| `npm run dist` | Build an installer into `dist/` |

## Features

**Timeline:** four tracks: Video (the main track, magnetic), Overlay, Text and Music. You can drag to reorder or move, drag edges to trim, split (S), duplicate (Ctrl+D) and undo (Ctrl+Z). Blocks snap to the playhead and to each other, and overlapping blocks stack into rows.

**Overlays (picture-in-picture):** put any clip or photo on top of the main video. You can drag it on the preview, or drag its corner to resize it. It has rotation, opacity, three shapes (none, rounded, circle), a drop shadow, seven blend modes and an entrance animation, and it plays its own sound. A clip can move between the main track and the overlay track.

**Keyframes:** tap ◆ next to a setting to animate it. Then move the playhead and change the value, and a new key is added automatically. You can also press K to keyframe the last setting you changed. These settings can be animated:

- **main clips:** zoom, position, brightness and volume
- **overlays:** position, size, rotation, opacity and volume
- **text:** position, size and opacity

Diamonds on the timeline show where the keys are. Volume changes in a straight line, like a fader, and everything else eases in and out. Splitting, trimming and joining keep the animation where it was.

**Auto-captions (desktop):** Whisper listens to your clips on your own PC and writes captions word by word, in four looks: karaoke highlight, bold box, word pop and clean. On Windows it uses your GPU through DirectML and falls back to the CPU. The speech model downloads once (150 MB to 950 MB, depending on the quality you pick). Each file is only heard once, so you can re-trim clips and generate again instantly. Tap a caption to fix a word.

**Lazy mode styles:** Hype, Action, Dance, Intrigue, Podcast, Vlog, Chill and Cinematic. Each one sets the pace, camera shake, effects, transitions, colour and the music/voice balance. The fast styles find your song's tempo and cut on the beat. To change a style, edit `app/js/styles.js`.

**AI assistant:** works with Claude, ChatGPT, Gemini, local Ollama models or any OpenAI-compatible server. It answers with a JSON edit plan, and the app checks every value before applying it. Keys are encrypted with your system keychain (`src/ai.js`) and never reach the editor page.

**GPU export:** frames go one by one to ffmpeg, which encodes with NVIDIA NVENC, AMD AMF, Intel Quick Sync, Apple VideoToolbox or the CPU. The app tests which encoders actually work on your machine. Sound is mixed from your original files, including volume keyframes.

## How the code is organised

The editor is plain JavaScript modules with no build step. They run as they are in the desktop app and in a browser.

```
app/
  index.html            page markup
  css/editor.css        all styles
  js/
    main.js             start-up (read this first: it lists every module)
    ── pure logic, no page code, tested in Node ──
    state.js            everything the editor knows (S), undo/redo
    timeline.js         clip positions, lengths, stacking, snapping
    keyframes.js        animation between keys
    beats.js            tempo detection for beat-cut edits
    plan.js             checking and applying AI edit plans
    captions-core.js    splitting audio, placing words, grouping captions
    export-plan.js      what ffmpeg needs to rebuild the sound
    project.js          save-file versions and upgrades
    constants.js, styles.js, util.js
    ── on screen ──
    render.js           draws a frame (clips, overlays, text, captions)
    playback.js         the clock + keeping video/audio players in step
    timeline-ui.js      the timeline panel         inspector.js   right panel
    stage.js            dragging on the preview    guide.js       ideas + Next bar
    edit.js, media.js, lazy.js, ai.js, captions.js, exporter.js, storage.js, ui.js
src/                    desktop side (Electron)
  main.js               window, dialogs, GPU detection, export jobs
  export-args.js        ffmpeg command builder (tested)
  ai.js                 AI providers and encrypted keys
  captions.js           Whisper speech recognition
  preload.js            the small, safe bridge between the page and the desktop side
test/                   49 tests: node --test
```

**Adding a feature:** put the maths in a pure module and test it in `test/`, then wire it up in an on-screen module. `npm test` runs on every push through GitHub Actions.

## Make an installer

`npm run dist` builds for the system you're on. To get Windows, Mac and Linux installers, run the **Build desktop app** workflow from GitHub's Actions tab.

The installers aren't code-signed, so Windows SmartScreen will warn the first time. Click *More info → Run anyway*.

## Known limits

- **Video formats:** limited to what Chromium can play. MP4 (H.264), WebM and MOV with H.264 work. HEVC depends on your hardware.
- **Export speed:** each frame goes from the editor to ffmpeg as raw pixels. Very long HD exports are limited by that transfer more than by the GPU.
- **Caption timing:** word timings come from Whisper's timestamp model and are usually within a tenth of a second. If a model can't give word timings, captions are timed by phrase.
- **Offline use:** text styles use Google Fonts and fall back to system fonts offline. The first caption run needs internet to download the speech model.

## License

MIT
