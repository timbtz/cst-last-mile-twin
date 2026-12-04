/**
 * MapCanvas: renders a normalised geo graph (see lib/geo.js) on a <canvas>.
 * Static layers (land, lakes, edges, nodes, labels) are cached on an offscreen
 * canvas and redrawn only on resize / theme / toggle changes; moving agents are
 * drawn by the caller each frame via drawTruck / drawTrain / drawPallet.
 */
import { projection, polyline, offset } from '../lib/geo.js';
import { tokens, alpha, onThemeChange } from '../lib/theme.js';

export const MODE_OFFSET = { road: 2.2, rail: -2.2, cst: 0, lastmile: 0 };

export class MapCanvas {
  constructor(canvas, geo, opts = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.geo = geo;
    this.opts = { pad: 18, bbox: null, labels: true, modes: { road: true, rail: true, cst: true }, highlight: null, ...opts };
    this.static = document.createElement('canvas');
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.edgePaths = new Map();      // edge id -> polyline (projected, offset by mode)
    this.nodeXY = new Map();
    this.marks = [];                 // extra static marks (e.g. construction sites)
    this.resize();
    this._ro = new ResizeObserver(() => { this.resize(); this.onresize?.(); });
    this._ro.observe(canvas);
    this._unTheme = onThemeChange(() => this.renderStatic());
  }

  destroy() { this._ro.disconnect(); this._unTheme(); }

  resize() {
    const r = this.canvas.getBoundingClientRect();
    this.w = Math.max(200, r.width); this.h = Math.max(160, r.height);
    for (const c of [this.canvas, this.static]) { c.width = Math.round(this.w * this.dpr); c.height = Math.round(this.h * this.dpr); }
    const bbox = this.opts.bbox || this.geo.bbox;
    this.proj = projection(bbox, this.w, this.h, this.opts.pad);
    this.edgePaths.clear();
    for (const e of this.geo.edges) {
      const pts = offset(e.coords.map(this.proj), MODE_OFFSET[e.mode] || 0);
      this.edgePaths.set(e.id, polyline(pts));
    }
    this.nodeXY.clear();
    for (const n of [...this.geo.nodes, ...this.geo.cities]) this.nodeXY.set(n.id, this.proj([n.lon, n.lat]));
    this.renderStatic();
  }

  setOption(k, v) { this.opts[k] = v; this.renderStatic(); }

  renderStatic() {
    const T = tokens();
    const c = this.static.getContext('2d');
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    c.clearRect(0, 0, this.w, this.h);
    const P = this.proj;
    const rings = list => { c.beginPath(); for (const pts of list) { pts.forEach((p, i) => { const [x, y] = P(p); i ? c.lineTo(x, y) : c.moveTo(x, y); }); c.closePath(); } };

    rings(this.geo.outline); c.fillStyle = T.land; c.fill('evenodd'); c.strokeStyle = T['land-line']; c.lineWidth = 1.2; c.stroke();
    rings(this.geo.lakes); c.fillStyle = T.lake; c.fill('evenodd'); c.strokeStyle = T['lake-line']; c.lineWidth = .8; c.stroke();

    const modes = this.opts.modes;
    const order = ['rail', 'road', 'cst'];
    for (const mode of order) {
      if (!modes[mode]) continue;
      for (const e of this.geo.edges) {
        if (e.mode !== mode) continue;
        const pl = this.edgePaths.get(e.id);
        c.beginPath(); pl.points.forEach(([x, y], i) => i ? c.lineTo(x, y) : c.moveTo(x, y));
        c.setLineDash([]);
        if (mode === 'road') {
          c.strokeStyle = alpha(T.road, .28 + .5 * e.congestion); c.lineWidth = 1.6 + 2.2 * e.congestion;
        } else if (mode === 'rail') {
          c.strokeStyle = alpha(T.rail, .55); c.lineWidth = 1.3; c.setLineDash([5, 3]);
        } else if (mode === 'cst') {
          if (e.planned) { c.strokeStyle = alpha(T.cst, .45); c.lineWidth = 1.4; c.setLineDash([2, 4]); }
          else { c.strokeStyle = alpha(T.cst, .35); c.lineWidth = 7; c.stroke(); c.beginPath(); pl.points.forEach(([x, y], i) => i ? c.lineTo(x, y) : c.moveTo(x, y)); c.strokeStyle = T.cst; c.lineWidth = 2.4; }
        }
        c.lineCap = 'round'; c.lineJoin = 'round';
        c.stroke();
      }
    }
    c.setLineDash([]);

    for (const m of this.marks) m.draw?.(c, T, this);

    // cities
    const seen = new Set();
    for (const n of this.geo.cities) {
      seen.add(n.id);
      const [x, y] = this.nodeXY.get(n.id);
      const r = 1.6 + Math.sqrt(n.pop || 20) / 6;
      c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fillStyle = T.surface; c.fill();
      c.lineWidth = 1.2; c.strokeStyle = T.city; c.stroke();
      if (this.opts.labels && (n.pop || 0) >= (this.w < 560 ? 120 : 40)) {
        c.font = `500 ${this.w < 560 ? 10 : 11}px "JetBrains Mono", ui-monospace, monospace`;
        c.fillStyle = T['text-2']; c.textBaseline = 'middle';
        c.fillText(n.label, x + r + 4, y - 1);
      }
    }
    // hubs and other nodes: main consolidation hub big, others small; hollow if a later stage
    let labelledCity = false;
    for (const n of this.geo.nodes) {
      if (seen.has(n.id) || n.kind === 'city' || n.kind === 'junction') continue;
      const [x, y] = this.nodeXY.get(n.id);
      if (n.kind === 'consolidation_hub' || n.kind === 'distribution_hub') {
        const main = n.id === 'hub_haerkingen' || n.role === 'main';
        const s = main ? 7 : n.kind === 'distribution_hub' ? 4.5 : 4;
        const later = n.stage === 'later' || n.stage === 'open';
        c.fillStyle = later ? T.surface : T.cst; c.strokeStyle = later ? T.cst : T.surface; c.lineWidth = later ? 1.5 : 2;
        c.beginPath(); c.rect(x - s, y - s, 2 * s, 2 * s); c.fill(); c.stroke();
        const label = main ? 'Härkingen hub' : (n.kind === 'distribution_hub' && !labelledCity) ? 'Zürich hubs' : null;
        if (n.kind === 'distribution_hub') labelledCity = true;
        if (this.opts.labels && label) {
          c.font = `600 ${this.w < 560 ? 10 : 12}px "Inter Tight", ui-sans-serif, sans-serif`;
          c.fillStyle = T.text; c.textBaseline = 'middle';
          const lx = x - s - 6 - c.measureText(label).width;     // left of the marker, clear of city labels
          const ly = main ? y + 14 : y - 14;
          c.fillText(label, lx, ly);
        }
      } else {
        c.beginPath(); c.arc(x, y, 3, 0, Math.PI * 2); c.fillStyle = T.faint; c.fill();
      }
    }
  }

  /** Copy static layer; caller then draws agents. */
  frame() {
    const c = this.ctx;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, this.canvas.width, this.canvas.height);
    c.drawImage(this.static, 0, 0);
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    return c;
  }

  drawTruck(c, x, y, angle, color, scale = 1) {
    c.save(); c.translate(x, y); c.rotate(angle); c.scale(scale, scale);
    c.fillStyle = color;
    c.fillRect(-5, -2.4, 7, 4.8);           // box
    c.fillRect(2.6, -2, 2.8, 4);            // cab
    c.restore();
  }

  drawTrain(c, pl, d, cars, color) {
    for (let i = 0; i < cars; i++) {
      const p = alongSafe(pl, d - i * 6.5);
      if (!p) continue;
      c.save(); c.translate(p.x, p.y); c.rotate(p.angle);
      c.fillStyle = color; c.fillRect(-2.8, -1.8, 5.6, 3.6);
      c.restore();
    }
  }

  drawPallet(c, x, y, color, s = 2.2) { c.fillStyle = color; c.fillRect(x - s, y - s, 2 * s, 2 * s); }

  /** Nearest node / edge to a pixel position, for tooltips. */
  hit(x, y) {
    let best = null, bd = 12;
    for (const n of [...this.geo.nodes, ...this.geo.cities]) {
      const [nx, ny] = this.nodeXY.get(n.id) || [];
      const d = Math.hypot(nx - x, ny - y);
      if (d < bd) { bd = d; best = { type: 'node', node: n }; }
    }
    if (best) return best;
    bd = 6;
    for (const e of this.geo.edges) {
      if (!this.opts.modes[e.mode]) continue;
      const pts = this.edgePaths.get(e.id).points;
      for (let i = 1; i < pts.length; i++) {
        const d = segDist(x, y, pts[i - 1], pts[i]);
        if (d < bd) { bd = d; best = { type: 'edge', edge: e }; }
      }
    }
    return best;
  }
}

function alongSafe(pl, d) {
  if (d < 0 || d > pl.length) return null;
  const { cum, points } = pl;
  let i = 1;
  while (i < cum.length - 1 && cum[i] < d) i++;
  const seg = cum[i] - cum[i - 1] || 1, t = (d - cum[i - 1]) / seg;
  const [ax, ay] = points[i - 1], [bx, by] = points[i];
  return { x: ax + (bx - ax) * t, y: ay + (by - ay) * t, angle: Math.atan2(by - ay, bx - ax) };
}

function segDist(px, py, [ax, ay], [bx, by]) {
  const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / L2));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}
