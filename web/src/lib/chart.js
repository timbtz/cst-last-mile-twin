/**
 * Small SVG chart helpers shared by the story sections (break-even curves, traffic profile, bars).
 * Colours come from CSS tokens, so charts follow the light / dark theme without redraw.
 */
import { svg, html, clear } from './dom.js';
import { fmt } from './format.js';

const NICE = [0.1, 0.2, 0.25, 0.5, 1, 2, 2.5, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000];
export function niceStep(span, maxTicks = 6) {
  return NICE.find(n => span / n <= maxTicks) || span / maxTicks;
}
const digitsFor = step => (step >= 1 ? 0 : step >= 0.1 ? 1 : 2);

/**
 * Line chart.
 * series: [{ label, color, points: [[x, y]], dash?, width? }]
 * opts: { xLabel, yLabel, log (x), xTicks, band: [seriesA, seriesB] indices to shade between,
 *         hlines: [{ y, label, color }], vlines: [{ x, label, color, dash }], aria, height }
 */
export function lineChart(host, series, opts = {}) {
  clear(host);
  const W = 520, H = opts.height || 280, L = 46, R = 24, T = 16, B = 42;
  const xs = series.flatMap(s => s.points.map(p => p[0]));
  const ys = [...series.flatMap(s => s.points.map(p => p[1])), ...(opts.hlines || []).map(h => h.y)];
  if (!xs.length) { html('div', { class: 'empty', text: 'No data.' }, host); return null; }
  const tx = v => (opts.log ? Math.log(v) : v);
  const x0 = tx(Math.min(...xs)), x1 = tx(Math.max(...xs));
  let ymin = Math.min(0, ...ys), ymax = Math.max(...ys);
  const step = niceStep((ymax - ymin) || 1);
  ymin = Math.floor(ymin / step) * step; ymax = Math.ceil(ymax / step) * step;
  const x = v => L + ((tx(v) - x0) / (x1 - x0 || 1)) * (W - L - R);
  const y = v => T + (1 - (v - ymin) / (ymax - ymin || 1)) * (H - T - B);
  const s = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart lc', role: 'img', 'aria-label': opts.aria || 'Line chart' }, host);
  for (let v = ymin; v <= ymax + 1e-9; v += step) {
    svg('line', { x1: L, x2: W - R, y1: y(v), y2: y(v), class: Math.abs(v) < 1e-9 ? 'lc__zero' : 'lc__grid' }, s);
    svg('text', { x: L - 6, y: y(v) + 4, 'text-anchor': 'end', text: fmt(v, digitsFor(step)) }, s);
  }
  const ticks = opts.xTicks || [...new Set(series[0].points.map(p => p[0]))];
  let lastX = -99;
  for (const v of ticks) {
    if (x(v) - lastX < 30) continue;
    lastX = x(v);
    svg('text', { x: x(v), y: H - B + 15, 'text-anchor': 'middle', text: fmt(v, v < 10 && !Number.isInteger(v) ? (v < 1 ? 2 : 1) : 0) }, s);
  }
  if (opts.xLabel) svg('text', { x: W - R, y: H - 8, 'text-anchor': 'end', text: opts.xLabel }, s);
  if (opts.yLabel) svg('text', { x: 2, y: 10, text: opts.yLabel }, s);
  const path = pts => pts.map((p, i) => `${i ? 'L' : 'M'}${x(p[0]).toFixed(1)} ${y(p[1]).toFixed(1)}`).join('');
  if (opts.band) {
    const [a, b] = opts.band.map(i => series[i].points);
    svg('path', { d: `${path(a)}${[...b].reverse().map(p => `L${x(p[0]).toFixed(1)} ${y(p[1]).toFixed(1)}`).join('')}Z`, class: 'lc__band' }, s);
  }
  for (const h of opts.hlines || []) {
    svg('line', { x1: L, x2: W - R, y1: y(h.y), y2: y(h.y), stroke: h.color || 'var(--muted)', 'stroke-dasharray': '5 4', 'stroke-width': 1.2 }, s);
    if (h.label) svg('text', { x: W - R - 2, y: y(h.y) - 4, 'text-anchor': 'end', text: h.label, style: `fill:${h.color || 'var(--muted)'}` }, s);
  }
  for (const se of series) {
    svg('path', { d: path(se.points), fill: 'none', stroke: se.color, 'stroke-width': se.width || 2.4, 'stroke-dasharray': se.dash || null, 'stroke-linejoin': 'round' }, s);
    if (!se.dash) for (const p of se.points) {
      const c = svg('circle', { cx: x(p[0]), cy: y(p[1]), r: 3, fill: se.color }, s);
      svg('title', { text: `${se.label}: ${fmt(p[1], 2)} at ${fmt(p[0], 2)}` }, c);
    }
  }
  (opts.vlines || []).forEach((v, i) => {
    if (v.x == null || tx(v.x) < x0 - 1e-9 || tx(v.x) > x1 + 1e-9) return;
    svg('line', { x1: x(v.x), x2: x(v.x), y1: T, y2: H - B, stroke: v.color || 'var(--text)', 'stroke-width': 1.6, 'stroke-dasharray': v.dash || '3 3' }, s);
    const right = x(v.x) > W - 130;
    svg('text', { x: x(v.x) + (right ? -5 : 5), y: T + 10 + i * 13, 'text-anchor': right ? 'end' : 'start', text: v.label, style: `fill:${v.color || 'var(--text)'};font-weight:500` }, s);
  });
  return { x, y, svg: s };
}

/** Legend row for series: [{ label, color, dash }] */
export function legend(host, items) {
  const l = html('div', { class: 'legend' }, host);
  for (const it of items) {
    html('span', { html: `<i style="background:${it.dash ? `repeating-linear-gradient(90deg, ${it.color} 0 5px, transparent 5px 8px)` : it.color}${it.block ? ';height:10px' : ''}"></i>${it.label}` }, l);
  }
  return l;
}

/**
 * Horizontal bars (HTML, wraps well on phones).
 * rows: [{ label, value, text, color, sub, strong }]
 */
export function hbars(host, rows, { max = null, unit = '' } = {}) {
  const m = max ?? Math.max(...rows.map(r => Math.abs(r.value) || 0), 1e-9);
  const box = html('div', { class: 'hbars' }, host);
  for (const r of rows) {
    const row = html('div', { class: `hbars__row ${r.strong ? 'is-strong' : ''}` }, box);
    const head = html('div', { class: 'hbars__head' }, row);
    html('span', { html: r.label }, head);
    html('b', { class: 'num', text: r.text ?? `${fmt(r.value, 2)}${unit ? ` ${unit}` : ''}` }, head);
    const track = html('div', { class: 'hbars__track' }, row);
    html('div', { class: 'hbars__fill', style: `width:${Math.max(0.5, (Math.abs(r.value) / m) * 100)}%;background:${r.value < 0 ? 'var(--bad)' : r.color || 'var(--accent)'}` }, track);
    if (r.sub) html('div', { class: 'hbars__sub', html: r.sub }, row);
  }
  return box;
}

/**
 * Stacked horizontal bar of cost parts.
 * parts: [{ label, value, color, mark }]  ·  scale: value that maps to 100 % width
 */
export function stackBar(host, parts, { scale, total = null, title = null, unit = 'CHF', ghost = null } = {}) {
  const sum = parts.reduce((a, p) => a + Math.max(0, p.value), 0);
  const row = html('div', { class: 'sbar' }, host);
  if (title != null) {
    const h = html('div', { class: 'sbar__head' }, row);
    html('span', { html: title }, h);
    html('b', { class: 'num', text: `${unit} ${fmt(total ?? sum, 2)}` }, h);
  }
  const track = html('div', { class: 'sbar__track' }, row);
  for (const p of parts) {
    if (!(p.value > 0)) continue;
    const seg = html('div', { class: `sbar__seg ${p.mark ? 'sbar__seg--mark' : ''}`, style: `width:${(p.value / (scale || sum)) * 100}%;background-color:${p.color}`, title: `${p.label}: ${unit} ${fmt(p.value, 2)}` }, track);
    if (p.value / (scale || sum) > 0.085) html('span', { text: fmt(p.value, 1) }, seg);
  }
  if (ghost && ghost.value > 0) {
    const g = html('div', { class: 'sbar__seg sbar__seg--ghost', style: `width:${(ghost.value / (scale || sum)) * 100}%`, title: ghost.label }, track);
    html('span', { text: ghost.text || fmt(ghost.value, 1) }, g);
  }
  return row;
}
