/**
 * Zurich freight street graph (built by scripts/earth/build_graph.py from OpenStreetMap)
 * plus a small A* router. Pure JS, no DOM: also runs under node for checks.
 *
 * Two modes share one edge list:
 *   'drive' – delivery vans (3.5 t): motorway … service, pedestrian zones at walking speed
 *   'bike'  – cargo bikes: everything but motorways, cycle infrastructure preferred
 */
import { decodePolyline, metres } from './util.js';

export const FLAG = {
  DRIVE_FWD: 1, DRIVE_BACK: 2, BIKE_FWD: 4, BIKE_BACK: 8,
  PEDESTRIAN: 16, LIVING: 32, LIMITED: 64, CYCLE_INFRA: 128, LIMIT: 256,
};

/** Default speeds in km/h when OSM has no maxspeed (Swiss urban defaults, conservative). */
const DRIVE_KMH = { motorway: 80, trunk: 60, primary: 45, secondary: 42, tertiary: 38, unclassified: 32,
  residential: 26, living_street: 14, service: 12, pedestrian: 6 };
const BIKE_KMH = 17;
const BIKE_FACTOR = { primary: 1.3, secondary: 1.15, tertiary: 1.0, unclassified: 1.0, residential: 1.0,
  living_street: 1.05, service: 1.15, pedestrian: 3.2, cycleway: 0.85, path: 1.25, track: 1.5, trunk: 2, motorway: 9 };

export function buildGraph(doc) {
  const E = doc.edges;
  const n = doc.nodes.length / 2, m = E.a.length;
  const lon = new Float64Array(n), lat = new Float64Array(n);
  for (let i = 0; i < n; i++) { lon[i] = doc.nodes[2 * i] / 1e5; lat[i] = doc.nodes[2 * i + 1] / 1e5; }
  const classes = doc.classes;
  const geomCache = new Array(m);

  /** Edge polyline a→b as [[lon,lat],…]. */
  function geometry(e) {
    if (!geomCache[e]) {
      geomCache[e] = E.geom[e] ? decodePolyline(E.geom[e]) : [[lon[E.a[e]], lat[E.a[e]]], [lon[E.b[e]], lat[E.b[e]]]];
    }
    return geomCache[e];
  }

  function seconds(e, mode) {
    const cls = classes[E.cls[e]], f = E.flags[e], len = E.len[e];
    if (mode === 'drive') {
      let v = DRIVE_KMH[cls] ?? 20;
      if (E.ms[e]) v = Math.min(E.ms[e] * 0.8, Math.max(v, E.ms[e] * 0.6));
      if (f & FLAG.PEDESTRIAN) v = 6;
      let t = len / (v / 3.6);
      if (f & FLAG.LIMITED) t *= 1.5;
      return t + 2;                                   // small per-edge turn/junction cost
    }
    let k = BIKE_FACTOR[cls] ?? 1.2;
    if (f & FLAG.CYCLE_INFRA) k = Math.min(k, 0.85);
    return len / (BIKE_KMH / 3.6) * k + 1.5;
  }

  /** CSR adjacency per mode; arcs carry the signed edge id (e+1 forward, -(e+1) backward). */
  function adjacency(mode, reverse = false) {
    const fw = mode === 'drive' ? FLAG.DRIVE_FWD : FLAG.BIKE_FWD;
    const bw = mode === 'drive' ? FLAG.DRIVE_BACK : FLAG.BIKE_BACK;
    const deg = new Uint32Array(n + 1);
    const arcs = [];
    for (let e = 0; e < m; e++) {
      const f = E.flags[e];
      if (f & fw) arcs.push(reverse ? [E.b[e], E.a[e], e + 1] : [E.a[e], E.b[e], e + 1]);
      if (f & bw) arcs.push(reverse ? [E.a[e], E.b[e], -(e + 1)] : [E.b[e], E.a[e], -(e + 1)]);
    }
    for (const a of arcs) deg[a[0] + 1]++;
    for (let i = 0; i < n; i++) deg[i + 1] += deg[i];
    const fill = deg.slice(0, n);
    const to = new Int32Array(arcs.length), via = new Int32Array(arcs.length), cost = new Float32Array(arcs.length);
    for (const [from, t, signed] of arcs) {
      const k = fill[from]++;
      to[k] = t; via[k] = signed; cost[k] = seconds(Math.abs(signed) - 1, mode);
    }
    return { start: deg, to, via, cost };
  }

  function reach(adj, src) {
    const seen = new Uint8Array(n);
    const stack = [src];
    seen[src] = 1;
    while (stack.length) {
      const u = stack.pop();
      for (let k = adj.start[u]; k < adj.start[u + 1]; k++) if (!seen[adj.to[k]]) { seen[adj.to[k]] = 1; stack.push(adj.to[k]); }
    }
    return seen;
  }

  // spatial grid over all nodes; snapping is filtered per mode to the hub's strongly connected part
  const CELL = 0.0025;
  const grid = new Map();
  const cellKey = (x, y) => `${Math.floor(x / CELL)}:${Math.floor(y / CELL)}`;
  for (let i = 0; i < n; i++) {
    const k = cellKey(lon[i], lat[i]);
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push(i);
  }
  function nearestRaw(x, y, ok) {
    let best = -1, bestD = Infinity;
    const cx = Math.floor(x / CELL), cy = Math.floor(y / CELL);
    for (let r = 0; r <= 12; r++) {
      for (let i = cx - r; i <= cx + r; i++) {
        for (let j = cy - r; j <= cy + r; j++) {
          if (Math.max(Math.abs(i - cx), Math.abs(j - cy)) !== r) continue;
          for (const node of grid.get(`${i}:${j}`) || []) {
            if (ok && !ok[node]) continue;
            const d = metres([x, y], [lon[node], lat[node]]);
            if (d < bestD) { bestD = d; best = node; }
          }
        }
      }
      if (best >= 0 && bestD < r * CELL * 75000) break;   // ring is safely beyond the best hit
    }
    return best;
  }

  const modes = {};
  const anchor = doc.hubs?.[0] ? nearestRaw(doc.hubs[0].lon, doc.hubs[0].lat, null) : 0;
  for (const mode of ['drive', 'bike']) {
    const adj = adjacency(mode);
    let seed = anchor;
    // the hub's nearest node may not be usable in this mode: take the closest node that has arcs
    if (adj.start[seed + 1] === adj.start[seed]) {
      const has = new Uint8Array(n);
      for (let i = 0; i < n; i++) has[i] = adj.start[i + 1] > adj.start[i] ? 1 : 0;
      seed = nearestRaw(lon[anchor], lat[anchor], has);
    }
    const fwd = reach(adj, seed), back = reach(adjacency(mode, true), seed);
    const ok = new Uint8Array(n);
    let count = 0;
    for (let i = 0; i < n; i++) if (fwd[i] && back[i]) { ok[i] = 1; count++; }
    modes[mode] = { adj, ok, count, vmax: mode === 'drive' ? 100 / 3.6 : BIKE_KMH / 3.6 / 0.85 };
  }

  const nearCache = new Map();
  function nearest(lonlat, mode) {
    const key = `${mode}|${lonlat[0]}|${lonlat[1]}`;
    if (!nearCache.has(key)) nearCache.set(key, nearestRaw(lonlat[0], lonlat[1], modes[mode].ok));
    return nearCache.get(key);
  }

  // ── A* with a binary heap, state reused between queries ──
  const dist = new Float64Array(n), prevArc = new Int32Array(n), stamp = new Uint32Array(n);
  let epoch = 0;

  /** Fastest path between two graph nodes: { edges: Int32Array (signed), metres, seconds } or null. */
  function route(src, dst, mode) {
    const { adj, vmax } = modes[mode];
    if (src < 0 || dst < 0) return null;
    if (src === dst) return { edges: new Int32Array(0), metres: 0, seconds: 0 };
    epoch++;
    const heapN = [], heapF = [];
    const push = (node, f) => {
      let i = heapN.length;
      heapN.push(node); heapF.push(f);
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (heapF[p] <= f) break;
        heapN[i] = heapN[p]; heapF[i] = heapF[p]; i = p;
      }
      heapN[i] = node; heapF[i] = f;
    };
    const pop = () => {
      const top = heapN[0], lastN = heapN.pop(), lastF = heapF.pop(), len = heapN.length;
      if (len) {
        let i = 0;
        for (;;) {
          let c = 2 * i + 1;
          if (c >= len) break;
          if (c + 1 < len && heapF[c + 1] < heapF[c]) c++;
          if (heapF[c] >= lastF) break;
          heapN[i] = heapN[c]; heapF[i] = heapF[c]; i = c;
        }
        heapN[i] = lastN; heapF[i] = lastF;
      }
      return top;
    };
    const tx = lon[dst], ty = lat[dst];
    const hfun = u => metres([lon[u], lat[u]], [tx, ty]) / vmax;
    dist[src] = 0; stamp[src] = epoch; prevArc[src] = -1;
    push(src, hfun(src));
    const done = new Set();
    while (heapN.length) {
      const u = pop();
      if (u === dst) break;
      if (done.has(u)) continue;
      done.add(u);
      const du = dist[u];
      for (let k = adj.start[u]; k < adj.start[u + 1]; k++) {
        const v = adj.to[k], nd = du + adj.cost[k];
        if (stamp[v] !== epoch || nd < dist[v]) {
          dist[v] = nd; stamp[v] = epoch; prevArc[v] = k;
          push(v, nd + hfun(v));
        }
      }
    }
    if (stamp[dst] !== epoch) return null;
    const rev = [];
    let len = 0;
    for (let v = dst; v !== src;) {
      const k = prevArc[v], signed = adj.via[k], e = Math.abs(signed) - 1;
      rev.push(signed); len += E.len[e];
      v = signed > 0 ? E.a[e] : E.b[e];
    }
    return { edges: Int32Array.from(rev.reverse()), metres: len, seconds: dist[dst] };
  }

  /**
   * Street leg between two free points: straight stub → graph path → straight stub.
   * Returns { path, metres, edges (signed), snapped, segs: [{ i0, i1, e, m }] } where each seg covers
   * path[i0..i1], e is the edge index (-1 for the stubs) and m its length in metres.
   */
  function leg(from, to, mode) {
    const a = nearest(from, mode), b = nearest(to, mode);
    const r = (a >= 0 && b >= 0) ? route(a, b, mode) : null;
    if (!r) {
      const m = metres(from, to);
      return { path: [from, to], metres: m, edges: new Int32Array(0), snapped: false, segs: [{ i0: 0, i1: 1, e: -1, m }] };
    }
    const path = [from], segs = [];
    const add = p => { const q = path[path.length - 1]; if (q[0] !== p[0] || q[1] !== p[1]) path.push(p); };
    const close = (i0, e, m) => { if (path.length - 1 > i0) segs.push({ i0, i1: path.length - 1, e, m }); };
    const na = [lon[a], lat[a]], nb = [lon[b], lat[b]];
    add(na);
    close(0, -1, metres(from, na));
    for (const signed of r.edges) {
      const e = Math.abs(signed) - 1, g = geometry(e), i0 = path.length - 1;
      if (signed > 0) for (let i = 1; i < g.length; i++) add(g[i]);
      else for (let i = g.length - 2; i >= 0; i--) add(g[i]);
      close(i0, e, E.len[e]);
    }
    const i0 = path.length - 1;
    add(to);
    close(i0, -1, metres(nb, to));
    if (path.length === 1) { path.push(to); segs.push({ i0: 0, i1: 1, e: -1, m: 0 }); }
    return { path, metres: r.metres + metres(from, na) + metres(nb, to), edges: r.edges, snapped: true, segs };
  }

  return {
    meta: doc.meta, hubs: doc.hubs || [], classes, names: doc.names, limits: doc.limits || {},
    nodeCount: n, edgeCount: m, E, lon, lat, geometry, nearest, route, leg,
    snappable: { drive: modes.drive.count, bike: modes.bike.count },
  };
}

export async function loadGraph(url = 'data/earth/zurich_graph.json') {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`street graph missing (${res.status}); run scripts/earth/build_graph.py`);
  return buildGraph(await res.json());
}
