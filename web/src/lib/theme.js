/** Read colour tokens from CSS so canvas drawings follow light/dark theme. */

const KEYS = ['bg', 'bg-alt', 'surface', 'surface-2', 'line', 'line-strong', 'text', 'text-2', 'muted', 'faint', 'accent',
  'accent-ink', 'good', 'bad', 'warn', 'road', 'rail', 'cst', 'lastmile', 'land', 'land-line', 'lake', 'lake-line', 'city',
  'o-cst', 'o-derived', 'o-research', 'o-assumption'];

let cache = null;
const listeners = new Set();

export function tokens() {
  if (cache) return cache;
  const cs = getComputedStyle(document.documentElement);
  cache = Object.fromEntries(KEYS.map(k => [k, cs.getPropertyValue(`--${k}`).trim()]));
  return cache;
}

export function onThemeChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }

function invalidate() { cache = null; for (const fn of listeners) fn(tokens()); }

const STORE_KEY = 'cst-theme';

export function initTheme(button) {
  let mode = 'dark';
  try { mode = localStorage.getItem(STORE_KEY) || 'dark'; } catch { /* storage blocked */ }
  const apply = () => {
    if (mode === 'auto') document.documentElement.removeAttribute('data-theme');
    else document.documentElement.setAttribute('data-theme', mode);
    if (button) {
      button.textContent = { auto: 'Theme: auto', light: 'Theme: light', dark: 'Theme: dark' }[mode];
      button.setAttribute('aria-label', `Colour theme: ${mode}. Click to change.`);
    }
    invalidate();
  };
  button?.addEventListener('click', () => {
    mode = { auto: 'light', light: 'dark', dark: 'auto' }[mode];
    try { localStorage.setItem(STORE_KEY, mode); } catch { /* ignore */ }
    apply();
  });
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', invalidate);
  apply();
}

/** Hex/rgb colour with alpha for canvas. */
export function alpha(color, a) {
  if (!color) return `rgba(128,128,128,${a})`;
  if (color.startsWith('#')) {
    let h = color.slice(1);
    if (h.length === 3) h = [...h].map(c => c + c).join('');
    const n = parseInt(h, 16);
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
  }
  const m = color.match(/rgba?\(([^)]+)\)/);
  if (m) { const [r, g, b] = m[1].split(',').map(s => s.trim()); return `rgba(${r},${g},${b},${a})`; }
  return color;
}
