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

**Clipper (turn long videos into clips):** open **Clipper** at the top with a stream, podcast or long recording.

- You can watch with J/K/L (backward, stop, forward; press again for 2×, 4× or 8×), mark In with I and Out with O, and press Enter to add the clip. You can also drag on the waveform to mark a range. The marks snap to pauses and shot changes.
- The waveform shows the whole file, plus a zoomed strip for the minute around the playhead. Scroll the strip to zoom.
- **Find moments:** Loud moments (laughs, hype, shouting), Speech (where people talk), Shots (every camera cut, in the desktop app), and **AI best moments**. For AI best moments, Whisper transcribes the file on your PC and your AI picks clips that work on their own, each with a title and the reason it works.
- **Clip bin:** the bin is saved with the project. You can rename clips, preview them, and send one or all of them to the timeline.
- **Jump cut:** puts only the talking on the timeline and cuts every pause.
- **Export clips as separate files (desktop):** clips can be 9:16, 1:1, 4:5, 16:9 or the source shape. You can either crop (drag the box over the video to choose what shows) or fit the whole frame over a blurred copy. Options:
  - loudness made even to −14, −16 or −23 LUFS
  - optional voice clean-up
  - fast copy without re-encoding

**Projects:** Save (Ctrl+S), Save as (Ctrl+Shift+S) and Open (Ctrl+O) use `.lazyedit` files, which are plain JSON. Media is linked by path and never copied. If a file has moved, its clips stay on the timeline as "missing file" placeholders. Tap the file in Media to find it, or import a file with the same name, and everything reconnects. The browser version saves and opens `.lazyedit.json` downloads, and also autosaves in the browser.

**Smooth with big files (desktop):** files are opened straight from disk.
- **4K and very long videos:** these get a 540p preview copy in the background, so editing stays smooth. Exports always use the originals.
- **Formats the editor can't play** (HEVC from phones, for example): these are converted once into a playable copy.

Preview copies are kept in the app's folder and reused.

**Timeline:** four tracks: Video (the main track, magnetic), Overlay, Text and Music.
- Basic editing: you can drag to reorder or move, drag edges to trim, split (S), duplicate (Ctrl+D) and undo (Ctrl+Z).
- Snapping: blocks snap to the playhead, to markers and to each other, and overlapping blocks stack into rows. Clips and songs show their waveform.
- More editing tools:
  - **J/K/L** shuttle
  - **Q/W** trim the start or end to the playhead
  - **M** adds a marker; double-click a marker to remove it
  - **Ctrl/Shift+click** selects several items; **Alt+←/→** nudges them
  - **Shift+Z** fits the whole edit on screen
  - **Shift-drag on the ruler**, or **I/O** at the playhead, selects a stretch of time. **Delete** then cuts it out of every track and closes the gap, and **Keep only this** removes everything else.

**Audio:**
- **Duck under speech:** volume keyframes lower the music wherever someone talks. You can see and adjust each dip.
- **Cut out silences:** splits a clip at its pauses and removes them.
- **Voice clean-up (Clean up / + even out):** removes hum and hiss on export, and can also even out loud and quiet words.
- **Loudness:** you choose the loudness of the final mix in the export dialog. Music volume can be keyframed like everything else.

**Overlays (picture-in-picture):** put any clip or photo on top of the main video. You can drag it on the preview, or drag its corner to resize it. It has rotation, opacity, three shapes (none, rounded, circle), a drop shadow, seven blend modes and an entrance animation, and it plays its own sound. A clip can move between the main track and the overlay track.

**Keyframes:** tap ◆ next to a setting to animate it. Then move the playhead and change the value, and a new key is added automatically. You can also press K to keyframe the last setting you changed. These settings can be animated:

- **main clips:** zoom, position, brightness and volume
- **overlays:** position, size, rotation, opacity and volume
- **text:** position, size and opacity
- **music:** volume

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
    project.js          save-file versions, upgrades and .lazyedit project files
    audio-analysis.js   loudness envelope, speech/silence, loud moments, ducking
    ripple.js           cut a stretch of time out of every track, Q/W trims
    constants.js, styles.js, util.js
    ── on screen ──
    render.js           draws a frame (clips, overlays, text, captions)
    playback.js         the clock + keeping video/audio players in step
    timeline-ui.js      the timeline panel         inspector.js   right panel
    stage.js            dragging on the preview    guide.js       ideas + Next bar
    clipper.js          the Clipper                waveform.js    waveforms on screen
    audio-tools.js      duck under speech, cut out silences
    edit.js, media.js, lazy.js, ai.js, captions.js, exporter.js, storage.js, ui.js
src/                    desktop side (Electron)
  main.js               window, dialogs, GPU detection, export jobs
  media.js              file info, waveforms, preview copies, shot detection, clip export, project files
  export-args.js        ffmpeg command builder (tested)
  ai.js                 AI providers and encrypted keys
  captions.js           Whisper speech recognition
  preload.js            the small, safe bridge between the page and the desktop side
test/                   74 tests: node --test
```

**Adding a feature:** put the maths in a pure module and test it in `test/`, then wire it up in an on-screen module. `npm test` runs on every push through GitHub Actions.

## Make an installer

`npm run dist` builds for the system you're on. To get Windows, Mac and Linux installers, run the **Build desktop app** workflow from GitHub's Actions tab.

The installers aren't code-signed, so Windows SmartScreen will warn the first time. Click *More info → Run anyway*.

## Known limits

- **Video formats:** the desktop app converts anything Chromium can't play (HEVC, ProRes and others) into a playable copy the first time you import it. The browser version is limited to what your browser plays.
- **Browser version:** it measures waveforms for files up to about 300 MB. Shot detection, AI best moments, preview copies and clip export need the desktop app.
- **Export speed:** each frame goes from the editor to ffmpeg as raw pixels. Very long HD exports are limited by that transfer more than by the GPU.
- **Caption timing:** word timings come from Whisper's timestamp model and are usually within a tenth of a second. If a model can't give word timings, captions are timed by phrase.
- **Offline use:** text styles use Google Fonts and fall back to system fonts offline. The first caption run needs internet to download the speech model.

## License

MIT
