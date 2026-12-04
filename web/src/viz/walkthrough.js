/**
 * 02 · The problem, step by step: a scroll-driven walk through the Zürich last mile.
 * One sticky stage (SVG city map + a data panel). Each <article data-step> in the HTML maps to one
 * entry in STEPS. Map layers are switched with CSS classes on the <svg>, so transitions live in CSS;
 * the panel is rebuilt per step from live API data.
 */
import { $, $$, svg, html, clear, arcPath, reducedMotion, originTag } from '../lib/dom.js';
import { projection } from '../lib/geo.js';
import { api, get, post, routedCase, hubOptions } from '../lib/api.js';
import { state, subscribe, traced } from '../lib/state.js';
import { fmt, chf, clock, duration } from '../lib/format.js';
import { stackBar } from '../lib/chart.js';
import { getGeo } from './hero.js';
import { SEG_COLORS } from './cost.js';
import { CASE, SECTORS, VEHICLES, sectorOf, vehicleKind, customerOf, loadZurich, timeline } from '../lib/lastmile.js';

const W = 1000, H = 720;
const BBOX = [8.4, 47.317, 8.632, 47.443];          // City of Zürich plus the western approach (A1, funicular)
const DIAL = [4, 16];                                  // a full ring = 04:00 → 16:00
const HUB_COLORS = ['var(--accent)', 'var(--lastmile)', 'var(--o-derived)', 'var(--warn)', 'var(--rail)'];
const CHAIN_COLORS = { handling: 'var(--o-cst)', hub_space: 'color-mix(in srgb, var(--o-derived) 55%, var(--surface))', lastmile: 'var(--lastmile)' };
const CHAIN_LABELS = { handling: 'handling (3 steps)', hub_space: 'hub space', lastmile: 'last mile' };
const col = token => `var(--${token})`;
const short = label => label.split('→')[0].replace(/^\+\s*/, '').replace(/\(.*?\)/g, '').trim();
const n2 = v => Number(v).toFixed(2);

export async function initWalkthrough(root) {
  const svgEl = $('#story-map', root), panel = $('#story-panel', root), legendEl = $('#story-legend', root), tip = $('#story-tip', root);
  const stage = $('.stage', root), steps = $$('.step', root);
  const [{ geo }, zraw, sc] = await Promise.all([getGeo(), loadZurich(), api.scenario(CASE)]);
  const D = { sc, route: null, cmp: null, bund: null, hubs: null, be: new Map(), vc: new Map() };

  // ── geometry ────────────────────────────────────────────────────────────
  const P = projection(BBOX, W, H, 10);
  const xy = p => { const [x, y] = P(p); return `${x.toFixed(1)} ${y.toFixed(1)}`; };
  const dPath = (pts, close = false) => pts.map((p, i) => `${i ? 'L' : 'M'}${xy(p)}`).join('') + (close ? 'Z' : '');
  const g = (cls, parent = svgEl) => svg('g', { class: cls }, parent);
  svgEl.setAttribute('viewBox', `0 0 ${W} ${H}`);
  clear(svgEl);

  const sectorByShipper = Object.fromEntries(sc.shippers.map(s => [s.shipper_id, sectorOf(s.label)]));
  const customers = sc.customers.map((c, i) => ({ ...c, i, sector: sectorByShipper[c.shippers?.[0]] || 'produce', xy: P([c.lon, c.lat]) }));
  const custById = new Map(customers.map(c => [c.id, c]));
  const hub = sc.hub, [hx, hy] = P([hub.lon, hub.lat]);

  // base: city, districts, lake
  const gBase = g('base');
  if (zraw) {
    svg('path', { class: 'city', d: zraw.boundary.map(r => dPath(r, true)).join('') }, gBase);
    for (const d of zraw.districts) svg('path', { class: 'district', d: dPath(d.rings[0], true) }, gBase);
    for (const l of zraw.lakes) svg('path', { class: 'lake', d: dPath(l.rings[0], true) }, gBase);
  } else {
    svg('path', { class: 'lake', d: geo.lakes.map(r => dPath(r, true)).join('') }, gBase);
  }

  // approach from the west: the A1 (real geometry up to the city edge) and the funicular tunnels
  const a1Edge = geo.edges.find(e => e.id === 'road_jct_birrfeld_zurich') || geo.edges.find(e => e.mode === 'road' && e.to === 'zurich');
  let a1 = (a1Edge?.coords || [[8.38, 47.424], [8.478, 47.3974]]).filter(c => c[0] > BBOX[0] - 0.02);
  const gateIdx = a1.findIndex(c => c[0] > 8.4775);
  if (gateIdx > 0) a1 = a1.slice(0, gateIdx + 1);
  const gate = a1[a1.length - 1];
  const gRoad = g('approach');
  svg('path', { class: 'a1', d: dPath(a1), pathLength: 1 }, gRoad);
  const cstEdges = geo.edges.filter(e => e.mode === 'cst' && !e.planned && e.coords.some(c => c[0] > BBOX[0]));
  const inbound = ['cst_hub_spreitenbach_hub_urdorf', 'cst_hub_urdorf_hub_zurich_zentrum_sued', 'cst_hub_zurich_zentrum_sued_hub_zurich_zentrum_nord']
    .map(id => cstEdges.find(e => e.id === id)).filter(Boolean);
  const gCst = g('cst');
  for (const e of cstEdges.filter(e => !inbound.includes(e))) svg('path', { class: 'cst-branch', d: dPath(e.coords) }, gCst);
  const inboundPts = inbound.flatMap((e, i) => (i ? e.coords.slice(1) : e.coords));
  if (inboundPts.length) {
    svg('path', { class: 'cst-line', d: dPath(inboundPts) }, gCst);
    svg('path', { class: 'cst-flow', d: dPath(inboundPts) }, gCst);
  }

  const gTrucks = g('routes routes--truck'), gLm = g('routes routes--lm');
  const gCust = g('custs');
  const custEls = customers.map(c => {
    const el = svg('g', { class: `cust cust--${c.sector}`, 'data-i': c.i, style: `--cs:${col(SECTORS[c.sector].token)}` }, gCust);
    svg('circle', { class: 'ring-bg', cx: c.xy[0], cy: c.xy[1], r: 8 }, el);
    svg('circle', { class: 'dot', cx: c.xy[0], cy: c.xy[1], r: 4 }, el);
    return el;
  });

  // hubs: every candidate city hub of the first section, ours on top
  const gHubs = g('hubs');
  const hubNodes = geo.nodes.filter(n => n.kind === 'distribution_hub');
  const hubEls = new Map();
  for (const n of hubNodes.filter(n => n.id !== hub.id)) {
    const [x, y] = P([n.lon, n.lat]);
    const el = svg('g', { class: 'hub hub--alt', transform: `translate(${x.toFixed(1)} ${y.toFixed(1)})` }, gHubs);
    svg('rect', { x: -7, y: -7, width: 14, height: 14, rx: 2 }, el);
    const near = Math.hypot(x - hx, y - hy) < 70;      // a neighbour of our hub: label on the other side
    svg('text', { class: 'lbl', x: near ? -12 : 12, y: near ? 24 : -9, 'text-anchor': near ? 'end' : 'start', text: n.label.replace('Hub Zürich ', '') }, el);
    hubEls.set(n.id, el);
  }
  const hubEl = svg('g', { class: 'hub hub--main', transform: `translate(${hx.toFixed(1)} ${hy.toFixed(1)})` }, gHubs);
  svg('circle', { class: 'hub__pulse', r: 26 }, hubEl);
  svg('rect', { x: -11, y: -11, width: 22, height: 22, rx: 3 }, hubEl);
  svg('text', { class: 'lbl lbl--hub', x: 16, y: -15, text: 'CST city hub' }, hubEl);
  hubEls.set(hub.id, hubEl);

  // labels and badges that belong to single steps
  const gNotes = g('notes');
  const [gx, gy] = P(gate);
  const note = (cls, x, y, lines, anchor = 'start') => {
    const t = svg('text', { class: `lbl note ${cls}`, x, y, 'text-anchor': anchor }, gNotes);
    lines.forEach((l, i) => svg('tspan', { x, dy: i ? '1.25em' : 0, text: l }, t));
    return t;
  };
  const a1Note = note('note--road', 18, P(a1[Math.min(2, a1.length - 1)])[1] - 46, ['A1 from Härkingen', '']);
  svg('path', { class: 'arrowhead arrowhead--road', d: 'M-13 -8 L3 0 L-13 8Z', transform: `translate(${gx.toFixed(1)} ${gy.toFixed(1)}) rotate(${(Math.atan2(gy - P(a1[a1.length - 2])[1], gx - P(a1[a1.length - 2])[0]) * 180 / Math.PI).toFixed(0)})` }, gNotes);
  const cstStart = inboundPts.length ? P(inboundPts.find(c => c[0] > BBOX[0] + 0.012) || inboundPts[0]) : [20, hy];
  const cstNote = note('note--cst', Math.max(18, cstStart[0] - 6), cstStart[1] + 44, ['funicular from Härkingen', '']);
  const badge = (cls, x, y, title, sub) => {
    const outer = svg('g', { class: `badge ${cls}`, transform: `translate(${x.toFixed(1)} ${y.toFixed(1)})` }, gNotes);
    const el = svg('g', { class: 'badge__in' }, outer);
    const w = title.length * 10.6 + 26;
    svg('rect', { x: 0, y: -15, width: w, height: 30, rx: 15 }, el);
    svg('text', { class: 'badge__t', x: 13, y: 5.5, text: title }, el);
    svg('text', { class: 'lbl', x: 0, y: 36, text: sub }, el);
    return el;
  };
  badge('badge--1', hx + 34, hy + 34, '+1 handling', 'unload the CST container');
  badge('badge--2', hx + 34, hy + 104, '+1 handling', 'cross-dock onto van or bike');

  const gOverlay = g('overlay');

  // ── data that arrives after the first paint ─────────────────────────────
  function buildRings() {
    const segs = D.route?.portfolio?.segments;
    const windowsOf = sid => {
      const w = segs?.filter(s => s.shipper.split('+').includes(sid)).map(s => s.window);
      if (w?.length) return w;
      const s = sc.shippers.find(x => x.shipper_id === sid);
      return s ? [[s.w0, s.w1]] : [];
    };
    const f = h => Math.max(0, Math.min(1, (h - DIAL[0]) / (DIAL[1] - DIAL[0])));
    customers.forEach((c, i) => {
      $$('.ring', custEls[i]).forEach(el => el.remove());
      const seen = new Set();
      c.windows = [];
      for (const sid of c.shippers || []) for (const w of windowsOf(sid)) {
        const key = w.join('-');
        if (seen.has(key)) continue;
        seen.add(key); c.windows.push(w);
        svg('path', { class: 'ring', d: arcPath(c.xy[0], c.xy[1], 8, f(w[0]), Math.min(0.999, f(w[1]))) }, custEls[i]);
      }
    });
  }
  buildRings();

  function buildTruckRoutes() {
    clear(gTrucks);
    const depot = D.cmp?.consolidation_hub;
    (D.cmp?.routes?.road_bundled || []).forEach((r, i) => {
      let pts = r.path;
      if (depot && Math.abs(pts[0][0] - depot.lon) < 1e-3) pts = [...a1, ...pts.slice(1, -1), gate];   // enter and leave through the A1 gate
      svg('path', { class: 'rt rt--truck', d: dPath(pts), pathLength: 1, style: `--d:${i * 35}ms` }, gTrucks);
    });
  }
  let focus = null;
  function buildLmRoutes() {
    clear(gLm);
    const routes = D.route?.routes || [];
    const best = routes.filter(r => r.trips === 1 && vehicleKind(r.vehicle_id) !== 'bike').sort((a, b) => b.stops.length - a.stops.length)[0] || routes[0];
    routes.forEach((r, i) => {
      const kind = vehicleKind(r.vehicle_id);
      const el = svg('path', { class: `rt rt--${kind}`, d: dPath(r.path), pathLength: 1, style: `--d:${i * 22}ms` }, gLm);
      if (r === best) { el.classList.add('is-focus'); focus = { route: r, el, tl: timeline(r, P) }; }
      for (const s of r.schedule || []) {
        const c = custById.get(customerOf(s.stop));
        if (c && !(c.arrive <= s.arrive_h)) { c.arrive = s.arrive_h; c.vehicle = kind; }
      }
    });
    customers.forEach((c, i) => { if (c.vehicle) custEls[i].style.setProperty('--cv', col(VEHICLES[c.vehicle].token)); });
  }
  function buildHubColors() {
    const opt = D.hubs?.combined?.find(o => o.label === D.hubs.best) || D.hubs?.combined?.[0];
    if (!opt) return;
    D.hubOpt = opt;
    const order = [hub.id, ...opt.hubs.filter(h => h !== hub.id)];
    D.hubColor = hid => HUB_COLORS[Math.max(0, order.indexOf(hid)) % HUB_COLORS.length];
    for (const [stop, hid] of Object.entries(opt.assignment || {})) {
      const c = custById.get(customerOf(stop));
      if (c && !c.hub) { c.hub = hid; custEls[c.i].style.setProperty('--ch', D.hubColor(hid)); }
    }
    opt.hubs.forEach(hid => hubEls.get(hid)?.style.setProperty('--ch', D.hubColor(hid)));
  }

  // ── copy numbers: every figure in the step texts comes from the API ────
  function fill() {
    const r = state.result, R = r?.results, Pm = r?.params || {};
    const lh = traced('road.linehaul_min')?.value, tf = traced('funicular.transit_min')?.value;
    const vals = {
      customers: fmt(sc.customers.length), drops: fmt(sc.total_drops), pallets: fmt(sc.total_containers, 0), shippers: fmt(sc.shippers.length),
      perDrop: fmt(sc.total_containers / sc.total_drops, 2),
      roadKm: Pm['geo.road_distance_km'] != null ? fmt(Pm['geo.road_distance_km'], 0) : null,
      lhMin: lh != null ? fmt(lh, 0) : null, funTime: tf != null ? duration(tf) : null,
      funKm: Pm['geo.funicular_distance_km'] != null ? fmt(Pm['geo.funicular_distance_km'], 0) : null,
      access: r?.schedule ? clock(r.schedule.motor_access_h) : null,
      exPallets: Pm['demand.eup_per_day'] != null ? fmt(Pm['demand.eup_per_day'], 0) : null,
      exStops: Pm['demand.stops_per_day'] != null ? fmt(Pm['demand.stops_per_day'], 0) : null,
      cRoad: R ? chf(R.road_cost_per_eup) : null, xBakery: R ? chf(R.mainhaul_max_per_eup, 0) : null,
      extra: D.be.get('base')?.extra_handling_chf_per_eup != null ? chf(D.be.get('base').extra_handling_chf_per_eup) : null,
      routes: D.route ? fmt(D.route.routes.length) : null, lmKm: D.route ? fmt(D.route.distance_km, 0) : null,
      truckRoutes: D.cmp ? fmt(D.cmp.routes.road_bundled.length) : null,
      cityRoad: D.cmp ? chf(D.cmp.options[0].cost_per_eup, 0) : null,
      xCity: D.cmp ? chf(D.cmp.mainhaul_max_vs_today, 0) : null,
      bundleMax: D.bund ? fmt(Math.max(...D.bund.steps.map(s => s.saving_pct)), 0) : null,
    };
    for (const el of $$('[data-n]', root)) { const v = vals[el.dataset.n]; if (v != null) el.textContent = v; }
    if (vals.roadKm) a1Note.lastChild.textContent = `${vals.roadKm} km · about ${vals.lhMin} min`;
    if (vals.funKm) cstNote.lastChild.textContent = `${vals.funKm} km · ${vals.funTime}`;
  }

  // ── animation plumbing: one running animation, paused off-screen ───────
  let onScreen = true, anim = null, timers = [];
  function startAnim(draw, staticT = 0) {
    stopAnim();
    if (reducedMotion()) { draw(staticT); return; }
    let raf = 0, acc = 0, last = null;
    const tick = ts => { if (last != null) acc += Math.min(100, ts - last); last = ts; draw(acc / 1000); raf = requestAnimationFrame(tick); };
    anim = { pause() { cancelAnimationFrame(raf); raf = 0; last = null; }, resume() { if (!raf) raf = requestAnimationFrame(tick); } };
    if (onScreen) anim.resume();
  }
  function stopAnim() { anim?.pause(); anim = null; }
  const later = (fn, ms) => { if (reducedMotion()) fn(); else timers.push(setTimeout(fn, ms)); };
  new IntersectionObserver(([e]) => {
    onScreen = e.isIntersecting;
    svgEl.classList.toggle('is-paused', !onScreen);
    if (onScreen) anim?.resume(); else anim?.pause();
  }).observe(stage);

  const LAYERS = ['show-cust', 'dim-cust', 'show-windows', 'show-a1', 'show-trucks', 'dim-trucks', 'show-cst', 'flow', 'show-handling', 'hub-on', 'by-vehicle',
    'show-lm', 'dim-lm', 'focus-lm', 'seq', 'by-hub', 'show-hubs'];
  const show = (...cls) => svgEl.classList.add(...cls);
  function resetView() {
    stopAnim();
    timers.forEach(clearTimeout); timers = [];
    svgEl.classList.remove(...LAYERS);
    custEls.forEach(el => { el.classList.remove('is-in'); el.style.transitionDelay = ''; });
    clear(gOverlay); clear(panel); clear(legendEl);
  }

  // ── panel + legend helpers ──────────────────────────────────────────────
  function title(text, ...tags) {
    const p = html('div', { class: 'pp-title' }, panel);
    html('span', { html: text }, p);
    const t = html('span', { class: 'pp-tags' }, p);
    for (const [origin, label] of tags) t.appendChild(originTag(origin, label));
  }
  const noteP = (htmlText) => html('p', { class: 'pp-note', html: htmlText }, panel);
  const waiting = what => html('div', { class: 'empty', text: `${what} are being solved (PyVRP); this step fills in when they arrive.` }, panel);
  const tex = (src, host = panel) => { const el = html('div', { class: 'tex pp-tex', 'data-tex': src }, host); window.renderTex?.(host); return el; };
  function legend(items) {
    for (const [color, label, shape] of items) html('span', { html: `<i class="${shape || ''}" style="background:${color}"></i>${label}` }, legendEl);
  }
  const grow = (el, prop, value, delay = 0) => {
    if (reducedMotion()) { el.style[prop] = value; return; }
    el.style[prop] = '0%'; el.style.transitionDelay = `${delay}ms`;
    requestAnimationFrame(() => requestAnimationFrame(() => { el.style[prop] = value; }));
  };
  /** label | bar | value rows */
  function barRow(host, label, share, color, text, delay = 0) {
    const row = html('div', { class: 'pp-row' }, host);
    html('span', { html: label }, row);
    const bar = html('div', { class: 'pp-bar' }, row);
    grow(html('span', { style: `background:${color}` }, bar), 'width', `${Math.max(0.6, share * 100)}%`, delay);
    html('span', { class: 'num', html: text }, row);
    return row;
  }
  /** stacked bar whose parts grow in one after the other */
  function buildUp(host, parts, scale) {
    const track = html('div', { class: 'sbar__track pp-stack' }, host);
    parts.forEach((p, i) => {
      const seg = html('div', { class: 'sbar__seg', style: `background-color:${p.color}`, title: `${p.label}: ${chf(p.value)}` }, track);
      if (p.value / scale > 0.09) html('span', { text: fmt(p.value, 1) }, seg);
      grow(seg, 'width', `${(p.value / scale) * 100}%`, i * 260);
    });
    const leg = html('div', { class: 'legend pp-legend' }, host);
    for (const p of parts) html('span', { html: `<i style="background:${p.color}"></i>${p.label} ${fmt(p.value, 2)}` }, leg);
  }
  const roadParts = () => (state.result?.breakdown.road || []).map(b => ({ label: b.label.replace(/ \(.*\)/, ''), value: b.chf_per_eup, color: SEG_COLORS[b.key] || 'var(--faint)' }));
  const hubParts = () => (state.result?.breakdown.hub || []).filter(b => !b.variable).map(b => ({ label: b.label, value: b.chf_per_eup, color: SEG_COLORS[b.key] || 'var(--faint)' }));
  const cityChain = () => {
    const c = D.cmp?.options?.find(o => o.parts_chf_day);
    if (!c) return null;
    const q = D.cmp.eup_per_day;
    const parts = ['handling', 'hub_space', 'lastmile'].map(k => ({ label: CHAIN_LABELS[k], value: c.parts_chf_day[k] / q, color: CHAIN_COLORS[k] }));
    return { parts, total: c.chain_excl_mainhaul_chf_day / q, road: D.cmp.options[0].cost_per_eup, xmax: D.cmp.mainhaul_max_vs_today, option: c };
  };

  // ── the steps ───────────────────────────────────────────────────────────
  const STEPS = {
    customers() {
      show('show-cust');
      if (!reducedMotion()) {
        custEls.forEach((el, i) => { el.style.transitionDelay = `${i * 2.4}ms`; });
        timers.push(setTimeout(() => custEls.forEach(el => { el.style.transitionDelay = ''; }), 1800));
      }
      legend(Object.values(SECTORS).map(s => [col(s.token), s.label, 'dot']));
      title('Drops and pallets per day, by shipper', ['research', 'real addresses (OSM)'], ['assumption', 'assumed volumes']);
      const maxD = Math.max(...sc.shippers.map(s => s.drops)), maxP = Math.max(...sc.shippers.map(s => s.eup));
      sc.shippers.forEach((s, i) => {
        const c = col(SECTORS[sectorOf(s.label)].token);
        const row = html('div', { class: 'pp-duo' }, panel);
        html('span', { class: 'pp-duo__l', html: `<i class="dot" style="background:${c}"></i>${short(s.label)}` }, row);
        const bars = html('div', { class: 'pp-duo__b' }, row);
        grow(html('span', { style: `background:${c}` }, html('div', { class: 'pp-bar' }, bars)), 'width', `${(s.drops / maxD) * 100}%`, i * 90);
        grow(html('span', { style: `background:${c};opacity:.45` }, html('div', { class: 'pp-bar' }, bars)), 'width', `${Math.max(1, (s.eup / maxP) * 100)}%`, i * 90 + 60);
        html('span', { class: 'num', html: `${fmt(s.drops)} drops<br>${fmt(s.eup, s.eup < 10 ? 1 : 0)} pallets` }, row);
      });
      noteP(`Upper bar: drops, lower bar: pallets. In total <b>${fmt(sc.total_drops)}</b> drops and <b>${fmt(sc.total_containers, 0)}</b> pallets a day: on average <b>${fmt(sc.total_containers / sc.total_drops, 2)}</b> pallets per drop.`);
    },

    windows() {
      show('show-cust', 'show-windows');
      legend([...Object.values(SECTORS).map(s => [col(s.token), s.label, 'dot']), ['transparent', `full ring = ${clock(DIAL[0])}–${clock(DIAL[1])}`, 'ringkey']]);
      title('Delivery windows', ['assumption', 'assumed windows'], ['cst', 'rules: CST data']);
      const S = state.result?.schedule || {};
      const segs = D.route?.portfolio?.segments?.map(s => ({ id: s.shipper, sector: s.sector, w: s.window, drops: s.drops }))
        || sc.shippers.map(s => ({ id: s.shipper_id, sector: sectorOf(s.label), w: [s.w0, s.w1], drops: s.drops }));
      const name = s => { const l = SECTORS[s.sector]?.label.split(' ')[0] || s.id; return s.w[0] >= 12 ? `${l}, afternoon` : s.sector === 'pharma' ? `${l}, morning` : l; };
      const WW = 560, L = 138, rowH = 24, top = 18, h = top + segs.length * rowH + 24;
      const X = t => L + ((t - DIAL[0]) / (DIAL[1] - DIAL[0])) * (WW - L - 14);
      const s = svg('svg', { viewBox: `0 0 ${WW} ${h}`, class: 'chart gantt', role: 'img', 'aria-label': 'Delivery windows per customer group between 04:00 and 16:00' }, panel);
      const access = S.motor_access_h ?? 5;
      svg('rect', { class: 'gantt__ban', x: X(DIAL[0]), y: top - 4, width: X(access) - X(DIAL[0]), height: segs.length * rowH + 4 }, s);
      for (let t = DIAL[0]; t <= DIAL[1]; t += 2) {
        svg('line', { class: 'lc__grid', x1: X(t), x2: X(t), y1: top - 4, y2: h - 22 }, s);
        svg('text', { x: X(t), y: h - 7, 'text-anchor': 'middle', text: clock(t) }, s);
      }
      segs.forEach((sg, k) => {
        const y = top + k * rowH, c = col(SECTORS[sg.sector]?.token || 'faint');
        svg('text', { x: L - 8, y: y + 13, 'text-anchor': 'end', text: name(sg) }, s);
        const r = svg('rect', { class: 'gantt__bar', x: X(sg.w[0]), y: y + 2, width: X(sg.w[1]) - X(sg.w[0]), height: rowH - 9, rx: 4, fill: c, style: `--d:${k * 110}ms` }, s);
        svg('title', { text: `${clock(sg.w[0])}–${clock(sg.w[1])} · ${fmt(sg.drops)} drops` }, r);
        const end = X(sg.w[1]) > WW - 90;
        svg('text', { class: 'gantt__v', x: end ? X(sg.w[0]) - 6 : X(sg.w[1]) + 6, y: y + 13, 'text-anchor': end ? 'end' : 'start', text: `${clock(sg.w[0])}–${clock(sg.w[1])}` }, s);
      });
      svg('line', { class: 'gantt__rule', x1: X(access), x2: X(access), y1: 2, y2: h - 22 }, s);
      svg('text', { class: 'gantt__rule-t', x: X(access) - 5, y: 10, 'text-anchor': 'end', text: `access ${clock(access)}` }, s);
      if (S.deadline_h) {
        svg('line', { class: 'gantt__dead', x1: X(S.deadline_h), x2: X(S.deadline_h), y1: 2, y2: h - 22 }, s);
        svg('text', { class: 'gantt__dead-t', x: X(S.deadline_h) + 5, y: 10, text: `${clock(S.deadline_h)} shops open` }, s);
      }
      noteP('Trucks over 3.5 t also fall under the night ban (22:00–05:00). Fresh food is exempt; pharma is not. Cargo bikes may enter before the access time.');
    },

    today() {
      show('show-cust', 'dim-cust', 'show-a1', 'show-trucks');
      legend([['var(--road)', 'direct trucks and vans from Härkingen'], ['var(--faint)', 'customers', 'dot']]);
      title('Direct truck: cost per pallet', ['live', 'cost model'], ['cst', 'rates: CST data']);
      const R = state.result?.results, road = state.result?.routes.road, Pm = state.result?.params || {};
      if (!R) { html('div', { class: 'empty', text: 'Model not loaded.' }, panel); return; }
      const cityRoad = D.cmp?.options?.[0];
      const scale = Math.max(R.road_cost_per_eup, cityRoad?.cost_per_eup || 0);
      const head = html('div', { class: 'pp-headline' }, panel);
      html('b', { class: 'num', text: chf(R.road_cost_per_eup) }, head);
      html('span', { html: `per pallet for one bakery chain: ${fmt(Pm['demand.eup_per_day'], 0)} pallets to ${fmt(Pm['demand.stops_per_day'], 0)} shops, ${fmt(Pm['demand.eup_per_day'] / Pm['demand.stops_per_day'], 1)} pallets per stop` }, head);
      buildUp(panel, roadParts(), scale);
      const t = traced('route.cost_chf', 'road');
      if (t && road && Math.abs(road.distance_km * road.c_km + road.duration_h * road.c_h - t.value) < 0.02 * t.value)
        tex(`C = D \\cdot c_{km} + T \\cdot c_{h} = ${road.distance_km.toFixed(0)} \\cdot ${n2(road.c_km)} + ${n2(road.duration_h)} \\cdot ${n2(road.c_h)} = \\text{CHF } ${t.value.toFixed(0)}`);
      if (cityRoad) {
        const row = html('div', { class: 'pp-compare' }, panel);
        html('div', { class: 'pp-compare__h', html: `<span>Whole city today: ${fmt(sc.total_drops)} drops of ${fmt(sc.total_containers / sc.total_drops, 2)} pallets on average</span><b class="num">${chf(cityRoad.cost_per_eup)}</b>` }, row);
        grow(html('span', { style: 'background:var(--road)' }, html('div', { class: 'pp-bar pp-bar--tall' }, row)), 'width', `${(cityRoad.cost_per_eup / scale) * 100}%`, 900);
        noteP(`The tours on the map: ${fmt(D.cmp.routes.road_bundled.length)} vehicles from Härkingen, solved with PyVRP on the same addresses and windows. The smaller the drop, the more a pallet costs.`);
      } else waiting('The city-wide truck tours');
    },

    hub() {
      show('show-cust', 'dim-cust', 'show-cst', 'flow', 'show-handling', 'hub-on', 'show-a1');
      legend([['var(--cst)', 'freight funicular (planned first section)'], ['var(--road)', 'A1']]);
      title('Extra handling at the city hub', ['cst', 'CST data · 4_Umschlag'], ['illustrative', 'flow animation']);
      const B = Object.fromEntries((state.result?.breakdown.hub || []).map(b => [b.key, b.chf_per_eup]));
      const lanes = html('div', { class: 'hl' }, panel);
      const lane = (name, items) => {
        const l = html('div', { class: 'hl__lane' }, lanes);
        html('span', { class: 'hl__name', text: name }, l);
        for (const [cls, label, v] of items) html('span', { class: `hl__item ${cls}`, html: `${label}${v != null ? `<b class="num">${v}</b>` : ''}` }, l);
      };
      lane('Direct truck', [['hl__box', 'load truck', fmt(B.handling_consol, 2)], ['hl__leg hl__leg--road', 'A1'], ['hl__end', 'customer']]);
      lane('CST chain', [['hl__box', 'load container', fmt(B.handling_consol, 2)], ['hl__leg hl__leg--cst', 'funicular'],
        ['hl__box hl__box--extra', 'unload container', `+${fmt(B.container_unload, 2)}`], ['hl__box hl__box--extra', 'cross-dock', `+${fmt(B.handling_dist, 2)}`],
        ['hl__leg hl__leg--lm', 'last mile'], ['hl__end', 'customer']]);
      const extra = (B.container_unload || 0) + (B.handling_dist || 0);
      const head = html('div', { class: 'pp-headline' }, panel);
      html('b', { class: 'num accent', text: `+ ${chf(extra)}` }, head);
      html('span', { text: 'per pallet that the last mile has to win back. Loading at Härkingen costs the same in both chains.' }, head);
      const cap = traced('funicular.containers_per_h_dir')?.value, night = traced('funicular.eup_per_night'), tf = traced('funicular.transit_min')?.value;
      const S = state.result?.schedule;
      if (cap && night) noteP(`Capacity is not the issue: ${fmt(cap)} containers per hour and direction, ${fmt(night.value)} in a ${fmt(night.values?.hours ?? 6)}-hour night. ` +
        `Zürich's ${fmt(sc.total_containers, 0)} pallets are <b>${fmt((sc.total_containers / night.value) * 100, 1)} %</b> of that. Transit ${duration(tf)}${S ? `; goods ready at ${clock(S.goods_ready_h)} are in the city hub by <b>${clock(S.hub_arrival_h)}</b>` : ''}.`);
    },

    vehicles() {
      show('show-cust', 'by-vehicle', 'hub-on');
      const used = D.route?.fleet_used || {};
      legend(D.route ? Object.entries(VEHICLES).filter(([k]) => k !== 'truck').map(([k, v]) => [col(v.token), `served by ${v.label.toLowerCase()}`, 'dot']) : [['var(--faint)', 'customers', 'dot']]);
      title('Vehicles for the last mile', ['cst', 'rates: CST data'], ['research', 'limits: research']);
      const weights = [...new Map((D.route?.portfolio?.segments || [{ sector: 'bakery', kg_per_eup: 250 }]).map(s => [s.kg_per_eup, s.sector])).entries()].sort((a, b) => a[0] - b[0]);
      const tabs = html('div', { class: 'tabs tabs--sm', role: 'tablist', 'aria-label': 'Pallet weight' }, panel);
      const out = html('div', { class: 'vcards' }, panel);
      const render = async kg => {
        $$('button', tabs).forEach(b => b.setAttribute('aria-selected', String(+b.dataset.kg === kg)));
        if (!D.vc.has(kg)) D.vc.set(kg, get(`/api/vehicles/constraints?kg_per_eup=${kg}`).catch(() => null));
        const vc = await D.vc.get(kg);
        if (!out.isConnected) return;
        clear(out);
        if (!vc) { html('div', { class: 'empty', text: 'Vehicle constraints are not available.' }, out); return; }
        const pick = [['cargobike_bev', 'bike', 'E-cargo bike'], ['van35_bev', 'van', 'E-van 3.5 t'], ['van35_bev', 'reefer', 'Refrigerated e-van'], ['truck18_bev', 'truck', 'E-truck 18 t']];
        for (const [id, kind, label] of pick) {
          const v = vc.vehicles.find(x => x.id === id); if (!v) continue;
          const c = v.cells, card = html('div', { class: 'vcard', style: `--vc:${col(VEHICLES[kind].token)}` }, out);
          html('h4', { text: label }, card);
          const cap = c.capacity.text.match(/^([\d.]+)\s*EUP/);
          html('div', { class: 'vcard__cap num', html: `${cap ? cap[1] : '–'}<small>pallet${cap && +cap[1] === 1 ? '' : 's'} / trip</small>` }, card);
          const line = (status, text) => html('div', { class: `vcard__l is-${status}`, html: `<i></i>${text}` }, card);
          line('applies', (c.capacity.text.match(/\((.*?)\)/)?.[1] || c.capacity.text).replace('floor', 'floor spots'));
          line(c.night_ban.status, c.night_ban.status === 'exempt' ? 'may drive at night' : 'night ban 22–05, fresh food exempt');
          line(c.city_access.status, c.city_access.status === 'exempt' ? 'may enter before 05:00' : c.city_access.text.toLowerCase());
          line(kind === 'reefer' ? 'applies' : kind === 'bike' ? 'conditional' : 'none', kind === 'reefer' ? 'chilled 2–8 °C, +20 % rate' : kind === 'bike' ? 'passive cool box only' : 'ambient goods');
          html('div', { class: 'vcard__rate num', text: c.rates.text.replace('CHF ', '') }, card);
          const n = used[kind === 'reefer' ? 'van35_bev:reefer' : id];
          if (n != null && kind !== 'truck') html('div', { class: 'vcard__used', text: `${n} in the solved plan` }, card);
        }
      };
      for (const [kg, sector] of weights) html('button', { type: 'button', role: 'tab', 'data-kg': kg, text: `${sector} · ${fmt(kg)} kg / pallet`, onclick: () => render(kg) }, tabs);
      render(weights[0][0]);
      noteP('Payload, not floor space, limits the small vehicles: switch the pallet weight. Green dot: exempt from the rule.');
    },

    tours() {
      show('show-cust', 'dim-cust', 'show-lm', 'focus-lm', 'hub-on', 'show-cst');
      legend(Object.entries(VEHICLES).filter(([k]) => k !== 'truck' && (D.route?.routes || []).some(r => vehicleKind(r.vehicle_id) === k)).map(([, v]) => [col(v.token), v.label]));
      title('Optimised tours from the hub', ['live', 'PyVRP solution'], ['illustrative', 'replay time-compressed']);
      const r = D.route;
      if (!r) { waiting('The last-mile tours'); return; }
      const today = D.cmp?.options?.[0];
      const big = html('div', { class: 'pp-big' }, panel);
      const kpi = (label, v, sub) => html('div', { html: `${label}<b class="num">${v}</b>${sub ? `<small>${sub}</small>` : ''}` }, big);
      kpi('Routes', fmt(r.routes.length), Object.entries(r.fleet_used).filter(([, n]) => n).map(([k, n]) => `${n} ${{ van: 'e-vans', reefer: 'refrigerated e-vans', bike: 'cargo bikes', truck: 'trucks' }[vehicleKind(k)]}`).join(' · '));
      kpi('Distance', `${fmt(r.distance_km, 0)} km`, today ? `trucks today: ${fmt(today.distance_km, 0)} km` : '');
      kpi('CO₂e', `${fmt(r.co2_kg, 0)} kg`, today ? `trucks today: ${fmt(today.co2_kg, 0)} kg` : '');
      if (!focus) return;
      // the clock along one tour: stops as ticks, the cursor follows the vehicle on the map
      const tl = focus.tl, WW = 560, L = 8, hh = 54;
      const X = t => L + ((t - tl.t0) / (tl.t1 - tl.t0)) * (WW - 2 * L);
      const s = svg('svg', { viewBox: `0 0 ${WW} ${hh}`, class: 'chart gantt', role: 'img', 'aria-label': 'Schedule of one e-van tour' }, panel);
      svg('line', { class: 'lc__zero', x1: X(tl.t0), x2: X(tl.t1), y1: 20, y2: 20 }, s);
      tl.events.forEach((e, i) => {
        if (!e.stop) return;
        const next = tl.events[i + 1];
        svg('rect', { x: X(e.t), y: 13, width: Math.max(3, (X(next.t) - X(e.t)) * 0.4), height: 14, rx: 2, fill: col(VEHICLES[vehicleKind(focus.route.vehicle_id)].token) }, s);
      });
      const cursor = svg('line', { class: 'gantt__cursor', x1: X(tl.t0), x2: X(tl.t0), y1: 4, y2: 36 }, s);
      svg('text', { x: X(tl.t0), y: 49, text: `${clock(tl.t0)} leaves the hub` }, s);
      svg('text', { x: X(tl.t1), y: 49, 'text-anchor': 'end', text: `back ${clock(tl.t1)}` }, s);
      noteP(`One ${focus.route.label.toLowerCase()}: ${focus.route.stops.length} stops, ${fmt(focus.route.distance_km, 1)} km, ${fmt(focus.route.eup, 1)} pallets. Arrival times are the solver's.`);
      const van = svg('circle', { class: 'van', r: 9 }, gOverlay), lbl = svg('text', { class: 'lbl van__clock' }, gOverlay);
      const LOOP = 16, HOLD = 1.6;
      startAnim(sec => {
        const u = Math.min(1, (sec % (LOOP + HOLD)) / LOOP), t = tl.t0 + u * (tl.t1 - tl.t0), p = tl.pos(t);
        van.setAttribute('cx', p.x.toFixed(1)); van.setAttribute('cy', p.y.toFixed(1));
        lbl.setAttribute('x', (p.x + 14).toFixed(1)); lbl.setAttribute('y', (p.y - 12).toFixed(1));
        lbl.textContent = clock(t);
        cursor.setAttribute('x1', X(t)); cursor.setAttribute('x2', X(t));
      }, LOOP * 0.45);
    },

    bundling() {
      show('show-cust', 'seq', 'hub-on', 'show-lm', 'dim-lm');
      legend(Object.values(SECTORS).map(s => [col(s.token), s.label, 'dot']));
      title('Chain cost per pallet as shippers join', ['live', 'PyVRP, step by step']);
      const b = D.bund;
      if (!b?.steps?.length) { waiting('The bundling steps'); custEls.forEach(el => el.classList.add('is-in')); return; }
      const max = Math.max(...b.steps.map(s => s.cost_per_eup_separate));
      const host = html('div', { class: 'pp-seq' }, panel);
      b.steps.forEach((st, k) => {
        later(() => {
          customers.forEach((c, i) => { if ((c.shippers || []).some(id => st.shippers.includes(id))) custEls[i].classList.add('is-in'); });
          const row = html('div', { class: 'pp-duo pp-duo--in' }, host);
          html('span', { class: 'pp-duo__l', html: `${k ? '+ ' : ''}${short(st.label)}<small>${fmt(st.eup_per_day, 0)} pallets · ${fmt(st.stops)} stops</small>` }, row);
          const bars = html('div', { class: 'pp-duo__b' }, row);
          grow(html('span', { style: 'background:var(--faint)' }, html('div', { class: 'pp-bar' }, bars)), 'width', `${(st.cost_per_eup_separate / max) * 100}%`);
          grow(html('span', { style: 'background:var(--lastmile)' }, html('div', { class: 'pp-bar' }, bars)), 'width', `${(st.cost_per_eup_bundled / max) * 100}%`, 120);
          html('span', { class: 'num', html: `${fmt(st.cost_per_eup_bundled, 2)}<br>${st.saving_pct > 0.05 ? `<b class="accent">−${fmt(st.saving_pct, 0)} %</b>` : '<span class="muted">alone</span>'}` }, row);
        }, k * 1300);
      });
      const leg = html('div', { class: 'legend pp-legend' }, panel);
      html('span', { html: '<i style="background:var(--faint)"></i>each shipper on its own tours' }, leg);
      html('span', { html: '<i style="background:var(--lastmile)"></i>bundled on shared tours' }, leg);
      noteP('CHF per pallet without the main haul. Later shippers have smaller drops, so the average rises; sharing the tours takes the percentage off.');
    },

    answer() {
      show('show-cust', 'dim-cust', 'show-a1', 'show-trucks', 'dim-trucks', 'show-lm', 'show-cst', 'flow', 'hub-on');
      legend([['var(--road)', 'direct trucks today'], ['var(--lastmile)', 'last mile from the hub'], ['var(--cst)', 'funicular: the unknown price']]);
      title('What the main haul may cost', ['live', 'cost model + PyVRP']);
      const R = state.result?.results;
      if (!R) return;
      tex(`X_{max} = c_{road} - c_{chain} = ${n2(R.road_cost_per_eup)} - ${n2(R.hub_cost_excl_mainhaul_per_eup)} = \\text{CHF } ${n2(R.mainhaul_max_per_eup)}`);
      const city = cityChain(), Pm = state.result.params;
      const scale = Math.max(R.road_cost_per_eup, city?.road || 0) * 1.02;
      const pairs = html('div', { class: 'pp-cols' }, panel);
      const group = (name, road, roadPartsList, chainParts, chainTotal, xmax) => {
        const gEl = html('div', { class: 'pp-pair' }, pairs);
        html('p', { class: 'pp-pair__h', html: name }, gEl);
        stackBar(gEl, roadPartsList, { scale, total: road, title: 'Direct truck' });
        stackBar(gEl, chainParts, { scale, total: chainTotal, title: 'Hub chain, no main haul', ghost: { value: Math.max(0, xmax), label: 'maximum main-haul price', text: xmax / scale < 0.3 ? fmt(xmax, 0) : `X max ${fmt(xmax, 0)}` } });
      };
      group(`One bakery chain · ${fmt(Pm['demand.eup_per_day'], 0)} pallets <span class="muted">(cost model)</span>`, R.road_cost_per_eup, roadParts(), hubParts(), R.hub_cost_excl_mainhaul_per_eup, R.mainhaul_max_per_eup);
      if (city) group(`Whole city · ${fmt(D.cmp.eup_per_day, 0)} pallets, ${fmt(D.cmp.shippers.length)} shippers <span class="muted">(PyVRP)</span>`,
        city.road, [{ label: 'Direct trucks, each supplier alone', value: city.road, color: 'var(--road)' }], city.parts, city.total, city.xmax);
      else html('div', { class: 'empty', text: 'The city-wide comparison is being solved.' }, pairs);
    },

    payoff() {
      show('show-cust', 'by-hub', 'show-hubs', 'hub-on', 'show-cst');
      title('When it pays off, and from which hub', ['live', 'cost model + PyVRP']);
      const cols = html('div', { class: 'pp-cols' }, panel);
      const left = html('div', {}, cols), right = html('div', {}, cols);
      html('p', { class: 'pp-pair__h', text: 'X max by pallets per stop (CHF per pallet)' }, left);
      const plot = html('div', {}, left);
      breakeven().catch(() => null).then(d => {
        if (!plot.isConnected || !d) return;
        const pts = d.curves.pallets_per_stop;
        // small chart drawn for the panel width (the shared lineChart is sized for full-width cards)
        const CW = 300, CH = 168, L = 30, R = 8, T = 12, B = 30;
        const xs = pts.map(p => p.x), ymax = Math.ceil(Math.max(...pts.map(p => p.x_max), d.target_x) / 25) * 25;
        const X = v => L + ((v - xs[0]) / (xs[xs.length - 1] - xs[0])) * (CW - L - R), Y = v => T + (1 - v / ymax) * (CH - T - B);
        const c = svg('svg', { viewBox: `0 0 ${CW} ${CH}`, class: 'chart mini', role: 'img', 'aria-label': 'Maximum main-haul price by pallets per stop' }, plot);
        for (let v = 0; v <= ymax; v += ymax / 4) {
          svg('line', { class: v ? 'lc__grid' : 'lc__zero', x1: L, x2: CW - R, y1: Y(v), y2: Y(v) }, c);
          svg('text', { x: L - 5, y: Y(v) + 3.5, 'text-anchor': 'end', text: fmt(v, 0) }, c);
        }
        for (const v of [1, 2, 4, 6, 8].filter(v => v <= xs[xs.length - 1])) svg('text', { x: X(v), y: CH - B + 13, 'text-anchor': 'middle', text: v }, c);
        svg('text', { x: CW - R, y: CH - 3, 'text-anchor': 'end', text: 'pallets per stop' }, c);
        svg('line', { class: 'mini__target', x1: L, x2: CW - R, y1: Y(d.target_x), y2: Y(d.target_x) }, c);
        svg('text', { x: CW - R, y: Y(d.target_x) - 4, 'text-anchor': 'end', text: `assumed price ${fmt(d.target_x, 0)}` }, c);
        svg('line', { class: 'mini__now', x1: X(d.base.pallets_per_stop), x2: X(d.base.pallets_per_stop), y1: T, y2: CH - B }, c);
        svg('text', { class: 'mini__now-t', x: X(d.base.pallets_per_stop) + 4, y: T + 8, text: `bakery example: ${fmt(d.base.pallets_per_stop, 0)}` }, c);
        svg('path', { class: 'mini__line', d: pts.map((p, k) => `${k ? 'L' : 'M'}${X(p.x).toFixed(1)} ${Y(p.x_max).toFixed(1)}`).join('') }, c);
        for (const p of pts) svg('title', { text: `${fmt(p.x, 2)} pallets per stop: X max ${chf(p.x_max)}` }, svg('circle', { class: 'mini__pt', cx: X(p.x), cy: Y(p.x_max), r: 2.6 }, c));
      });
      html('p', { class: 'pp-pair__h', text: 'Last-mile cost per pallet by arrival hub' }, right);
      const h = D.hubs;
      if (h) {
        const opts = [...h.single, ...h.combined.filter(o => o.label === h.best)].sort((a, b) => a.cost_per_eup - b.cost_per_eup);
        const max = Math.max(...opts.map(o => o.cost_per_eup));
        opts.forEach((o, i) => {
          const isBest = o.label === h.best;
          barRow(right, `${isBest ? '<b>' : ''}${o.label.replace('Hub Zürich ', '').replace('First-section hubs together', `${o.hubs.length} hubs together`)}${isBest ? '</b>' : ''}`,
            o.cost_per_eup / max, isBest ? 'var(--text)' : o.hubs[0] === hub.id ? 'var(--accent)' : 'var(--faint)', fmt(o.cost_per_eup, 2), i * 70);
        });
        if (D.hubOpt) legend(D.hubOpt.hubs.map(hid => [D.hubColor(hid), `served from ${hubNodes.find(n => n.id === hid)?.label.replace('Hub Zürich ', '') || hid} (${fmt(D.hubOpt.per_hub[hid].stops)} stops)`, 'dot']));
      } else html('div', { class: 'empty', text: 'Hub comparison is being solved.' }, right);
      const be = D.bund?.steps?.filter(s => s.saving_pct > 0.05).map(s => `−${fmt(s.saving_pct, 0)} %`).join(', ');
      noteP(`${be ? `Bundling steps: ${be}. ` : ''}Map: every customer coloured by the hub that serves it when the first-section hubs are open together.`);
    },
  };

  function breakeven() {
    const key = JSON.stringify(state.request);
    if (!D.be.has(key)) D.be.set(key, api.breakeven(state.request).catch(e => { D.be.delete(key); throw e; }));
    return D.be.get(key);
  }

  // ── tooltip on customers and hubs ───────────────────────────────────────
  svgEl.addEventListener('mousemove', ev => {
    const el = ev.target.closest?.('.cust');
    if (!el || getComputedStyle(el).opacity < 0.05) { tip.hidden = true; return; }
    const c = customers[+el.dataset.i], box = svgEl.parentElement.getBoundingClientRect();
    tip.innerHTML = `<b>${c.name || c.id}</b><br>${SECTORS[c.sector].label}${c.district ? ` · ${c.district.replace('kreis_', 'Kreis ')}` : ''}` +
      `<br>window ${(c.windows || []).map(w => `${clock(w[0])}–${clock(w[1])}`).join(', ')}` +
      (c.arrive ? `<br>planned ${clock(c.arrive)} by ${VEHICLES[c.vehicle].label.toLowerCase()}` : '');
    tip.hidden = false;
    const x = ev.clientX - box.left, y = ev.clientY - box.top;
    tip.style.left = `${Math.max(4, x + 14 + tip.offsetWidth > box.width ? x - tip.offsetWidth - 14 : x + 14)}px`;
    tip.style.top = `${Math.max(4, y - tip.offsetHeight - 10)}px`;
  });
  svgEl.addEventListener('mouseleave', () => { tip.hidden = true; });

  // ── step activation ─────────────────────────────────────────────────────
  let current = null;
  const activate = (name, force = false) => {
    if (name === current && !force) return;
    current = name;
    steps.forEach(s => s.classList.toggle('is-active', s.dataset.step === name));
    resetView();
    try { STEPS[name]?.(); } catch (e) { console.error(`[story:${name}]`, e); html('div', { class: 'error-box', text: `This step could not be drawn: ${e.message}` }, panel); }
    window.renderTex?.(panel);
  };
  let io = null;
  const mobile = window.matchMedia('(max-width: 900px)');
  const observe = () => {
    io?.disconnect();
    io = new IntersectionObserver(entries => {
      for (const e of entries) if (e.isIntersecting) activate(e.target.dataset.step);
    }, { rootMargin: mobile.matches ? '-72% 0px -27% 0px' : '-45% 0px -45% 0px' });
    steps.forEach(s => io.observe(s));
  };
  mobile.addEventListener('change', observe);
  fill();
  activate(steps[0].dataset.step);
  observe();
  const refresh = () => { fill(); if (current) activate(current, true); };
  let first = true;
  subscribe(() => { if (first) { first = false; return; } refresh(); });

  // slower data: solved tours, the three-way comparison, bundling steps, hub options (all cached on the server)
  const body = { shippers: sc.shippers.map(s => s.shipper_id), road_fleet: { truck18_diesel: 40, van35_diesel: 40 },
    cst_fleet: { van35_bev: 40, 'van35_bev:reefer': 40, cargobike_bev: 40 }, hubs: [hub.id], runtime_s: 6 };
  const USES = { route: ['windows', 'vehicles', 'tours'], cmp: ['today', 'tours', 'answer'], bund: ['bundling', 'payoff'], hubs: ['payoff'] };
  const arrive = (key, promise, after) => promise.then(v => {
    D[key] = v; after?.(); fill();
    if (USES[key].includes(current)) activate(current, true);
  }).catch(e => console.warn(`[story] ${key} not available:`, e.message));
  // One request at a time, with a retry: the API shares one SQLite connection and can answer 5xx when calls overlap.
  const retry = (fn, n = 2) => fn().catch(e => (n > 0 ? new Promise(r => setTimeout(r, 800)).then(() => retry(fn, n - 1)) : Promise.reject(e)));
  (async () => {
    await arrive('route', retry(() => routedCase(CASE)), () => { buildRings(); buildLmRoutes(); });
    await arrive('cmp', retry(() => post(`/api/compare/${CASE}`, body)), buildTruckRoutes);
    await arrive('bund', retry(() => api.bundling(CASE)));
    await arrive('hubs', retry(() => hubOptions(CASE)), buildHubColors);
    const d = await retry(breakeven).catch(() => null);
    if (d) { D.be.set('base', d); fill(); }
  })();
}

/** Legend of honesty labels (how to read the tags), used once on the page. */
export function originLegend(host) {
  if (!host) return;
  clear(host);
  html('b', { text: 'How to read the labels:' }, host);
  for (const [o, help] of [['cst', 'from the CST data pack'], ['research', 'public source'], ['assumption', 'our assumption, with a range'],
    ['derived', 'computed by an equation'], ['live', 'computed live by the model'], ['illustrative', 'schematic']]) {
    const s = html('span', {}, host);
    s.appendChild(originTag(o));
    html('span', { class: 'small', text: ` ${help}` }, s);
  }
}
