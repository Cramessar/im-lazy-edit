// Where are we running? The desktop app's preload script sets window.lazyDesktop.
// In a browser (or in tests) DESK is null.
export const DESK = (typeof window !== 'undefined' && window.lazyDesktop) || null;
