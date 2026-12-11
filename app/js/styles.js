/* =====================================================================
   LAZY MODE STYLES
   Each style is a recipe. Change the numbers to change how it edits:
   len    = seconds per cut when not cutting to the beat
   beats  = beats per cut when cutting to the beat (a list = pick one at random)
   music / clip = volume of the song / of the clips' own sound (0 to 1)
   shake  = off | subtle | strong camera shake (a smooth "handheld" wobble)
   fxl    = off | some | lots: how many cuts get an effect from fx
   fxAll  = an effect every cut gets (a consistent look)
   speeds = playback speeds to pick from (0.5 = slow motion)
   keepAll= use whole videos in order (podcasts, vlogs) instead of highlights; gap = seconds cut out between takes
   zoomAlt= alternate zoomed-in and wide shots, like a two-camera podcast
   ===================================================================== */
export const STYLES = {
  hype: { name: 'Hype', desc: 'Fast cuts on the beat, punchy zooms, loud music', len: 1, beats: 2, beat: true, music: 0.9, clip: 0.15, shake: 'subtle', fxl: 'lots', fx: ['punch', 'pulse', 'punch', 'shake'], trans: ['zoom', 'flash', 'whip', 'spin'], filter: 'pop', speeds: [1], order: 'shuffle', max: 30, title: { font: 'Anton', size: 92, color: '#ffffff', stroke: true, anim: 'pop' }, upper: true, outro: 'PART 2 SOON' },
  action: { name: 'Action', desc: 'Strong shaky cam, slow-mo hits and whip pans', len: 1.6, beats: [2, 2, 4], beat: true, music: 0.8, clip: 0.5, shake: 'strong', fxl: 'some', fx: ['punch', 'flicker'], trans: ['whip', 'flash', 'zoom', 'whip'], filter: 'film', co: 1.2, speeds: [1, 1, 0.5, 1.5], max: 45, title: { font: 'Anton', size: 80, color: '#ffffff', stroke: true, anim: 'slide' }, upper: true, outro: 'TO BE CONTINUED' },
  dance: { name: 'Dance', desc: 'Steady camera, every cut on the beat, song only', len: 1, beats: 2, beat: true, music: 1, clip: 0, shake: 'off', fxl: 'some', fx: ['pulse', 'flicker'], trans: ['flash', 'zoom', 'none'], filter: 'vivid', speeds: [1], order: 'shuffle', max: 30, title: { font: 'Pacifico', size: 64, color: '#ff4fd8', glow: true, anim: 'bounce' }, outro: 'run it back' },
  intrigue: { name: 'Intrigue', desc: 'Slow and dark, a light handheld drift, typewriter text', len: 3.8, beats: 8, beat: false, music: 0.6, clip: 0.35, shake: 'subtle', fxl: 'off', fx: [], fxAll: 'vignette', trans: ['fade', 'blur'], filter: 'noir', speeds: [0.85], max: 60, title: { font: 'Space Mono', size: 40, color: '#f5c518', bg: true, anim: 'type' }, outro: 'to be continued…' },
  podcast: { name: 'Podcast', desc: 'Whole takes, voices up front, two-camera zoom cuts', len: 6, beat: false, music: 0.08, clip: 1, shake: 'off', fxl: 'off', fx: [], trans: ['none'], filter: 'none', speeds: [1], keepAll: true, gap: 0, zoomAlt: true, max: 0, title: { font: 'Outfit', size: 40, color: '#ffffff', bg: true, anim: 'slide' }, lower: true, outro: '', captions: true },
  vlog: { name: 'Vlog', desc: 'Jump cuts, handheld feel, your voice over soft music', len: 2.6, beat: false, music: 0.25, clip: 1, shake: 'subtle', fxl: 'some', fx: ['punch'], trans: ['none', 'none', 'fade'], filter: 'warm', speeds: [1], keepAll: true, gap: 0.4, max: 60, title: { font: 'Pacifico', size: 60, color: '#ffffff', anim: 'fade' }, outro: 'see you next time' },
  chill: { name: 'Chill', desc: 'Gentle fades, warm colour, relaxed pace', len: 2.8, beats: 8, beat: false, music: 0.8, clip: 0.3, shake: 'off', fxl: 'off', fx: [], trans: ['fade', 'blur'], filter: 'warm', speeds: [1], max: 60, title: { font: 'Pacifico', size: 60, color: '#ffffff', anim: 'fade' }, outro: 'that was nice' },
  cinematic: { name: 'Cinematic', desc: 'Letterbox bars, film colour, long dissolves', len: 3.4, beats: 8, beat: false, music: 0.75, clip: 0.3, shake: 'off', fxl: 'off', fx: [], fxAll: 'cinema', trans: ['fade'], filter: 'film', speeds: [1], max: 60, title: { font: 'Georgia', size: 54, color: '#ffffff', anim: 'fade' }, outro: 'fin.' },
};
export const SHAKE = { off: 0, subtle: 0.35, strong: 0.9 };
export const FXP = { off: 0, some: 0.4, lots: 0.85 };
