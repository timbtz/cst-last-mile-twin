/**
 * Shared pieces of the Zürich last-mile views (hero + step-by-step story):
 * customer sectors, vehicle kinds, the city geometry and the clock along a routed tour.
 * Pure except loadZurich(); testable in Node.
 */

export const CASE = 'zurich';

/** Customer segments. `token` is a CSS colour token (canvas reads it through theme.js). */
export const SECTORS = {
  pharma: { label: 'Pharmacies', token: 'rail' },
  bakery: { label: 'Bakery branches + cafés', token: 'warn' },
  produce: { label: 'Restaurants', token: 'o-derived' },
};
export const sectorOf = label => (/pharma|vaccin/i.test(label) ? 'pharma' : /baker/i.test(label) ? 'bakery' : 'produce');

/** Last-mile vehicle kinds as the router names them (van35_bev, van35_bev:reefer, cargobike_bev, truck18_…). */
export const VEHICLES = {
  van: { label: 'E-van 3.5 t', token: 'lastmile' },
  reefer: { label: 'Refrigerated e-van', token: 'rail' },
  bike: { label: 'E-cargo bike', token: 'warn' },
  truck: { label: 'Truck', token: 'road' },
};
export const vehicleKind = id => (/bike/.test(id) ? 'bike' : /reefer/.test(id) ? 'reefer' : /truck|semi/.test(id) ? 'truck' : 'van');

/** "osm:node/123@05:30" → "osm:node/123" (a stop is a customer in one delivery window). */
export const customerOf = stopId => String(stopId).split('@')[0];

let zurich = null;
/** City geometry (boundary, districts, lake) from web/data/geo/zurich.json; null if missing. */
export function loadZurich() {
  zurich ||= fetch('data/geo/zurich.json').then(r => (r.ok ? r.json() : null)).catch(() => null);
  return zurich;
}

/**
 * The clock along one routed tour. `route` is a route of POST /api/scenario/{case}/route
 * (path [[lon,lat]…] hub → stops → hub, schedule [{arrive_h, trip}]). `P` projects [lon,lat] → [x,y].
 * Returns { t0, t1, events, pos(t) }. Arrival times are the solver's; the split of each leg into
 * "unloading" (first 40 %) and "driving" is illustrative.
 */
export function timeline(route, P) {
  const pts = route.path.map(P), sch = route.schedule || [];
  const events = [{ t: route.start_h, p: pts[0] }];
  let pi = 1;
  sch.forEach((s, k) => {
    if (k > 0 && s.trip !== sch[k - 1].trip && pi < pts.length - 1) events.push({ t: (sch[k - 1].arrive_h + s.arrive_h) / 2, p: pts[pi++], reload: true });
    if (pi < pts.length) events.push({ t: s.arrive_h, p: pts[pi++], stop: true, eup: s.eup });
  });
  events.push({ t: Math.max(route.end_h, events[events.length - 1].t), p: pts[pts.length - 1] });
  const pos = t => {
    if (t <= events[0].t) return { x: events[0].p[0], y: events[0].p[1], state: 'wait' };
    for (let i = 0; i < events.length - 1; i++) {
      const a = events[i], b = events[i + 1];
      if (t >= b.t) continue;
      const u = (t - a.t) / (b.t - a.t || 1), dwell = a.stop ? 0.4 : 0;
      const f = u <= dwell ? 0 : (u - dwell) / (1 - dwell);
      return { x: a.p[0] + (b.p[0] - a.p[0]) * f, y: a.p[1] + (b.p[1] - a.p[1]) * f, state: u <= dwell && a.stop ? 'serve' : 'drive' };
    }
    const e = events[events.length - 1];
    return { x: e.p[0], y: e.p[1], state: 'done' };
  };
  return { t0: events[0].t, t1: events[events.length - 1].t, events, pos };
}
