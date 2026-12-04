/** Tiny DOM/SVG helpers shared by all visualisations (ported from the reference demo). */

const SVGNS = 'http://www.w3.org/2000/svg';

export function svg(tag, attrs = {}, parent) {
  const el = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'text') el.textContent = v;
    else if (v != null) el.setAttribute(k, v);
  }
  if (parent) parent.appendChild(el);
  return el;
}

export function html(tag, attrs = {}, parent) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'text') el.textContent = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (v != null && v !== false) el.setAttribute(k, v === true ? '' : v);
  }
  if (parent) parent.appendChild(el);
  return el;
}

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
export const clear = el => { while (el.firstChild) el.removeChild(el.firstChild); return el; };

export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const lerp = (a, b, t) => a + (b - a) * t;

export const reducedMotion = () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Run `onEnter` / `onLeave` when an element scrolls in / out of view. */
export function inView(el, onEnter, onLeave, opts = { threshold: 0.15 }) {
  const io = new IntersectionObserver(entries => {
    for (const e of entries) (e.isIntersecting ? onEnter : onLeave)?.(e);
  }, opts);
  io.observe(el);
  return io;
}

/** Arc path (SVG) on a circle, angles in [0,1] of a full turn, starting at 12 o'clock. */
export function arcPath(cx, cy, r, f0, f1) {
  if (f1 < f0) f1 += 1;
  const a0 = f0 * 2 * Math.PI - Math.PI / 2;
  const a1 = f1 * 2 * Math.PI - Math.PI / 2;
  const large = f1 - f0 > 0.5 ? 1 : 0;
  const p = a => `${(cx + r * Math.cos(a)).toFixed(3)} ${(cy + r * Math.sin(a)).toFixed(3)}`;
  return `M ${p(a0)} A ${r} ${r} 0 ${large} 1 ${p(a1)}`;
}

/** Honesty label element for a value origin. */
export function originTag(origin, text) {
  const labels = { cst: 'CST data', derived: 'derived', research: 'research', assumption: 'assumption', illustrative: 'illustrative', live: 'live model' };
  return html('span', { class: `tag tag--${origin}`, title: ORIGIN_HELP[origin] || '', text: text || labels[origin] || origin });
}

export const ORIGIN_HELP = {
  cst: 'From the CST data pack (sheet and cell given).',
  derived: 'Computed by an equation from other values.',
  research: 'Public source found by our team.',
  assumption: 'Our own assumption; move it and watch the result.',
  illustrative: 'Schematic, for explanation only.',
  live: 'Computed live by the cost model API.',
};

/** The row that explains the honesty labels. */
export function originLegend(host) {
  if (!host) return;
  clear(host);
  html('b', { text: 'How to read the labels:' }, host);
  for (const [o, help] of [['cst', 'from the CST data pack'], ['research', 'public source'], ['assumption', 'our assumption, with a range'],
    ['derived', 'computed by an equation'], ['live', 'computed live by the model'], ['illustrative', 'schematic']]) {
    const s = html('span', {}, host);
    s.appendChild(originTag(o));
    html('span', { class: 'small', text: ` ${help}` }, s);
  }
}

/** Floating tooltip inside a positioned container. */
export function tooltip(container) {
  const tip = html('div', { class: 'tooltip', hidden: true, role: 'status' }, container);
  return {
    show(htmlText, x, y) {
      tip.innerHTML = htmlText; tip.hidden = false;
      const cw = container.clientWidth, tw = tip.offsetWidth, th = tip.offsetHeight;
      const left = x + 14 + tw > cw ? x - tw - 14 : x + 14;
      tip.style.left = `${Math.max(4, left)}px`;
      tip.style.top = `${Math.max(4, y - th - 10)}px`;
    },
    hide() { tip.hidden = true; },
  };
}
