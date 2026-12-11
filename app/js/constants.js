// Look-up tables. Add your own filters, effects or text styles here.

export const SIZES = { '9:16': [720, 1280], '16:9': [1280, 720], '1:1': [1080, 1080] };

/** CSS filter strings, applied to the canvas while drawing a clip. */
export const FILTERS = {
  none: '', vivid: 'saturate(1.6) contrast(1.1)', warm: 'sepia(.35) saturate(1.3) hue-rotate(-10deg)',
  cool: 'saturate(1.1) hue-rotate(18deg) brightness(1.05)', mono: 'grayscale(1) contrast(1.2)',
  film: 'sepia(.25) contrast(1.15) brightness(.95) saturate(.85)', dreamy: 'brightness(1.12) saturate(1.25) blur(1px)',
  noir: 'grayscale(1) contrast(1.6) brightness(.85)', pop: 'saturate(2) contrast(1.25)', faded: 'contrast(.8) brightness(1.1) saturate(.7)',
};
export const FX = ['none', 'shake', 'pulse', 'punch', 'flicker', 'vignette', 'vhs', 'cinema'];
export const TRANS = ['none', 'fade', 'zoom', 'slide', 'whip', 'spin', 'flash', 'blur'];
export const ANIMS = ['none', 'pop', 'fade', 'slide', 'type', 'bounce'];
export const SPEEDS = [0.5, 1, 1.5, 2, 3];
export const FONTS = ['Outfit', 'Anton', 'Pacifico', 'Space Mono', 'Georgia', 'Impact'];
export const STICKERS = ['😂', '🔥', '💯', '✨', '😎', '❤️', '👀', '🎉', '😴', '🙌', '💀', '⭐', '🍕', '🐱', '👍', '🤯'];
export const CARD_COLORS = ['#111111', '#ffffff', '#ff5c39', '#2fa8ec', '#f5c518', '#ff4fd8'];

export const PRESETS = {
  title: { label: 'Big title', text: 'BIG TITLE', font: 'Anton', size: 84, color: '#ffffff', stroke: true, anim: 'pop', y: 0.3 },
  sub: { label: 'Subtitle', text: 'a little subtitle', font: 'Outfit', size: 40, color: '#ffffff', bg: true, anim: 'fade', y: 0.5 },
  cap: { label: 'Caption', text: 'type what they said here', font: 'Outfit', size: 34, color: '#ffffff', bg: true, anim: 'fade', y: 0.82 },
  neon: { label: 'Neon', text: 'neon vibes', font: 'Pacifico', size: 64, color: '#ff4fd8', glow: true, anim: 'bounce', y: 0.4 },
  meme: { label: 'Meme', text: 'WHEN THE EDIT EDITS ITSELF', font: 'Anton', size: 56, color: '#ffffff', stroke: true, anim: 'none', y: 0.12 },
  type: { label: 'Typewriter', text: 'loading motivation...', font: 'Space Mono', size: 38, color: '#f5c518', bg: true, anim: 'type', y: 0.7 },
};

/* ---------- Overlays (picture-in-picture) ---------- */
/** Blend modes: how an overlay mixes with the video under it (canvas composite names). */
export const BLENDS = { normal: 'source-over', screen: 'screen', multiply: 'multiply', overlay: 'overlay', lighten: 'lighten', darken: 'darken', difference: 'difference' };
export const MASKS = ['none', 'rounded', 'circle'];
export const OV_ANIMS = ['none', 'fade', 'pop', 'slide'];

/* ---------- Keyframes ----------
   Which settings can be animated, with their slider range and label, per kind of item.
   Volume changes straight-line between keys (like a fader); everything else eases. */
export const KF_PROPS = {
  clip: { zoom: [1, 3, 0.01, 'Zoom'], px: [-0.5, 0.5, 0.01, 'Move X'], py: [-0.5, 0.5, 0.01, 'Move Y'], br: [0.3, 2, 0.05, 'Brightness'], vol: [0, 2, 0.05, 'Volume'] },
  overlay: { x: [0, 1, 0.01, 'Position X'], y: [0, 1, 0.01, 'Position Y'], scale: [0.05, 1.5, 0.01, 'Size'], rot: [-180, 180, 1, 'Rotate'], opacity: [0, 1, 0.01, 'Opacity'], vol: [0, 2, 0.05, 'Volume'] },
  text: { x: [0, 1, 0.01, 'Position X'], y: [0, 1, 0.01, 'Position Y'], size: [12, 240, 1, 'Size'], op: [0, 1, 0.01, 'Opacity'] },
  music: { vol: [0, 2, 0.05, 'Volume'] },
};
/** Voice clean-up on export: light = less hum and hiss; strong = also evens out loud and quiet words. */
export const VOICE = { off: 'As recorded', light: 'Clean up', strong: 'Clean up + even out' };
export const LOUDNESS = { off: 'Leave as is', social: 'Social (−14 LUFS)', youtube: 'YouTube (−14 LUFS)', podcast: 'Podcast (−16 LUFS)', broadcast: 'Broadcast (−23 LUFS)' };

/* ---------- Auto-caption looks ----------
   mode: color = the spoken word changes colour; box = a coloured box behind it;
         pop = words appear one by one; none = plain subtitles */
export const CAPTION_STYLES = {
  karaoke: { label: 'Karaoke', font: 'Outfit', size: 46, color: '#ffffff', stroke: true, bg: false, hl: '#f5c518', mode: 'color' },
  bold: { label: 'Bold', font: 'Anton', size: 54, color: '#ffffff', stroke: true, bg: false, hl: '#ff5c39', mode: 'box', upper: true },
  pop: { label: 'Word pop', font: 'Outfit', size: 52, color: '#ffffff', stroke: true, bg: false, hl: '#ffffff', mode: 'pop' },
  clean: { label: 'Clean', font: 'Outfit', size: 34, color: '#ffffff', stroke: false, bg: true, hl: '#ffffff', mode: 'none' },
};
/** Whisper model sizes: bigger is more accurate and slower. */
export const WHISPER_MODELS = {
  tiny: { label: 'Fast', id: 'onnx-community/whisper-tiny_timestamped', size: '~150 MB' },
  base: { label: 'Balanced', id: 'onnx-community/whisper-base_timestamped', size: '~290 MB' },
  small: { label: 'Accurate', id: 'onnx-community/whisper-small_timestamped', size: '~950 MB' },
};
export const CAPTION_LANGS = { auto: 'Detect automatically', english: 'English', spanish: 'Spanish', french: 'French', german: 'German', portuguese: 'Portuguese', italian: 'Italian', japanese: 'Japanese', korean: 'Korean', chinese: 'Chinese', hindi: 'Hindi', arabic: 'Arabic' };
