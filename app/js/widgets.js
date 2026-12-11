// Small HTML builders and a pointer-drag helper shared by the panels.

/** A row of option buttons. num: values are numbers (shown as 1.5x). */
export const chips = (set, list, cur, num) => `<div class="chips">${list.map((v) => `<button data-set="${set}" data-v="${v}"${num ? ' data-n' : ''} class="${cur === v ? 'on' : ''}">${num ? v + 'x' : v}</button>`).join('')}</div>`;

export const slider = (p, lab, v, min, max, step) => `<label class="sl"><span>${lab}</span><input type="range" data-prop="${p}" min="${min}" max="${max}" step="${step}" value="${v}"><output>${fmtVal(v, step)}</output></label>`;

export const check = (p, lab, v) => `<label class="ck"><input type="checkbox" data-prop="${p}"${v ? ' checked' : ''}>${lab}</label>`;

export const fmtVal = (v, step) => (+v).toFixed(+step < 1 ? 2 : 0);

/** Follow the pointer until it's released. move(ev) on every move, up(ev) at the end. */
export function drag(move, up) {
  const mv = (ev) => move(ev);
  const u = (ev) => { removeEventListener('pointermove', mv); removeEventListener('pointerup', u); removeEventListener('pointercancel', u); up && up(ev); };
  addEventListener('pointermove', mv); addEventListener('pointerup', u); addEventListener('pointercancel', u);
}
