// Small helpers used everywhere. Pure functions, except $ (which needs a page).

/** @param {string} s CSS selector */
export const $ = (s) => document.querySelector(s);

/** Escape text before it goes into an HTML string. */
export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** @param {number} v @param {number} a @param {number} b */
export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

/** 75.25 -> "1:15.3" */
export const fmt = (t) => { t = Math.max(0, t); const m = Math.floor(t / 60); return m + ':' + (t % 60).toFixed(1).padStart(4, '0'); };

/** Ease-out (fast start, gentle stop). */
export const ease = (p) => 1 - Math.pow(1 - p, 3);
/** Ease-in-out (gentle at both ends): used between keyframes. */
export const easeInOut = (p) => (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2);
/** Overshoots a little, then settles: the "pop" animation. */
export const backOut = (p) => { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(p - 1, 3) + c1 * Math.pow(p - 1, 2); };

/** Random item from a list. */
export const pick = (a, rnd = Math.random) => a[Math.floor(rnd() * a.length)];

/** A stable number from an id, so random-looking motion is the same on every playback. */
export function seedOf(id) { let h = 0; for (const ch of String(id)) h = (h * 31 + ch.charCodeAt(0)) % 1000; return h / 100; }

/** Number in range, or the fallback d when v isn't a usable number. */
export const num = (v, a, b, d) => { v = Number(v); return Number.isFinite(v) ? clamp(v, a, b) : d; };

/** Error text without Electron's "Error invoking remote method" prefix. */
export const cleanErr = (e) => String((e && e.message) || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

/** Deep copy of a timeline item, without the drawing caches (keys starting with _). */
export const cloneItem = (o) => JSON.parse(JSON.stringify(o, (k, v) => (k[0] === '_' ? undefined : v)));

/** A file path on disk as a file:// address the page can load (desktop app only). */
export function fileUrl(p) {
  if (!p) return '';
  const s = String(p).replace(/\\/g, '/');
  const enc = s.split('/').map((x, i) => (i === 0 && /^[A-Za-z]:$/.test(x) ? x : encodeURIComponent(x))).join('/');
  return s.startsWith('/') ? 'file://' + enc : 'file:///' + enc;
}
/** 3723.4 -> "1:02:03" (long files) or "2:03.4" (short). */
export const fmtLong = (t) => { t = Math.max(0, t); const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60; return h ? `${h}:${String(m).padStart(2, '0')}:${String(Math.floor(s)).padStart(2, '0')}` : `${m}:${s.toFixed(1).padStart(4, '0')}`; };
