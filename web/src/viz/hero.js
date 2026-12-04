/**
 * Hero: Switzerland as a transport graph. A simulated night (20:00 → 10:00)
 * plays on loop: trucks wait at the Härkingen consolidation hub until they may
 * leave (goods ready, or 05:00 when the night ban applies), freight trains run
 * on the rail graph, the freight funicular streams pallets to Zürich all night,
 * and last-mile vans fan out from the Zürich hubs from the last-mile start.
 * What-if: POST /api/network colours each destination by its winning mode and
 * highlights the edges the flows use. Live headline numbers from /api/evaluate.
 */
import { $, html, inView, reducedMotion, tooltip } from '../lib/dom.js';
import { loadGeo, normalize, shortestPath, polyline, km, resolveId } from '../lib/geo.js';
import { FALLBACK } from '../data/network-fallback.js';
import { MapCanvas } from './network.js';
import { tokens, alpha } from '../lib/theme.js';
import { mulberry32 } from '../lib/rng.js';
import { post } from '../lib/api.js';
import { chf, clock, fmt } from '../lib/format.js';
import { state, subscribe, update, effective } from '../lib/state.js';

const SIM_START = 20, SIM_END = 34, SEC_PER_H = 3.2;          // 14 sim-hours in ~45 s
const TRUCK_KMH = 72, TRAIN_KMH = 95, CST_KMH = 36, VAN_KMH = 24;

export function mainHub(geo) {
  const hubs = geo.nodes.filter(n => n.kind === 'consolidation_hub');
  return hubs.find(n => n.id === 'hub_haerkingen') || hubs.find(n => n.role === 'main') || hubs[0]
    || { id: 'hub_haerkingen', lon: 7.8174, lat: 47.3083, label: 'Härkingen' };
}
export function cityHubs(geo) {
  const hubs = geo.nodes.filter(n => n.kind === 'distribution_hub');
  const first = hubs.filter(n => n.stage === 'first_section');
  return first.length ? first : hubs;
}

let geoPromise = null;
export function getGeo() {
  geoPromise ||= (async () => {
    const file = await loadGeo('switzerland');
    const fb = normalize(FALLBACK, 'fallback');
    if (!file || !file.outline.length) return { geo: fb, source: 'fallback' };
    const hub = mainHub(file);
    const ok = file.edges.some(e => e.mode === 'road' && (e.from === hub.id || e.to === hub.id));
    if (ok) return { geo: file, source: 'file' };
    return { geo: { ...fb, outline: file.outline, lakes: file.lakes.length ? file.lakes : fb.lakes }, source: 'mixed' };
  })();
  return geoPromise;
}

export async function initHero(root) {
  const stage = $('.hero__stage', root);
  const canvas = $('canvas', stage);
  const { geo, source } = await getGeo();
  $('[data-geo-source]', root)?.replaceWith(html('span', {
    class: `tag tag--${source === 'file' ? 'research' : 'illustrative'}`,
    title: source === 'file' ? 'Geometry from web/data/geo/switzerland.json' : 'Geodata file missing: schematic outline and network',
    text: source === 'file' ? 'geodata: OSM / swisstopo' : source === 'mixed' ? 'outline: file · network: schematic' : 'schematic map',
  }));

  const map = new MapCanvas(canvas, geo, { pad: 14 });
  const hub = mainHub(geo), hubId = hub.id;
  const distIds = cityHubs(geo).map(n => n.id);
  const rng = mulberry32(7);
  let simSeconds = 0, simH = SIM_START, running = false, raf = 0, last = 0;

  // ---------- routes
  const cities = geo.cities.length ? geo.cities : geo.nodes.filter(n => n.kind === 'city');
  const truckDests = cities.filter(c => (c.pop || 0) >= 35 && c.id !== hubId)
    .map(c => ({ c, path: shortestPath(geo, hubId, c.id, ['road']) })).filter(r => r.path?.length);
  const weightSum = truckDests.reduce((s, r) => s + Math.sqrt(r.c.pop || 30), 0);
  const R = (...alts) => resolveId(geo, ...alts);
  const railPairs = [[R('geneve', 'geneva'), 'zurich'], ['basel', 'lugano'], ['zurich', R('st_gallen', 'stgallen')], ['basel', 'zurich'], ['bern', 'thun'],
    ['lausanne', 'sion'], ['zurich', 'chur'], [hubId, 'basel'], ['biel', 'zurich'], [R('luzern', 'lucerne'), 'bellinzona']];
  const railRoutes = railPairs.map(([a, b]) => shortestPath(geo, a, b, ['rail'])).filter(p => p?.length);
  const cstEdges = geo.edges.filter(e => e.mode === 'cst' && !e.planned);
  const a1Edges = new Set(geo.edges.filter(e => e.mode === 'road' && /^A1\b/.test(e.label || e.name || '')
    && e.coords.every(([lon]) => lon > 7.7 && lon < 8.6)).map(e => e.id));

  function compose(path) {
    const pts = [], spans = [];
    for (const { edge, reversed } of path) {
      const pl = map.edgePaths.get(edge.id);
      const p = reversed ? [...pl.points].reverse() : pl.points;
      const start = pts.length ? polyline(pts).length : 0;
      pts.push(...(pts.length ? p.slice(1) : p));
      spans.push({ edge, start, end: polyline(pts).length });
    }
    return { pl: polyline(pts), spans };
  }
  let truckPaths = [], railPaths = [];
  let trucks = [], trains = [], vans = [], parked = 0;
  let lastSpawnT = SIM_START, lastTrainT = SIM_START, lastVanT = SIM_START, prevH = SIM_START;
  const rebuild = () => {
    truckPaths = truckDests.map(r => ({ dest: r.c, ...compose(r.path) }));
    railPaths = railRoutes.map(compose);
    trucks = []; trains = []; vans = [];
  };
  rebuild();

  // ---------- model-driven timing
  const scenario = () => state.request.scenario || 'base';
  const sched = () => state.result?.schedule || {};
  const departH = () => { const d = sched().truck_depart_h ?? 5; return d < 12 ? d + 24 : d; };   // sim hours run 20 → 34
  const mayLeave = h => h >= departH() || h < 21;
  const peak = h => { const hh = h % 24; return hh >= 6.5 && hh <= 9.5 ? (scenario() === 'morning_peak' ? 2.2 : 1.4) : hh >= 23 || hh < 5 ? 0.15 : 0.7; };
  const congestionOf = (edge, h) => {
    let c = edge.congestion * peak(h);
    if (scenario() === 'a1_works' && a1Edges.has(edge.id)) c = Math.max(c, 0.92);
    return Math.min(0.95, c);
  };
  const pxPerSec = kmh => kmh / map.proj.kmPerPx / SEC_PER_H;
  function pickDest() {
    let r = rng() * weightSum;
    for (const t of truckPaths) { r -= Math.sqrt(t.dest.pop || 30); if (r <= 0) return t; }
    return truckPaths[0];
  }

  function step(dt, h) {
    if (truckPaths.length) {
      if (!mayLeave(h)) {
        if (h - lastSpawnT > 0.22) { parked = Math.min(parked + 1, 40); lastSpawnT = h; }
      } else if (parked > 0 && h - lastSpawnT > 0.035) { trucks.push({ route: pickDest(), d: 0 }); parked--; lastSpawnT = h; }
      else if (parked === 0 && h - lastSpawnT > 0.2) { trucks.push({ route: pickDest(), d: 0 }); lastSpawnT = h; }
    }
    for (const t of trucks) {
      const span = t.route.spans.find(s => t.d >= s.start && t.d <= s.end) || t.route.spans.at(-1);
      t.slow = congestionOf(span.edge, h);
      t.d += pxPerSec(TRUCK_KMH * (1 - 0.8 * t.slow)) * dt;
    }
    trucks = trucks.filter(t => t.d < t.route.pl.length);

    if (railPaths.length && h - lastTrainT > 0.45) {
      trains.push({ r: railPaths[Math.floor(rng() * railPaths.length)], d: 0, dir: rng() < 0.5 ? 1 : -1 });
      lastTrainT = h;
    }
    for (const tr of trains) tr.d += pxPerSec(TRAIN_KMH) * dt;
    trains = trains.filter(tr => tr.d < tr.r.pl.length + 30);

    const lmStart = sched().lastmile_start_h ?? effective('route.lastmile_start_h') ?? 4;
    const hh = h % 24;
    if (hh >= lmStart && hh < 10 && h - lastVanT > 0.05 && vans.length < 44 && distIds.length) {
      const [hx, hy] = map.nodeXY.get(distIds[Math.floor(rng() * distIds.length)]) || [0, 0];
      const R = 5 / map.proj.kmPerPx, a = rng() * Math.PI * 2, r = R * (0.25 + 0.75 * Math.sqrt(rng()));
      vans.push({ x0: hx, y0: hy, x1: hx + Math.cos(a) * r, y1: hy + Math.sin(a) * r, t: 0, dur: (2 * r * map.proj.kmPerPx / VAN_KMH) * SEC_PER_H + 0.6 });
      lastVanT = h;
    }
    for (const v of vans) v.t += dt;
    vans = vans.filter(v => v.t < v.dur);
  }

  function draw(h) {
    const T = tokens();
    const c = map.frame();
    const modes = map.opts.modes;
    if (scenario() === 'a1_works') {
      for (const id of a1Edges) {
        const pl = map.edgePaths.get(id); if (!pl) continue;
        const a = pl.points[0], b = pl.points.at(-1), mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        c.save(); c.translate(mid[0], mid[1] - 10);
        c.beginPath(); c.moveTo(0, -7); c.lineTo(7, 5); c.lineTo(-7, 5); c.closePath();
        c.fillStyle = T.warn; c.fill(); c.fillStyle = T.bg; c.font = '700 9px "Inter Tight", sans-serif'; c.textAlign = 'center'; c.fillText('!', 0, 3.5);
        c.restore();
      }
    }
    if (modes.cst) for (const e of cstEdges) {
      const pl = map.edgePaths.get(e.id);
      const spacing = 7, phase = (simSeconds * pxPerSec(CST_KMH)) % spacing;
      for (let d = phase; d < pl.length; d += spacing) {
        const p = alongPt(pl, d); if (!p) continue;
        const nx = -Math.sin(p.angle), ny = Math.cos(p.angle);
        map.drawPallet(c, p.x + nx * 2.4, p.y + ny * 2.4, T.cst, 1.6);
        const q = alongPt(pl, pl.length - d);
        if (q) map.drawPallet(c, q.x - nx * 2.4, q.y - ny * 2.4, alpha(T.cst, .45), 1.2);
      }
    }
    if (modes.rail) for (const tr of trains) map.drawTrain(c, tr.r.pl, tr.dir > 0 ? tr.d : tr.r.pl.length - tr.d + 26, 5, T.rail);
    if (modes.road) {
      for (const t of trucks) { const p = alongPt(t.route.pl, t.d); if (p) map.drawTruck(c, p.x, p.y, p.angle, t.slow > 0.6 ? T.bad : T.road, 1.05); }
      const [hx, hy] = map.nodeXY.get(hubId) || [0, 0];
      for (let i = 0; i < parked; i++) map.drawTruck(c, hx - 14 - (i % 10) * 8.5, hy - 14 - Math.floor(i / 10) * 6.5, 0, alpha(T.road, .85), .9);
    }
    for (const v of vans) {
      const f = v.t / v.dur, k = f < 0.5 ? f * 2 : (1 - f) * 2;
      c.beginPath(); c.arc(v.x0 + (v.x1 - v.x0) * k, v.y0 + (v.y1 - v.y0) * k, 2.1, 0, Math.PI * 2); c.fillStyle = T.lastmile; c.fill();
    }
  }

  // ---------- HUD
  const hud = $('.hero__hud', root);
  const elClock = html('div', { class: 'hud__clock num', text: '20:00' }, hud);
  const elTruck = html('span', { class: 'status' }, hud);
  html('span', { class: 'status status--ok', text: 'CST running' }, hud);
  const elLm = html('span', { class: 'status' }, hud);
  function hudUpdate(h) {
    const hh = h % 24, S = sched();
    elClock.textContent = clock(hh);
    const waiting = !mayLeave(h);
    elTruck.className = `status ${waiting ? (S.truck_banned ? 'status--bad' : 'status--warn') : 'status--warn'}`;
    elTruck.textContent = waiting
      ? (S.truck_banned ? `Night ban · ${parked} trucks queued` : `Trucks wait for goods (${clock(S.goods_ready_h ?? 2)}) · ${parked}`)
      : `Trucks driving · ${trucks.length} on road`;
    const lmStart = S.lastmile_start_h ?? 4;
    const lmActive = hh >= lmStart && hh < 10;
    elLm.className = `status ${lmActive ? 'status--ok' : ''}`;
    elLm.textContent = lmActive ? `Last mile · ${vans.length} vans` : `Last mile from ${clock(lmStart)}`;
  }

  // ---------- controls
  const ctrl = $('.hero__controls', root);
  for (const [mode, label] of [['road', 'Road'], ['rail', 'Rail'], ['cst', 'CST'], ['labels', 'Labels']]) {
    const b = html('button', { class: 'btn btn--ghost btn--sm', 'aria-pressed': 'true', type: 'button', text: label }, ctrl);
    b.addEventListener('click', () => {
      const on = b.getAttribute('aria-pressed') !== 'true';
      b.setAttribute('aria-pressed', String(on));
      if (mode === 'labels') map.setOption('labels', on); else map.setOption('modes', { ...map.opts.modes, [mode]: on });
      if (!running) draw(simH);
    });
  }
  let cstStatus = 'first_section';
  const full = html('button', { class: 'btn btn--ghost btn--sm', type: 'button', 'aria-pressed': 'false', text: 'Full CST network', title: 'Use the long-term CST network vision in the what-if' }, ctrl);
  full.addEventListener('click', () => { cstStatus = cstStatus === 'full' ? 'first_section' : 'full'; full.setAttribute('aria-pressed', String(cstStatus === 'full')); runWhatIf(true); });

  const scen = $('.hero__scenarios', root);
  const chips = new Map();
  for (const s of (state.meta?.scenarios || []).filter(s => s.id !== 'bundled_shippers')) {
    const b = html('button', { class: 'btn btn--ghost btn--sm', type: 'button', 'aria-pressed': 'false', text: s.label, title: s.description }, scen);
    b.addEventListener('click', () => update({ scenario: s.id }));
    chips.set(s.id, b);
  }
  const whatIf = html('p', { class: 'small hero__whatif', 'aria-live': 'polite' }, $('.hero__mapfoot', root));

  // ---------- network what-if overlay
  let net = null, lastNetKey = '';
  const nodeById = new Map([...geo.nodes, ...geo.cities].map(n => [n.id, n]));
  const byName = new Map([...geo.nodes, ...geo.cities].map(n => [String(n.label).toLowerCase(), n]));
  const findNode = d => nodeById.get(d.node) || byName.get(String(d.name || '').toLowerCase());
  const WIN = { road: 'road', rail: 'rail', cst: 'cst', 'rail+cst': 'cst', 'cst+rail': 'cst' };
  map.marks = [{
    draw(c, T, m) {
      if (!net) return;
      const max = Math.max(1, ...Object.values(net.edge_flows || {}));
      for (const [id, count] of Object.entries(net.edge_flows || {})) {
        const pl = m.edgePaths.get(id); if (!pl || !count) continue;
        const e = geo.edges.find(x => x.id === id);
        c.beginPath(); pl.points.forEach(([x, y], i) => i ? c.lineTo(x, y) : c.moveTo(x, y));
        c.strokeStyle = alpha(T[e?.mode === 'cst' ? 'cst' : e?.mode === 'rail' ? 'rail' : 'road'], .55);
        c.lineWidth = 2 + 5 * Math.sqrt(count / max); c.lineCap = 'round'; c.stroke();
      }
      for (const d of net.destinations || []) {
        const n = findNode(d); if (!n) continue;
        const [x, y] = m.nodeXY.get(n.id) || m.proj([n.lon, n.lat]);
        c.beginPath(); c.arc(x, y, 8, 0, Math.PI * 2);
        c.strokeStyle = T[WIN[d.winner] || 'road']; c.lineWidth = 3; c.stroke();
      }
    },
  }];
  async function runWhatIf(force = false) {
    const key = `${scenario()}|${cstStatus}`;
    if (!force && key === lastNetKey) return;
    lastNetKey = key;
    whatIf.textContent = 'Network what-if: computing…';
    try {
      net = await post('/api/network', { origin: hubId, scenario: scenario(), cst_status: cstStatus });
      const ds = net.destinations || [];
      const wins = ds.reduce((a, d) => ((a[WIN[d.winner] || d.winner] = (a[WIN[d.winner] || d.winner] || 0) + 1), a), {});
      const sav = ds.filter(d => d.saving_chf_per_eup > 0);
      whatIf.innerHTML = `<span class="tag tag--live">network what-if</span> From Härkingen to ${ds.length} destinations: ` +
        `<b style="color:var(--cst)">CST ${wins.cst || 0}</b> · <b style="color:var(--rail)">rail ${wins.rail || 0}</b> · <b style="color:var(--road)">road ${wins.road || 0}</b>` +
        (sav.length ? ` · avg. saving where the hub chain wins ${chf(sav.reduce((s, d) => s + d.saving_chf_per_eup, 0) / sav.length)}/EUP` : '') + '. Rings mark the cheapest mode per city.';
    } catch {
      net = null;
      whatIf.innerHTML = '<span class="tag tag--plain">network what-if unavailable</span> The multi-destination network endpoint is not running yet; the headline numbers above still follow the scenario.';
    }
    map.renderStatic(); if (!running) draw(simH);
  }

  // ---------- live numbers
  const kpi = k => $(`[data-kpi="${k}"]`, root);
  subscribe(st => {
    for (const [id, b] of chips) b.setAttribute('aria-pressed', String(st.request.scenario === id));
    const r = st.result?.results;
    if (r && kpi('road')) {
      kpi('road').textContent = chf(r.road_cost_per_eup);
      kpi('chain').textContent = chf(r.hub_cost_excl_mainhaul_per_eup);
      kpi('xmax').textContent = chf(r.mainhaul_max_per_eup);
      kpi('co2').textContent = `${fmt(r.road_co2_kg_per_eup, 1)} → ${fmt(r.hub_co2_kg_per_eup, 2)} kg`;
    }
    runWhatIf();
    if (!running) draw(simH);
  });

  const elCount = $('.hero__counts', root);
  if (cstEdges.length) {
    const lenKm = cstEdges.reduce((s, e) => s + (e.length_km ?? e.distance_km ?? e.coords.reduce((a, p, i, arr) => i ? a + km(arr[i - 1], p) : 0, 0)), 0);
    elCount.textContent = `Funicular: 1 container every 2 s · ${fmt(lenKm, 0)} km first section ≈ ${fmt(lenKm * 1000 / 20, 0)} containers in transit per direction · drawn 1 per ~${fmt(7 * map.proj.kmPerPx, 1)} km`;
  }

  // ---------- tooltip
  const tip = tooltip(stage);
  canvas.addEventListener('mousemove', ev => {
    const r = canvas.getBoundingClientRect(), x = ev.clientX - r.left, y = ev.clientY - r.top;
    const hit = map.hit(x, y);
    if (!hit) return tip.hide();
    if (hit.type === 'node') {
      const n = hit.node, d = net?.destinations?.find(dd => findNode(dd)?.id === n.id);
      tip.show(`<b>${n.label}</b><br>${String(n.kind).replace(/_/g, ' ')}${n.stage ? ` · ${n.stage.replace(/_/g, ' ')}` : ''}${n.pop ? `<br>${fmt(n.pop * 1000)} inhabitants` : ''}` +
        (d ? `<br>cheapest: <b>${d.winner}</b><br>road ${chf(d.road?.chf_per_eup)} · multimodal ${chf(d.multimodal?.chf_per_eup)}` : ''), x, y);
    } else {
      const e = hit.edge;
      const L = e.length_km ?? e.distance_km ?? e.coords.reduce((s, p, i, a) => i ? s + km(a[i - 1], p) : 0, 0);
      tip.show(`<b>${e.label || e.mode}</b><br>mode: ${e.mode}${e.planned ? ' (network vision)' : ''}<br>≈ ${fmt(L, 0)} km` +
        (e.mode === 'road' ? `<br>congestion index ${fmt(congestionOf(e, simH), 2)} (illustrative)` : '') +
        (net?.edge_flows?.[e.id] ? `<br>used by ${net.edge_flows[e.id]} destination flows` : ''), x, y);
    }
  });
  canvas.addEventListener('mouseleave', () => tip.hide());

  // ---------- loop
  const tick = now => {
    const dt = Math.min(0.05, (now - last) / 1000 || 0.016); last = now;
    simSeconds += dt;
    simH = SIM_START + ((simSeconds / SEC_PER_H) % (SIM_END - SIM_START));
    if (simH < prevH) { lastSpawnT = lastTrainT = lastVanT = SIM_START; parked = 0; trucks = []; }
    prevH = simH;
    step(dt, simH); draw(simH); hudUpdate(simH);
    raf = requestAnimationFrame(tick);
  };
  const start = () => { if (running) return; running = true; last = performance.now(); raf = requestAnimationFrame(tick); };
  const stop = () => { running = false; cancelAnimationFrame(raf); };
  map.onresize = () => { rebuild(); if (!running) draw(simH); };

  if (reducedMotion()) {
    simH = 29.66; simSeconds = (simH - SIM_START) * SEC_PER_H;
    for (let i = 0; i < 18 && truckPaths.length; i++) { const r = pickDest(); trucks.push({ route: r, d: rng() * r.pl.length, slow: 0 }); }
    for (let i = 0; i < 6; i++) step(0.6, simH);
    draw(simH); hudUpdate(simH);
  } else {
    inView(stage, start, stop, { threshold: 0.05 });
  }
}

function alongPt(pl, d) {
  if (d < 0 || d > pl.length) return null;
  const { cum, points } = pl;
  let i = 1;
  while (i < cum.length - 1 && cum[i] < d) i++;
  const seg = cum[i] - cum[i - 1] || 1, t = (d - cum[i - 1]) / seg;
  const [ax, ay] = points[i - 1], [bx, by] = points[i];
  return { x: ax + (bx - ax) * t, y: ay + (by - ay) * t, angle: Math.atan2(by - ay, bx - ax) };
}
