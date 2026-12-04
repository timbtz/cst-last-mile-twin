/**
 * Scene A: Switzerland on a real basemap. Road / rail / CST edges from web/data/geo/switzerland.json
 * as native MapLibre lines (they drape over the 3D terrain), animated vehicles as deck.gl TripsLayers,
 * what-if scenarios from POST /api/network.
 */
import { fetchJson, postJson, rgb, metres, fmt, esc, h, segmented, toggle } from './util.js';
import { createElevationSampler } from './basemap.js';

const SCENARIOS = [
  { value: 'base', label: 'Base' },
  { value: 'a1_works', label: 'A1 roadworks' },
  { value: 'a1_closed', label: 'A1 closed' },
  { value: 'road_pricing_20', label: 'Road pricing +20%' },
  { value: 'morning_peak', label: 'Morning peak' },
];

// animation: simulated minutes; one loop is LOOP minutes, SPEED sim-minutes per real second
const LOOP = 240, SPEED = 7;
const MOTION = {
  road: { kmh: 80, headway: 16, trail: 4.5, width: 4 },
  rail: { kmh: 100, headway: 40, trail: 9, width: 3.6 },
  cst: { kmh: 36, headway: 3, trail: 1.6, width: 3.4 },
};
const VIEW = { center: [8.22, 46.86], zoom: 7.55, pitch: 46, bearing: -8 };
const CORRIDOR = { center: [8.19, 47.37], zoom: 9.9, pitch: 58, bearing: 24 };
const LIFT = 45;       // metres above the DEM so trails do not sink into the coarse terrain mesh

export async function createSwissScene(ctx) {
  const { map, basemaps, tokens } = ctx;
  const geo = await fetchJson('data/geo/switzerland.json');
  const nodeById = new Map(geo.nodes.map(n => [n.id, n]));
  const cityById = new Map(geo.cities.map(c => [c.id, c]));

  const st = {
    active: false, scenario: 'base', cst: 'first_section', net: null, error: '',
    show: { road: true, rail: true, cst: true }, terrain: true,
    time: 0, trips: { road: [], rail: [], cst: [] }, tripsKey: 0, elevation: null,
  };

  // ───────────── data → GeoJSON ─────────────
  function closedEdges() {
    const out = new Set();
    for (const mod of st.net?.modifiers || []) {
      const m = /^between:([^|]+)\|(.+)$/.exec(mod.select || '');
      if (!m || !mod.closed) continue;
      for (const e of geo.edges) {
        if (e.mode === 'road' && ((e.from === m[1] && e.to === m[2]) || (e.from === m[2] && e.to === m[1]))) out.add(e.id);
      }
    }
    return out;
  }

  function edgeCollection() {
    const flows = st.net?.edge_flows || {};
    const closed = closedEdges();
    return {
      type: 'FeatureCollection',
      features: geo.edges.map(e => ({
        type: 'Feature',
        properties: { id: e.id, mode: e.mode, status: e.status, name: e.name, km: e.distance_km,
          from: nodeById.get(e.from)?.name || e.from, to: nodeById.get(e.to)?.name || e.to,
          flow: flows[e.id] || 0, closed: closed.has(e.id) ? 1 : 0 },
        geometry: { type: 'LineString', coordinates: e.coords },
      })),
    };
  }

  function nodeCollection() {
    const dest = new Map((st.net?.destinations || []).map(d => [d.node, d]));
    return {
      type: 'FeatureCollection',
      features: geo.nodes.map(n => ({
        type: 'Feature',
        properties: { id: n.id, kind: n.kind, name: n.name, stage: n.stage || '', role: n.role || '', note: n.note || '',
          pop: cityById.get(n.id)?.population || 0, winner: dest.get(n.id)?.winner || 'none' },
        geometry: { type: 'Point', coordinates: [n.lon, n.lat] },
      })),
    };
  }

  // ───────────── MapLibre layers ─────────────
  const LAYERS = ['sw-outline', 'sw-lakes', 'sw-road-casing', 'sw-road', 'sw-rail-casing', 'sw-rail', 'sw-cst-planned', 'sw-cst-glow', 'sw-cst',
    'sw-closed', 'sw-junctions', 'sw-cities', 'sw-hubs', 'sw-hub-labels', 'sw-city-labels'];

  function addLayers() {
    const t = tokens();
    const before = basemaps.labelLayerId();
    const font = basemaps.font();
    const src = (id, data) => { if (map.getSource(id)) map.getSource(id).setData(data); else map.addSource(id, { type: 'geojson', data }); };
    const add = (layer, top = false) => { if (!map.getLayer(layer.id)) map.addLayer(layer, top ? undefined : before); };

    if (basemaps.state.key === 'offline') {
      src('sw-outline', { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: geo.outline } });
      src('sw-lakes', { type: 'FeatureCollection', features: geo.lakes.map(l => ({ type: 'Feature', properties: { name: l.name }, geometry: { type: 'Polygon', coordinates: l.rings } })) });
      add({ id: 'sw-outline', type: 'fill', source: 'sw-outline', paint: { 'fill-color': t.land, 'fill-outline-color': t['land-line'] } });
      add({ id: 'sw-lakes', type: 'fill', source: 'sw-lakes', paint: { 'fill-color': t.lake, 'fill-outline-color': t['lake-line'] } });
    }
    src('sw-edges', edgeCollection());
    src('sw-nodes', nodeCollection());

    const wide = (base) => ['interpolate', ['linear'], ['zoom'], 6, base * 0.7, 9, base * 1.3, 13, base * 2.4];
    const flowWidth = ['interpolate', ['linear'], ['zoom'],
      6, ['+', 1.1, ['*', 0.12, ['min', ['get', 'flow'], 20]]],
      11, ['+', 2.2, ['*', 0.3, ['min', ['get', 'flow'], 20]]]];
    const casingWidth = ['interpolate', ['linear'], ['zoom'],
      6, ['+', 3.1, ['*', 0.12, ['min', ['get', 'flow'], 20]]],
      11, ['+', 4.6, ['*', 0.3, ['min', ['get', 'flow'], 20]]]];
    const halo = basemaps.state.key === 'aerial' || basemaps.state.key === 'dark' ? 'rgba(0,0,0,.55)' : 'rgba(255,255,255,.8)';

    add({ id: 'sw-road-casing', type: 'line', source: 'sw-edges', filter: ['==', ['get', 'mode'], 'road'],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': halo, 'line-width': casingWidth, 'line-opacity': 0.7 } });
    add({ id: 'sw-road', type: 'line', source: 'sw-edges', filter: ['==', ['get', 'mode'], 'road'],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': t.road, 'line-width': flowWidth, 'line-opacity': ['case', ['==', ['get', 'closed'], 1], 0.25, 0.9] } });
    add({ id: 'sw-closed', type: 'line', source: 'sw-edges', filter: ['==', ['get', 'closed'], 1],
      paint: { 'line-color': t.bad, 'line-width': wide(3.5), 'line-dasharray': [1, 1.4] } });
    add({ id: 'sw-rail-casing', type: 'line', source: 'sw-edges', filter: ['==', ['get', 'mode'], 'rail'],
      paint: { 'line-color': halo, 'line-width': wide(3.4), 'line-opacity': 0.7 } });
    add({ id: 'sw-rail', type: 'line', source: 'sw-edges', filter: ['==', ['get', 'mode'], 'rail'],
      paint: { 'line-color': t.rail, 'line-width': wide(1.7), 'line-dasharray': [4, 1.2] } });
    add({ id: 'sw-cst-planned', type: 'line', source: 'sw-edges',
      filter: ['all', ['==', ['get', 'mode'], 'cst'], ['==', ['get', 'status'], 'planned_network']],
      layout: { 'line-cap': 'butt' },
      paint: { 'line-color': t.cst, 'line-width': wide(st.cst === 'full' ? 3 : 2), 'line-opacity': st.cst === 'full' ? 0.95 : 0.7,
        'line-dasharray': st.cst === 'full' ? [1, 0] : [1.2, 1.6] } });
    add({ id: 'sw-cst-glow', type: 'line', source: 'sw-edges',
      filter: ['all', ['==', ['get', 'mode'], 'cst'], ['==', ['get', 'status'], 'planned_first_section']],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': t.cst, 'line-width': wide(11), 'line-opacity': 0.22, 'line-blur': 5 } });
    add({ id: 'sw-cst', type: 'line', source: 'sw-edges',
      filter: ['all', ['==', ['get', 'mode'], 'cst'], ['==', ['get', 'status'], 'planned_first_section']],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': t.cst, 'line-width': wide(4) } });

    add({ id: 'sw-junctions', type: 'circle', source: 'sw-nodes', filter: ['==', ['get', 'kind'], 'junction'],
      paint: { 'circle-radius': 3, 'circle-color': t.surface, 'circle-stroke-color': t.muted, 'circle-stroke-width': 1.5 } }, true);
    add({ id: 'sw-cities', type: 'circle', source: 'sw-nodes', filter: ['==', ['get', 'kind'], 'city'],
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['sqrt', ['get', 'pop']], 150, 6, 670, 13],
        'circle-color': ['match', ['get', 'winner'], 'road', t.road, 'rail', t.rail, 'cst', t.cst, t.faint],
        'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2, 'circle-opacity': 0.95,
      } }, true);
    add({ id: 'sw-hubs', type: 'circle', source: 'sw-nodes',
      filter: ['in', ['get', 'kind'], ['literal', ['consolidation_hub', 'distribution_hub']]],
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 7, ['case', ['==', ['get', 'role'], 'main'], 5, 2.5], 11, ['case', ['==', ['get', 'role'], 'main'], 10, 6.5]],
        'circle-color': ['case', ['==', ['get', 'kind'], 'distribution_hub'], t.lastmile, '#ffffff'],
        'circle-stroke-color': t.cst, 'circle-stroke-width': ['case', ['==', ['get', 'role'], 'main'], 3.5, 2.2],
        'circle-opacity': ['case', ['==', ['get', 'stage'], 'first_section'], 1, 0.6],
      } }, true);
    if (font) {
      const text = { 'text-color': basemaps.state.key === 'aerial' || basemaps.state.key === 'dark' ? '#ffffff' : '#0e1620',
        'text-halo-color': halo, 'text-halo-width': 1.6 };
      add({ id: 'sw-hub-labels', type: 'symbol', source: 'sw-nodes', minzoom: 9,
        filter: ['in', ['get', 'kind'], ['literal', ['consolidation_hub', 'distribution_hub']]],
        layout: { 'text-field': ['get', 'name'], 'text-font': font, 'text-size': 12, 'text-offset': [0, 1.1], 'text-anchor': 'top', 'text-optional': true },
        paint: text }, true);
      add({ id: 'sw-city-labels', type: 'symbol', source: 'sw-nodes', maxzoom: 9,
        filter: ['any', ['==', ['get', 'kind'], 'city'], ['==', ['get', 'role'], 'main']],
        layout: { 'text-field': ['get', 'name'], 'text-font': font, 'text-size': ['case', ['==', ['get', 'role'], 'main'], 13, 11.5],
          'text-offset': [0, 1.0], 'text-anchor': 'top', 'text-optional': true },
        paint: text }, true);
    }
    applyVisibility();
  }

  function removeLayers() {
    for (const id of LAYERS) if (map.getLayer(id)) map.removeLayer(id);
  }

  function applyVisibility() {
    const vis = (id, on) => { if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none'); };
    const a = st.active;
    for (const id of LAYERS) vis(id, a);
    for (const id of ['sw-road', 'sw-road-casing', 'sw-closed']) vis(id, a && st.show.road);
    for (const id of ['sw-rail', 'sw-rail-casing']) vis(id, a && st.show.rail);
    for (const id of ['sw-cst', 'sw-cst-glow', 'sw-cst-planned']) vis(id, a && st.show.cst);
  }

  function refreshData() { removeLayers(); addLayers(); }   // re-adds with the current dash style and data

  // ───────────── animated trips (deck.gl) ─────────────
  function buildTrips() {
    const flows = st.net?.edge_flows || {};
    const closed = closedEdges();
    const elev = st.terrain && basemaps.state.terrain ? st.elevation : null;
    const ex = basemaps.state.exaggeration;
    const lift = p => (elev ? [p[0], p[1], (elev(p[0], p[1]) + LIFT) * ex] : p);
    const out = { road: [], rail: [], cst: [] };

    // phase offsets along the CST first section so pallets flow continuously across hub boundaries
    const cstPhase = new Map([['hub_neuendorf', 0]]);
    const first = geo.edges.filter(e => e.mode === 'cst' && e.status === 'planned_first_section');
    for (let pass = 0; pass < first.length; pass++) {
      for (const e of first) if (cstPhase.has(e.from) && !cstPhase.has(e.to)) cstPhase.set(e.to, cstPhase.get(e.from) + e.distance_km / MOTION.cst.kmh * 60);
    }

    for (const e of geo.edges) {
      if (e.coords.length < 2) continue;
      const m = MOTION[e.mode];
      let headway = m.headway, dirs = [1, -1], phase = 0;
      if (e.mode === 'road') {
        if (closed.has(e.id)) continue;
        const f = flows[e.id] || 0;
        headway = m.headway / (0.45 + f / 5);
        if (e.distance_km < 2) continue;
      } else if (e.mode === 'cst') {
        if (e.status === 'planned_network' && st.cst !== 'full') continue;
        dirs = [1];
        phase = cstPhase.get(e.from) || 0;
        if (e.status === 'planned_network') headway *= 2;
      }
      headway = LOOP / Math.max(1, Math.round(LOOP / headway));     // periodic → seamless loop
      const fwd = e.coords.map(lift);
      const cum = [0];
      for (let i = 1; i < e.coords.length; i++) cum.push(cum[i - 1] + metres(e.coords[i - 1], e.coords[i]));
      const total = cum[cum.length - 1] || 1;
      const dur = e.distance_km / m.kmh * 60;
      for (const dir of dirs) {
        const path = dir === 1 ? fwd : [...fwd].reverse();
        const rel = dir === 1 ? cum.map(c => c / total * dur) : cum.map(c => (total - c) / total * dur).reverse();
        const off = ((phase + (dir === 1 ? 0 : headway / 2)) % headway);
        for (let dep = off - Math.ceil((dur + m.trail) / headway) * headway; dep < LOOP; dep += headway) {
          out[e.mode].push({ path, ts: rel.map(r => dep + r) });
        }
      }
    }
    st.trips = out;
    st.tripsKey++;
  }

  function frame(dt) {
    st.time = (st.time + dt * SPEED) % LOOP;
    const t = tokens();
    const layers = [];
    const darkMap = ['aerial', 'dark'].includes(basemaps.state.key);
    for (const mode of ['road', 'rail', 'cst']) {
      if (!st.show[mode] || !st.trips[mode].length) continue;
      const m = MOTION[mode];
      layers.push(new deck.TripsLayer({
        id: `sw-trips-${mode}`,
        data: st.trips[mode],
        getPath: d => d.path,
        getTimestamps: d => d.ts,
        getColor: mode === 'cst' ? [255, 255, 255] : rgb(t[mode]).map(c => (darkMap ? Math.min(255, c + 110) : Math.round(c * 0.42))),
        currentTime: st.time,
        trailLength: m.trail,
        fadeTrail: true,
        widthMinPixels: m.width,
        capRounded: true,
        jointRounded: true,
        opacity: 0.95,
        updateTriggers: { getPath: st.tripsKey, getTimestamps: st.tripsKey, getColor: [ctx.themeKey(), darkMap] },
      }));
    }
    return layers;
  }

  // ───────────── scenarios ─────────────
  let seq = 0;
  async function loadNetwork() {
    const my = ++seq;
    ui.status.textContent = 'calculating…';
    ui.status.className = 'status';
    try {
      const net = await postJson('/api/network', { scenario: st.scenario, cst_status: st.cst });
      if (my !== seq) return;
      st.net = net; st.error = '';
      ui.status.textContent = 'live model';
      ui.status.className = 'status status--ok';
    } catch (err) {
      if (my !== seq) return;
      st.error = String(err.message || err);
      ui.status.textContent = 'model API unreachable';
      ui.status.className = 'status status--bad';
      console.warn('[earth] /api/network failed', err);
    }
    refreshData();
    buildTrips();
    renderSummary();
  }

  function renderSummary() {
    const net = st.net;
    if (!net) { ui.summary.innerHTML = `<p class="small muted">${st.error ? 'The network model could not be reached, so cities are not coloured. The map and animation still work.' : '…'}</p>`; return; }
    const counts = { road: 0, rail: 0, cst: 0 };
    for (const d of net.destinations) counts[d.winner] = (counts[d.winner] || 0) + 1;
    const zh = net.destinations.find(d => d.node === 'zurich');
    const be = zh?.breakeven || {};
    const mods = (net.modifiers || []).map(m => Object.entries(m).filter(([k]) => k !== 'select').map(([k, v]) => `${k.replace(/_/g, ' ')}: ${v}`).join(', ')).filter(Boolean);
    ui.summary.innerHTML = `
      <div class="earth-kpis">
        <div><dt>Cheapest by road</dt><dd class="num" style="color:var(--road)">${counts.road || 0}</dd></div>
        <div><dt>by rail</dt><dd class="num" style="color:var(--rail)">${counts.rail || 0}</dd></div>
        <div><dt>via CST</dt><dd class="num" style="color:var(--cst)">${counts.cst || 0}</dd></div>
      </div>
      <p class="small">Härkingen → Zürich: <b>${esc(zh?.winner || '–')}</b> wins.
        CST may charge at most <b class="num">CHF ${fmt(be.mainhaul_max_chf_per_eup, 2)}</b> per pallet for the main haul${be.cst_km ? ` (${fmt(be.cst_km, 1)} km)` : ''}.
        ${Number.isFinite(be.road_delay_min_to_switch) ? `Road would need <b class="num">${fmt(be.road_delay_min_to_switch, 0)} min</b> extra delay to lose.` : ''}</p>
      ${mods.length ? `<p class="small muted">Scenario: ${esc(mods.join(' · '))}</p>` : ''}
      <p class="small muted">Hover a city for its break-even values. Origin: ${esc(nodeById.get(net.origin)?.name || net.origin)}.</p>`;
  }

  function cityTooltip(id) {
    const n = nodeById.get(id), d = st.net?.destinations.find(x => x.node === id);
    if (!d) return `<b>${esc(n?.name)}</b><br><span class="muted">${esc(n?.note || '')}</span>`;
    const row = (label, o) => o ? `<tr><td>${label}</td><td class="num">CHF ${fmt(o.chf_per_eup, 2)}</td><td class="num">${fmt(o.hours, 1)} h</td><td class="num">${fmt(o.co2_kg_per_eup, 1)} kg</td></tr>`
      : `<tr><td>${label}</td><td colspan="3" class="muted">not connected</td></tr>`;
    const be = d.breakeven || {};
    const beRows = [
      ['Main-haul price CST may charge', be.mainhaul_max_chf_per_eup, v => `CHF ${fmt(v, 2)} / pallet`],
      ['CST distance', be.cst_km, v => `${fmt(v, 1)} km`],
      ['Road delay until road loses', be.road_delay_min_to_switch, v => `${fmt(v, 0)} min`],
      ['Road cost factor until road loses', be.road_cost_factor_to_switch, v => `× ${fmt(v, 2)}`],
    ].filter(r => Number.isFinite(r[1])).map(r => `<tr><td>${r[0]}</td><td class="num">${r[2](r[1])}</td></tr>`).join('');
    return `<b>${esc(d.name)}</b> · cheapest: <span style="color:var(--${esc(d.winner)})">${esc(d.winner)}</span>
      <table class="earth-tip"><tr><th></th><th>per pallet</th><th>time</th><th>CO₂e</th></tr>
      ${row('Road', d.road)}${row(`Multimodal${d.multimodal?.modes ? ` (${esc(d.multimodal.modes.join('+'))})` : ''}`, d.multimodal)}${row('Via CST', d.via_cst)}</table>
      ${beRows ? `<table class="earth-tip earth-tip--be"><tr><th colspan="2">Break-even</th></tr>${beRows}</table>` : '<span class="muted">no break-even: road is the only option</span>'}
      ${d.saving_chf_per_eup ? `<span class="muted">saving vs road: CHF ${fmt(d.saving_chf_per_eup, 2)} / pallet</span>` : ''}`;
  }

  // hover handlers are registered once; they survive style reloads because they look layers up by id
  const hover = (layer, html) => {
    map.on('mousemove', layer, e => {
      if (!st.active || !e.features?.length) return;
      map.getCanvas().style.cursor = 'pointer';
      ctx.tooltip.show(html(e.features[0].properties), e.point.x, e.point.y);
    });
    map.on('mouseleave', layer, () => { map.getCanvas().style.cursor = ''; ctx.tooltip.hide(); });
  };
  hover('sw-cities', p => cityTooltip(p.id));
  hover('sw-hubs', p => `<b>${esc(p.name)}</b><br><span class="muted">${esc(p.note)}</span>`);
  hover('sw-junctions', p => `<b>${esc(p.name)}</b><br><span class="muted">${esc(p.note)}</span>`);
  for (const id of ['sw-road', 'sw-rail', 'sw-cst', 'sw-cst-planned']) {
    hover(id, p => `<b>${esc(p.name)}</b> · ${esc(p.mode)}${p.status !== 'existing' ? ` (${esc(String(p.status).replace(/_/g, ' '))})` : ''}<br>
      ${esc(p.from)} → ${esc(p.to)} · <span class="num">${fmt(Number(p.km), 1)} km</span>
      ${Number(p.flow) ? `<br>on the cheapest path to <span class="num">${p.flow}</span> destination${Number(p.flow) > 1 ? 's' : ''}` : ''}
      ${Number(p.closed) ? '<br><span style="color:var(--bad)">closed in this scenario</span>' : ''}`);
  }

  // ───────────── UI ─────────────
  const ui = {
    root: h('div.earth-scene'),
    status: h('span.status', { text: '…' }),
    summary: h('div.earth-summary'),
  };
  const scen = segmented(SCENARIOS, st.scenario, v => { st.scenario = v; loadNetwork(); }, 'What-if scenario');
  const cstSeg = segmented([{ value: 'first_section', label: 'First section' }, { value: 'full', label: 'Full network' }], st.cst,
    v => { st.cst = v; loadNetwork(); }, 'CST build-out');
  const layerToggles = h('div.controls', { 'aria-label': 'Layers' },
    ...['road', 'rail', 'cst'].map(mode => toggle({ road: 'Road', rail: 'Rail', cst: 'CST' }[mode], true, on => { st.show[mode] = on; applyVisibility(); }).el));
  const terrainToggle = toggle('3D terrain', st.terrain, async on => {
    st.terrain = on;
    await enableTerrain(on);
    map.easeTo({ pitch: on ? VIEW.pitch : 0, duration: 900 });
  }, 'Tilt the map and drape it over a terrain model');
  ui.root.append(
    h('div.earth-row', {}, h('h2', { text: 'Switzerland as a freight graph' }), ui.status),
    h('p.small.muted', { text: 'Real motorways and rail lines, the CST first section Härkingen → Zürich and the planned network (schematic corridor).' }),
    h('p.earth-label', { text: 'Scenario' }), scen.el,
    h('p.earth-label', { text: 'CST build-out' }), cstSeg.el,
    h('p.earth-label', { text: 'Layers' }), layerToggles,
    h('div.controls', {}, terrainToggle.el,
      h('button.btn.btn--ghost.btn--sm', { type: 'button', text: 'Whole country', onclick: () => map.flyTo({ ...VIEW, pitch: st.terrain ? VIEW.pitch : 0, duration: 1800 }) }),
      h('button.btn.btn--ghost.btn--sm', { type: 'button', text: 'CST corridor', onclick: () => map.flyTo({ ...CORRIDOR, pitch: st.terrain ? CORRIDOR.pitch : 30, duration: 2200 }) })),
    ui.summary,
  );

  const legend = `
    <span><i style="background:var(--road)"></i>motorway + trucks</span>
    <span><i style="background:var(--rail)"></i>rail + trains</span>
    <span><i style="background:var(--cst);height:5px"></i>CST first section</span>
    <span><i style="background:repeating-linear-gradient(90deg,var(--cst) 0 5px,transparent 5px 9px)"></i>CST planned network</span>
    <span><i class="earth-dot" style="background:var(--road)"></i><i class="earth-dot" style="background:var(--rail)"></i><i class="earth-dot" style="background:var(--cst)"></i>city: cheapest mode</span>
    <span><i class="earth-dot earth-dot--hub"></i>CST hub</span>
    <span class="tag tag--illustrative">animation illustrative</span>`;

  async function enableTerrain(on) {
    const ok = await basemaps.setTerrain(on);
    if (on && ok && !st.elevation && basemaps.state.terrainSrc) {
      try { st.elevation = await createElevationSampler(basemaps.state.terrainSrc, geo.meta.bbox, 8); } catch (err) { console.warn('[earth] elevation sampler failed', err); }
    }
    if (on && !ok) { st.terrain = false; terrainToggle.set(false); }
    buildTrips();
  }

  basemaps.onStyle(() => { addLayers(); });

  return {
    id: 'switzerland', panel: ui.root, legend,
    attribution: ['Roads: OSRM on © OpenStreetMap', 'Rail: © BAV', 'CST corridor: BAV sectoral plan SUG 2025 (schematic)'],
    async enter() {
      st.active = true;
      basemaps.setBuildings(false);
      addLayers();
      map.flyTo({ ...VIEW, pitch: st.terrain ? VIEW.pitch : 0, duration: 1600 });
      await enableTerrain(st.terrain);
      if (!st.net && !st.error) await loadNetwork(); else buildTrips();
    },
    leave() { st.active = false; applyVisibility(); ctx.tooltip.hide(); },
    restyle() { removeLayers(); addLayers(); },
    frame,
  };
}
