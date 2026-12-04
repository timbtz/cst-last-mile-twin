/**
 * Scene B: Zurich last mile on real streets.
 *
 *  - the whole candidate street graph (OSM, built by scripts/earth/build_graph.py) drawn faintly by road class
 *  - PyVRP routes from POST /api/scenario/zurich/route snapped onto that graph in the browser
 *    (vans on the drive graph, cargo bikes on the cycle graph), animated with the schedule times
 *  - used edges bright, width = load (vehicle passes or pallets carried)
 *  - optional: re-stem all tours from another CST city hub (approximation, stop order kept)
 */
import { fetchJson, postJson, rgb, rgba, metres, fmt, esc, hhmm, clamp, h, segmented, toggle } from './util.js';
import { loadGraph, FLAG } from './graph.js';

const DAY0 = 4, DAY1 = 16;                       // simulated clock window, hours
const VIEW = { center: [8.535, 47.383], zoom: 12.15, pitch: 48, bearing: -14 };
const KMH = { drive: 26, bike: 15 };             // door-to-door cruising speed used to split travel vs dwell
const TRAIL_S = 420;
const SHIPPER_TOKEN = { B1: 'o-assumption', F1: 'o-research', P1: 'o-cst', V1: 'o-derived' };
const SHIPPER_SHORT = { B1: 'Bakery', F1: 'Fruit & veg', P1: 'Pharma', V1: 'Vaccines' };
const KIND_LABEL = { van: 'E-van 3.5 t', reefer: 'Refrigerated van', bike: 'Cargo bike' };

const kindOf = id => (id.startsWith('cargobike') ? 'bike' : id.includes('reefer') ? 'reefer' : 'van');
const modeOf = kind => (kind === 'bike' ? 'bike' : 'drive');
const same = (a, b) => Math.abs(a[0] - b[0]) < 1e-6 && Math.abs(a[1] - b[1]) < 1e-6;

export async function createZurichScene(ctx) {
  const { map, basemaps, tokens } = ctx;
  const css = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

  const st = {
    active: false, time: 6.0, speed: 12, playing: true,
    hubId: null, network: 'both', loadBy: 'vehicles',
    show: { graph: true, used: true, zones: true, customers: true, districts: true, buildings: false },
    trips: [], tripsKey: 0, used: null, arrivals: [], stats: null, baseKm: null, firstArrive: new Map(), snappedLegs: 0, totalLegs: 0,
  };

  // ───────────── data ─────────────
  const [zurich, scenario, graph] = await Promise.all([
    fetchJson('data/geo/zurich.json'),
    fetchJson('/api/scenario/zurich').catch(err => { console.warn('[earth] scenario API failed', err); return null; }),
    loadGraph().catch(err => { console.warn('[earth]', err); return null; }),
  ]);
  const routing = await postJson('/api/scenario/zurich/route', {}, 180000).catch(err => { console.warn('[earth] route API failed', err); return null; });
  const routes = routing?.routes || [];
  const apiHub = routing?.hub || scenario?.hub || null;
  const hubs = (graph?.hubs?.length ? graph.hubs : apiHub ? [apiHub] : []).map(x => ({ ...x }));
  if (apiHub && !hubs.some(x => x.id === apiHub.id)) hubs.unshift({ ...apiHub });
  st.hubId = apiHub?.id || hubs[0]?.id || null;
  const customers = scenario?.customers || [];
  const custById = new Map(customers.map(c => [c.id, c]));

  // ───────────── routes → street paths, timestamps, edge loads ─────────────
  const legCache = new Map();
  function streetLeg(a, b, mode) {
    const key = `${mode}|${a[0]},${a[1]}|${b[0]},${b[1]}`;
    if (!legCache.has(key)) {
      legCache.set(key, graph ? graph.leg(a, b, mode) : { path: [a, b], metres: metres(a, b), edges: new Int32Array(0), snapped: false });
    }
    return legCache.get(key);
  }

  function compute(hubId) {
    const hub = hubs.find(x => x.id === hubId) || apiHub;
    const hubPt = hub ? [hub.lon, hub.lat] : null;
    const origin = apiHub ? [apiHub.lon, apiHub.lat] : null;
    const edgeN = new Map();        // edge index → { n, van, bike, eup }
    const trips = [];
    const firstArrive = new Map();
    const arrivals = [];
    let km = 0, straightKm = 0, snapped = 0, legsTotal = 0;
    const kmByKind = { van: 0, reefer: 0, bike: 0 };

    for (const [ri, r] of routes.entries()) {
      const kind = kindOf(r.vehicle_id), mode = modeOf(kind);
      const isHub = r.path.map((p, i) => (origin ? same(p, origin) : i === 0 || i === r.path.length - 1));
      const pts = r.path.map((p, i) => (isHub[i] && hubPt ? hubPt : p));
      const n = pts.length;

      // anchor times: start, every stop arrival, end. Hub returns in between are interpolated by distance.
      const T = new Array(n).fill(NaN);
      T[0] = r.start_h; T[n - 1] = r.end_h;
      const sched = r.schedule || [];
      const nonHub = isHub.filter(x => !x).length;
      if (nonHub === sched.length) {
        let k = 0;
        for (let i = 1; i < n - 1; i++) if (!isHub[i]) T[i] = sched[k++].arrive_h;
      }
      const legs = [];
      for (let i = 0; i < n - 1; i++) legs.push(streetLeg(pts[i], pts[i + 1], mode));
      for (let i = 1; i < n - 1; i++) {
        if (Number.isFinite(T[i])) continue;
        let a = i - 1, b = i + 1;
        while (!Number.isFinite(T[b])) b++;
        let before = 0, total = 0;
        for (let j = a; j < b; j++) { total += legs[j].metres; if (j < i) before += legs[j].metres; }
        T[i] = T[a] + (T[b] - T[a]) * (total ? before / total : 0.5);
      }
      for (let i = 1; i < n; i++) if (T[i] < T[i - 1]) T[i] = T[i - 1];

      // pallets on board per leg (loaded at the hub, dropped stop by stop)
      const onboard = new Array(n - 1).fill(0);
      if (nonHub === sched.length) {
        let k = 0, i = 0;
        while (i < n - 1) {
          let j = i + 1, load = 0;
          const first = k;
          while (j < n && !isHub[j]) { load += sched[k++].eup || 0; j++; }
          let rest = load, s = first;
          for (let q = i; q < j && q < n - 1; q++) { onboard[q] = rest; if (q + 1 < j) rest -= sched[s++].eup || 0; }
          i = j;
        }
        k = 0;
        for (let q = 1; q < n - 1; q++) {
          if (isHub[q]) continue;
          arrivals.push(sched[k].arrive_h);
          const id = String(sched[k].stop).split('@')[0];
          if (!firstArrive.has(id) || firstArrive.get(id) > sched[k].arrive_h) firstArrive.set(id, sched[k].arrive_h);
          k++;
        }
      }

      // vertices with timestamps: dwell at the stop, then drive the leg at cruising speed
      const path = [], ts = [];
      const push = (p, hTime) => { path.push(p); ts.push((hTime - DAY0) * 3600); };
      let routeM = 0;
      for (let i = 0; i < n - 1; i++) {
        const leg = legs[i];
        legsTotal++; if (leg.snapped) snapped++;
        routeM += leg.metres;
        straightKm += metres(pts[i], pts[i + 1]) / 1000;
        const avail = Math.max(0, T[i + 1] - T[i]);
        const travel = Math.min(avail, leg.metres / 1000 / KMH[mode]);
        const depart = T[i + 1] - travel;
        push(leg.path[0], T[i]);
        if (depart > T[i] + 1e-6) push(leg.path[0], depart);
        let cum = 0;
        const total = Math.max(1e-6, leg.path.reduce((s, p, j) => (j ? s + metres(leg.path[j - 1], p) : 0), 0));
        for (let j = 1; j < leg.path.length; j++) {
          cum += metres(leg.path[j - 1], leg.path[j]);
          push(leg.path[j], depart + travel * (cum / total));
        }
        for (const signed of leg.edges) {
          const e = Math.abs(signed) - 1;
          let rec = edgeN.get(e);
          if (!rec) edgeN.set(e, rec = { n: 0, van: 0, bike: 0, eup: 0 });
          rec.n++; rec[kind === 'bike' ? 'bike' : 'van']++; rec.eup += onboard[i];
        }
      }
      km += routeM / 1000;
      kmByKind[kind] += routeM / 1000;
      trips.push({ ri, kind, path, ts, t0: ts[0], t1: ts[ts.length - 1], km: routeM / 1000, route: r });
    }
    arrivals.sort((a, b) => a - b);
    return { trips, edgeN, firstArrive, arrivals, km, straightKm, kmByKind, snapped, legsTotal, hub };
  }

  function applyCompute() {
    const res = compute(st.hubId);
    st.trips = res.trips; st.tripsKey++;
    st.firstArrive = res.firstArrive;
    st.arrivals = res.arrivals;
    st.used = res.edgeN;
    st.stats = res;
    if (st.hubId === apiHub?.id || st.baseKm == null) st.baseKm = st.hubId === apiHub?.id ? res.km : compute(apiHub?.id).km;
    map.getSource('zh-used')?.setData(usedCollection());
    map.getSource('zh-hubs')?.setData(hubCollection());
    renderStats();
  }

  // ───────────── GeoJSON builders ─────────────
  const GROUP = { motorway: 'mw', trunk: 'mw', primary: 'main', secondary: 'main', tertiary: 'mid', unclassified: 'local', residential: 'local',
    living_street: 'local', service: 'minor', pedestrian: 'minor', cycleway: 'cycle', path: 'cycle', track: 'cycle' };
  let graphFC = null;
  function graphCollection() {
    if (graphFC || !graph) return graphFC || { type: 'FeatureCollection', features: [] };
    const E = graph.E, feats = [];
    for (let e = 0; e < graph.edgeCount; e++) {
      const f = E.flags[e], cls = graph.classes[E.cls[e]];
      const zone = f & FLAG.PEDESTRIAN ? 1 : f & FLAG.LIVING ? 2 : f & FLAG.LIMITED ? 3 : f & FLAG.LIMIT ? 4 : 0;
      feats.push({ type: 'Feature', id: e,
        properties: { e, cls, g: GROUP[cls] || 'local', d: f & 3 ? 1 : 0, k: f & 12 ? 1 : 0, ow: (f & 3) === 1 || (f & 3) === 2 ? 1 : 0,
          zone, lim: f & FLAG.LIMIT ? 1 : 0, cyc: f & FLAG.CYCLE_INFRA ? 1 : 0, name: graph.names[E.name[e]] || '', ms: E.ms[e], len: E.len[e] },
        geometry: { type: 'LineString', coordinates: graph.geometry(e) } });
    }
    graphFC = { type: 'FeatureCollection', features: feats };
    return graphFC;
  }

  function usedCollection() {
    if (!graph || !st.used) return { type: 'FeatureCollection', features: [] };
    const metric = rec => (st.loadBy === 'pallets' ? rec.eup : rec.n);
    let max = 1;
    for (const rec of st.used.values()) max = Math.max(max, metric(rec));
    const feats = [];
    for (const [e, rec] of st.used) {
      feats.push({ type: 'Feature',
        properties: { e, n: rec.n, van: rec.van, bike: rec.bike, eup: Math.round(rec.eup * 100) / 100,
          w: Math.sqrt(metric(rec) / max), m: rec.bike > rec.van ? 'bike' : 'van',
          name: graph.names[graph.E.name[e]] || '', cls: graph.classes[graph.E.cls[e]] },
        geometry: { type: 'LineString', coordinates: graph.geometry(e) } });
    }
    feats.sort((a, b) => a.properties.w - b.properties.w);
    return { type: 'FeatureCollection', features: feats };
  }

  const hubCollection = () => ({ type: 'FeatureCollection', features: hubs.map(x => ({ type: 'Feature',
    properties: { id: x.id, name: x.name, on: x.id === st.hubId ? 1 : 0 }, geometry: { type: 'Point', coordinates: [x.lon, x.lat] } })) });

  const districtCollection = () => ({ type: 'FeatureCollection', features: zurich.districts.map(d => ({ type: 'Feature',
    properties: { id: d.id, name: d.name, area: d.area_km2 }, geometry: { type: 'Polygon', coordinates: d.rings } })) });

  // ───────────── MapLibre layers ─────────────
  const LAYERS = ['zh-districts-fill', 'zh-districts-line', 'zh-net', 'zh-zones', 'zh-used-casing', 'zh-used', 'zh-hubs-halo', 'zh-hubs', 'zh-hub-labels', 'zh-district-labels'];

  function addLayers() {
    const t = tokens();
    const before = basemaps.labelLayerId();
    const font = basemaps.font();
    const darkMap = basemaps.state.key === 'aerial' || basemaps.state.key === 'dark';
    const bike = css('--bike') || '#c2327a';
    const src = (id, data) => { if (!map.getSource(id)) map.addSource(id, { type: 'geojson', data }); };
    const add = (layer, top = false) => { if (!map.getLayer(layer.id)) map.addLayer(layer, top ? undefined : before); };
    src('zh-districts', districtCollection());
    src('zh-graph', graphCollection());
    src('zh-used', usedCollection());
    src('zh-hubs', hubCollection());

    add({ id: 'zh-districts-fill', type: 'fill', source: 'zh-districts', paint: { 'fill-color': t.accent, 'fill-opacity': 0.035 } });
    add({ id: 'zh-districts-line', type: 'line', source: 'zh-districts',
      paint: { 'line-color': darkMap ? '#ffffff' : t['text-2'], 'line-width': 1.2, 'line-opacity': 0.55, 'line-dasharray': [3, 2] } });

    const neutral = darkMap ? '#dfe6ec' : '#26323d';
    add({ id: 'zh-net', type: 'line', source: 'zh-graph', layout: { 'line-cap': 'round' },
      paint: {
        'line-color': ['match', ['get', 'g'], 'mw', t.road, 'cycle', bike, neutral],
        'line-opacity': ['match', ['get', 'g'], 'mw', 0.65, 'main', 0.6, 'mid', 0.5, 'local', 0.4, 'minor', 0.3, 'cycle', 0.42, 0.35],
        'line-width': ['interpolate', ['linear'], ['zoom'],
          11, ['match', ['get', 'g'], 'mw', 1.6, 'main', 1.2, 'mid', 0.8, 0.5],
          14, ['match', ['get', 'g'], 'mw', 3.2, 'main', 2.4, 'mid', 1.7, 'local', 1.1, 0.8],
          17, ['match', ['get', 'g'], 'mw', 7, 'main', 5.5, 'mid', 4, 'local', 3, 2]],
      } });
    add({ id: 'zh-zones', type: 'line', source: 'zh-graph', filter: ['>', ['get', 'zone'], 0], layout: { 'line-cap': 'round' },
      paint: {
        'line-color': ['match', ['get', 'zone'], 1, t.bad, 2, t.warn, 3, t['o-derived'], 4, t.bad, t.bad],
        'line-opacity': 0.8,
        'line-width': ['interpolate', ['linear'], ['zoom'], 11, 1.2, 14, 2.6, 17, 6],
        'line-dasharray': ['match', ['get', 'zone'], 4, ['literal', [0.6, 1.6]], ['literal', [1, 0]]],
      } });
    add({ id: 'zh-used-casing', type: 'line', source: 'zh-used', layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': darkMap ? 'rgba(0,0,0,.6)' : 'rgba(255,255,255,.85)',
        'line-width': ['interpolate', ['linear'], ['zoom'], 11, ['+', 1.6, ['*', 6, ['get', 'w']]], 15, ['+', 3.5, ['*', 16, ['get', 'w']]]] } });
    add({ id: 'zh-used', type: 'line', source: 'zh-used', layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': ['match', ['get', 'm'], 'bike', bike, t.lastmile],
        'line-width': ['interpolate', ['linear'], ['zoom'], 11, ['+', 0.8, ['*', 6, ['get', 'w']]], 15, ['+', 1.8, ['*', 16, ['get', 'w']]]] } });

    add({ id: 'zh-hubs-halo', type: 'circle', source: 'zh-hubs', filter: ['==', ['get', 'on'], 1],
      paint: { 'circle-radius': 22, 'circle-color': t.cst, 'circle-opacity': 0.22 } }, true);
    add({ id: 'zh-hubs', type: 'circle', source: 'zh-hubs',
      paint: { 'circle-radius': ['case', ['==', ['get', 'on'], 1], 10, 7], 'circle-color': ['case', ['==', ['get', 'on'], 1], t.cst, '#ffffff'],
        'circle-stroke-color': ['case', ['==', ['get', 'on'], 1], '#ffffff', t.cst], 'circle-stroke-width': 3 } }, true);
    if (font) {
      const text = { 'text-color': darkMap ? '#ffffff' : '#0e1620', 'text-halo-color': darkMap ? 'rgba(0,0,0,.6)' : 'rgba(255,255,255,.85)', 'text-halo-width': 1.6 };
      add({ id: 'zh-district-labels', type: 'symbol', source: 'zh-districts', maxzoom: 13.5,
        layout: { 'text-field': ['get', 'name'], 'text-font': font, 'text-size': 11, 'text-letter-spacing': 0.08, 'text-transform': 'uppercase' },
        paint: { ...text, 'text-opacity': 0.75 } }, true);
      add({ id: 'zh-hub-labels', type: 'symbol', source: 'zh-hubs',
        layout: { 'text-field': ['get', 'name'], 'text-font': font, 'text-size': 12.5, 'text-offset': [0, 1.2], 'text-anchor': 'top', 'symbol-sort-key': ['-', 1, ['get', 'on']] },
        paint: text }, true);
    }
    applyVisibility();
  }

  function removeLayers() { for (const id of LAYERS) if (map.getLayer(id)) map.removeLayer(id); }

  function applyVisibility() {
    const vis = (id, on) => { if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none'); };
    const a = st.active;
    for (const id of LAYERS) vis(id, a);
    vis('zh-net', a && st.show.graph);
    vis('zh-zones', a && st.show.zones);
    for (const id of ['zh-used', 'zh-used-casing']) vis(id, a && st.show.used);
    for (const id of ['zh-districts-fill', 'zh-districts-line', 'zh-district-labels']) vis(id, a && st.show.districts);
    if (map.getLayer('zh-net')) {
      map.setFilter('zh-net', st.network === 'drive' ? ['==', ['get', 'd'], 1] : st.network === 'bike' ? ['==', ['get', 'k'], 1] : null);
    }
  }

  // ───────────── deck.gl layers (per frame) ─────────────
  function headPosition(trip, tSec) {
    const ts = trip.ts;
    let lo = 0, hi = ts.length - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (ts[mid] <= tSec) lo = mid; else hi = mid; }
    const span = ts[hi] - ts[lo], f = span > 0 ? clamp((tSec - ts[lo]) / span, 0, 1) : 0;
    const a = trip.path[lo], b = trip.path[hi];
    return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
  }

  function colours() {
    const t = tokens();
    return {
      kind: { van: rgb(t.lastmile), reefer: rgb(t['o-derived']), bike: rgb(css('--bike') || '#c2327a') },
      shipper: Object.fromEntries(Object.entries(SHIPPER_TOKEN).map(([k, v]) => [k, rgb(t[v])])),
    };
  }

  let lastUi = 0;
  function frame(dt) {
    if (st.playing) {
      st.time += dt * st.speed / 60;
      if (st.time > DAY1) st.time = DAY0;
    }
    const tSec = (st.time - DAY0) * 3600;
    const col = colours();
    const active = st.trips.filter(tr => tSec >= tr.t0 && tSec <= tr.t1);
    const now = performance.now();
    if (now - lastUi > 120) { lastUi = now; renderClock(active); }
    const layers = [];
    const quant = Math.floor(st.time * 20);

    if (st.show.customers && customers.length) {
      layers.push(new deck.ScatterplotLayer({
        id: 'zh-customers', data: customers, pickable: true,
        getPosition: d => [d.lon, d.lat],
        getRadius: 26, radiusMinPixels: 2.6, radiusMaxPixels: 9,
        getFillColor: d => {
          const c = col.shipper[d.shippers?.[0]] || [120, 130, 140];
          const at = st.firstArrive.get(d.id);
          return [...c, at == null ? 70 : st.time >= at ? 255 : 120];
        },
        stroked: true, lineWidthMinPixels: 1,
        getLineColor: d => { const at = st.firstArrive.get(d.id); return at != null && st.time >= at ? [255, 255, 255, 230] : [255, 255, 255, 60]; },
        updateTriggers: { getFillColor: [quant, st.tripsKey, ctx.themeKey()], getLineColor: [quant, st.tripsKey] },
        onHover: info => {
          if (!info.object) return ctx.tooltip.hide();
          const c = info.object, at = st.firstArrive.get(c.id);
          ctx.tooltip.show(`<b>${esc(c.name || 'Customer')}</b><br>${esc((c.shippers || []).map(s => SHIPPER_SHORT[s] || s).join(' + '))}
            <br><span class="muted">${esc(String(c.district || '').replace('kreis_', 'Kreis '))}${at != null ? ` · first delivery ${hhmm(at)}` : ' · not on a tour'}</span>`, info.x, info.y);
        },
      }));
    }
    if (st.trips.length) {
      layers.push(new deck.TripsLayer({
        id: 'zh-trips', data: st.trips,
        getPath: d => d.path, getTimestamps: d => d.ts,
        getColor: d => col.kind[d.kind],
        currentTime: tSec, trailLength: TRAIL_S, fadeTrail: true,
        widthMinPixels: 4.5, capRounded: true, jointRounded: true, opacity: 0.95,
        updateTriggers: { getPath: st.tripsKey, getTimestamps: st.tripsKey, getColor: [st.tripsKey, ctx.themeKey()] },
      }));
      layers.push(new deck.ScatterplotLayer({
        id: 'zh-heads', data: active.map(tr => ({ tr, pos: headPosition(tr, tSec) })), pickable: true,
        getPosition: d => d.pos,
        getRadius: d => (d.tr.kind === 'bike' ? 22 : 34), radiusMinPixels: 4.5, radiusMaxPixels: 13,
        getFillColor: d => col.kind[d.tr.kind], stroked: true, getLineColor: [255, 255, 255], lineWidthMinPixels: 2,
        onHover: info => {
          if (!info.object) return ctx.tooltip.hide();
          const { tr } = info.object, r = tr.route;
          ctx.tooltip.show(`<b>${esc(r.label)}</b> · tour ${tr.ri + 1}<br>
            ${hhmm(r.start_h)} – ${hhmm(r.end_h)} · ${r.stops.length} stops${r.trips > 1 ? ` · ${r.trips} trips` : ''}<br>
            <span class="num">${fmt(tr.km, 1)} km</span> on streets <span class="muted">(solver: ${fmt(r.distance_km, 1)} km)</span><br>
            <span class="num">${fmt(r.eup, 2)}</span> pallets · CHF <span class="num">${fmt(r.cost_chf, 0)}</span>`, info.x, info.y);
        },
      }));
    }
    return layers;
  }

  // ───────────── UI ─────────────
  const ui = {
    root: h('div.earth-scene'),
    clock: h('div.earth-clock'),
    stats: h('div.earth-summary'),
    hubNote: h('p.small.muted'),
  };
  const slider = h('input.earth-slider', { type: 'range', min: DAY0, max: DAY1, step: 1 / 60, value: st.time, 'aria-label': 'Time of day' });
  slider.addEventListener('input', () => { st.time = Number(slider.value); });
  const playBtn = h('button.btn.btn--sm', { type: 'button', text: 'Pause' });
  playBtn.addEventListener('click', () => { st.playing = !st.playing; playBtn.textContent = st.playing ? 'Pause' : 'Play'; });
  const speedSeg = segmented([{ value: 4, label: '1×' }, { value: 12, label: '3×' }, { value: 40, label: '10×' }], st.speed, v => { st.speed = v; }, 'Clock speed');
  const clockTime = h('div.earth-clock__time.num', { text: hhmm(st.time) });
  const clockSub = h('div.earth-clock__sub', { text: '' });
  ui.clock.append(h('div.earth-row', {}, clockTime, h('div.controls', {}, playBtn, speedSeg.el)), slider, clockSub);

  function renderClock(active) {
    clockTime.textContent = hhmm(st.time);
    if (document.activeElement !== slider) slider.value = st.time;
    const by = { van: 0, reefer: 0, bike: 0 };
    for (const tr of active) by[tr.kind]++;
    let served = 0;
    while (served < st.arrivals.length && st.arrivals[served] <= st.time) served++;
    clockSub.innerHTML = `<span class="num">${by.van + by.reefer}</span> vans · <span class="num">${by.bike}</span> bikes on the road ·
      <span class="num">${served}</span>/${st.arrivals.length} drops delivered`;
  }

  function renderStats() {
    const s = st.stats;
    if (!s) return;
    if (!routes.length) {
      ui.stats.innerHTML = '<p class="small" style="color:var(--bad)">The routing API did not answer, so there are no tours to show. The street graph is still drawn.</p>';
      return;
    }
    const delta = st.baseKm ? s.km - st.baseKm : 0;
    const usedKm = graph ? [...st.used.keys()].reduce((a, e) => a + graph.E.len[e], 0) / 1000 : 0;
    const count = { van: 0, reefer: 0, bike: 0 };
    for (const tr of st.trips) count[tr.kind]++;
    ui.stats.innerHTML = `
      <div class="earth-kpis">
        <div><dt>Tours</dt><dd class="num">${routes.length}</dd></div>
        <div><dt>km on streets</dt><dd class="num">${fmt(s.km, 0)}</dd></div>
        <div><dt>Streets used</dt><dd class="num">${fmt(usedKm, 0)} km</dd></div>
      </div>
      <p class="small"><span class="num">${count.van}</span> e-vans, <span class="num">${count.reefer}</span> refrigerated vans, <span class="num">${count.bike}</span> cargo bikes.
        Street distance <b class="num">${fmt(s.km, 0)} km</b> vs <span class="num">${fmt(s.straightKm, 0)} km</span> straight-line and
        <span class="num">${fmt(routing.distance_km, 0)} km</span> in the solver's estimate.
        ${s.snapped < s.legsTotal ? `<span style="color:var(--warn)">${s.legsTotal - s.snapped} of ${s.legsTotal} legs could not be snapped and stay straight.</span>` : `All <span class="num">${s.legsTotal}</span> legs follow real streets.`}</p>
      ${st.hubId !== apiHub?.id ? `<p class="small"><span class="tag tag--assumption">approximation</span> From ${esc(s.hub?.name)}:
        <b class="num" style="color:var(--${delta > 0 ? 'bad' : 'good'})">${delta > 0 ? '+' : ''}${fmt(delta, 0)} km</b>
        (${delta > 0 ? '+' : ''}${fmt(delta / st.baseKm * 100, 1)}%) vs ${esc(apiHub?.name)}. Stop order and times are kept, only the hub legs are re-routed; the solver was not re-run.</p>` : ''}
      ${graph ? `<p class="small muted">Street graph: <span class="num">${graph.nodeCount.toLocaleString('en-CH')}</span> nodes, <span class="num">${graph.edgeCount.toLocaleString('en-CH')}</span> edges,
        <span class="num">${fmt(graph.meta.km_drive, 0)} km</span> drivable, <span class="num">${fmt(graph.meta.km_bike, 0)} km</span> cyclable,
        <span class="num">${fmt(graph.meta.km_pedestrian_zone, 0)} km</span> pedestrian zone, <span class="num">${fmt(graph.meta.km_living_street, 0)} km</span> Begegnungszone.</p>`
      : '<p class="small" style="color:var(--warn)">Street graph file missing: legs are straight lines. Run <code>python3 scripts/earth/build_graph.py</code>.</p>'}`;
  }

  const hubSeg = segmented(hubs.map(x => ({ value: x.id, label: x.name.replace('Hub Zürich ', '') })), st.hubId, v => { st.hubId = v; applyCompute(); }, 'CST city hub');
  const netSeg = segmented([{ value: 'both', label: 'All streets' }, { value: 'drive', label: 'Van network' }, { value: 'bike', label: 'Bike network' }], st.network,
    v => { st.network = v; applyVisibility(); }, 'Candidate network');
  const loadSeg = segmented([{ value: 'vehicles', label: 'Vehicle passes' }, { value: 'pallets', label: 'Pallets carried' }], st.loadBy,
    v => { st.loadBy = v; map.getSource('zh-used')?.setData(usedCollection()); }, 'Edge load');
  const tgl = (key, label, title) => toggle(label, st.show[key], on => {
    st.show[key] = on;
    if (key === 'buildings') basemaps.setBuildings(on); else applyVisibility();
  }, title).el;

  // ── scenarios of the cost model (digital twin): what the inputs do to cost and lead time ──
  ui.scen = h('div.earth-scen');
  const scenOut = h('p.small', { text: '' });
  const SCEN_IDS = ['base', 'demand_peak', 'funicular_outage'];
  fetchJson('/api/meta').then(meta => {
    const list = SCEN_IDS.map(id => meta.scenarios.find(x => x.id === id)).filter(Boolean);
    if (list.length < 2) return;
    const run = async id => {
      const sc = list.find(x => x.id === id);
      scenOut.textContent = 'Evaluating…';
      try {
        const r = (await postJson('/api/evaluate', { scenario: id })).results;
        scenOut.innerHTML = `<span class="tag tag--live">live model</span> ${esc(sc.description || sc.label)}<br>
          Direct truck <b class="num">CHF ${fmt(r.road_cost_per_eup, 2)}</b> · hub chain without main haul <b class="num">CHF ${fmt(r.hub_cost_excl_mainhaul_per_eup, 2)}</b> ·
          main haul may cost <b class="num">CHF ${fmt(r.mainhaul_max_per_eup, 2)}</b> per pallet · last delivery ${hhmm(r.road_last_delivery_h)} (truck) / ${hhmm(r.hub_last_delivery_h)} (hub chain).
          <span class="muted">Cost model of the worked example; the tours on the map are the base plan.</span>`;
      } catch (err) { scenOut.textContent = `Scenario not available: ${err.message || err}`; }
    };
    ui.scen.append(h('p.earth-label', { text: 'Scenario (cost model)' }),
      segmented(list.map(x => ({ value: x.id, label: x.label, title: x.description })), 'base', run, 'Scenario').el, scenOut);
  }).catch(() => {});

  ui.root.append(
    h('div.earth-row', {}, h('h2', { text: 'Zürich last mile on real streets' }),
      h('span', { class: `status ${routes.length ? 'status--ok' : 'status--bad'}`, text: routes.length ? 'PyVRP tours' : 'routing API unreachable' })),
    h('p.small.muted', { text: 'Every tour of the solver, routed over the OpenStreetMap street graph: vans on roads, cargo bikes on the cycle network. Line width shows how much traffic each street carries.' }),
    ui.clock,
    hubs.length > 1 ? h('p.earth-label', { text: 'CST city hub' }) : null, hubs.length > 1 ? hubSeg.el : null,
    h('p.earth-label', { text: 'Candidate network' }), netSeg.el,
    h('p.earth-label', { text: 'Width of used streets' }), loadSeg.el,
    h('p.earth-label', { text: 'Layers' }),
    h('div.controls', {}, tgl('graph', 'Street graph'), tgl('used', 'Used streets'), tgl('zones', 'Restricted zones', 'Pedestrian zones, Begegnungszonen, limited access, weight/height limits'),
      tgl('customers', 'Customers'), tgl('districts', 'Districts'), tgl('buildings', '3D buildings', 'Extruded buildings from OpenStreetMap, visible from zoom 13')),
    ui.scen,
    ui.stats,
  );

  const legend = `
    <span><i class="earth-dot" style="background:var(--lastmile)"></i>e-van</span>
    <span><i class="earth-dot" style="background:var(--o-derived)"></i>refrigerated van</span>
    <span><i class="earth-dot" style="background:var(--bike)"></i>cargo bike</span>
    <span><i style="background:var(--lastmile);height:6px"></i>used street (width = load)</span>
    <span><i style="background:var(--road);opacity:.7"></i>motorway</span>
    <span><i style="background:var(--text-2);opacity:.6"></i>streets by class</span>
    <span><i style="background:var(--bike);opacity:.5"></i>cycle-only</span>
    <span><i style="background:var(--bad)"></i>pedestrian zone</span>
    <span><i style="background:var(--warn)"></i>Begegnungszone</span>
    <span><i style="background:var(--o-derived)"></i>limited access</span>
    ${Object.entries(SHIPPER_SHORT).map(([k, v]) => `<span><i class="earth-dot earth-dot--sm" style="background:var(--${SHIPPER_TOKEN[k]})"></i>${v}</span>`).join('')}
    <span><i class="earth-dot earth-dot--hub" style="background:var(--cst)"></i>CST hub</span>`;

  // hover on native layers
  const hover = (layer, html) => {
    map.on('mousemove', layer, e => {
      if (!st.active || !e.features?.length) return;
      ctx.tooltip.show(html(e.features[0].properties), e.point.x, e.point.y);
    });
    map.on('mouseleave', layer, () => ctx.tooltip.hide());
  };
  const zoneName = ['', 'pedestrian zone (delivery window assumed)', 'Begegnungszone (20 km/h)', 'limited access (destination / delivery)', 'weight or height limit'];
  hover('zh-used', p => `<b>${esc(p.name || 'Unnamed street')}</b> · ${esc(String(p.cls).replace('_', ' '))}<br>
    <span class="num">${p.n}</span> vehicle passes (<span class="num">${p.van}</span> van, <span class="num">${p.bike}</span> bike)<br>
    <span class="num">${fmt(Number(p.eup), 1)}</span> pallets carried over this street`);
  hover('zh-zones', p => {
    const lim = graph?.limits[p.e];
    return `<b>${esc(p.name || 'Unnamed street')}</b><br>${zoneName[p.zone]}
      ${lim ? `<br>${lim[0] ? `max weight ${lim[0]} t ` : ''}${lim[1] ? `max height ${lim[1]} m` : ''}` : ''}`;
  });
  hover('zh-hubs', p => `<b>${esc(p.name)}</b><br><span class="muted">${Number(p.on) ? 'tours start here' : 'alternative CST city hub'}</span>`);

  basemaps.onStyle(() => { addLayers(); });
  if (routes.length || graph) applyCompute();

  return {
    id: 'zurich', panel: ui.root, legend,
    attribution: ['Street graph, customers © OpenStreetMap contributors (ODbL)', 'Districts: Stadt Zürich', 'Volumes and time windows: assumptions'],
    async enter() {
      st.active = true;
      await basemaps.setTerrain(false);
      basemaps.setBuildings(st.show.buildings);
      addLayers();
      map.flyTo({ ...VIEW, duration: 2600, essential: true });
      renderStats();
    },
    leave() { st.active = false; applyVisibility(); ctx.tooltip.hide(); },
    restyle() { removeLayers(); addLayers(); },
    frame,
    setPlaying(on) { st.playing = on; playBtn.textContent = on ? 'Pause' : 'Play'; },
  };
}
