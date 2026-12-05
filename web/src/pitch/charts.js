/** Hand-drawn SVG charts for the pitch page. Pure functions of the data; colours come from CSS variables. */
import { svg, clear } from '../lib/dom.js';
import { fmt } from '../lib/format.js';

const css = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
export const segColor = id => css(`--seg-${id}`) || '#888';

/** Stacked bars by hour (one colour per segment), the window rows under them and a time cursor. */
export function drawClock(el, { segments, series, t, range = [3, 23], rows = true }) {
  clear(el);
  const W = 900, top = 6, barH = 86, axisY = top + barH, [h0, h1] = range;
  const x = h => 8 + (h - h0) / (h1 - h0) * (W - 16);
  const cw = (W - 16) / (h1 - h0);
  const totals = Array.from({ length: 24 }, (_, h) => segments.reduce((a, s) => a + series[s.id][h], 0));
  const max = Math.max(...totals, 1);
  for (let h = h0; h < h1; h++) {
    let y = axisY;
    for (const s of segments) {
      const v = series[s.id][h];
      if (v <= 0) continue;
      const hh = v / max * barH;
      y -= hh;
      svg('rect', { x: x(h) + 1.5, y, width: cw - 3, height: Math.max(0.5, hh), fill: segColor(s.id), opacity: h + 1 <= t ? 0.35 : h <= t ? 1 : 0.7 }, el);
    }
  }
  svg('line', { x1: 8, x2: W - 8, y1: axisY + 0.5, y2: axisY + 0.5, stroke: css('--line-strong') }, el);
  for (let h = h0; h <= h1; h += 2) {
    svg('text', { x: x(h), y: axisY + 13, 'text-anchor': 'middle', 'font-size': 10, fill: css('--muted'), 'font-family': css('--mono'), text: String(h).padStart(2, '0') }, el);
  }
  if (rows) {
    segments.forEach((s, i) => {
      const y = axisY + 22 + i * 4.6;
      for (const [a, b] of s.windows) {
        svg('line', { x1: x(Math.max(a, h0)), x2: x(Math.min(b, h1)), y1: y, y2: y, stroke: segColor(s.id), 'stroke-width': 2.4, 'stroke-linecap': 'round',
          opacity: a <= t && b >= t ? 1 : 0.35 }, el);
      }
    });
  }
  const cx = x(Math.max(h0, Math.min(h1, t)));
  svg('line', { x1: cx, x2: cx, y1: 0, y2: rows ? 150 : axisY, stroke: css('--text'), 'stroke-width': 1.2 }, el);
  return { max, totals };
}

/** Horizontal bars with a label and a value; `hi` marks the chosen row. */
export function hbarList(container, rows, { unit = 'CHF', color = css('--accent') } = {}) {
  container.innerHTML = '';
  const max = Math.max(...rows.map(r => r.value));
  for (const r of rows) {
    const row = document.createElement('div');
    row.style.cssText = 'display:grid;grid-template-columns:1fr auto;gap:2px 10px;margin-top:9px;font-size:13.5px;align-items:baseline';
    row.innerHTML = `<span style="color:${r.hi ? 'var(--text)' : 'var(--text-2)'};font-weight:${r.hi ? 600 : 400}">${r.label}</span>
      <span class="num" style="font-weight:600;color:${r.hi ? 'var(--accent)' : 'var(--text)'}">${unit} ${fmt(r.value, 2)}</span>
      <span style="grid-column:1/3;height:6px;border-radius:3px;background:var(--line);overflow:hidden"><span style="display:block;height:100%;width:${(r.value / max * 100).toFixed(1)}%;background:${r.hi ? color : 'var(--line-strong)'}"></span></span>
      ${r.note ? `<span class="mono" style="grid-column:1/3;font-size:10px">${r.note}</span>` : ''}`;
    container.appendChild(row);
  }
}

/** Two stacked bars on one scale: the truck, and our chain with the tunnel and the upside that is left. */
export function drawStack(el, keyEl, { road, chain, upside }) {
  clear(el);
  const sum = ps => ps.reduce((a, p) => a + p.v, 0);
  const W = 640, x0 = 92, x1 = W - 8, total = Math.max(sum(road), sum(chain)), sx = v => v / total * (x1 - x0);
  const row = (y, label, parts, note) => {
    svg('text', { x: 0, y: y + 27, class: 'b', text: label }, el);
    let x = x0;
    for (const p of parts) {
      const w = sx(p.v);
      const r = svg('rect', { x, y, width: Math.max(0, w - 1.5), height: 44, rx: 3, fill: p.c }, el);
      if (p.ghost) { r.setAttribute('stroke', p.c); r.setAttribute('stroke-dasharray', '4 3'); r.setAttribute('fill-opacity', 0.14); }
      if (w > 40) svg('text', { x: x + w / 2, y: y + 27, 'text-anchor': 'middle', 'font-size': 12, 'font-weight': 600, fill: p.ghost ? p.c : '#05080c', text: fmt(p.v, 1) }, el);
      x += w;
    }
    svg('text', { x: x0, y: y + 62, class: 'm', text: note }, el);
  };
  row(8, 'Truck', road, `CHF ${fmt(sum(road), 2)} per pallet`);
  row(104, 'Tunnel chain', upside > 0 ? [...chain, { v: upside, c: css('--accent'), ghost: true }] : chain,
    `CHF ${fmt(sum(chain), 2)} per pallet` + (upside > 0 ? `  ·  CHF ${fmt(upside, 2)} cheaper` : `  ·  CHF ${fmt(-upside, 2)} more than the truck`));
  keyEl.innerHTML = [...road, ...chain].map(p => `<span><i style="background:${p.c}"></i>${p.k}</span>`).join('')
    + (upside > 0 ? `<span><i style="background:transparent;border:1px dashed ${css('--accent')}"></i>Upside</span>` : '');
}

/** One bar per segment, positive to the right of the zero line and negative to the left. */
export function drawSegBars(el, rows) {
  clear(el);
  const W = 640, H = 220, x0 = 230, x1 = W - 150, rh = H / rows.length;
  const lo = Math.min(0, ...rows.map(r => r.v)), hi = Math.max(0.01, ...rows.map(r => r.v)), X = v => x0 + (v - lo) / (hi - lo) * (x1 - x0);
  svg('line', { x1: X(0), x2: X(0), y1: 0, y2: H - 6, stroke: css('--line-strong') }, el);
  rows.forEach((s, i) => {
    const y = i * rh + 4, a = Math.min(X(0), X(s.v)), w = Math.max(2, Math.abs(X(s.v) - X(0)));
    svg('circle', { cx: 5, cy: y + rh / 2 - 3, r: 4.5, fill: segColor(s.id) }, el);
    svg('text', { x: 16, y: y + rh / 2 + 1, text: s.label.length > 30 ? s.label.slice(0, 29) + '…' : s.label }, el);
    svg('rect', { x: a, y: y + 3, width: w, height: rh - 14, rx: 3, fill: s.v >= 0 ? segColor(s.id) : css('--road'), opacity: 0.9 }, el);
    svg('text', { x: Math.max(X(s.v), X(0)) + 8, y: y + rh / 2 + 1, class: 'b', text: `${s.v < 0 ? '−' : '+'}CHF ${fmt(Math.abs(s.v), 1)}` }, el);
    svg('text', { x: W, y: y + rh / 2 + 1, 'text-anchor': 'end', class: 'm', text: `${fmt(s.q, 0)}/day` }, el);
  });
}

function axes(el, { W, H, m, xs, ys, xf, yf, xt, yt, xl, yl }) {
  const X = v => m.l + (v - xs[0]) / (xs[1] - xs[0]) * (W - m.l - m.r), Y = v => H - m.b - (v - ys[0]) / (ys[1] - ys[0]) * (H - m.t - m.b);
  for (const v of yt) {
    svg('line', { x1: m.l, x2: W - m.r, y1: Y(v), y2: Y(v), stroke: css('--line'), 'stroke-width': 1 }, el);
    svg('text', { x: m.l - 8, y: Y(v) + 4, 'text-anchor': 'end', class: 'm', text: yf(v) }, el);
  }
  for (const v of xt) svg('text', { x: X(v), y: H - m.b + 18, 'text-anchor': 'middle', class: 'm', text: xf(v) }, el);
  if (xl) svg('text', { x: W - m.r, y: H - 4, 'text-anchor': 'end', class: 'm', text: xl }, el);
  if (yl) svg('text', { x: m.l, y: 12, class: 'm', text: yl }, el);
  return { X, Y };
}
const path = (pts, X, Y) => pts.map((p, i) => `${i ? 'L' : 'M'}${X(p[0]).toFixed(1)} ${Y(p[1]).toFixed(1)}`).join(' ');

/** Tunnel cost per pallet as a function of daily volume, against what the chain can afford. */
export function drawVolume(el, { annual, days, xMax, xMaxLater, laterYear, ours, chosen, need, capacity }) {
  clear(el);
  const W = 720, H = 340, m = { l: 46, r: 16, t: 22, b: 40 }, yMax = 80;
  const { X, Y } = axes(el, { W, H, m, xs: [0, capacity], ys: [0, yMax], xt: [0, 10000, 20000, 30000, 40000, 50000, 60000], yt: [0, 20, 40, 60, 80],
    xf: v => (v ? `${v / 1000}k` : '0'), yf: v => String(v), xl: 'pallets a day through the tunnel, both directions', yl: 'CHF per pallet' });
  const req = v => annual / (v * days);
  const pts = [];
  for (let v = annual / (yMax * days); v <= capacity; v += 250) pts.push([v, req(v)]);
  pts.push([capacity, req(capacity)]);
  svg('path', { d: `${path(pts, X, Y)} L${X(capacity)} ${Y(0)} L${X(pts[0][0])} ${Y(0)} Z`, fill: css('--road'), opacity: 0.08 }, el);
  svg('path', { d: path(pts, X, Y), fill: 'none', stroke: css('--road'), 'stroke-width': 2.5 }, el);
  svg('text', { x: X(pts[0][0]) + 8, y: Y(yMax) + 14, fill: css('--road'), 'font-weight': 600, text: 'What the tunnel needs' }, el);
  const hline = (v, label, dash) => {
    if (v <= 0 || v > yMax) return;
    svg('line', { x1: m.l, x2: W - m.r, y1: Y(v), y2: Y(v), stroke: css('--accent'), 'stroke-width': dash ? 1.5 : 2.5, 'stroke-dasharray': dash ? '5 4' : null }, el);
    svg('text', { x: W - m.r - 4, y: Y(v) - 6, 'text-anchor': 'end', fill: css('--accent'), 'font-weight': 600, text: label }, el);
  };
  hline(xMax, `What the chain can pay today: CHF ${fmt(xMax, 0)}`);
  if (xMaxLater > xMax + 0.5) hline(xMaxLater, `in ${laterYear}: CHF ${fmt(xMaxLater, 0)}`, true);
  const vline = (v, label, color, up) => {
    if (v > capacity) return;
    svg('line', { x1: X(v), x2: X(v), y1: Y(0), y2: m.t + (up ? 20 : 44), stroke: color, 'stroke-width': 1.2, 'stroke-dasharray': '2 3' }, el);
    svg('text', { x: X(v) + 5, y: m.t + (up ? 30 : 54), fill: color, 'font-size': 11.5, text: label }, el);
  };
  vline(ours, `Zurich B2B in this model: ${fmt(ours, 0)}`, css('--text-2'), false);
  if (need <= capacity) {
    svg('circle', { cx: X(need), cy: Y(xMax), r: 6, fill: css('--accent'), stroke: '#05080c', 'stroke-width': 2 }, el);
    svg('text', { x: X(need) + 10, y: Y(xMax) + 18, class: 'b', text: `Break-even: ${fmt(need, 0)} a day` }, el);
  }
  svg('circle', { cx: X(chosen), cy: Y(Math.min(yMax, req(chosen))), r: 5, fill: css('--road'), stroke: '#05080c', 'stroke-width': 2 }, el);
}

/** Cost per pallet over the years: truck against the chain including the tunnel at the chosen volume. */
export function drawYears(el, keyEl, { years, truck, chain, cross, shockYear }) {
  clear(el);
  const W = 720, H = 300, m = { l: 46, r: 16, t: 22, b: 34 };
  const all = [...truck, ...chain], top = Math.ceil(Math.min(160, Math.max(...all) * 1.08) / 20) * 20;
  const yt = []; for (let v = 0; v <= top; v += top > 100 ? 40 : 20) yt.push(v);
  const { X, Y } = axes(el, { W, H, m, xs: [years[0], years.at(-1)], ys: [0, top], xt: years.filter(y => y % 3 === 0), yt, xf: String, yf: String, yl: 'CHF per pallet' });
  const clip = v => Math.min(top, v);
  if (shockYear) {
    svg('line', { x1: X(shockYear), x2: X(shockYear), y1: m.t, y2: H - m.b, stroke: css('--line-strong'), 'stroke-dasharray': '2 3' }, el);
    svg('text', { x: X(shockYear) + 5, y: m.t + 10, class: 'm', text: 'road cost step' }, el);
  }
  svg('path', { d: path(years.map((y, i) => [y, clip(truck[i])]), X, Y), fill: 'none', stroke: css('--road'), 'stroke-width': 2.5 }, el);
  svg('path', { d: path(years.map((y, i) => [y, clip(chain[i])]), X, Y), fill: 'none', stroke: css('--accent'), 'stroke-width': 2.5 }, el);
  if (cross != null) {
    const i = years.indexOf(cross);
    svg('circle', { cx: X(cross), cy: Y(clip(truck[i])), r: 6, fill: css('--accent'), stroke: '#05080c', 'stroke-width': 2 }, el);
    const right = X(cross) > W - 150;
    svg('text', { x: X(cross) + (right ? -10 : 10), y: Y(clip(truck[i])) + (right ? -12 : 18), 'text-anchor': right ? 'end' : 'start', class: 'b', text: `Cheaper from ${cross}` }, el);
  }
  keyEl.innerHTML = `<span><i style="background:${css('--road')}"></i>Direct truck</span><span><i style="background:${css('--accent')}"></i>Tunnel chain, tunnel included</span>`;
}

const niceStep = span => { const raw = span / 5, p = 10 ** Math.floor(Math.log10(raw)), f = raw / p; return (f > 5 ? 10 : f > 2 ? 5 : f > 1 ? 2 : 1) * p; };

/** Cost a year of both systems (CHF m). The gap is the profit; markers for break-even and the end of the financing. */
export function drawTrajectory(el, keyEl, { years, truck, ours, cross, debtEnd, build }) {
  clear(el);
  const W = 720, H = 320, m = { l: 50, r: 18, t: 24, b: 34 };
  const step = niceStep(Math.max(...truck, ...ours)), top = Math.ceil(Math.max(...truck, ...ours) / step) * step;
  const yt = []; for (let v = 0; v <= top + 1e-9; v += step) yt.push(v);
  const every = Math.ceil(years.length / 10);
  const { X, Y } = axes(el, { W, H, m, xs: [years[0], years.at(-1)], ys: [0, top], xt: years.filter((y, i) => i % every === 0), yt, xf: String, yf: v => fmt(v, 0), yl: 'CHF m a year' });
  const P = a => years.map((y, i) => [y, a[i]]);
  // the gap: green where we are cheaper, orange where the truck is
  for (let i = 0; i < years.length - 1; i++) {
    const good = truck[i] + truck[i + 1] >= ours[i] + ours[i + 1];
    svg('path', { d: `${path([[years[i], truck[i]], [years[i + 1], truck[i + 1]]], X, Y)} L${X(years[i + 1]).toFixed(1)} ${Y(ours[i + 1]).toFixed(1)} L${X(years[i]).toFixed(1)} ${Y(ours[i]).toFixed(1)} Z`,
      fill: good ? css('--accent') : css('--road'), opacity: 0.16 }, el);
  }
  if (build && debtEnd <= years.at(-1)) {
    svg('line', { x1: X(debtEnd), x2: X(debtEnd), y1: m.t, y2: H - m.b, stroke: css('--line-strong'), 'stroke-dasharray': '2 3' }, el);
    svg('text', { x: X(debtEnd) - 6, y: m.t + 10, 'text-anchor': 'end', class: 'm', text: 'tunnel paid off' }, el);
  }
  svg('path', { d: path(P(truck), X, Y), fill: 'none', stroke: css('--road'), 'stroke-width': 2.5 }, el);
  svg('path', { d: path(P(ours), X, Y), fill: 'none', stroke: css('--accent'), 'stroke-width': 2.5 }, el);
  if (cross != null) {
    const i = years.indexOf(cross), right = X(cross) > W - 170;
    svg('circle', { cx: X(cross), cy: Y(ours[i]), r: 6, fill: css('--accent'), stroke: '#05080c', 'stroke-width': 2 }, el);
    svg('text', { x: X(cross) + (right ? -10 : 10), y: Y(ours[i]) + 20, 'text-anchor': right ? 'end' : 'start', class: 'b', text: cross === years[0] ? 'Cheaper from day one' : `Cheaper from ${cross}` }, el);
  }
  keyEl.innerHTML = `<span><i style="background:${css('--road')}"></i>Truck only</span><span><i style="background:${css('--accent')}"></i>Our system${build ? ', tunnel financing included' : ', without construction cost'}</span>`;
}

/** Profit against the truck added up over the years (CHF m), with the year it turns positive for good. */
export function drawCumulative(el, { years, cum, payback }) {
  clear(el);
  const W = 720, H = 280, m = { l: 58, r: 18, t: 24, b: 34 };
  const lo = Math.min(0, ...cum), hi = Math.max(0, ...cum), step = niceStep(hi - lo || 1);
  const y0 = Math.floor(lo / step) * step, y1 = Math.ceil(hi / step) * step || step;
  const yt = []; for (let v = y0; v <= y1 + 1e-9; v += step) yt.push(v);
  const every = Math.ceil(years.length / 10);
  const { X, Y } = axes(el, { W, H, m, xs: [years[0], years.at(-1)], ys: [y0, y1], xt: years.filter((y, i) => i % every === 0), yt, xf: String, yf: v => fmt(v, 0), yl: 'CHF m, added up' });
  svg('line', { x1: m.l, x2: W - m.r, y1: Y(0), y2: Y(0), stroke: css('--line-strong'), 'stroke-width': 1.5 }, el);
  const pts = years.map((y, i) => [y, cum[i]]), end = cum.at(-1) >= 0;
  svg('path', { d: `${path(pts, X, Y)} L${X(years.at(-1)).toFixed(1)} ${Y(0).toFixed(1)} L${X(years[0]).toFixed(1)} ${Y(0).toFixed(1)} Z`, fill: end ? css('--accent') : css('--road'), opacity: 0.14 }, el);
  svg('path', { d: path(pts, X, Y), fill: 'none', stroke: end ? css('--accent') : css('--road'), 'stroke-width': 2.5 }, el);
  if (payback != null && payback !== years[0]) {
    const right = X(payback) > W - 190;
    svg('circle', { cx: X(payback), cy: Y(0), r: 6, fill: css('--accent'), stroke: '#05080c', 'stroke-width': 2 }, el);
    svg('text', { x: X(payback) + (right ? -10 : 10), y: Y(0) - 12, 'text-anchor': right ? 'end' : 'start', class: 'b', text: `Losses recovered in ${payback}` }, el);
  }
}
