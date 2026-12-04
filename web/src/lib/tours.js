/**
 * Routed tours on real streets, shared by the hero map and the system walkthrough.
 * Takes route objects of the routing API (path [[lon,lat]] depot → stops → depot, schedule with the
 * solver's arrival times) and snaps every leg onto the OSM street graph of the real-map view
 * (vans on the drive graph, cargo bikes on the cycle graph). Same method as src/earth/zurich.js.
 */
import { loadGraph } from '../earth/graph.js';
import { metres } from '../earth/util.js';

const KMH = { drive: 26, bike: 15 };             // door-to-door cruising speed used to split travel vs dwell
const same = (a, b) => Math.abs(a[0] - b[0]) < 1e-6 && Math.abs(a[1] - b[1]) < 1e-6;

export const vehicleKind = id => (/bike/.test(id) ? 'bike' : /reefer/.test(id) ? 'reefer' : /truck|semi/.test(id) ? 'truck' : 'van');
export const customerOf = stopId => String(stopId).split('@')[0];

let graphPromise = null;
/** The street graph (1 MB), loaded once per page; resolves to null if the file is missing. */
export function sharedGraph() {
  graphPromise ||= loadGraph().catch(err => { console.warn('[tours] street graph not available:', err.message); return null; });
  return graphPromise;
}

const legCache = new Map();
function streetLeg(graph, a, b, mode) {
  const key = `${mode}|${a[0]},${a[1]}|${b[0]},${b[1]}`;
  if (!legCache.has(key)) {
    legCache.set(key, graph ? graph.leg(a, b, mode) : { path: [a, b], metres: metres(a, b), snapped: false });
  }
  return legCache.get(key);
}
export const streetPath = (graph, a, b, mode) => streetLeg(graph, a, b, mode);

/**
 * Snap routes onto the street graph. Yields to the browser between routes.
 * Returns { trips: [{ ri, route, kind, path, ts (hours), t0, t1, km }], km, snapped, legs, firstArrive: Map(customer → h) }.
 */
export async function snapRoutes(routes, graph) {
  const trips = [], firstArrive = new Map();
  let km = 0, snapped = 0, legsTotal = 0;
  for (const [ri, r] of routes.entries()) {
    if (!r.path || r.path.length < 2) continue;
    const kind = vehicleKind(r.vehicle_id), mode = kind === 'bike' ? 'bike' : 'drive';
    const pts = r.path, n = pts.length, depot = pts[0];
    const isHub = pts.map((p, i) => i === 0 || i === n - 1 || same(p, depot));
    const sched = r.schedule || [];
    const nonHub = isHub.filter(x => !x).length;

    // anchor times: start, every stop arrival, end; depot returns in between are interpolated by distance
    const T = new Array(n).fill(NaN);
    T[0] = r.start_h; T[n - 1] = r.end_h;
    if (nonHub === sched.length) {
      let k = 0;
      for (let i = 1; i < n - 1; i++) {
        if (isHub[i]) continue;
        const s = sched[k++];
        T[i] = s.arrive_h;
        const id = customerOf(s.stop);
        if (!firstArrive.has(id) || firstArrive.get(id) > s.arrive_h) firstArrive.set(id, s.arrive_h);
      }
    }
    const legs = [];
    for (let i = 0; i < n - 1; i++) legs.push(streetLeg(graph, pts[i], pts[i + 1], mode));
    for (let i = 1; i < n - 1; i++) {
      if (Number.isFinite(T[i])) continue;
      const a = i - 1;
      let b = i + 1;
      while (!Number.isFinite(T[b])) b++;
      let before = 0, total = 0;
      for (let j = a; j < b; j++) { total += legs[j].metres; if (j < i) before += legs[j].metres; }
      T[i] = T[a] + (T[b] - T[a]) * (total ? before / total : 0.5);
    }
    for (let i = 1; i < n; i++) if (T[i] < T[i - 1]) T[i] = T[i - 1];

    // vertices with timestamps: dwell at the stop, then drive the leg at cruising speed
    const path = [], ts = [];
    let routeM = 0;
    for (let i = 0; i < n - 1; i++) {
      const leg = legs[i];
      legsTotal++; if (leg.snapped) snapped++;
      routeM += leg.metres;
      const avail = Math.max(0, T[i + 1] - T[i]);
      const travel = Math.min(avail, leg.metres / 1000 / KMH[mode]);
      const depart = T[i + 1] - travel;
      path.push(leg.path[0]); ts.push(T[i]);
      if (depart > T[i] + 1e-6) { path.push(leg.path[0]); ts.push(depart); }
      let cum = 0, total = 0;
      for (let j = 1; j < leg.path.length; j++) total += metres(leg.path[j - 1], leg.path[j]);
      total = Math.max(1e-6, total);
      for (let j = 1; j < leg.path.length; j++) {
        cum += metres(leg.path[j - 1], leg.path[j]);
        path.push(leg.path[j]); ts.push(depart + travel * (cum / total));
      }
    }
    km += routeM / 1000;
    trips.push({ ri, route: r, kind, path, ts, t0: ts[0], t1: ts[ts.length - 1], km: routeM / 1000 });
    if (ri % 4 === 3) await new Promise(resolve => setTimeout(resolve));
  }
  return { trips, km, snapped, legs: legsTotal, firstArrive };
}

function indexAt(ts, t) {
  let lo = 0, hi = ts.length - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (ts[mid] <= t) lo = mid; else hi = mid; }
  return [lo, hi];
}

/** Position of a trip's vehicle at clock time t (hours). */
export function headPosition(trip, t) {
  const [lo, hi] = indexAt(trip.ts, t);
  const span = trip.ts[hi] - trip.ts[lo], f = span > 0 ? Math.min(1, Math.max(0, (t - trip.ts[lo]) / span)) : 0;
  const a = trip.path[lo], b = trip.path[hi];
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
}

/** The stretch of street a trip drove between t - trailH and t, ending at the vehicle. */
export function trail(trip, t, trailH) {
  const [a] = indexAt(trip.ts, Math.max(trip.t0, t - trailH));
  const [lo] = indexAt(trip.ts, t);
  const pts = trip.path.slice(a + 1, lo + 1);
  pts.unshift(headPosition(trip, Math.max(trip.t0, t - trailH)));
  pts.push(headPosition(trip, t));
  return pts;
}
