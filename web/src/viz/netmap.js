/**
 * The model's graph on the real Zürich map (MapLibre): suppliers, customers, candidate edges,
 * depots, routed tours and the vehicles on a clock. Used by the system walkthrough and by the
 * configurator. Everything drawn comes from GET /api/graph and POST /api/design.
 *
 * render(view) takes a plain description of what to show:
 *   { cust(c) → {color, op, stroke}|null, depot(d) → {fill, stroke, op, halo}|null, flow, net, edges,
 *     routes: {trips, color(trip), op}, clock: true, markers: [{lon, lat, text, cls}] }
 */
import { tokens } from '../lib/theme.js';
import { fmt, chf, clock } from '../lib/format.js';
import { cssVar, fc, point, line } from '../lib/citymap.js';
import { headPosition, trail, streetPath } from '../lib/tours.js';
import { FLAG } from '../earth/graph.js';

export const SEGMENT_TOKENS = ['--rail', '--warn', '--o-research', '--bike', '--road', '--lastmile', '--o-derived', '--accent', '--seg-9', '--seg-10', '--seg-11', '--seg-12'];
export const DEPOT_TOKENS = ['--accent', '--road', '--o-derived', '--warn', '--rail', '--bike'];
export const KIND_TOKEN = { cst_hub: '--cst', warehouse: '--o-derived', logistics: '--lastmile', industrial: '--warn', parking: '--muted', custom: '--road' };
export const KIND_LABEL = { cst_hub: 'CST city hub', warehouse: 'warehouse', logistics: 'logistics site', industrial: 'industrial site', parking: 'multi-storey parking', custom: 'your site' };
export const CARRIER_TOKENS = ['--bike', '--lastmile', '--accent', '--road', '--o-derived', '--warn'];
export const TYPE_TOKENS = ['--o-research', '--rail', '--road', '--warn', '--bike', '--lastmile', '--o-derived'];
export const VEHICLE_TOKEN = { van: '--lastmile', reefer: '--o-derived', bike: '--bike', truck: '--road' };
export const window2 = w => (w ? `${clock(w[0])}–${clock(w[1])}` : '–');
export const esc = s => String(s ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
export const money = n => (n == null || Number.isNaN(n) ? '–' : Math.abs(n) >= 1e6 ? `CHF ${fmt(n / 1e6, 2)} M` : chf(n, 0));
const TRAIL_H = 0.1;

export function createNetMap(city, G, { tipEl, boxEl, graph = null }) {
  const { map } = city;
  const P = 'nm-';
  const segIndex = new Map(G.segments.map((s, i) => [s.id, i]));
  const segById = new Map(G.segments.map(s => [s.id, s]));
  const segVar = id => SEGMENT_TOKENS[(segIndex.get(id) ?? 0) % SEGMENT_TOKENS.length];
  const segColor = id => cssVar(segVar(id));
  const depots = [...G.cst_hubs.map(d => ({ ...d, kind: 'cst_hub' })), ...G.candidates];
  const nodeById = new Map([...G.customers, ...depots].map(n => [n.id, n]));
  const st = { view: {}, time: 6, streetGraph: graph, netAdded: false, hoverEdge: null, three: false, onDepotClick: null, onMapClick: null, onCustomerClick: null, markers: [], arrive: null, lastServed: -1 };

  // ── feature builders ──
  const custFeatures = () => {
    const f = st.view.cust;
    if (!f) return fc([]);
    const out = [];
    for (const c of G.customers) {
      const s = f(c);
      if (!s) continue;
      let op = s.op ?? 0.92;
      if (st.arrive && st.view.clock) { const a = st.arrive.get(c.id); if (a != null && a > st.time) op *= 0.4; }
      out.push(point(c.lon, c.lat, { id: c.id, color: s.color, op, r: 2.1 + Math.sqrt(c.eup || 0.1) * 0.95, sw: s.ring ? 2.6 : s.stroke ? 1.1 : 0.6, sc: s.ring || s.stroke || '', x: s.cross ? 1 : 0 }));
    }
    return fc(out);
  };
  const depotFeatures = () => {
    const f = st.view.depot;
    if (!f) return fc([]);
    const out = [];
    for (const d of [...depots, ...(st.view.extraDepots || [])]) {
      const s = f(d);
      if (!s) continue;
      out.push(point(d.lon, d.lat, { id: d.id, fill: s.fill, stroke: s.stroke, op: s.op ?? 1, halo: s.halo ? 1 : 0,
        r: Math.max(5, Math.min(11, 4 + Math.sqrt(d.area_m2 || 400) / 11)) }));
    }
    return fc(out);
  };
  const flowFeatures = () => {
    if (!st.view.flow) return fc([]);
    const H = G.consolidation_hub, t = tokens(), out = [];
    for (const s of G.suppliers) out.push(line([[s.lon, s.lat], [H.lon, H.lat]], { color: segColor(s.segments?.[0]), w: 1.4, dash: 0 }));
    const entry = G.cst_hubs.filter(h => h.stage !== 'open');
    for (const h of (entry.length ? entry : G.cst_hubs)) out.push(line([[H.lon, H.lat], [h.lon, h.lat]], { color: t.cst, w: 4, dash: 1 }));
    return fc(out);
  };
  const originFeatures = () => {
    if (!st.view.flow) return fc([]);
    const H = G.consolidation_hub;
    return fc([...G.suppliers.map(s => point(s.lon, s.lat, { id: s.id, color: segColor(s.segments?.[0]), r: 6 })),
      point(H.lon, H.lat, { id: H.id, color: tokens().cst, r: 9 })]);
  };
  const edgeFeatures = () => {
    if (!st.view.edges) return fc([]);
    const out = [];
    G.edges.forEach((e, i) => {
      const a = nodeById.get(e.from), b = nodeById.get(e.to);
      if (a && b) out.push(line([[a.lon, a.lat], [b.lon, b.lat]], { i, k: e.kind === 'depot' ? 1 : 0 }));
    });
    return fc(out);
  };
  const routeFeatures = () => {
    const r = st.view.routes;
    if (!r?.trips) return fc([]);
    return fc(r.trips.map(t => line(t.path, { color: r.color(t), ri: t.ri })));
  };
  /** Depot columns for the 3D view: a small disc per depot, extruded to view.columns(d) → { h, color }. */
  const columnFeatures = () => {
    const f = st.view.columns;
    if (!f || !st.three) return fc([]);
    const out = [];
    for (const d of [...depots, ...(st.view.extraDepots || [])]) {
      const c = f(d);
      if (!c) continue;
      const ring = [], R = 55, k = Math.cos(d.lat * Math.PI / 180);
      for (let i = 0; i <= 20; i++) { const a = i / 20 * 2 * Math.PI; ring.push([d.lon + Math.cos(a) * R / (111320 * k), d.lat + Math.sin(a) * R / 110540]); }
      out.push({ type: 'Feature', properties: { h: c.h, color: c.color }, geometry: { type: 'Polygon', coordinates: [ring] } });
    }
    return fc(out);
  };
  let netFC = null;
  function netFeatures() {
    if (netFC || !st.streetGraph) return netFC || fc([]);
    const g = st.streetGraph, E = g.E, feats = [];
    const GROUP = { motorway: 'mw', trunk: 'mw', primary: 'main', secondary: 'main', tertiary: 'mid', cycleway: 'cycle', path: 'cycle', track: 'cycle' };
    for (let e = 0; e < g.edgeCount; e++) {
      const f = E.flags[e], cls = g.classes[E.cls[e]];
      feats.push(line(g.geometry(e), { g: GROUP[cls] || 'local', d: f & (FLAG.DRIVE_FWD | FLAG.DRIVE_BACK) ? 1 : 0, k: f & (FLAG.BIKE_FWD | FLAG.BIKE_BACK) ? 1 : 0 }));
    }
    netFC = fc(feats);
    return netFC;
  }

  // ── layers ──
  function addLayers() {
    const before = city.basemaps.labelLayerId(), dark = city.darkMap(), t = tokens();
    const add = (layer, top) => { if (!map.getLayer(layer.id)) map.addLayer(layer, top ? undefined : before); };
    const zw = (a, b) => ['interpolate', ['linear'], ['zoom'], 9, a, 14, b];
    city.source(`${P}net`, st.netAdded ? netFeatures() : fc([]));
    city.source(`${P}flow`, flowFeatures());
    city.source(`${P}origins`, originFeatures());
    city.source(`${P}edges`, edgeFeatures());
    city.source(`${P}edge-hi`, fc([]));
    city.source(`${P}routes`, routeFeatures());
    city.source(`${P}trail`, fc([]));
    city.source(`${P}cust`, custFeatures());
    city.source(`${P}depots`, depotFeatures());
    city.source(`${P}heads`, fc([]));
    city.source(`${P}cols`, columnFeatures());
    const neutral = dark ? '#dfe6ec' : '#26323d', casing = dark ? '#0a0f15' : '#ffffff';

    // 3D buildings from the OpenMapTiles schema (OpenFreeMap), below every layer of ours
    if (st.three && city.basemaps.state.key !== 'offline') {
      try {
        const src = map.getSource('openmaptiles') ? 'openmaptiles' : `${P}omt`;
        if (src !== 'openmaptiles' && !map.getSource(src)) map.addSource(src, { type: 'vector', url: 'https://tiles.openfreemap.org/planet' });
        add({ id: `${P}buildings`, type: 'fill-extrusion', source: src, 'source-layer': 'building', minzoom: 13,
          paint: { 'fill-extrusion-color': dark ? '#33424f' : '#d9dcd5', 'fill-extrusion-height': ['coalesce', ['get', 'render_height'], 8],
            'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0], 'fill-extrusion-opacity': dark ? 0.8 : 0.72 } });
      } catch (err) { console.warn('[map] 3D buildings unavailable', err); }
    }

    add({ id: `${P}net`, type: 'line', source: `${P}net`, layout: { 'line-cap': 'round' },
      paint: { 'line-color': ['match', ['get', 'g'], 'mw', t.road, 'cycle', cssVar('--bike'), neutral],
        'line-opacity': ['match', ['get', 'g'], 'mw', 0.6, 'main', 0.55, 'mid', 0.42, 'cycle', 0.4, 0.3],
        'line-width': ['interpolate', ['linear'], ['zoom'], 11, ['match', ['get', 'g'], 'mw', 1.5, 'main', 1.1, 0.5], 14, ['match', ['get', 'g'], 'mw', 3, 'main', 2.2, 'mid', 1.6, 1]] } });
    add({ id: `${P}flow`, type: 'line', source: `${P}flow`, filter: ['==', ['get', 'dash'], 0], layout: { 'line-cap': 'round' },
      paint: { 'line-color': ['get', 'color'], 'line-width': ['get', 'w'], 'line-opacity': 0.75 } });
    add({ id: `${P}flow-cst`, type: 'line', source: `${P}flow`, filter: ['==', ['get', 'dash'], 1],
      paint: { 'line-color': ['get', 'color'], 'line-width': ['get', 'w'], 'line-dasharray': [2.2, 1.2] } });
    add({ id: `${P}edges`, type: 'line', source: `${P}edges`,
      paint: { 'line-color': ['case', ['==', ['get', 'k'], 1], t.cst, neutral], 'line-opacity': ['case', ['==', ['get', 'k'], 1], 0.5, 0.36], 'line-width': zw(0.5, 1.3) } });
    add({ id: `${P}edges-hit`, type: 'line', source: `${P}edges`, paint: { 'line-color': '#000000', 'line-opacity': 0, 'line-width': 10 } });
    add({ id: `${P}routes`, type: 'line', source: `${P}routes`, layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': ['get', 'color'], 'line-opacity': st.view.routes?.op ?? 0.55, 'line-width': ['interpolate', ['linear'], ['zoom'], 9, 0.8, 12, 1.6, 14, 3.4] } });
    add({ id: `${P}edge-hi-casing`, type: 'line', source: `${P}edge-hi`, layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': casing, 'line-width': 7 } });
    add({ id: `${P}edge-hi`, type: 'line', source: `${P}edge-hi`, layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': ['match', ['get', 'm'], 'bike', cssVar('--bike'), t.lastmile], 'line-width': 3.6 } });
    add({ id: `${P}trail`, type: 'line', source: `${P}trail`, layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': ['get', 'color'], 'line-width': zw(2, 4.6) } });

    add({ id: `${P}cust`, type: 'circle', source: `${P}cust`,
      paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 9, ['*', 0.45, ['get', 'r']], 11.5, ['get', 'r'], 14, ['*', 1.45, ['get', 'r']]],
        'circle-color': ['get', 'color'], 'circle-opacity': ['get', 'op'], 'circle-stroke-opacity': ['get', 'op'],
        'circle-stroke-color': ['case', ['!=', ['get', 'sc'], ''], ['get', 'sc'], casing], 'circle-stroke-width': ['get', 'sw'] } }, true);
    // excluded customers: a grey cross (needs the basemap's glyphs; without them the faint dot remains)
    const font = city.basemaps.font();
    if (font) {
      add({ id: `${P}cust-x`, type: 'symbol', source: `${P}cust`, filter: ['==', ['get', 'x'], 1],
        layout: { 'text-field': '×', 'text-font': font, 'text-size': ['interpolate', ['linear'], ['zoom'], 10, 9, 14, 17], 'text-allow-overlap': true, 'text-ignore-placement': true },
        paint: { 'text-color': dark ? '#aeb8c2' : '#4b5560', 'text-halo-color': casing, 'text-halo-width': 0.8 } }, true);
    }
    add({ id: `${P}origins`, type: 'circle', source: `${P}origins`,
      paint: { 'circle-radius': ['get', 'r'], 'circle-color': ['get', 'color'], 'circle-stroke-color': casing, 'circle-stroke-width': 2 } }, true);
    add({ id: `${P}depots-halo`, type: 'circle', source: `${P}depots`, filter: ['==', ['get', 'halo'], 1],
      paint: { 'circle-radius': ['+', 10, ['get', 'r']], 'circle-color': ['get', 'fill'], 'circle-opacity': 0.25 } }, true);
    add({ id: `${P}depots`, type: 'circle', source: `${P}depots`,
      paint: { 'circle-radius': ['get', 'r'], 'circle-color': ['get', 'fill'], 'circle-opacity': ['get', 'op'],
        'circle-stroke-color': ['get', 'stroke'], 'circle-stroke-width': 2.6, 'circle-stroke-opacity': ['max', 0.55, ['get', 'op']] } }, true);
    add({ id: `${P}cols`, type: 'fill-extrusion', source: `${P}cols`,
      paint: { 'fill-extrusion-color': ['get', 'color'], 'fill-extrusion-height': ['get', 'h'], 'fill-extrusion-opacity': 0.88 } }, true);
    add({ id: `${P}heads`, type: 'circle', source: `${P}heads`,
      paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 11, ['case', ['==', ['get', 'big'], 1], 5.5, 4], 14, ['case', ['==', ['get', 'big'], 1], 8, 6]], 'circle-color': ['get', 'color'], 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 1.6 } }, true);
    applyNet();
    drawClock(true);
  }

  function applyNet() {
    if (!map.getLayer(`${P}net`)) return;
    const n = st.view.net;
    map.setLayoutProperty(`${P}net`, 'visibility', n ? 'visible' : 'none');
    map.setFilter(`${P}net`, n === 'drive' ? ['==', ['get', 'd'], 1] : n === 'bike' ? ['==', ['get', 'k'], 1] : null);
  }

  function drawClock(force) {
    const r = st.view.routes;
    const on = st.view.clock && r?.trips;
    const active = on ? r.trips.filter(t => st.time >= t.t0 && st.time <= t.t1) : [];
    map.getSource(`${P}heads`)?.setData(fc(active.map(t => point(...headPosition(t, st.time), { color: r.color(t), big: t.kind === 'bike' ? 0 : 1 }))));
    map.getSource(`${P}trail`)?.setData(fc(active.map(t => line(trail(t, st.time, TRAIL_H), { color: r.color(t) }))));
    if (st.arrive && st.view.clock) {
      let served = 0;
      for (const a of st.arrive.values()) if (a <= st.time) served++;
      if (force || served !== st.lastServed) { st.lastServed = served; map.getSource(`${P}cust`)?.setData(custFeatures()); }
    }
    return active;
  }

  // ── tooltips ──
  const tip = {
    show(htmlText, x, y) {
      tipEl.innerHTML = htmlText; tipEl.hidden = false;
      const w = tipEl.offsetWidth, h = tipEl.offsetHeight, bw = boxEl.clientWidth, bh = boxEl.clientHeight;
      tipEl.style.left = `${Math.max(6, Math.min(bw - w - 6, x + 14))}px`;
      tipEl.style.top = `${Math.max(6, Math.min(bh - h - 6, y + 14))}px`;
    },
    hide() { tipEl.hidden = true; },
  };
  const hover = (layer, htmlOf, leave) => {
    map.on('mousemove', layer, e => {
      const f = e.features?.[0];
      if (!f) return;
      const out = htmlOf(f.properties, e);
      if (out) { tip.show(out, e.point.x, e.point.y); map.getCanvas().style.cursor = 'pointer'; }
    });
    map.on('mouseleave', layer, () => { tip.hide(); map.getCanvas().style.cursor = ''; leave?.(); });
  };
  hover(`${P}cust`, p => {
    const c = nodeById.get(p.id), s = segById.get(c?.segment);
    if (!c) return '';
    return `<b>${esc(c.name || 'Customer')}</b><br>${esc(s?.label || c.segment)}<br>
      <span class="num">${fmt(c.eup, 2)}</span> pallets · window ${window2(c.window)} · service ${fmt(c.service_min, 0)} min<br>
      revenue ${chf(c.revenue_chf, 0)} a day${st.view.custNote ? `<br><span class="muted">${esc(st.view.custNote(c) || '')}</span>` : ''}`;
  });
  hover(`${P}depots`, p => {
    const d = nodeById.get(p.id) || (st.view.extraDepots || []).find(x => x.id === p.id);
    if (!d) return '';
    return `<b>${esc(d.name)}</b><br>${esc(KIND_LABEL[d.kind] || d.kind)}${d.stage ? ` · ${esc(String(d.stage).replace('_', ' '))}` : ''}${d.area_m2 ? ` · ${fmt(d.area_m2)} m²` : ''}<br>
      ${d.capex_chf != null ? `investment ${money(d.capex_chf)} · rent ${money(d.rent_chf_year)}/year<br>capacity ${fmt(d.capacity_eup_day)} pallets/day` : 'cost and capacity are set by the model when you optimise'}
      ${st.view.depotNote ? `<br><span class="muted">${esc(st.view.depotNote(d) || '')}</span>` : ''}`;
  });
  hover(`${P}origins`, p => {
    const s = G.suppliers.find(x => x.id === p.id);
    if (!s) return `<b>${esc(G.consolidation_hub.name)}</b><br>consolidation hub: every chain of the model starts here`;
    return `<b>${esc(s.name)}</b><br>${s.segments.map(id => esc(segById.get(id)?.label || id)).join('<br>')}`;
  });
  hover(`${P}edges-hit`, (p, e) => {
    if (!st.view.edges) return '';
    const ed = G.edges[p.i];
    if (!ed) return '';
    if (st.hoverEdge !== p.i) {
      st.hoverEdge = p.i;
      const a = nodeById.get(ed.from), b = nodeById.get(ed.to);
      const feats = [];
      if (st.streetGraph && a && b) {
        const mode = st.view.net === 'bike' ? 'bike' : 'drive';
        feats.push(line(streetPath(st.streetGraph, [a.lon, a.lat], [b.lon, b.lat], mode).path, { m: mode }));
      }
      map.getSource(`${P}edge-hi`)?.setData(fc(feats));
      st.view.onEdge?.(ed, nodeById.get(ed.from), nodeById.get(ed.to));
    }
    const a = nodeById.get(ed.from), b = nodeById.get(ed.to);
    return `<b>${esc(a?.name || ed.from)} → ${esc(b?.name || ed.to)}</b><br>
      <span class="num">${fmt(ed.km, 2)} km</span> · van <span class="num">${fmt(ed.min_van, 1)} min</span> · bike <span class="num">${fmt(ed.min_bike, 1)} min</span>`;
  }, () => { st.hoverEdge = null; map.getSource(`${P}edge-hi`)?.setData(fc([])); });

  map.on('click', e => {
    const hit = map.getLayer(`${P}depots`) ? map.queryRenderedFeatures(e.point, { layers: [`${P}depots`] })[0] : null;
    if (hit) return st.onDepotClick?.(hit.properties.id);
    const cust = st.onCustomerClick && map.getLayer(`${P}cust`) ? map.queryRenderedFeatures([[e.point.x - 4, e.point.y - 4], [e.point.x + 4, e.point.y + 4]], { layers: [`${P}cust`] })[0] : null;
    if (cust) st.onCustomerClick(cust.properties.id);
    else {
      const route = st.view.onRoute && map.getLayer(`${P}routes`) && map.queryRenderedFeatures(e.point, { layers: [`${P}routes`] })[0];
      if (route) st.view.onRoute(Number(route.properties.ri));
      else st.onMapClick?.(e.lngLat);
    }
  });

  city.layers(addLayers);

  function setMarkers(list = []) {
    for (const m of st.markers) m.remove();
    st.markers = list.map(m => {
      const el = document.createElement('div');
      el.className = `map-chip ${m.cls || ''}`;
      el.innerHTML = m.html || esc(m.text);
      return new maplibregl.Marker({ element: el, anchor: m.anchor || 'bottom-left', offset: m.offset || [8, -8] }).setLngLat([m.lon, m.lat]).addTo(map);
    });
  }

  return {
    G, depots, nodeById, segById, segVar, segColor, tip,
    get time() { return st.time; },
    set onDepotClick(fn) { st.onDepotClick = fn; },
    set onMapClick(fn) { st.onMapClick = fn; },
    set onCustomerClick(fn) { st.onCustomerClick = fn; },
    setStreetGraph(g) { st.streetGraph = g; },
    get three() { return st.three; },
    /** 3D on/off: extruded buildings and depot columns (the caller sets the camera). */
    set3d(on) {
      st.three = on;
      if (!on && map.getLayer(`${P}buildings`)) map.removeLayer(`${P}buildings`);
      if (on && !map.getLayer(`${P}buildings`)) {
        // the buildings layer has to sit below ours: rebuild our layers in order
        for (const l of map.getStyle().layers) if (l.id.startsWith(P)) map.removeLayer(l.id);
        addLayers();
      }
      map.getSource(`${P}cols`)?.setData(columnFeatures());
    },
    /** Stop arrival times (stop id → hour) of the plan shown, for the "served so far" fade. */
    setArrivals(routes) {
      st.arrive = routes ? new Map(routes.flatMap(r => (r.schedule || []).map(s => [s.stop, s.arrive_h]))) : null;
      st.lastServed = -1;
    },
    render(view) {
      st.view = view;
      st.hoverEdge = null;
      if (view.net && !st.netAdded && st.streetGraph) { st.netAdded = true; map.getSource(`${P}net`)?.setData(netFeatures()); }
      map.getSource(`${P}flow`)?.setData(flowFeatures());
      map.getSource(`${P}origins`)?.setData(originFeatures());
      map.getSource(`${P}edges`)?.setData(edgeFeatures());
      map.getSource(`${P}edge-hi`)?.setData(fc([]));
      map.getSource(`${P}routes`)?.setData(routeFeatures());
      map.getSource(`${P}cust`)?.setData(custFeatures());
      map.getSource(`${P}depots`)?.setData(depotFeatures());
      map.getSource(`${P}cols`)?.setData(columnFeatures());
      if (map.getLayer(`${P}routes`)) map.setPaintProperty(`${P}routes`, 'line-opacity', view.routes?.op ?? 0.55);
      applyNet();
      setMarkers(view.markers);
      tip.hide();
      st.lastServed = -1;
      drawClock(true);
    },
    /** Set the clock (hours) and move vehicles; returns the trips on the road. */
    setTime(t) { st.time = t; return drawClock(false); },
  };
}

/** A looping clock that only runs while `el` is on screen and the tab is visible. */
export function createClock({ el, range, loopS = 40, onTick }) {
  let t = range[0], raf = 0, last = 0, playing = true, visible = false, enabled = false, lastDraw = 0;
  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const frame = now => {
    const dt = Math.min(0.1, (now - last) / 1000); last = now;
    t += dt * (range[1] - range[0]) / loopS;
    if (t > range[1]) t = range[0];
    if (now - lastDraw > 45) { lastDraw = now; onTick(t); }
    raf = requestAnimationFrame(frame);
  };
  const sync = () => {
    cancelAnimationFrame(raf); raf = 0;
    if (enabled && playing && visible && !document.hidden && !still) { last = performance.now(); raf = requestAnimationFrame(frame); }
  };
  new IntersectionObserver(([e]) => { visible = e.isIntersecting; sync(); }, { threshold: 0.05 }).observe(el);
  document.addEventListener('visibilitychange', sync);
  return {
    still,
    get playing() { return playing; },
    setRange(r) { range = r; t = Math.min(r[1], Math.max(r[0], t)); },
    enable(on) { enabled = on; sync(); },
    play(on) { playing = on; sync(); },
    seek(v) { t = v; onTick(t); },
    get time() { return t; },
  };
}
