/**
 * Hero: the Zürich last mile. City districts and lake, the CST city hub, the real customer
 * addresses, and the routed morning tours (PyVRP) replayed on a clock: every vehicle is placed
 * from the solver's arrival times, customers light up when they are served.
 */
import { $, $$, html, inView, reducedMotion } from '../lib/dom.js';
import { projection } from '../lib/geo.js';
import { api, routedCase } from '../lib/api.js';
import { tokens, alpha, onThemeChange } from '../lib/theme.js';
import { subscribe } from '../lib/state.js';
import { chf, fmt, clock } from '../lib/format.js';
import { CASE, SECTORS, VEHICLES, sectorOf, vehicleKind, customerOf, loadZurich, timeline } from '../lib/lastmile.js';

const T_START = 4.75, T_END = 9, LOOP_S = 30, HOLD_S = 2.5;

export async function initHeroCity(root) {
  // headline numbers of the cost model (live)
  const kpi = k => $(`[data-kpi="${k}"]`, root);
  subscribe(st => {
    const r = st.result?.results;
    if (!r) return;
    kpi('road').textContent = chf(r.road_cost_per_eup);
    kpi('chain').textContent = chf(r.hub_cost_excl_mainhaul_per_eup);
    kpi('xmax').textContent = chf(r.mainhaul_max_per_eup);
    kpi('co2').textContent = `${fmt(r.road_co2_kg_per_eup, 1)} → ${fmt(r.hub_co2_kg_per_eup, 2)} kg`;
  });

  const stage = $('.hero__city', root), canvas = $('canvas', stage), hud = $('.hero__hud', stage), legend = $('.hero__legend', stage);
  const [zraw, sc] = await Promise.all([loadZurich(), api.scenario(CASE)]);
  const put = (k, v) => $$(`[data-n="${k}"]`, root).forEach(el => { el.textContent = v; });
  put('customers', fmt(sc.customers.length)); put('drops', fmt(sc.total_drops)); put('pallets', fmt(sc.total_containers, 0));

  const sectorByShipper = Object.fromEntries(sc.shippers.map(s => [s.shipper_id, sectorOf(s.label)]));
  const customers = sc.customers.map(c => ({ ...c, sector: sectorByShipper[c.shippers?.[0]] || 'produce', served: Infinity }));
  const byId = new Map(customers.map(c => [c.id, c]));
  const hub = sc.hub;

  let bb = zraw?.meta?.bbox;
  if (!bb) { const xs = customers.map(c => c.lon), ys = customers.map(c => c.lat); bb = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]; }
  const bbox = [bb[0] - 0.004, bb[1] - 0.003, bb[2] + 0.004, bb[3] + 0.003];
  const districts = zraw ? zraw.districts.flatMap(d => d.rings.slice(0, 1)) : [];
  const lakes = zraw ? zraw.lakes.flatMap(l => l.rings.slice(0, 1)) : [];

  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const base = document.createElement('canvas');
  let W = 0, H = 0, P = null, tours = [], routes = null, simT = reducedMotion() ? 6.4 : T_START;

  function build() {
    tours = (routes?.routes || []).map(r => ({ kind: vehicleKind(r.vehicle_id), tl: timeline(r, P), pts: r.path.map(P) }));
  }
  function drawBase() {
    const T = tokens(), c = base.getContext('2d');
    base.width = canvas.width; base.height = canvas.height;
    c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, W, H);
    const ring = pts => { c.beginPath(); pts.forEach((p, i) => { const [x, y] = P(p); i ? c.lineTo(x, y) : c.moveTo(x, y); }); c.closePath(); };
    for (const d of districts) { ring(d); c.fillStyle = T.land; c.fill(); c.strokeStyle = T['land-line']; c.lineWidth = 0.8; c.stroke(); }
    for (const l of lakes) { ring(l); c.fillStyle = T.lake; c.fill(); c.strokeStyle = T['lake-line']; c.lineWidth = 0.8; c.stroke(); }
    c.lineJoin = 'round'; c.lineWidth = 1.1;
    for (const t of tours) {
      c.beginPath(); t.pts.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
      c.strokeStyle = alpha(T[VEHICLES[t.kind].token], 0.26); c.stroke();
    }
  }
  function draw() {
    const T = tokens(), c = canvas.getContext('2d');
    c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, canvas.width, canvas.height);
    c.drawImage(base, 0, 0);
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    const small = W < 480;
    for (const cu of customers) {
      const [x, y] = P([cu.lon, cu.lat]), done = !routes || cu.served <= simT;
      c.beginPath(); c.arc(x, y, small ? 1.9 : 2.7, 0, Math.PI * 2);
      c.fillStyle = alpha(T[SECTORS[cu.sector].token], done ? 0.95 : 0.3); c.fill();
    }
    let active = 0;
    for (const t of tours) {
      if (simT < t.tl.t0 || simT > t.tl.t1) continue;
      active++;
      const p = t.tl.pos(simT);
      c.beginPath(); c.arc(p.x, p.y, t.kind === 'bike' ? 3.2 : 4.2, 0, Math.PI * 2);
      c.fillStyle = T[VEHICLES[t.kind].token]; c.fill(); c.lineWidth = 1.5; c.strokeStyle = T.surface; c.stroke();
    }
    const [hx, hy] = P([hub.lon, hub.lat]);
    c.fillStyle = T.accent; c.strokeStyle = T.surface; c.lineWidth = 2;
    c.beginPath(); c.rect(hx - 7, hy - 7, 14, 14); c.fill(); c.stroke();
    c.font = `600 ${small ? 11 : 12}px "JetBrains Mono", ui-monospace, monospace`; c.textBaseline = 'middle';
    c.lineWidth = 3; c.strokeStyle = T.surface; c.strokeText('CST city hub', hx + 12, hy - 12);
    c.fillStyle = T.text; c.fillText('CST city hub', hx + 12, hy - 12);
    hudUpdate(active);
  }

  const elClock = html('span', { class: 'hud__clock num', text: clock(simT) }, hud);
  const elVeh = html('span', { class: 'status', text: 'loading the routed tours…' }, hud);
  const elDone = html('span', { class: 'status status--ok', hidden: true }, hud);
  let morning = 0;
  function hudUpdate(active) {
    elClock.textContent = clock(simT);
    if (!routes) return;
    elVeh.textContent = `${active} vehicle${active === 1 ? '' : 's'} on tour`;
    const done = customers.reduce((n, cu) => n + (cu.served <= simT ? 1 : 0), 0);
    elDone.hidden = false;
    elDone.textContent = `${fmt(done)} of ${fmt(morning)} morning customers served`;
  }

  function resize() {
    const r = canvas.getBoundingClientRect();
    if (!r.width) return;
    W = r.width; H = r.height;
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    P = projection(bbox, W, H, 10);
    build(); drawBase(); draw();
  }
  new ResizeObserver(resize).observe(canvas);
  onThemeChange(() => { if (P) { drawBase(); draw(); } });

  // legend: who is delivered to, and with what
  const leg = (token, label, round) => html('span', { html: `<i style="background:var(--${token})${round ? ';width:8px;height:8px;border-radius:50%' : ''}"></i>${label}` }, legend);
  for (const s of Object.values(SECTORS)) leg(s.token, s.label, true);

  // loop
  let raf = 0, last = 0, acc = 0, running = false;
  const tick = now => {
    acc += Math.min(0.05, (now - last) / 1000 || 0.016); last = now;
    const u = (acc % (LOOP_S + HOLD_S)) / LOOP_S;
    simT = T_START + Math.min(1, u) * (T_END - T_START);
    draw();
    raf = requestAnimationFrame(tick);
  };
  const start = () => { if (running || reducedMotion()) return; running = true; last = performance.now(); raf = requestAnimationFrame(tick); };
  const stop = () => { running = false; cancelAnimationFrame(raf); };
  inView(stage, start, stop, { threshold: 0.05 });

  // routed tours (cached on the server); the map already shows the customers meanwhile
  try {
    routes = await routedCase(CASE).catch(() => new Promise(r => setTimeout(r, 900)).then(() => routedCase(CASE)));   // one retry: the API can answer 5xx when calls overlap
    for (const r of routes.routes) for (const s of r.schedule || []) {
      const cu = byId.get(customerOf(s.stop));
      if (cu) cu.served = Math.min(cu.served, s.arrive_h);
    }
    morning = customers.filter(cu => cu.served <= T_END).length;
    const used = {};
    for (const r of routes.routes) used[vehicleKind(r.vehicle_id)] = (used[vehicleKind(r.vehicle_id)] || 0) + 1;
    for (const [k, n] of Object.entries(used)) leg(VEHICLES[k].token, `${n} × ${VEHICLES[k].label.toLowerCase()}`);
    put('routes', fmt(routes.routes.length));
    if (P) { build(); drawBase(); draw(); }
  } catch (e) {
    elVeh.textContent = 'routed tours not available';
    console.warn('[hero] routed tours not available:', e.message);
  }
}
