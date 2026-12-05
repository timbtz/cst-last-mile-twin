/**
 * Hero: the Zürich last mile on the real map. The CST city hub, the real customer addresses and
 * the routed morning tours (PyVRP) snapped onto the OSM street graph and replayed on a clock:
 * every vehicle is placed from the solver's arrival times, customers light up when they are served.
 */
import { $, $$, html, inView } from '../lib/dom.js';
import { api, routedCase } from '../lib/api.js';
import { tokens } from '../lib/theme.js';
import { subscribe } from '../lib/state.js';
import { chf, fmt, clock } from '../lib/format.js';
import { createCityMap, cssVar, reduced, fc, point, line } from '../lib/citymap.js';
import { sharedGraph, snapRoutes, headPosition, trail, vehicleKind } from '../lib/tours.js';

const CASE = 'zurich';
const T_START = 4.75, T_END = 9.5, LOOP_S = 34, HOLD_S = 2.5, TRAIL_H = 0.12;
const SECTORS = {
  pharma: { label: 'Pharmacies', token: 'rail' },
  bakery: { label: 'Bakery branches + cafés', token: 'warn' },
  produce: { label: 'Restaurants', token: 'o-research' },
};
const sectorOf = label => (/pharma|vaccin/i.test(label) ? 'pharma' : /baker/i.test(label) ? 'bakery' : 'produce');
const VEHICLES = {
  van: { label: 'e-van', css: '--lastmile' }, reefer: { label: 'refrigerated e-van', css: '--o-derived' },
  bike: { label: 'e-cargo bike', css: '--bike' }, truck: { label: 'e-truck', css: '--road' },
};

export async function initHeroMap(root) {
  // headline numbers of the cost model (live)
  const kpi = k => $(`[data-kpi="${k}"]`, document);
  subscribe(st => {
    const r = st.result?.results;
    if (!r) return;
    kpi('road').textContent = chf(r.road_cost_per_eup);
    kpi('chain').textContent = chf(r.hub_cost_excl_mainhaul_per_eup);
    kpi('xmax').textContent = chf(r.mainhaul_max_per_eup);
    kpi('co2').textContent = `${fmt(r.road_co2_kg_per_eup, 1)} → ${fmt(r.hub_co2_kg_per_eup, 2)} kg`;
  });

  const stage = $('.hero__city', root), mapEl = $('.hero__map', stage), hud = $('.hero__hud', stage), legend = $('.hero__legend', stage);
  const sc = await api.scenario(CASE);
  const put = (k, v) => $$(`[data-n="${k}"]`, root).forEach(el => { el.textContent = v; });
  put('customers', fmt(sc.customers.length));

  const sectorByShipper = Object.fromEntries(sc.shippers.map(s => [s.shipper_id, sectorOf(s.label)]));
  const customers = sc.customers.map(c => ({ ...c, sector: sectorByShipper[c.shippers?.[0]] || 'produce', served: Infinity }));
  const hub = sc.hub;

  const elClock = html('span', { class: 'hud__clock num', text: clock(T_START) }, hud);
  const elVeh = html('span', { class: 'status', text: 'loading the map…' }, hud);
  const elDone = html('span', { class: 'status status--ok', hidden: true }, hud);
  const leg = (color, label, round) => html('span', { html: `<i style="background:${color}${round ? ';width:8px;height:8px;border-radius:50%' : ''}"></i>${label}` }, legend);
  for (const s of Object.values(SECTORS)) leg(`var(--${s.token})`, s.label, true);

  let city;
  try {
    city = await createCityMap(mapEl, {
      view: { center: [8.535, 47.378], zoom: 11.45, pitch: 42, bearing: -14 }, controls: false,
      attributionEl: $('.hero__attribution', stage), extraAttribution: ['Customers, street graph © OpenStreetMap contributors'],
    });
  } catch (err) {
    html('div', { class: 'error-box', style: 'margin:14px', text: `The real map could not start: ${err.message}.` }, mapEl);
    elVeh.textContent = 'map not available';
    return;
  }
  const { map } = city;
  let trips = [], simT = reduced() ? 6.4 : T_START, morning = 0, servedShown = -1;

  const custData = () => fc(customers.map(c => point(c.lon, c.lat, { color: tokens()[SECTORS[c.sector].token], on: trips.length === 0 || c.served <= simT ? 1 : 0 })));
  const routeData = () => fc(trips.map(t => line(t.path, { color: cssVar(VEHICLES[t.kind].css) })));

  city.layers(() => {
    const before = city.basemaps.labelLayerId(), dark = city.darkMap(), t = tokens();
    const add = (layer, top) => { if (!map.getLayer(layer.id)) map.addLayer(layer, top ? undefined : before); };
    city.source('hm-routes', routeData());
    city.source('hm-trail', fc([]));
    city.source('hm-cust', custData());
    city.source('hm-heads', fc([]));
    city.source('hm-hub', fc([point(hub.lon, hub.lat)]));
    add({ id: 'hm-routes', type: 'line', source: 'hm-routes', layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': ['get', 'color'], 'line-opacity': dark ? 0.34 : 0.4, 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 1, 14, 2.6] } });
    add({ id: 'hm-trail', type: 'line', source: 'hm-trail', layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': ['get', 'color'], 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 2.6, 14, 5] } });
    add({ id: 'hm-cust', type: 'circle', source: 'hm-cust',
      paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, 2.1, 14, 5], 'circle-color': ['get', 'color'],
        'circle-opacity': ['case', ['==', ['get', 'on'], 1], 0.95, 0.38],
        'circle-stroke-color': dark ? '#0a0f15' : '#ffffff', 'circle-stroke-width': ['case', ['==', ['get', 'on'], 1], 1, 0] } }, true);
    add({ id: 'hm-heads', type: 'circle', source: 'hm-heads',
      paint: { 'circle-radius': ['case', ['==', ['get', 'bike'], 1], 4, 5.5], 'circle-color': ['get', 'color'], 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 1.8 } }, true);
    add({ id: 'hm-hub-halo', type: 'circle', source: 'hm-hub', paint: { 'circle-radius': 18, 'circle-color': t.cst, 'circle-opacity': 0.22 } }, true);
    add({ id: 'hm-hub', type: 'circle', source: 'hm-hub', paint: { 'circle-radius': 8, 'circle-color': t.cst, 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 3 } }, true);
    servedShown = -1;
    draw();
  });
  const hubMark = html('div', { class: 'map-chip map-chip--hub', text: 'CST city hub' });
  new maplibregl.Marker({ element: hubMark, anchor: 'bottom-left', offset: [10, -8] }).setLngLat([hub.lon, hub.lat]).addTo(map);

  function draw() {
    const active = trips.filter(t => simT >= t.t0 && simT <= t.t1);
    map.getSource('hm-heads')?.setData(fc(active.map(t => point(...headPosition(t, simT), { color: cssVar(VEHICLES[t.kind].css), bike: t.kind === 'bike' ? 1 : 0 }))));
    map.getSource('hm-trail')?.setData(fc(active.map(t => line(trail(t, simT, TRAIL_H), { color: cssVar(VEHICLES[t.kind].css) }))));
    const done = customers.reduce((n, c) => n + (c.served <= simT ? 1 : 0), 0);
    if (done !== servedShown) { servedShown = done; map.getSource('hm-cust')?.setData(custData()); }
    elClock.textContent = clock(simT);
    if (!trips.length) return;
    elVeh.textContent = `${active.length} vehicle${active.length === 1 ? '' : 's'} on tour`;
    elDone.hidden = false;
    elDone.textContent = `${fmt(done)} of ${fmt(morning)} morning customers served`;
  }

  // loop: runs only while the hero is on screen
  let raf = 0, last = 0, acc = 0, running = false, lastDraw = 0;
  const tick = now => {
    acc += Math.min(0.05, (now - last) / 1000 || 0.016); last = now;
    const u = (acc % (LOOP_S + HOLD_S)) / LOOP_S;
    simT = T_START + Math.min(1, u) * (T_END - T_START);
    if (now - lastDraw > 45) { lastDraw = now; draw(); }
    raf = requestAnimationFrame(tick);
  };
  const start = () => { if (running || reduced() || document.hidden) return; running = true; last = performance.now(); raf = requestAnimationFrame(tick); };
  const stop = () => { running = false; cancelAnimationFrame(raf); };
  let visible = false;
  inView(stage, () => { visible = true; start(); }, () => { visible = false; stop(); }, { threshold: 0.05 });
  document.addEventListener('visibilitychange', () => (document.hidden ? stop() : visible && start()));

  // routed tours (cached on the server) snapped on the street graph; the map already shows the customers meanwhile
  elVeh.textContent = 'loading the routed tours…';
  try {
    const [routes, graph] = await Promise.all([
      routedCase(CASE).catch(() => new Promise(r => setTimeout(r, 900)).then(() => routedCase(CASE))),   // one retry: the API can answer 5xx when calls overlap
      sharedGraph(),
    ]);
    const snap = await snapRoutes(routes.routes, graph);
    for (const c of customers) c.served = snap.firstArrive.get(c.id) ?? Infinity;
    morning = customers.filter(c => c.served <= T_END).length;
    trips = snap.trips;
    const used = {};
    for (const t of trips) used[t.kind] = (used[t.kind] || 0) + 1;
    for (const [k, n] of Object.entries(used)) leg(`var(${VEHICLES[k].css})`, `${n} × ${VEHICLES[k].label}`);
    const tag = $('[data-hero-streets]', stage);
    if (tag) tag.textContent = graph ? `${snap.snapped} of ${snap.legs} legs on real streets` : 'street graph missing: straight legs';
    map.getSource('hm-routes')?.setData(routeData());
    servedShown = -1;
    draw();
  } catch (e) {
    elVeh.textContent = 'routed tours not available';
    console.warn('[hero] routed tours not available:', e.message);
  }
}
