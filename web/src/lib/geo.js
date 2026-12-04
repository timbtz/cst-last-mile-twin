/**
 * Geodata: load web/data/geo/*.json (written by the geodata pipeline), normalise
 * whatever shape it has (custom object or GeoJSON FeatureCollections) into one
 * internal form, project lon/lat to pixels, and walk along polylines.
 * Pure functions except loadGeo(); testable in Node.
 *
 * Internal form:
 *   { source, outline: Ring[], lakes: Ring[], cities: City[], nodes: Node[], edges: Edge[], bbox }
 *   Ring  = [[lon, lat], ...]
 *   Node  = { id, label, kind, lon, lat, ...props }
 *   Edge  = { id, from, to, mode: 'road'|'rail'|'cst'|'lastmile', label, coords: [[lon,lat]...], congestion, planned }
 */

const MODE_ALIASES = {
  road: 'road', motorway: 'road', highway: 'road', truck: 'road', street: 'road',
  rail: 'rail', railway: 'rail', train: 'rail',
  cst: 'cst', funicular: 'cst', freight_funicular: 'cst', tunnel: 'cst', mainhaul: 'cst',
  lastmile: 'lastmile', last_mile: 'lastmile', bike: 'lastmile', van: 'lastmile', lift: 'lastmile',
};
const OUTLINE_KINDS = new Set(['country', 'outline', 'border', 'switzerland', 'ch', 'boundary', 'national_border']);
const LAKE_KINDS = new Set(['lake', 'lakes', 'water', 'waterbody']);
const CITY_KINDS = new Set(['city', 'town', 'place', 'municipality']);

const kindOf = p => String(p?.kind ?? p?.layer ?? p?.type ?? p?.class ?? p?.category ?? '').toLowerCase();

function* features(x) {
  if (!x || typeof x !== 'object') return;
  if (Array.isArray(x)) { for (const v of x) yield* features(v); return; }
  if (x.type === 'FeatureCollection') { for (const f of x.features || []) yield f; return; }
  if (x.type === 'Feature') { yield x; return; }
}

function ringsOf(geom) {
  if (!geom) return [];
  if (geom.type === 'Polygon') return [geom.coordinates[0]];
  if (geom.type === 'MultiPolygon') return geom.coordinates.map(p => p[0]);
  if (geom.type === 'LineString') return [geom.coordinates];
  if (geom.type === 'MultiLineString') return geom.coordinates;
  return [];
}

/** Accept a ring as [[lon,lat]...], a GeoJSON geometry, a Feature, or a FeatureCollection. */
function toRings(x) {
  if (!x) return [];
  if (!Array.isArray(x) && x.rings) return toRings(x.rings);
  if (Array.isArray(x) && x.length && x[0] && !Array.isArray(x[0]) && !x[0].type && x[0].rings) return x.flatMap(v => toRings(v.rings));
  if (Array.isArray(x) && x.length && typeof x[0]?.[0] === 'number') return [x];
  if (Array.isArray(x) && x.length && Array.isArray(x[0]?.[0])) return x;             // list of rings
  if (x.type && x.coordinates) return ringsOf(x);
  const out = [];
  for (const f of features(x)) out.push(...ringsOf(f.geometry));
  if (Array.isArray(x)) for (const v of x) if (!v.type) out.push(...toRings(v));
  return out;
}

const lonlat = o => {
  if (Array.isArray(o)) return o;
  if (o?.geometry?.type === 'Point') return o.geometry.coordinates;
  return [o.lon ?? o.lng ?? o.longitude ?? o.x, o.lat ?? o.latitude ?? o.y];
};

function normNode(o, i, fallbackKind = 'node') {
  const p = o.properties || o;
  const [lon, lat] = lonlat(o);
  return { ...p, id: String(p.id ?? p.node_id ?? p.name ?? `n${i}`), label: p.label ?? p.name ?? p.id ?? `node ${i}`,
           kind: (p.kind ?? p.type ?? fallbackKind), lon: +lon, lat: +lat,
           pop: p.pop ?? (p.population != null ? p.population / 1000 : undefined) };
}

function normEdge(o, i, nodesById) {
  const p = o.properties || o;
  const mode = MODE_ALIASES[String(p.mode ?? p.kind ?? p.type ?? '').toLowerCase()] || 'road';
  let coords = o.geometry ? (o.geometry.type === 'LineString' ? o.geometry.coordinates : o.geometry.coordinates?.flat?.(1)) : (p.coords ?? p.coordinates ?? p.path);
  const from = p.from ?? p.from_node ?? p.source ?? null, to = p.to ?? p.to_node ?? p.target ?? null;
  if ((!coords || coords.length < 2) && nodesById[from] && nodesById[to]) {
    coords = [[nodesById[from].lon, nodesById[from].lat], [nodesById[to].lon, nodesById[to].lat]];
  }
  if (!coords || coords.length < 2) return null;
  return { ...p, id: String(p.id ?? p.edge_id ?? `e${i}`), from, to, mode, label: p.label ?? p.name ?? p.ref ?? '',
           coords: coords.map(c => [+c[0], +c[1]]), congestion: +(p.congestion ?? p.congestion_index ?? 0) || 0,
           planned: !!(p.planned ?? ['planned', 'planned_network', 'vision'].includes(p.status)) };
}

export function normalize(raw, source = 'file') {
  const out = { source, outline: [], lakes: [], cities: [], nodes: [], edges: [], bbox: null, meta: raw?.meta || {} };
  if (!raw) return out;

  // explicit keys first
  out.outline.push(...toRings(raw.outline ?? raw.border ?? raw.country ?? raw.switzerland));
  out.lakes.push(...toRings(raw.lakes ?? raw.water));
  for (const [i, c] of (Array.isArray(raw.cities) ? raw.cities : [...features(raw.cities)]).entries()) out.cities.push(normNode(c, i, 'city'));
  for (const [i, n] of (Array.isArray(raw.nodes) ? raw.nodes : [...features(raw.nodes)]).entries()) out.nodes.push(normNode(n, i));
  const byId = Object.fromEntries(out.nodes.map(n => [n.id, n]));
  const edgesRaw = Array.isArray(raw.edges) ? raw.edges : [...features(raw.edges ?? raw.network ?? raw.links)];
  for (const [i, e] of edgesRaw.entries()) { const ed = normEdge(e, i, byId); if (ed) out.edges.push(ed); }

  // generic FeatureCollection(s): classify by properties
  const pools = raw.type === 'FeatureCollection' ? [raw] : Object.entries(raw)
    .filter(([k, v]) => v?.type === 'FeatureCollection' && !['outline', 'border', 'country', 'switzerland', 'lakes', 'water', 'cities', 'nodes', 'edges', 'network', 'links'].includes(k))
    .map(([, v]) => v);
  for (const fc of pools) {
    for (const [i, f] of [...features(fc)].entries()) {
      const k = kindOf(f.properties), g = f.geometry?.type;
      if (!g) continue;
      if (g.includes('Polygon')) {
        if (LAKE_KINDS.has(k)) out.lakes.push(...ringsOf(f.geometry));
        else if (OUTLINE_KINDS.has(k) || !k) out.outline.push(...ringsOf(f.geometry));
      } else if (g === 'Point') {
        if (CITY_KINDS.has(k)) out.cities.push(normNode(f, i, 'city'));
        else out.nodes.push(normNode(f, i));
      } else if (g.includes('LineString')) {
        const ed = normEdge(f, i, Object.fromEntries(out.nodes.map(n => [n.id, n])));
        if (ed) out.edges.push(ed);
      }
    }
  }
  out.bbox = bboxOf([...out.outline.flat(), ...out.nodes.map(n => [n.lon, n.lat]), ...out.edges.flatMap(e => e.coords)]);
  return out;
}

/** First id among the alternatives that exists in the graph (spellings differ: geneva/geneve, lucerne/luzern). */
export function resolveId(geo, ...alts) {
  const ids = new Set([...geo.nodes, ...geo.cities].map(n => n.id));
  return alts.find(a => ids.has(a)) ?? alts[0];
}

export function bboxOf(points) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of points) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  return Number.isFinite(x0) ? [x0, y0, x1, y1] : null;
}

/** Equirectangular projection scaled by cos(mid-latitude), fitted into w×h with padding. */
export function projection(bbox, w, h, pad = 16) {
  const [x0, y0, x1, y1] = bbox;
  const k = Math.cos(((y0 + y1) / 2) * Math.PI / 180);
  const gw = (x1 - x0) * k, gh = (y1 - y0);
  const s = Math.min((w - 2 * pad) / gw, (h - 2 * pad) / gh);
  const ox = (w - gw * s) / 2, oy = (h - gh * s) / 2;
  const f = ([lon, lat]) => [ox + (lon - x0) * k * s, oy + (y1 - lat) * s];
  f.scale = s; f.k = k;
  f.invert = ([x, y]) => [x0 + (x - ox) / (k * s), y1 - (y - oy) / s];
  f.kmPerPx = 111.32 / s;   // 1° latitude ≈ 111.32 km
  return f;
}

/** Projected polyline with cumulative lengths for animation. */
export function polyline(points) {
  const cum = [0];
  for (let i = 1; i < points.length; i++) {
    const dx = points[i][0] - points[i - 1][0], dy = points[i][1] - points[i - 1][1];
    cum.push(cum[i - 1] + Math.hypot(dx, dy));
  }
  return { points, cum, length: cum[cum.length - 1] };
}

/** Point and heading at distance d along a polyline. */
export function along(pl, d) {
  const { points, cum, length } = pl;
  if (length === 0) return { x: points[0][0], y: points[0][1], angle: 0 };
  d = Math.max(0, Math.min(length, d));
  let i = 1;
  while (i < cum.length - 1 && cum[i] < d) i++;
  const seg = cum[i] - cum[i - 1] || 1;
  const t = (d - cum[i - 1]) / seg;
  const [ax, ay] = points[i - 1], [bx, by] = points[i];
  return { x: ax + (bx - ax) * t, y: ay + (by - ay) * t, angle: Math.atan2(by - ay, bx - ax) };
}

/** Offset a projected polyline sideways (to separate parallel road/rail/CST lines). */
export function offset(points, d) {
  if (!d) return points;
  return points.map((p, i) => {
    const a = points[Math.max(0, i - 1)], b = points[Math.min(points.length - 1, i + 1)];
    const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1;
    return [p[0] - (dy / L) * d, p[1] + (dx / L) * d];
  });
}

/** Haversine distance in km. */
export function km([lon1, lat1], [lon2, lat2]) {
  const R = 6371, r = Math.PI / 180;
  const a = Math.sin((lat2 - lat1) * r / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin((lon2 - lon1) * r / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

/** Shortest path (Dijkstra) over edges of the given modes; returns ordered list of {edge, reversed}. */
export function shortestPath(geo, fromId, toId, modes = ['road']) {
  const adj = new Map();
  for (const e of geo.edges) {
    if (!modes.includes(e.mode) || e.from == null || e.to == null) continue;
    const w = e.length_km ?? e.distance_km ?? lengthKm(e.coords);
    (adj.get(e.from) || adj.set(e.from, []).get(e.from)).push({ to: e.to, e, rev: false, w });
    (adj.get(e.to) || adj.set(e.to, []).get(e.to)).push({ to: e.from, e, rev: true, w });
  }
  const dist = new Map([[fromId, 0]]), prev = new Map(), done = new Set();
  while (true) {
    let u = null, best = Infinity;
    for (const [k, v] of dist) if (!done.has(k) && v < best) { best = v; u = k; }
    if (u == null) return null;
    if (u === toId) break;
    done.add(u);
    for (const nb of adj.get(u) || []) {
      const nd = best + nb.w;
      if (nd < (dist.get(nb.to) ?? Infinity)) { dist.set(nb.to, nd); prev.set(nb.to, { from: u, e: nb.e, rev: nb.rev }); }
    }
  }
  const path = [];
  for (let v = toId; v !== fromId;) { const p = prev.get(v); path.unshift({ edge: p.e, reversed: p.rev }); v = p.from; }
  return path;
}

export function lengthKm(coords) {
  let s = 0;
  for (let i = 1; i < coords.length; i++) s += km(coords[i - 1], coords[i]);
  return s;
}

/** Concatenate a path of edges into one lon/lat coordinate list. */
export function pathCoords(path) {
  const out = [];
  for (const { edge, reversed } of path) {
    const c = reversed ? [...edge.coords].reverse() : edge.coords;
    out.push(...(out.length ? c.slice(1) : c));
  }
  return out;
}

/** Fetch a geodata file; resolves to null if missing. */
export async function loadGeo(name) {
  try {
    const res = await fetch(`data/geo/${name}.json`, { cache: 'no-cache' });
    if (!res.ok) return null;
    return normalize(await res.json(), 'file');
  } catch {
    return null;
  }
}
