/** Small shared helpers for the real-map view (no DOM dependencies except where noted). */

/** '#rrggbb' | '#rgb' | 'rgb(a)(…)' → [r, g, b]. */
export function rgb(color, fallback = [128, 128, 128]) {
  if (!color) return fallback;
  const c = color.trim();
  if (c.startsWith('#')) {
    let h = c.slice(1);
    if (h.length === 3) h = [...h].map(x => x + x).join('');
    const n = parseInt(h.slice(0, 6), 16);
    return Number.isFinite(n) ? [(n >> 16) & 255, (n >> 8) & 255, n & 255] : fallback;
  }
  const m = c.match(/rgba?\(([^)]+)\)/);
  if (m) return m[1].split(/[,\s/]+/).filter(Boolean).slice(0, 3).map(Number);
  return fallback;
}

export const rgba = (color, a = 255) => [...rgb(color), a];

/** Decode a Google polyline (precision 5) into [[lon, lat], …]. */
export function decodePolyline(str) {
  const out = [];
  let i = 0, lat = 0, lon = 0;
  while (i < str.length) {
    for (const which of [0, 1]) {
      let shift = 0, result = 0, b;
      do { b = str.charCodeAt(i++) - 63; result |= (b & 0x1f) << shift; shift += 5; } while (b >= 0x20);
      const d = (result & 1) ? ~(result >> 1) : (result >> 1);
      if (which === 0) lat += d; else lon += d;
    }
    out.push([lon / 1e5, lat / 1e5]);
  }
  return out;
}

/** Fast equirectangular distance in metres (fine at city/country scale). */
export function metres(a, b) {
  const k = Math.cos(((a[1] + b[1]) / 2) * Math.PI / 180);
  return Math.hypot((a[0] - b[0]) * 111320 * k, (a[1] - b[1]) * 110540);
}

export function pathLength(pts) {
  let s = 0;
  for (let i = 1; i < pts.length; i++) s += metres(pts[i - 1], pts[i]);
  return s;
}

export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export function hhmm(hours) {
  const m = Math.round(hours * 60);
  return `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

export const fmt = (v, digits = 1) =>
  (v == null || !Number.isFinite(v)) ? '–' : v.toLocaleString('en-CH', { minimumFractionDigits: digits, maximumFractionDigits: digits });

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

export async function fetchJson(url, opts = {}, timeoutMs = 15000) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...opts, signal: ctl.signal });
    if (!res.ok) throw new Error(`${url} → HTTP ${res.status}`);
    return await res.json();
  } finally { clearTimeout(timer); }
}

export const postJson = (url, body, timeoutMs = 60000) =>
  fetchJson(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }, timeoutMs);

/** Tiny DOM builder: h('div.cls', {attrs}, children…). */
export function h(spec, attrs = {}, ...kids) {
  const [tag, ...cls] = spec.split('.');
  const el = document.createElement(tag || 'div');
  if (cls.length) el.className = cls.join(' ');
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'html') el.innerHTML = v;
    else if (k === 'text') el.textContent = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid != null) el.append(kid);
  return el;
}

/** A row of mutually exclusive pill buttons. Returns { el, set(value) }. */
export function segmented(options, value, onChange, label) {
  const el = h('div.controls', { role: 'group', 'aria-label': label });
  const buttons = options.map(o => {
    const b = h('button.btn.btn--ghost.btn--sm', { type: 'button', text: o.label, title: o.title, 'aria-pressed': String(o.value === value) });
    b.addEventListener('click', () => { set(o.value); onChange(o.value); });
    el.append(b);
    return [o.value, b];
  });
  function set(v) { for (const [val, b] of buttons) b.setAttribute('aria-pressed', String(val === v)); }
  return { el, set };
}

/** A toggle pill. Returns { el, set(bool) }. */
export function toggle(label, value, onChange, title) {
  const el = h('button.btn.btn--ghost.btn--sm', { type: 'button', text: label, title, 'aria-pressed': String(!!value) });
  el.addEventListener('click', () => {
    const next = el.getAttribute('aria-pressed') !== 'true';
    el.setAttribute('aria-pressed', String(next));
    onChange(next);
  });
  return { el, set: v => el.setAttribute('aria-pressed', String(!!v)) };
}
