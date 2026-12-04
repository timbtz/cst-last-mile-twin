/** 03 · Baseline: scrollytelling of the direct truck on the Härkingen → Zürich corridor, with live formulas. */
import { $, $$, svg, html, clear, reducedMotion } from '../lib/dom.js';
import { projection, shortestPath, pathCoords, polyline, along } from '../lib/geo.js';
import { getGeo, mainHub, cityHubs } from './hero.js';
import { mulberry32 } from '../lib/rng.js';
import { formulaPanel } from '../lib/formula.js';
import { state, subscribe, traced } from '../lib/state.js';
import { clock, chf, fmt, duration } from '../lib/format.js';

const W = 640, H = 380;
const BBOX = [7.62, 47.17, 8.82, 47.56];

export async function initBaseline(root) {
  const { geo } = await getGeo();
  const P = projection(BBOX, W, H, 8);
  const mapHost = $('.stage__map', root), fHost = $('.stage__formula', root);
  const s = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'corridor', role: 'img', 'aria-label': 'Corridor map from Härkingen to Zürich' }, mapHost);
  const defs = svg('defs', {}, s);
  svg('rect', { x: 0, y: 0, width: W, height: H }, svg('clipPath', { id: 'corr-clip' }, defs));
  const g = svg('g', { 'clip-path': 'url(#corr-clip)' }, s);
  const d = pts => pts.map((p, i) => `${i ? 'L' : 'M'}${P(p)[0].toFixed(1)} ${P(p)[1].toFixed(1)}`).join(' ');

  svg('path', { d: geo.outline.map(r => d(r) + 'Z').join(' '), class: 'land', 'fill-rule': 'evenodd' }, g);
  svg('path', { d: geo.lakes.map(r => d(r) + 'Z').join(' '), class: 'lake', 'fill-rule': 'evenodd' }, g);
  for (const e of geo.edges.filter(e => e.mode === 'road')) svg('path', { d: d(e.coords), class: 'road-bg' }, g);

  const hub = mainHub(geo);
  const zurich = geo.cities.find(c => c.id === 'zurich' || c.label === 'Zürich') || { id: 'zurich', lon: 8.5417, lat: 47.3769 };
  const target = cityHubs(geo)[0]?.id ?? zurich.id;
  const path = shortestPath(geo, hub.id, zurich.id, ['road']) || shortestPath(geo, hub.id, target, ['road']);
  const routeCoords = path ? pathCoords(path) : [[hub.lon, hub.lat], [zurich.lon, zurich.lat]];
  const roadEl = svg('path', { d: d(routeCoords), class: 'road' }, g);
  for (const e of geo.edges.filter(e => e.mode === 'cst' && !e.planned)) svg('path', { d: d(e.coords), class: 'cst' }, g);
  for (const c of geo.cities) {
    const [x, y] = P([c.lon, c.lat]);
    if (x < 0 || x > W || y < 0 || y > H) continue;
    svg('circle', { cx: x, cy: y, r: 3.5, class: 'city-dot' }, g);
    svg('text', { x: x + 6, y: y - 5, text: c.label }, g);
  }
  const [hx, hy] = P([hub.lon, hub.lat]);
  svg('rect', { x: hx - 6, y: hy - 6, width: 12, height: 12, class: 'hub' }, g);
  svg('text', { x: hx + 9, y: hy + 16, text: 'Härkingen hub' }, g);

  const stopsG = svg('g', {}, g);
  const truck = svg('g', { class: 'truck', opacity: 0 }, g);
  svg('rect', { x: -9, y: -4.5, width: 12, height: 9, rx: 1.5 }, truck);
  svg('rect', { x: 4, y: -3.5, width: 5, height: 7, rx: 1 }, truck);

  mapHost.style.position = 'relative';
  const badge = html('div', { class: 'stage__badge num' }, mapHost);
  const setBadge = t => { badge.textContent = t; };

  // zoom into Zürich for the city steps (viewBox animation; strokes do not scale)
  const [zx, zy] = P([zurich.lon, zurich.lat]);
  const FULL = [0, 0, W, H], ZOOM = [zx - 52, zy - 31, 104, 62];
  let vb = [...FULL], zoomAnim = 0;
  function zoomTo(target) {
    cancelAnimationFrame(zoomAnim);
    const from = [...vb], t0 = performance.now(), ms = reducedMotion() ? 0 : 700;
    s.classList.toggle('is-zoomed', target === ZOOM);
    const tick = now => {
      const k = ms ? Math.min(1, (now - t0) / ms) : 1, e = 1 - (1 - k) ** 3;
      vb = from.map((v, i) => v + (target[i] - v) * e);
      s.setAttribute('viewBox', vb.map(v => v.toFixed(2)).join(' '));
      if (k < 1) zoomAnim = requestAnimationFrame(tick);
    };
    zoomAnim = requestAnimationFrame(tick);
  }
  html('p', { class: 'small muted', text: 'Stop positions are illustrative; their number, the times and the costs come from the live model.' }, mapHost);

  const pl = polyline(routeCoords.map(P));
  let anim = 0;
  function driveTruck(from, to, ms = 2200) {
    cancelAnimationFrame(anim);
    truck.setAttribute('opacity', 1);
    const place = f => { const p = along(pl, f * pl.length); truck.setAttribute('transform', `translate(${p.x.toFixed(1)},${p.y.toFixed(1)}) rotate(${(p.angle * 180 / Math.PI).toFixed(1)}) scale(${zoomed ? 0.2 : 1})`); };
    if (reducedMotion() || ms <= 1) { place(to); return; }
    const t0 = performance.now();
    const tick = now => {
      const k = Math.min(1, (now - t0) / ms), e = k < .5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
      place(from + (to - from) * e);
      if (k < 1) anim = requestAnimationFrame(tick);
    };
    anim = requestAnimationFrame(tick);
  }

  function drawStops(show) {
    clear(stopsG);
    const r = state.result; if (!r) return;
    const n = Math.min(40, Math.round(r.params['demand.stops_per_day']));
    const radiusKm = Math.sqrt(r.params['geo.service_area_km2'] / Math.PI);
    const rng = mulberry32(11);
    const ok = r.results.road_on_time;
    for (let i = 0; i < n; i++) {
      const a = rng() * Math.PI * 2, rr = radiusKm * Math.sqrt(rng());
      const lon = zurich.lon + (rr * Math.cos(a)) / (111.32 * Math.cos(zurich.lat * Math.PI / 180)), lat = zurich.lat + (rr * Math.sin(a)) / 111.32;
      const [x, y] = P([lon, lat]);
      svg('circle', { cx: x, cy: y, r: 0.75, class: `stop ${show ? 'is-on' : ''} ${ok ? '' : 'is-late'}` }, stopsG);
    }
  }

  const steps = {
    load() {
      const S = state.result?.schedule;
      setBadge(`${clock(S?.goods_ready_h ?? 2)} · goods ready at Härkingen`);
      formulaPanel(fHost, 'handling.cost_per_step', { scope: 'full', title: 'Handling at the consolidation hub (per pallet)' });
    },
    ban() {
      const S = state.result?.schedule;
      setBadge(S?.truck_banned ? `night ban · leave ${clock(S.truck_depart_h)}` : `exempt · leave ${clock(S?.truck_depart_h)}`);
      formulaPanel(fHost, 'road.window_min', { title: 'The delivery window',
        extra: S?.truck_banned
          ? `The night ban applies: the truck may only leave at <b>${clock(S.truck_depart_h)}</b>.`
          : `Fresh food is exempt from the night ban (VRV Art. 91a lit. g), so the truck leaves at <b>${clock(S?.truck_depart_h)}</b>. Pharma is not exempt: try the “Night ban” scenario in the cost model.` });
    },
    linehaul() {
      const t = traced('road.linehaul_min');
      const dep = state.result?.schedule?.truck_depart_h ?? 5;
      setBadge(`${clock(dep)} → ${clock(dep + (t?.value ?? 0) / 60)} · A1`);
      roadEl.classList.add('is-hot');
      driveTruck(0, 1);
      formulaPanel(fHost, 'road.linehaul_min', { title: 'Line-haul time' });
    },
    stops() {
      const road = state.result?.routes.road;
      setBadge(`last stop ${clock(road?.last_delivery_h)} · ${road?.vehicles} truck${road?.vehicles === 1 ? '' : 's'}`);
      driveTruck(1, 1, 1);
      drawStops(true);
      formulaPanel(fHost, 'route.stops_per_tour', { scope: 'road', title: 'Stops one truck can serve',
        extra: road ? `→ <b>${road.tours}</b> tour(s) with <b>${road.vehicles}</b> truck(s) for ${fmt(state.result.params['demand.stops_per_day'])} stops; last delivery ${clock(road.last_delivery_h)}${road.feasible ? '' : ' — <span style="color:var(--bad)">the deadline cannot be met</span>'}.` : null });
    },
    cost() {
      const road = state.result?.routes.road;
      setBadge(`${fmt(road?.distance_km, 0)} km · ${duration((road?.duration_h || 0) * 60)}`);
      drawStops(true);
      formulaPanel(fHost, 'route.cost_chf', { scope: 'road', title: 'Tour cost, all trucks' });
    },
    surcharge() {
      const sc = traced('road.surcharge_chf');
      setBadge(`+ ${chf(sc?.value, 0)} surcharges`);
      drawStops(true);
      formulaPanel(fHost, 'road.surcharge_chf', { title: 'Surcharges', extra: `Night-work bonus (23:00–06:00): <b>${chf(state.result?.routes.road.night_chf)}</b>` });
    },
    total() {
      const r = state.result?.results;
      setBadge(`${chf(r?.road_cost_per_eup)} per pallet`);
      drawStops(true);
      formulaPanel(fHost, 'road.cost_per_eup', { title: 'Direct truck: cost per pallet' });
      const box = html('div', { class: 'formula-vals' }, fHost);
      for (const b of state.result?.breakdown.road || []) html('div', { html: `${b.label} = <b>${chf(b.chf_per_eup)}</b>` }, box);
    },
  };

  let current = 'load', zoomed = false;
  const CITY_STEPS = new Set(['stops', 'cost', 'surcharge', 'total']);
  function activate(name, animate = true) {
    const z = CITY_STEPS.has(name);
    if (z !== zoomed || !animate) { zoomed = z; zoomTo(z ? ZOOM : FULL); }
    current = name;
    $$('.step', root).forEach(el => el.classList.toggle('is-active', el.dataset.step === name));
    roadEl.classList.remove('is-hot'); truck.setAttribute('opacity', 0); cancelAnimationFrame(anim); drawStops(false);
    if (!animate && name === 'linehaul') { roadEl.classList.add('is-hot'); steps[name](); driveTruck(1, 1, 1); }
    else steps[name]?.();
    window.renderTex?.(fHost);
  }

  const io = new IntersectionObserver(entries => {
    for (const e of entries) if (e.isIntersecting) activate(e.target.dataset.step);
  }, { rootMargin: '-45% 0px -45% 0px' });
  $$('.step', root).forEach(el => io.observe(el));
  subscribe(() => activate(current, false));
}
