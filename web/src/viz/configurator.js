/**
 * 03 · The configurator: the model's options on the 3D map of Zürich. The user picks the partners
 * (shippers, customer types, carriers), includes or excludes candidate sites (click a site, or add
 * one anywhere on the map), sets budget, number of warehouses, price discount and horizon, and
 * presses Optimise. POST /api/design returns the warehouses to open, the tours, who is served, the
 * P&L and a ranking of the partners; the same response fills the "Handbook deliverables" block.
 * The base scenario's optimum (pre-computed) is shown on load. No number here is computed in the
 * browser except sums and differences of API values.
 */
import { $, $$, html, clear, originTag } from '../lib/dom.js';
import { tokens } from '../lib/theme.js';
import { fmt, chf, clock, duration } from '../lib/format.js';
import { state, update } from '../lib/state.js';
import { createCityMap, cssVar, robustBox } from '../lib/citymap.js';
import { graphData, defaultDesign, runDesign, planTrips, termValue, planHours } from '../lib/design.js';
import { createNetMap, createClock, KIND_TOKEN, KIND_LABEL, TYPE_TOKENS, CARRIER_TOKENS, window2, esc, money } from './netmap.js';

const CHEAP_X = 10;                       // the second pre-computed scenario: main haul at CHF 10 per pallet
const FALLBACK = { max_depots: 1, budget_chf: 3000000, horizon_years: 10, price_discount: 0.1, runtime_s: 3, mainhaul_price_chf_eup: 25 };
const short = s => String(s).replace('Hub Zürich ', '');
const segShort = s => s.label.split('→')[0].trim();

export async function initConfigurator(root) {
  const ctl = $('#cfg-controls', root), custEl = $('#cfg-customers', root), partnersEl = $('#cfg-partners', root), statusEl = $('#cfg-status', root), resultEl = $('#cfg-result', root), delivEl = $('#cfg-deliverables', root);
  const box = $('.cfg__mapbox', root), legendEl = $('#cfg-legend', root), hud = $('#cfg-hud', root);

  let G;
  try { G = await graphData(); } catch (err) {
    clear(ctl);
    html('div', { class: 'error-box', text: `The model graph is not available (${err.message}). Start the API and reload.` }, ctl);
    return;
  }
  let city;
  try {
    city = await createCityMap($('#cfg-map', root), { attributionEl: $('#cfg-attr', root), extraAttribution: ['Customers, sites, street graph © OpenStreetMap contributors'] });
  } catch (err) {
    html('div', { class: 'error-box', style: 'margin:14px', text: `The real map could not start: ${err.message}.` }, $('#cfg-map', root));
    return;
  }
  const net = createNetMap(city, G, { tipEl: $('#cfg-tip', root), boxEl: box });
  const cityBox = robustBox(G.customers);
  city.fit(cityBox, 16, 0, { maxZoom: 13 });

  window.__configurator = { map: city.map, net };       // handy for demos and debugging in the console

  // ── state ──
  const TYPES = G.customer_types || [], CARRIERS = G.carriers || [];
  const typeVar = id => TYPE_TOKENS[Math.max(0, TYPES.findIndex(t => t.id === id)) % TYPE_TOKENS.length];
  const carrierVar = id => CARRIER_TOKENS[Math.max(0, CARRIERS.findIndex(c => c.id === id)) % CARRIER_TOKENS.length];
  const carrierOf = route => String(route.vehicle_id).split('|')[0];
  const DISTRICTS = [...new Set(G.customers.map(c => c.district).filter(Boolean))].sort((a, b) => Number(a.split('_')[1]) - Number(b.split('_')[1]));
  const WINDOWS = [...new Set(G.customers.map(c => window2(c.window)))].sort();
  const EUP_MAX = Math.ceil(Math.max(...G.customers.map(c => c.eup)));
  const kreis = d => String(d || '').replace('kreis_', 'Kreis ');
  const S = {
    defaults: null,                       // the default request as the server reports it
    sites: new Set(net.depots.map(d => d.id)), custom: [],
    segments: new Set(G.segments.map(s => s.id)), types: new Set(TYPES.map(t => t.id)), carriers: new Set(CARRIERS.map(c => c.id)),
    max_depots: FALLBACK.max_depots, budget_chf: FALLBACK.budget_chf, horizon_years: FALLBACK.horizon_years, price_discount: FALLBACK.price_discount,
    road_uplift: 0, carbon_chf_t: 0, reprice: false, reference: null, tour: null,
    premiums: {}, exact: false, mainhaulOverride: null, baseX: FALLBACK.mainhaul_price_chf_eup,
    // customer selection: filters (district, window, size) and per-customer overrides set by hand
    districts: new Set(DISTRICTS), win: '', eupMin: 0, eupMax: EUP_MAX, excluded: new Set(), required: new Set(), boxMode: false, brush: 'exclude', search: '',
    result: null, resultKey: null, show: 'best', adding: false, running: null, trips: new Map(), three: true,
  };
  const optionsOf = () => ({
    shippers: G.segments.map(s => s.id).filter(id => S.segments.has(id)),
    customer_types: S.types.size === TYPES.length ? null : TYPES.map(t => t.id).filter(id => S.types.has(id)),
    carriers: CARRIERS.map(c => c.id).filter(id => S.carriers.has(id)),
    candidate_ids: (S.custom.length || S.sites.size !== net.depots.length) ? [...net.depots.map(d => d.id).filter(id => S.sites.has(id)), ...S.custom.map(c => c.id)] : null,
    max_depots: S.max_depots, budget_chf: S.budget_chf, horizon_years: S.horizon_years, price_discount: S.price_discount, runtime_s: S.defaults?.runtime_s ?? FALLBACK.runtime_s,
    ...(S.exact ? { exact_depots: S.max_depots } : {}),
    ...(S.objective === 'volume' ? { objective: 'volume' } : {}),
    road_uplift: S.road_uplift, carbon_chf_t: S.carbon_chf_t, reprice: S.reprice,
    ...premiumOptions(),
    ...selectionOf(),
  });
  function premiumOptions() {
    const entries = Object.entries(S.premiums).filter(([id, rate]) => S.segments.has(id) && rate > 0);
    return entries.length ? { shipper_premiums: Object.fromEntries(entries) } : {};
  }
  /** Does the customer pass the segment filters (type, shipper, district)? These go to the API as lists. */
  const inScope = c => (c.segments || [c.segment]).some(id => S.segments.has(id)) && (!c.customer_type || S.types.has(c.customer_type)) && (!c.district || S.districts.has(c.district));
  /** Window and size filters have no API field: customers they remove are sent as exclude_customers. */
  const passFine = c => (!S.win || window2(c.window) === S.win) && c.eup >= S.eupMin - 1e-9 && c.eup <= S.eupMax + 1e-9;
  /** 'out' (filtered away) · 'excluded' (by hand) · 'must' (must be served) · 'in'. */
  const stateOf = c => (!inScope(c) || !passFine(c) ? 'out' : S.excluded.has(c.id) ? 'excluded' : S.required.has(c.id) ? 'must' : 'in');
  function selectionOf() {
    const out = {};
    if (S.districts.size !== DISTRICTS.length) out.districts = DISTRICTS.filter(d => S.districts.has(d));
    const ex = G.customers.filter(c => inScope(c) && (!passFine(c) || S.excluded.has(c.id))).map(c => c.id);
    const req = G.customers.filter(c => stateOf(c) === 'must').map(c => c.id);
    if (ex.length) out.exclude_customers = ex;
    if (req.length) out.require_customers = req;
    return out;
  }
  const isDefault = () => !!S.defaults && JSON.stringify(optionsOf()) === S.defaults.key;
  const isCheap = () => S.mainhaulOverride === CHEAP_X;
  const requestOf = () => {
    const defaults = S.defaults?.options || {};
    const req = Object.fromEntries(Object.entries(optionsOf()).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(defaults[k])));
    if (S.mainhaulOverride != null) req.overrides = { 'mainhaul.price_chf_eup': S.mainhaulOverride };
    return req;
  };
  const keyOf = req => JSON.stringify(req);
  const dirty = () => !S.result || keyOf(requestOf()) !== S.resultKey;
  const selected = () => G.customers.filter(c => { const st = stateOf(c); return st === 'in' || st === 'must'; });
  const valid = () => { const o = optionsOf(); return o.shippers.length && o.carriers.length && (o.customer_types === null || o.customer_types.length) && (o.candidate_ids === null || o.candidate_ids.length) && G.cst_hubs.some(h => h.stage === 'first_section' && S.sites.has(h.id)) && selected().length > 0; };
  const included = c => { const st = stateOf(c); return st === 'in' || st === 'must'; };

  function adopt(D) {
    const p = D.params || {};
    S.max_depots = p.max_depots ?? FALLBACK.max_depots; S.budget_chf = p.budget_chf ?? FALLBACK.budget_chf;
    S.horizon_years = p.horizon_years ?? FALLBACK.horizon_years; S.price_discount = p.price_discount ?? FALLBACK.price_discount;
    S.segments = new Set(D.shippers || G.segments.map(s => s.id));
    S.types = new Set(p.customer_types || TYPES.map(t => t.id));
    S.carriers = new Set(p.carriers || CARRIERS.map(c => c.id));
    S.sites = new Set(net.depots.map(d => d.id)); S.custom = [];
    S.road_uplift = 0; S.carbon_chf_t = 0; S.reprice = false;
    S.premiums = {}; S.exact = false; S.objective = 'profit'; S.mainhaulOverride = null; S.baseX = p.mainhaul_price_chf_eup ?? FALLBACK.mainhaul_price_chf_eup;
    S.districts = new Set(DISTRICTS); S.win = ''; S.eupMin = 0; S.eupMax = EUP_MAX; S.excluded = new Set(); S.required = new Set();
    S.defaults = { runtime_s: p.runtime_s ?? FALLBACK.runtime_s, key: null };
    S.defaults.options = optionsOf();
    S.defaults.key = JSON.stringify(S.defaults.options);
    S.defaults.sliders = [S.max_depots, S.budget_chf, S.horizon_years, S.price_discount];
  }

  // ── map ──
  const casing = () => (city.darkMap() ? '#0a0f15' : '#ffffff');
  const depotBase = d => (d.kind === 'cst_hub' ? { fill: '#ffffff', stroke: tokens().cst } : { fill: cssVar(KIND_TOKEN[d.kind] || '--muted'), stroke: casing() });
  const typeColor = c => cssVar(typeVar(c.customer_type));
  const simClock = createClock({ el: box, range: [4, 12], loopS: 46, onTick: t => {
    const active = net.setTime(t);
    const el = $('.cfg-clock__t', hud); if (el) el.textContent = clock(t);
    const sub = $('.cfg-clock__s', hud); if (sub) sub.textContent = `${active.length} on the road`;
  } });

  function camera(ms = 1500) {
    if (S.three) {
      // zoom 14 is the first level whose tiles carry every building
      const d = S.result?.best?.depots?.[0];
      city.move({ center: d ? [(d.lon + 2 * 8.536) / 3, (d.lat + 2 * 47.375) / 3] : [8.536, 47.376], zoom: 14.02, pitch: 60, bearing: -20 }, ms);
    } else {
      city.fit(cityBox, 16, ms, { maxZoom: 13 });
    }
  }
  function set3d(on) { S.three = on; net.set3d(on); camera(); drawMap(); }

  const BRUSH = { include: 'included', must: 'must-serve', exclude: 'excluded' };
  const custStyle = c => {
    const st = stateOf(c);
    if (st === 'out') return { color: tokens().faint, op: 0.18 };
    if (st === 'excluded') return { color: tokens().faint, op: 0.5, cross: true };
    return { color: typeColor(c), ring: st === 'must' ? tokens().text : null };
  };
  const boxBtn = () => html('button', { class: 'btn btn--ghost btn--sm cfg-box', type: 'button', 'aria-pressed': String(S.boxMode), text: 'Box select', title: 'Drag a rectangle on the map (or hold Shift and drag) to set every customer inside',
    onclick: () => setBoxMode(!S.boxMode) }, hud);
  function setBoxMode(on) {
    S.boxMode = on;
    if (on) { S.show = 'inputs'; S.adding = false; city.map.dragPan.disable(); city.map.touchZoomRotate.disable(); } else { city.map.dragPan.enable(); city.map.touchZoomRotate.enable(); }
    box.classList.toggle('is-boxing', on);
    status(); drawMap(); customersPanel();
  }
  function setCustomer(c, to) {
    S.excluded.delete(c.id); S.required.delete(c.id);
    if (to === 'exclude') S.excluded.add(c.id); else if (to === 'must') S.required.add(c.id);
  }
  const cycle = c => { const st = stateOf(c); if (st === 'out') return; setCustomer(c, st === 'in' ? 'must' : st === 'must' ? 'exclude' : 'include'); };

  // rectangle selection: Shift + drag, or plain drag while "Box select" is on (pointer events, so touch works too)
  {
    const canvas = city.map.getCanvasContainer(), rect = html('div', { class: 'cfg-rect', hidden: true }, box);
    let start = null;
    city.map.boxZoom.disable();
    const pos = e => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    canvas.addEventListener('pointerdown', e => {
      if (S.running || !(S.boxMode || e.shiftKey) || e.button > 0) return;
      start = pos(e); e.preventDefault(); e.stopPropagation();
      city.map.dragPan.disable();
      canvas.setPointerCapture?.(e.pointerId);
    }, true);
    canvas.addEventListener('pointermove', e => {
      if (!start) return;
      const [x, y] = pos(e);
      Object.assign(rect.style, { left: `${Math.min(x, start[0])}px`, top: `${Math.min(y, start[1])}px`, width: `${Math.abs(x - start[0])}px`, height: `${Math.abs(y - start[1])}px` });
      rect.hidden = false;
    }, true);
    const end = e => {
      if (!start) return;
      const [x, y] = pos(e), x0 = Math.min(x, start[0]), x1 = Math.max(x, start[0]), y0 = Math.min(y, start[1]), y1 = Math.max(y, start[1]);
      start = null; rect.hidden = true;
      if (!S.boxMode) city.map.dragPan.enable();
      if (x1 - x0 < 6 || y1 - y0 < 6) return;
      let n = 0;
      for (const c of G.customers) {
        if (stateOf(c) === 'out') continue;
        const p = city.map.project([c.lon, c.lat]);
        if (p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1) { setCustomer(c, S.brush); n++; }
      }
      if (n) { S.show = 'inputs'; changed(false); }
    };
    canvas.addEventListener('pointerup', end, true);
    canvas.addEventListener('pointercancel', () => { start = null; rect.hidden = true; if (!S.boxMode) city.map.dragPan.enable(); }, true);
  }

  function selectTour(index) {
    S.tour = index;
    const route = S.result?.best.routes[index];
    const output = $('#tour-detail', resultEl);
    if (output) output.textContent = route ? `${route.label} · ${fmt(route.eup, 2)} pallets · quoted ${chf(route.revenue / route.eup)}/pallet · attributable cost ${chf(route.attributable_cost)} · break-even quote ${chf(route.attributable_cost / route.eup)}/pallet · contribution ${chf(route.contribution)} before shared rent and capital.` : '';
    const select = $('#tour-choice', resultEl);
    if (select) select.value = index == null ? '' : String(index);
    drawMap();
  }

  function drawMap() {
    const showPlan = S.result && !dirty() && S.show !== 'inputs';
    clear(legendEl); clear(hud);
    const leg = (color, label, lineKey) => html('span', { html: `<i class="${lineKey ? '' : 'dot'}" style="background:${color}"></i>${esc(label)}` }, legendEl);
    const view3d = () => html('button', { class: 'btn btn--ghost btn--sm cfg-3d', type: 'button', 'aria-pressed': String(S.three), text: S.three ? '3D' : '2D', title: 'Switch between the tilted 3D city and the flat map',
      onclick: () => set3d(!S.three) }, hud);
    if (!showPlan) {
      simClock.enable(false); net.setArrivals(null);
      const maxCapex = Math.max(1, ...net.depots.map(d => d.capex_chf || 0));
      net.render({
        cust: custStyle,
        depot: d => (S.sites.has(d.id) || d.kind === 'custom' ? { ...depotBase(d), halo: d.kind === 'custom' } : { fill: casing(), stroke: tokens().muted, op: 0.35 }),
        depotNote: d => (d.kind === 'custom' ? 'your site · click to remove' : S.sites.has(d.id) ? 'offered to the solver · click to exclude' : 'excluded · click to include'),
        columns: d => (d.kind === 'custom' ? { h: 120, color: tokens().road } : S.sites.has(d.id) ? { h: 60 + 260 * (d.capex_chf || 0) / maxCapex, color: d.kind === 'cst_hub' ? tokens().cst : cssVar(KIND_TOKEN[d.kind] || '--muted') } : null),
        extraDepots: S.custom,
        markers: S.custom.map(c => ({ lon: c.lon, lat: c.lat, text: c.name, cls: 'map-chip--hub' })),
      });
      for (const t of TYPES) if (S.types.has(t.id)) leg(`var(${typeVar(t.id)})`, t.label);
      leg('var(--cst)', 'CST city hub'); leg('var(--lastmile)', `candidate site${S.three ? ' (column = investment)' : ''}`);
      leg('var(--text)', 'ring: must serve'); leg('var(--faint)', '× excluded');
      html('span', { class: 'status', text: S.adding ? 'Click the map to place your site' : S.boxMode ? `Drag a box: customers inside → ${BRUSH[S.brush]}` : 'Click a site or a customer to change it' }, hud);
      boxBtn(); view3d();
      return;
    }
    const plan = S.show === 'baseline' ? S.result.baseline : S.result.best;
    const opened = new Map(plan.depots.map(d => [d.id, d])), unserved = new Set(plan.unserved || []);
    const maxEup = Math.max(1, ...plan.depots.map(d => d.eup || 0));
    const trips = S.trips.get(plan);
    net.setArrivals(plan.routes);
    net.render({
      cust: c => (!included(c) ? (stateOf(c) === 'excluded' ? custStyle(c) : null) : unserved.has(c.id) || !plan.assignment?.[c.id] ? { color: tokens().faint, op: 0.5 } : { color: typeColor(c), ring: S.required.has(c.id) ? tokens().text : null }),
      custNote: c => (plan.assignment?.[c.id] ? `${fmt(plan.delivered_eup_by_stop?.[c.id] ?? c.eup, 2)} pallets delivered of ${fmt(c.eup, 2)}` : 'No delivery in this plan'),
      depot: d => (opened.has(d.id) ? { fill: tokens().accent, stroke: '#ffffff', halo: true } : S.sites.has(d.id) || d.kind === 'custom' ? { ...depotBase(d), op: 0.3 } : null),
      depotNote: d => (opened.has(d.id) ? `opened by the solver · ${fmt(opened.get(d.id).eup, 0)} pallets a day` : 'offered, not opened'),
      columns: d => (opened.has(d.id) ? { h: 90 + 330 * (opened.get(d.id).eup || 0) / maxEup, color: tokens().accent } : null),
      extraDepots: S.custom,
      onRoute: S.show === 'best' ? selectTour : null,
      routes: trips ? { trips: trips.filter(t => S.show !== 'best' || S.tour == null || t.ri === S.tour), color: t => cssVar(carrierVar(carrierOf(t.route))), op: 0.8 } : null, clock: true,
      markers: plan.depots.map(d => ({ lon: d.lon, lat: d.lat, text: `${short(d.name)} · ${fmt(d.eup, 0)} pal/day`, cls: 'map-chip--hub' })),
    });
    const used = new Set((plan.routes || []).map(carrierOf));
    for (const c of CARRIERS) if (used.has(c.id)) leg(`var(${carrierVar(c.id)})`, c.label, true);
    for (const t of TYPES) if (S.types.has(t.id)) leg(`var(${typeVar(t.id)})`, t.label);
    leg('var(--faint)', `not served (${fmt(plan.unserved?.length || 0)})`);
    html('span', { class: 'hud__clock num cfg-clock__t', text: clock(simClock.time) }, hud);
    html('span', { class: 'status cfg-clock__s', text: trips ? '' : 'snapping tours to streets…' }, hud);
    if (!simClock.still) {
      const b = html('button', { class: 'btn btn--ghost btn--sm cfg-clock__b', type: 'button', text: simClock.playing ? 'Pause' : 'Play',
        onclick: () => { simClock.play(!simClock.playing); b.textContent = simClock.playing ? 'Pause' : 'Play'; } }, hud);
    }
    view3d();
    const range = planHours(plan);
    simClock.setRange(range);
    if (simClock.still) simClock.seek(Math.min(range[1], range[0] + 2.5)); else if (simClock.time <= range[0] || simClock.time >= range[1]) simClock.seek(range[0] + 0.5);
    simClock.enable(true);
    if (!trips) planTrips(plan).then(r => { S.trips.set(plan, r.trips); if (S.result && (S.result.best === plan || S.result.baseline === plan)) drawMap(); });
  }

  net.onDepotClick = id => {
    if (S.running) return;
    if (id.startsWith('custom:')) S.custom = S.custom.filter(c => c.id !== id);
    else if (S.sites.has(id)) S.sites.delete(id); else S.sites.add(id);
    changed();
  };
  net.onCustomerClick = id => {
    const c = net.nodeById.get(id);
    if (S.running || S.adding || !c) return;
    cycle(c); S.show = 'inputs';
    changed(false);
  };
  net.onMapClick = ll => {
    if (!S.adding || S.running) return;
    S.adding = false;
    const lat = ll.lat.toFixed(5), lon = ll.lng.toFixed(5);
    S.custom.push({ id: `custom:${lat},${lon}`, name: `Your site ${S.custom.length + 1}`, kind: 'custom', lat: Number(lat), lon: Number(lon) });
    changed();
  };

  // ── controls ──
  const check = (host, on, labelHtml, onChange, extra = '') => {
    const l = html('label', { class: 'cfg-check' }, host);
    const input = html('input', { type: 'checkbox' }, l);
    input.checked = on;
    input.addEventListener('change', () => onChange(input.checked));
    html('span', { class: 'cfg-check__l', html: labelHtml }, l);
    if (extra) html('span', { class: 'cfg-check__x num', html: extra }, l);
    return l;
  };
  function controls() {
    clear(ctl);
    const group = (titleText, hint) => {
      const g = html('fieldset', { class: 'cfg-group' }, ctl);
      html('legend', { text: titleText }, g);
      if (hint) html('p', { class: 'cfg-hint', text: hint }, g);
      return g;
    };

    const g0 = group('Scenario', 'Start with one warehouse. Compare a cheaper funicular fee or adjust the market prices below.');
    const tabs = html('div', { class: 'tabs tabs--sm cfg-scen', role: 'tablist', 'aria-label': 'Main-haul price' }, g0);
    for (const [cheap, label] of [[false, `Base scenario (CST main haul CHF ${S.baseX != null ? fmt(S.baseX, 0) : '…'}/pallet)`], [true, `Cheaper main haul (CHF ${CHEAP_X})`]]) {
      html('button', { type: 'button', role: 'tab', 'aria-selected': String(cheap ? isCheap() : S.mainhaulOverride == null), text: label, disabled: !!S.running,
        onclick: () => { if (cheap ? isCheap() : S.mainhaulOverride == null) return; S.mainhaulOverride = cheap ? CHEAP_X : null; controls(); optimise(); } }, tabs);
    }

    const gs = html('details', { class: 'cfg-detail' }, ctl);
    html('summary', { text: 'Candidate sites' }, gs);
    for (const d of net.depots) {
      check(gs, S.sites.has(d.id), `<i class="dot" style="background:var(${KIND_TOKEN[d.kind] || '--muted'})"></i> ${esc(short(d.name))}<small>${esc(KIND_LABEL[d.kind] || d.kind)} · ${fmt(d.capacity_eup_day)} pal/day</small>`,
        on => { if (on) S.sites.add(d.id); else S.sites.delete(d.id); changed(false); }, `${money(d.capex_chf)}<small>+ ${money(d.rent_chf_year)}/yr</small>`);
    }
    for (const c of S.custom) {
      check(gs, true, `<i class="dot" style="background:var(--road)"></i> ${esc(c.name)}<small>${c.lat.toFixed(4)}, ${c.lon.toFixed(4)} · cost set by the model</small>`,
        () => { S.custom = S.custom.filter(x => x.id !== c.id); changed(); });
    }
    html('button', { class: 'btn btn--ghost btn--sm', type: 'button', 'aria-pressed': String(S.adding), text: S.adding ? 'Click the map… (cancel)' : '+ Add a site on the map',
      onclick: () => { S.adding = !S.adding; S.show = 'inputs'; if (S.adding && S.three) { S.three = false; net.set3d(false); camera(600); } controls(); status(); drawMap(); box.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } }, gs);

    const gp = group('Investment and price');
    const slider = (label, key, min, max, step, show) => {
      const w = html('label', { class: 'cfg-slider' }, gp);
      const head = html('span', { class: 'cfg-slider__h', html: `<span>${label}</span><b class="num">${show(S[key])}</b>` }, w);
      const input = html('input', { class: 'slider', type: 'range', min, max, step, value: S[key] }, w);
      input.addEventListener('input', () => { S[key] = Number(input.value); previewPrices(); $('b', head).textContent = show(S[key]); });
      input.addEventListener('change', () => changed(false));
    };
    slider('Direct-road cost increase', 'road_uplift', 0, 1, 0.05, v => fmt(v * 100) + '%');
    slider('Additional carbon price', 'carbon_chf_t', 0, 1000, 25, v => chf(v, 0) + ' / tCO₂e');
    check(gp, S.reprice, 'Reprice shipper quotes against the road benchmark', on => { S.reprice = on; changed(false); });
    html('p', { class: 'cfg-hint', id: 'price-preview', 'aria-live': 'polite' }, gp);
    previewPrices();
    slider('Warehouses', 'max_depots', 1, 6, 1, v => (S.exact ? `exactly ${fmt(v)}` : `at most ${fmt(v)}`));
    const obj = html('div', { class: 'tabs tabs--sm', role: 'tablist', 'aria-label': 'Objective' }, gp);
    for (const [val, label] of [['profit', 'Max profit (operator)'], ['volume', 'Max volume (CST: fill the funicular)']]) {
      html('button', { type: 'button', role: 'tab', 'aria-selected': String((S.objective || 'profit') === val), text: label, disabled: !!S.running,
        onclick: () => { S.objective = val; controls(); changed(false); } }, obj);
    }
    html('p', { class: 'cfg-hint', text: 'Volume mode ranks feasible plans by pallets delivered, with daily profit as the tie-breaker.' }, gp);
    const ex = html('label', { class: 'cfg-check cfg-check--inline' }, gp);
    const exIn = html('input', { type: 'checkbox', checked: !!S.exact }, ex);
    ex.append(' Open exactly this many (compare 2 or 3 warehouses even if fewer would earn more)');
    exIn.addEventListener('change', () => { S.exact = exIn.checked; controls(); changed(false); });
    {
      const w = html('label', { class: 'cfg-slider' }, gp);
      const cur = () => (S.mainhaulOverride ?? S.baseX ?? FALLBACK.mainhaul_price_chf_eup);
      const head = html('span', { class: 'cfg-slider__h', html: `<span>Assumed CST fee per pallet</span><b class="num">CHF ${fmt(cur(), 0)}</b>` }, w);
      const input = html('input', { class: 'slider', type: 'range', min: 0, max: 60, step: 1, value: cur() }, w);
      input.addEventListener('input', () => { $('b', head).textContent = `CHF ${fmt(Number(input.value), 0)}`; });
      input.addEventListener('change', () => { const v = Number(input.value); S.mainhaulOverride = v === S.baseX ? null : v; controls(); changed(false); });
    }
    html('p', { class: 'cfg-hint', text: 'The operator pays CST for the underground leg from Härkingen to the Zürich distribution hub. Handling and final delivery are separate costs.' }, gp);
    slider('Upfront investment budget', 'budget_chf', 0, 10000000, 250000, v => money(v));
    slider('Price discount vs today\'s cost', 'price_discount', 0, 0.3, 0.01, v => `${fmt(v * 100, 0)} %`);
    slider('Horizon for NPV', 'horizon_years', 3, 20, 1, v => `${fmt(v)} years`);
    html('p', { class: 'cfg-hint', text: 'Shippers, customer types and carriers are chosen in the ranked tables next to the map.' }, gp);

    const run = html('div', { class: 'cfg-run' }, ctl);
    html('button', { class: 'btn cfg-run__go', type: 'button', text: S.running ? 'Optimising…' : 'Run search', disabled: !!S.running || !valid(), onclick: optimise }, run);
    html('button', { class: 'btn btn--ghost btn--sm cfg-run__reset', type: 'button', text: 'Reset to base scenario', disabled: !!S.running || !S.defaults || (isDefault() && S.mainhaulOverride == null),
      onclick: () => { defaultDesign().then(D => { adopt(D); setResult(D); }).catch(() => {}); } }, run);
    if (!valid()) html('p', { class: 'cfg-hint', text: 'Pick a first-section CST hub, one shipper, one customer type, one carrier and one customer.' }, run);
  }

  function previewPrices() {
    const el = $('#price-preview', ctl), t = S.result?.deliverables?.tco;
    if (!el || !t || t.road_base_per_eup == null) return;
    const road = t.road_base_per_eup * (1 + S.road_uplift) + t.road_co2_per_eup * S.carbon_chf_t / 1000;
    const carbonDelta = (S.carbon_chf_t - S.result.params.carbon_chf_t) * t.hub_co2_per_eup / 1000;
    const ceiling = road - t.hub_chain_excl_mainhaul_per_eup - carbonDelta;
    el.textContent = `Last completed tours at these prices · road ${chf(road)}/pallet · CST carbon charge ${chf(t.hub_co2_per_eup * S.carbon_chf_t / 1000)}/pallet · road-parity main haul ${chf(ceiling)}/pallet. Optimise to search again.`;
  }

  function changed(rebuild = true) {
    if (rebuild) controls(); else {
      const go = $('.cfg-run__go', ctl); if (go) go.disabled = !!S.running || !valid();
      const reset = $('.cfg-run__reset', ctl); if (reset) reset.disabled = !!S.running || !S.defaults || (isDefault() && S.mainhaulOverride == null);
    }
    status(); drawMap(); partners(); customersPanel(); writeUrl();
  }

  // ── run ──
  function status(error) {
    clear(statusEl);
    if (S.running) {
      clearInterval(S.running.timer);
      const el = html('div', { class: 'cfg-status cfg-status--run', role: 'status' }, statusEl);
      html('span', { class: 'cfg-spin', 'aria-hidden': 'true' }, el);
      const t = html('span', { html: 'Solving… <b class="num">0:00</b> <span class="muted">A new configuration takes about 1–3 minutes: every tried set of warehouses is a full PyVRP run. The two scenarios are pre-computed.</span>' }, el);
      html('button', { class: 'btn btn--ghost btn--sm', type: 'button', text: 'Cancel', onclick: () => S.running?.abort.abort() }, el);
      const t0 = S.running.t0, b = $('b', t);
      S.running.timer = setInterval(() => { const s = Math.round((performance.now() - t0) / 1000); b.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; }, 1000);
      return;
    }
    if (error) { html('div', { class: 'error-box', text: error }, statusEl); if (!S.result) return; }
    if (!S.result) return;
    if (dirty()) {
      const el = html('div', { class: 'cfg-status cfg-status--stale' }, statusEl);
      html('b', { text: 'Pending choices' }, el);
      html('span', { text: `${S.objective === 'volume' ? 'Volume' : 'Profit'} · ${S.exact ? 'exactly' : 'up to'} ${S.max_depots} sites · ${money(S.budget_chf)} · CHF ${fmt(S.mainhaulOverride ?? S.baseX)}/pallet · ${selected().length} selected stops. Results below are from the previous run.` }, el);
      html('button', { class: 'btn btn--sm', type: 'button', text: 'Optimise', disabled: !valid(), onclick: optimise }, el);
    } else {
      const el = html('div', { class: 'cfg-status' }, statusEl);
      const x = S.result.params?.mainhaul_price_chf_eup;
      html('b', { text: S.resultScenario === 'base' ? `Base scenario (CST main haul CHF ${fmt(x, 0)}/pallet)` : S.resultScenario === 'cheap' ? `Cheaper main haul (CHF ${fmt(x, 0)}/pallet)` : `Your configuration (main haul CHF ${fmt(x, 0)}/pallet)` }, el);
      el.appendChild(originTag('live', !S.result.cached ? 'solved now' : S.resultScenario === 'custom' ? 'cached result' : 'pre-computed plan'));
      html('span', { class: 'muted', text: 'Map shows' }, el);
      const tabs = html('span', { class: 'tabs tabs--sm', role: 'tablist' }, el);
      for (const [k, label] of [['best', 'Optimised plan'], ['baseline', S.result.baseline?.label || 'Baseline'], ['inputs', 'Options']]) {
        html('button', { type: 'button', role: 'tab', 'aria-selected': String(S.show === k), text: label, onclick: () => { S.show = k; status(); drawMap(); } }, tabs);
      }
    }
  }

  async function optimise() {
    if (S.running || !valid()) return;
    const req = requestOf(), key = keyOf(req), scenario = isDefault() && !S.exact ? (isCheap() ? 'cheap' : (S.mainhaulOverride == null ? 'base' : 'custom')) : 'custom';
    S.running = { abort: new AbortController(), t0: performance.now(), timer: 0 };
    S.adding = false;
    if (S.boxMode) { S.boxMode = false; city.map.dragPan.enable(); city.map.touchZoomRotate.enable(); box.classList.remove('is-boxing'); }
    controls(); status(); partners(); customersPanel();
    let err = null;
    try {
      const D = scenario === 'base' ? await defaultDesign() : await runDesign(req, S.running.abort.signal);
      clearInterval(S.running.timer); S.running = null;
      setResult(D, key, scenario);
      return;
    } catch (e) {
      err = e.name === 'AbortError' ? 'Cancelled. The previous result is still shown.' : `The solver did not answer: ${e.message}`;
    }
    clearInterval(S.running.timer); S.running = null;
    controls(); status(err); drawMap(); partners(); customersPanel();
  }

  function setResult(D, key = keyOf(requestOf()), scenario = 'base') {
    S.tour = null;
    S.result = D; S.resultKey = key; S.resultScenario = scenario; S.show = 'best';
    controls(); status(); camera(); drawMap(); partners(); customersPanel(); results(); deliverables(); writeUrl();
  }

  // ── customer selection: filters, summary, searchable list ──
  function customersPanel() {
    clear(custEl);
    const sel = selected(), must = sel.filter(c => S.required.has(c.id)), byHand = G.customers.filter(c => stateOf(c) === 'excluded');
    const sum = (list, f) => list.reduce((a, c) => a + f(c), 0);
    const head = html('div', { class: 'panel__head' }, custEl);
    html('h3', { text: 'Customer selection' }, head);
    const tg = html('span', { class: 'pp-tags' }, head);
    tg.appendChild(originTag('research', 'addresses: OSM')); tg.appendChild(originTag('assumption', 'volumes, windows'));
    html('p', { class: 'panel__sub', text: 'Segment the customers with the filters, then fine-tune on the map: click a customer to cycle included → must serve → excluded, or drag a box.' }, custEl);

    // filters
    const filters = html('div', { class: 'cfg-filters' }, custEl);
    const chips = (label, items, set, text, count, onAll) => {
      const row = html('div', { class: 'cfg-filter' }, filters);
      html('span', { class: 'cfg-filter__l', text: label }, row);
      const wrap = html('div', { class: 'cfg-chips' }, row);
      for (const it of items) {
        html('button', { class: 'cfg-chip', type: 'button', 'aria-pressed': String(set.has(it)), disabled: !!S.running, html: `${text(it)} <small class="num">${fmt(count(it))}</small>`,
          onclick: () => { if (set.has(it)) set.delete(it); else set.add(it); changed(); } }, wrap);
      }
      html('button', { class: 'cfg-chip cfg-chip--all', type: 'button', disabled: !!S.running, text: set.size === items.length ? 'none' : 'all',
        onclick: () => { if (set.size === items.length) set.clear(); else for (const it of items) set.add(it); onAll?.(); changed(); } }, wrap);
    };
    const n = f => G.customers.filter(f).length;
    chips('Type', TYPES.map(t => t.id), S.types, id => `<i class="dot" style="background:var(${typeVar(id)})"></i> ${esc(TYPES.find(t => t.id === id).label)}`, id => n(c => c.customer_type === id));
    chips('Shipper', G.segments.map(s => s.id), S.segments, id => esc(segShort(net.segById.get(id))), id => n(c => (c.segments || [c.segment]).includes(id)));
    chips('District', DISTRICTS, S.districts, d => esc(kreis(d)), d => n(c => c.district === d));
    const row = html('div', { class: 'cfg-filter' }, filters);
    html('span', { class: 'cfg-filter__l', text: 'Window' }, row);
    const fine = html('div', { class: 'cfg-chips' }, row);
    const selWin = html('select', { class: 'cfg-select', 'aria-label': 'Delivery window', disabled: !!S.running }, fine);
    html('option', { value: '', text: 'any delivery window' }, selWin);
    for (const w of WINDOWS) html('option', { value: w, text: `${w} (${fmt(n(c => window2(c.window) === w))})` }, selWin);
    selWin.value = S.win;
    selWin.addEventListener('change', () => { S.win = selWin.value; changed(); });
    html('span', { class: 'cfg-filter__l cfg-filter__l--in', text: 'Size' }, fine);
    const num = (key, label) => {
      const i = html('input', { class: 'cfg-num', type: 'number', min: 0, max: EUP_MAX, step: 0.1, value: S[key], 'aria-label': label, disabled: !!S.running }, fine);
      i.addEventListener('change', () => { S[key] = Math.max(0, Math.min(EUP_MAX, Number(i.value) || 0)); if (S.eupMin > S.eupMax) S.eupMax = S.eupMin; changed(); });
    };
    num('eupMin', 'Smallest drop in pallets'); html('span', { class: 'small muted', text: 'to' }, fine); num('eupMax', 'Largest drop in pallets');
    html('span', { class: 'small muted', text: 'pallets per day' }, fine);

    // map tools
    const tools = html('div', { class: 'controls cfg-tools' }, custEl);
    const tool = (text, title, fn, pressed) => html('button', { class: 'btn btn--ghost btn--sm', type: 'button', text, title, disabled: !!S.running, 'aria-pressed': pressed == null ? null : String(pressed), onclick: fn }, tools);
    tool('Box select', 'Drag a rectangle on the map; Shift + drag works without this switch', () => { setBoxMode(!S.boxMode); if (S.boxMode) box.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }, S.boxMode);
    const brush = html('span', { class: 'tabs tabs--sm', role: 'tablist', 'aria-label': 'What a box does' }, tools);
    for (const [k, label] of [['include', 'box includes'], ['must', 'box = must serve'], ['exclude', 'box excludes']]) {
      html('button', { type: 'button', role: 'tab', 'aria-selected': String(S.brush === k), text: label, onclick: () => { S.brush = k; status(); drawMap(); customersPanel(); } }, brush);
    }
    tool('Only those in view', 'Exclude every customer outside the current map view', () => {
      const cv = city.map.getCanvas(), w = cv.clientWidth, h = cv.clientHeight;
      for (const c of G.customers) { if (stateOf(c) === 'out') continue; const p = city.map.project([c.lon, c.lat]); if (p.x < 0 || p.y < 0 || p.x > w || p.y > h) setCustomer(c, 'exclude'); else if (S.excluded.has(c.id)) setCustomer(c, 'include'); }
      S.show = 'inputs'; changed();
    });
    tool('Invert', 'Swap included and excluded customers', () => { for (const c of G.customers) { const st = stateOf(c); if (st === 'excluded') setCustomer(c, 'include'); else if (st !== 'out') setCustomer(c, 'exclude'); } S.show = 'inputs'; changed(); });
    tool('Clear', 'Forget every customer set by hand (must-serve and excluded)', () => { S.excluded.clear(); S.required.clear(); changed(); });
    const copy = tool('Copy link', 'Copy a link that reopens this selection', async () => {
      try { await navigator.clipboard.writeText(window.location.href); copy.textContent = 'Link copied'; } catch { copy.textContent = 'Copy the address bar'; }
      setTimeout(() => { copy.textContent = 'Copy link'; }, 1600);
    });

    // summary
    const kp = html('dl', { class: 'cfg-kpis cfg-kpis--sm' }, custEl);
    const k = (label, value, sub = '') => html('div', { html: `<dt>${label}</dt><dd class="num">${value}</dd><small>${sub}</small>` }, kp);
    k('Selected customers', `${fmt(sel.length)} / ${fmt(G.customers.length)}`, TYPES.map(t => [t, sel.filter(c => c.customer_type === t.id).length]).filter(x => x[1]).map(([t, m]) => `${fmt(m)} ${esc(t.label.toLowerCase())}`).join(' · '));
    k('Pallets per day', fmt(sum(sel, c => c.eup), 0), `${fmt(sum(sel, c => c.eup) / Math.max(1, sel.length), 2)} per customer`);
    k('Revenue per day if all are served', chf(sum(sel, c => c.revenue_chf), 0), 'at the price in the model graph');
    k('Set by hand', `${fmt(must.length)} must · ${fmt(byHand.length)} out`, 'ring = must serve, × = excluded');

    // what the optimiser did with the selection (only while the result belongs to these inputs)
    const plan = S.result && !dirty() ? S.result.best : null;
    const dropped = plan ? new Set(plan.unserved || []) : null;
    if (plan) {
      const lost = sel.filter(c => dropped.has(c.id) || !plan.assignment?.[c.id]);
      const byType = TYPES.map(t => [t.label.toLowerCase(), lost.filter(c => c.customer_type === t.id).length]).filter(x => x[1]);
      html('p', { class: 'cfg-why', html: lost.length
        ? `<b>The plan leaves ${fmt(lost.length)} of ${fmt(sel.length)} selected stops unserved</b> (${byType.map(([l, m]) => `${fmt(m)} ${esc(l)}`).join(', ')}). The solver weighs revenue, costs and capacity. Mark a stop "must serve" to require the full order.`
        : `<b>The plan delivers to all ${fmt(sel.length)} selected stops.</b>` }, custEl);
    }

    // list
    const bar = html('div', { class: 'cfg-listbar' }, custEl);
    const search = html('input', { class: 'givens__filter cfg-search', type: 'search', placeholder: 'Search customers by name…', 'aria-label': 'Search customers by name', value: S.search }, bar);
    const only = html('select', { class: 'cfg-select', 'aria-label': 'Which customers to list' }, bar);
    for (const [v, t] of [['sel', 'selected'], ['must', 'must serve'], ['excluded', 'excluded by you'], ...(plan ? [['dropped', 'dropped by the optimiser']] : []), ['all', 'all in the filters']]) html('option', { value: v, text: t }, only);
    only.value = S.listMode && [...only.options].some(o => o.value === S.listMode) ? S.listMode : 'sel';
    const listEl = html('div', { class: 'cfg-list' }, custEl);
    const LABEL = { in: 'included', must: 'must serve', excluded: 'excluded' };
    const drawList = () => {
      clear(listEl);
      const q = S.search.trim().toLowerCase(), mode = only.value;
      const rows = G.customers.filter(c => {
        const st = stateOf(c);
        if (st === 'out') return false;
        if (q && !String(c.name || '').toLowerCase().includes(q)) return false;
        return mode === 'all' || (mode === 'sel' && st !== 'excluded') || (mode === 'must' && st === 'must') || (mode === 'excluded' && st === 'excluded')
          || (mode === 'dropped' && st !== 'excluded' && plan && (dropped.has(c.id) || !plan.assignment?.[c.id]));
      });
      const tb = html('table', { class: 'pp-table cfg-table' }, listEl);
      html('tr', { html: `<th>Customer</th><th>District</th><th>Pallets</th><th>Window</th>${plan ? '<th>Result</th><th>Allocated profit/day</th>' : ''}<th>Selection</th>` }, tb);
      for (const c of rows.slice(0, 60)) {
        const st = stateOf(c), served = plan ? !!plan.assignment?.[c.id] && !dropped.has(c.id) : null;
        const tr = html('tr', { class: st === 'excluded' ? 'is-off' : '', html: `<td><i class="dot" style="background:var(${typeVar(c.customer_type)})"></i> ${esc(c.name || 'Customer')}<small>${esc(segShort(net.segById.get(c.segment) || { label: c.segment }))}</small></td>
          <td class="n">${esc(kreis(c.district))}</td><td class="n">${fmt(c.eup, 2)}</td><td class="n">${window2(c.window)}</td>
          ${plan ? `<td class="n">${st === 'excluded' ? '<span class="muted">excluded by you</span>' : served ? `${fmt(plan.delivered_eup_by_stop?.[c.id] ?? c.eup, 2)} delivered` : '<span style="color:var(--warn)">unserved</span>'}</td><td class="n">${chf(S.result.ranking?.served_stops?.[c.id]?.contribution ?? 0)}</td>` : ''}` }, tb);
        html('button', { class: `cfg-state cfg-state--${st}`, type: 'button', text: LABEL[st], title: 'Click to cycle: included → must serve → excluded', disabled: !!S.running,
          onclick: () => { cycle(c); changed(false); } }, html('td', { class: 'n' }, tr));
      }
      html('p', { class: 'small muted', text: rows.length > 60 ? `Showing 60 of ${fmt(rows.length)}. Narrow the list with the search or the filters.` : `${fmt(rows.length)} customer${rows.length === 1 ? '' : 's'}.` }, listEl);
    };
    search.addEventListener('input', () => { S.search = search.value; drawList(); });
    only.addEventListener('change', () => { S.listMode = only.value; drawList(); });
    drawList();
  }

  // ── the configuration in the URL (?c=…), so a scenario can be shared ──
  const idx = new Map(G.customers.map((c, i) => [c.id, i]));
  function writeUrl() {
    if (!S.defaults) return;
    const o = {};
    const diff = (key, set, all) => { if (set.size !== all.length) o[key] = all.filter(x => set.has(x)); };
    diff('t', S.types, TYPES.map(t => t.id)); diff('s', S.segments, G.segments.map(x => x.id)); diff('k', S.carriers, CARRIERS.map(x => x.id));
    diff('d', S.districts, DISTRICTS); diff('j', S.sites, net.depots.map(d => d.id));
    if (S.custom.length) o.u = S.custom.map(c => [c.lat, c.lon]);
    if (S.win) o.w = S.win;
    if (S.eupMin > 0 || S.eupMax < EUP_MAX) o.z = [S.eupMin, S.eupMax];
    if (S.excluded.size) o.x = [...S.excluded].map(id => idx.get(id)).filter(i => i != null);
    if (S.required.size) o.r = [...S.required].map(id => idx.get(id)).filter(i => i != null);
    if (S.mainhaulOverride != null) o.m = S.mainhaulOverride;
    if (Object.keys(S.premiums).length) o.f = S.premiums;
    if (S.road_uplift) o.ru = S.road_uplift;
    if (S.carbon_chf_t) o.cp = S.carbon_chf_t;
    if (S.reprice) o.rp = 1;
    if (S.exact) o.e = 1;
    if (S.objective === 'volume') o.v = 1;
    const p = [S.max_depots, S.budget_chf, S.horizon_years, S.price_discount];
    if (JSON.stringify(p) !== JSON.stringify(S.defaults.sliders)) o.p = p;
    const url = new URL(window.location.href);
    if (Object.keys(o).length) url.searchParams.set('c', btoa(unescape(encodeURIComponent(JSON.stringify(o)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''));
    else url.searchParams.delete('c');
    try { window.history.replaceState(null, '', url); } catch { /* file:// */ }
  }
  /** Apply a shared configuration; returns true if there was one. */
  function readUrl() {
    const raw = new URL(window.location.href).searchParams.get('c');
    if (!raw) return false;
    try {
      const o = JSON.parse(decodeURIComponent(escape(atob(raw.replace(/-/g, '+').replace(/_/g, '/')))));
      const pick = (key, set) => { if (Array.isArray(o[key])) { set.clear(); for (const x of o[key]) set.add(x); } };
      pick('t', S.types); pick('s', S.segments); pick('k', S.carriers); pick('d', S.districts); pick('j', S.sites);
      if (Array.isArray(o.u)) S.custom = o.u.map(([lat, lon], i) => ({ id: `custom:${Number(lat).toFixed(5)},${Number(lon).toFixed(5)}`, name: `Your site ${i + 1}`, kind: 'custom', lat: Number(lat), lon: Number(lon) }));
      if (typeof o.w === 'string' && WINDOWS.includes(o.w)) S.win = o.w;
      if (Array.isArray(o.z)) { S.eupMin = Number(o.z[0]) || 0; S.eupMax = Number(o.z[1]) || EUP_MAX; }
      for (const i of Array.isArray(o.x) ? o.x : []) if (G.customers[i]) S.excluded.add(G.customers[i].id);
      for (const i of o.r || []) if (G.customers[i]) S.required.add(G.customers[i].id);
      S.mainhaulOverride = o.m ?? (typeof o.x === 'number' ? o.x : (o.c ? CHEAP_X : null));
      S.premiums = Object.fromEntries(Object.entries(o.f || {}).filter(([id, rate]) => G.segments.some(s => s.id === id) && Number.isFinite(rate) && rate > 0));
      S.road_uplift = Math.min(1, Math.max(0, Number(o.ru) || 0));
      S.carbon_chf_t = Math.min(1000, Math.max(0, Number(o.cp) || 0));
      S.reprice = !!o.rp;
      S.exact = !!o.e;
      S.objective = o.v ? 'volume' : 'profit';
      if (Array.isArray(o.p) && o.p.length === 4) [S.max_depots, S.budget_chf, S.horizon_years, S.price_discount] = o.p.map(Number);
      return true;
    } catch (err) { console.warn('[configurator] shared configuration could not be read', err); return false; }
  }

  // ── partners: shippers, customer types, carriers, ranked by the last result ──
  function partners() {
    clear(partnersEl);
    const R = S.result?.ranking, stale = dirty();
    const panel = (titleText, sub) => {
      const p = html('div', { class: 'panel cfg-partner' }, partnersEl);
      const h = html('div', { class: 'panel__head' }, p);
      html('h3', { text: titleText }, h);
      if (R) h.appendChild(originTag(stale ? 'illustrative' : 'live', stale ? 'ranking of the previous run' : 'ranked by the solver result'));
      html('p', { class: 'panel__sub', text: sub }, p);
      return html('table', { class: 'pp-table cfg-table cfg-rank' }, p);
    };
    const toggle = (set, id) => on => { if (on) set.add(id); else set.delete(id); changed(false); };
    const box = (td, set, id, label) => {
      const input = html('input', { type: 'checkbox', 'aria-label': `Include ${label}`, disabled: !!S.running }, td);
      input.checked = set.has(id);
      input.addEventListener('change', () => toggle(set, id)(input.checked));
    };
    const demandRows = (tb, items, ranked, set, dot, payer = false) => {
      html('tr', { html: `<th></th><th>#</th><th>Partner</th><th>Served</th><th>Pallets</th><th>Contribution/day</th><th>Margin</th>${payer ? '<th>Assumed premium<br>CHF/pallet</th>' : ''}` }, tb);
      const byId = new Map((ranked || []).map(r => [r.id, r]));
      const order = [...items].sort((a, b) => (byId.get(a.id)?.rank ?? 99) - (byId.get(b.id)?.rank ?? 99));
      let dropped = 0;
      for (const it of order) {
        const r = byId.get(it.id), isDropped = r && set.has(it.id) && r.customers_served === 0;
        if (isDropped) dropped++;
        const tr = html('tr', { class: !set.has(it.id) ? 'is-off' : isDropped ? 'is-dropped' : '' }, tb);
        box(html('td', {}, tr), set, it.id, it.label);
        tr.insertAdjacentHTML('beforeend', `<td class="n">${r ? r.rank : '–'}</td><td><i class="dot" style="background:${dot(it)}"></i> ${esc(it.label.split('→')[0].trim())}${isDropped ? ' <span class="tag tag--plain cfg-dropped">dropped</span>' : ''}</td>
          <td class="n">${r ? `${fmt(r.customers_served)} / ${fmt(r.customers_total)}` : `– / ${fmt(it.customers)}`}</td><td class="n">${r ? fmt(r.eup, 0) : fmt(it.eup_per_day, 0)}</td>
          <td class="n">${r && r.customers_served ? chf(r.contribution, 0) : '–'}</td><td class="n">${r?.margin_pct != null ? `${fmt(r.margin_pct, 0)} %` : '–'}</td>`);
        if (payer) {
          const input = html('input', { type: 'number', min: 0, step: 'any', value: S.premiums[it.id] || 0,
            style: 'width:5em', disabled: !!S.running || !set.has(it.id), 'aria-label': `Assumed premium per pallet for ${it.label}` }, html('td', {}, tr));
          input.addEventListener('change', () => {
            if (!input.reportValidity()) { input.value = S.premiums[it.id] || 0; return; }
            if (input.valueAsNumber > 0) S.premiums[it.id] = input.valueAsNumber;
            else delete S.premiums[it.id];
            changed(false);
          });
        }
      }
      return dropped;
    };
    const why = n => (n ? `${fmt(n)} received no deliveries in this plan.` : '');

    const t1 = panel('Versender (shippers)', 'Test the extra CHF a shipper might pay per delivered pallet. The base case assumes zero. Enter one blended fee covering every delivered pallet for that payer, then optimise. A conditional fee needs a matching service guarantee.');
    const d1 = demandRows(t1, G.segments, R?.shippers, S.segments, it => `var(${net.segVar(it.id)})`, true);
    if (d1) html('button', { class: 'btn btn--ghost btn--sm', type: 'button', text: 'Why these shippers were dropped',
      onclick: () => { const audit = document.getElementById('cfg-shipper-decisions'); if (audit) { audit.open = true; audit.scrollIntoView({ block: 'center' }); } } }, t1.parentNode);

    const t2 = panel('Customers (types)', 'Which kinds of receivers to deliver to.');
    const d2 = demandRows(t2, TYPES, R?.customer_types, S.types, it => `var(${typeVar(it.id)})`);
    if (d2) html('p', { class: 'cfg-why', text: why(d2) }, t2.parentNode);

    const t3 = panel('Transporteure (carriers)', 'Logistics partners that drive the last mile. Rates are the data-pack rates plus each carrier\'s markup.');
    html('tr', { html: '<th></th><th>#</th><th>Partner</th><th>Tours</th><th>Pallets</th><th>CHF/pallet</th><th>kg CO₂e/pallet</th>' }, t3);
    const byId = new Map((R?.carriers || []).map(r => [r.id, r]));
    let unused = 0;
    for (const c of [...CARRIERS].sort((a, b) => (byId.get(a.id)?.rank ?? 99) - (byId.get(b.id)?.rank ?? 99))) {
      const r = byId.get(c.id), idle = r && S.carriers.has(c.id) && !r.routes;
      if (idle) unused++;
      const tr = html('tr', { class: !S.carriers.has(c.id) ? 'is-off' : idle ? 'is-dropped' : '', title: c.note || '' }, t3);
      box(html('td', {}, tr), S.carriers, c.id, c.label);
      tr.insertAdjacentHTML('beforeend', `<td class="n">${r?.routes ? r.rank : '–'}</td><td><i style="background:var(${carrierVar(c.id)})" class="cfg-line"></i> ${esc(c.label)}${idle ? ' <span class="tag tag--plain cfg-dropped">not used</span>' : ''}
          <small>${esc(c.kind)} · ${Object.values(c.fleet || {}).reduce((a, b) => a + b, 0 )} vehicles per depot · +${fmt((c.markup || 0) * 100, 0)} % markup</small></td>
          <td class="n">${r?.routes ? fmt(r.routes) : '–'}</td><td class="n">${r?.routes ? fmt(r.eup, 0) : '–'}</td><td class="n">${r?.cost_per_eup != null && r.routes ? fmt(r.cost_per_eup, 0) : '–'}</td><td class="n">${r?.co2_per_eup != null && r.routes ? fmt(r.co2_per_eup, 2) : '–'}</td>`);
    }
    if (unused) html('p', { class: 'cfg-why', text: `${fmt(unused)} carrier${unused === 1 ? '' : 's'} offered but not used: their vehicles appear on no scheduled tour.` }, t3.parentNode);
    if (R?.method) html('p', { class: 'small muted cfg-method', text: `Method: ${R.method}` }, partnersEl);
  }

  // ── result panels ──
  function results() {
    clear(resultEl);
    const D = S.result, best = D.best, base = D.baseline, total = best.served + (best.unserved?.length || 0);
    const p = D.params, dem = D.demand;
    const volume = p.objective === 'volume';
    html('h3', { text: 'Selected plan' }, resultEl);
    html('p', { class: 'panel__sub', text: `${fmt(100 * (p.road_uplift || 0))}% road uplift · ${chf(p.carbon_chf_t || 0, 0)}/tCO₂e · ${p.reprice ? 'benchmark-linked' : 'fixed'} quotes · ${volume ? 'Volume' : 'Profit'} objective · ${p.exact_depots ? 'exactly' : 'up to'} ${p.exact_depots || p.max_depots} sites · ${money(p.budget_chf)} budget · ${chf(p.mainhaul_price_chf_eup)} main haul per pallet · ${fmt(p.price_discount * 100)}% discount · ${p.horizon_years} years` }, resultEl);
    let kp = html('dl', { class: 'cfg-kpis' }, resultEl);
    const k = (label, value, sub = '', key = false) => html('div', { class: key ? 'is-key' : '', html: `<dt>${label}</dt><dd class="num">${value}</dd><small>${sub}</small>` }, kp);
    k('Warehouses to open', fmt(best.depots.length), esc(best.depots.map(d => short(d.name)).join(', ')), true);
    k('Stops with deliveries', `${fmt(best.served)} / ${fmt(total)}`, 'any delivery in a customer time window');
    if (dem) k('Pallets delivered / offered', `${fmt(best.eup_per_day, 0)} / ${fmt(dem.offered_eup, 0)}`, `${fmt(100 * best.eup_per_day / dem.offered_eup, 1)}% of daily demand`);
    k('Daily profit', chf(best.profit_day, 0), `${fmt(best.routes.length)} driver shifts · ${fmt(best.distance_km, 0)} km`);
    const t = D.deliverables.tco;
    html('p', { class: 'lead', text: best.eup_per_day ? `${best.depots.map(d => short(d.name)).join(' + ')} serves ${fmt(best.eup_per_day, 1)} pallets/day. CST costs ${chf(t.hub_chain_excl_mainhaul_per_eup + p.mainhaul_price_chf_eup)}/pallet against ${chf(t.road_today_per_eup)} by road. Road parity allows ${chf(t.mainhaul_max_per_eup)} for the main haul.` : 'No deliveries at these prices. A per-pallet comparison requires delivered volume.' }, resultEl);
    if (best.eup_per_day) {
      html('p', { text: `Average time from goods ready to delivery · CST ${duration(t.lead_time_hub_min)} · estimated direct road ${duration(t.lead_time_road_min)}. The road estimate groups delivered drops by shipper and time window. Road windows ${t.road_on_time ? 'met' : 'missed'} in the estimate. Operator zero-profit fee ${chf(best.mainhaul_breakeven_per_eup)}/pallet.` }, resultEl);
      const select = html('select', { id: 'tour-choice', 'aria-label': 'Inspect a tour' }, resultEl);
      html('option', { value: '', text: 'Inspect a tour on the map' }, select);
      best.routes.forEach((r, i) => html('option', { value: i, text: `Tour ${i + 1} · ${r.label} · ${fmt(r.eup, 1)} pallets` }, select));
      select.onchange = () => { S.show = 'best'; selectTour(select.value === '' ? null : Number(select.value)); };
      html('p', { id: 'tour-detail', 'aria-live': 'polite' }, resultEl);
    }
    if (S.reference) {
      const ref = S.reference.best;
      html('p', { class: 'note', text: `Pinned one-warehouse reference · ${ref.depots.map(d => short(d.name)).join(' + ')} · ${fmt(ref.eup_per_day, 1)} pallets · ${chf(ref.profit_day, 0)}/day. Change in profit ${chf(best.profit_day - ref.profit_day, 0)}/day.` }, resultEl);
    }
    const chosen = best.depots.map(d => d.id).sort().join('|');
    const alternatives = D.iterations.flatMap(it => it.tried).filter(row => row.feasible && [...row.depots].sort().join('|') !== chosen);
    alternatives.sort((a, b) => (volume && b.eup_per_day - a.eup_per_day) || b.profit_day - a.profit_day);
    if (alternatives.length) {
      const next = alternatives[0];
      html('p', { class: 'note', text: `Runner-up among tested plans · ${next.depots.map(id => short(net.nodeById.get(id)?.name || id)).join(' + ')} · ${fmt(next.eup_per_day, 1)} pallets · ${chf(next.profit_day, 0)}/day.` }, resultEl);
    }
    if (best.eup_per_day && (best.profit_day < 0 || t.mainhaul_max_per_eup < p.mainhaul_price_chf_eup)) {
      html('p', { class: 'note', text: `At these deliveries, road parity needs ${chf(Math.max(0, p.mainhaul_price_chf_eup - t.mainhaul_max_per_eup))}/pallet in savings. Operator break-even needs ${chf(Math.max(0, -best.profit_day / best.eup_per_day))}/pallet in extra revenue or savings.` }, resultEl);
    }
    if (dem && volume) html('p', { class: 'note', text: `Volume mode offered every selected pallet to the routing solver. ${fmt(dem.eligible_unrouted_eup, 1)} pallets remain undelivered.` }, resultEl);
    if (dem && !volume) html('p', { class: 'note', text: `${fmt(dem.screened_eup, 1)} pallets screened out before routing because their price did not cover ${chf(dem.handling_and_mainhaul_per_eup)} per pallet in handling and main haul. A further ${fmt(dem.eligible_unrouted_eup, 1)} eligible pallets were left off the selected tours.` }, resultEl);
    for (const d of best.depots) {
      html('p', { class: 'small', text: `${short(d.name)} handled ${fmt(d.throughput_eup ?? d.eup, 1)} of ${fmt(d.capacity_eup_day, 0)} pallets/day of modeled capacity.` }, resultEl);
    }
    const additions = (D.iterations || []).at(-1)?.tried.filter(t => t.feasible && t.depots.length === best.depots.length + 1) || [];
    if (additions.length && !volume) {
      const next = additions.reduce((a, b) => a.profit_day > b.profit_day ? a : b);
      const extra = D.candidates.find(c => next.depots.includes(c.id) && !best.depots.some(d => d.id === c.id));
      if (extra) html('p', { class: 'small', text: `The best tested addition, ${short(extra.name)}, earned ${chf(next.profit_day, 0)}/day, ${chf(best.profit_day - next.profit_day, 0)} below the selected plan.` }, resultEl);
    }
    const payers = new Map(D.ranking.shippers.map(r => [r.id, r]));
    const omitted = D.segments.filter(s => s.eup_per_day > 0 && payers.get(s.id)?.eup === 0);
    if (omitted.length) {
      const audit = html('details', { id: 'cfg-shipper-decisions', class: 'cfg-detail' }, resultEl);
      html('summary', { text: `Why ${omitted.length} selected shippers received no deliveries` }, audit);
      const table = html('table', { class: 'pp-table cfg-table' }, html('div', { class: 'hscroll' }, audit));
      html('tr', { html: '<th>Shipper</th><th>Offered pallets/day</th><th>Offer CHF/pallet</th><th>Decision in this run</th>' }, table);
      for (const s of omitted) {
        const left = s.price_per_eup - dem.handling_and_mainhaul_per_eup;
        const reasons = [];
        if (s.screened_eup > 0) reasons.push(`${fmt(s.screened_eup, 2)} pallets failed the stop-level price test before routing. Handling and main haul cost ${chf(dem.handling_and_mainhaul_per_eup)} per pallet.`);
        if (s.unrouted_eup > 1e-8) {
          reasons.push(`${fmt(s.unrouted_eup, 2)} pallets entered the route search. The selected tours served none.`);
          if (!volume && s.intact_service_chf_day != null) {
            reasons.push(`All intact drops would leave ${chf(left * s.eup_per_day)} per day for delivery. On-site service alone would cost at least ${chf(s.intact_service_chf_day)} before driving.`);
          }
        }
        html('tr', { html: `<td>${esc(segShort(s))}</td><td class="n">${fmt(s.eup_per_day, 2)}</td><td class="n">${fmt(s.price_per_eup, 2)}</td><td>${esc(reasons.join(' '))}</td>` }, table);
      }
    }
    const details = html('details', { class: 'cfg-detail' }, resultEl);
    html('summary', { text: 'Financial metrics and depot comparisons' }, details);
    kp = html('dl', { class: 'cfg-kpis' }, details);
    k('Revenue per day', chf(best.revenue_day, 0));
    k('Operator zero-profit fee', chf(best.mainhaul_breakeven_per_eup), 'per delivered pallet at the quoted shipper prices');
    html('p', { class: 'small muted', text: `${D.shippers.length} shippers · ${p.carriers?.length || 0} carriers · ${p.candidates} candidate sites · ${p.require_customers} must-serve selections. Tours enforce stop windows, payload, refrigeration and a nine-hour shift. Volume and fit-out capacity are scenario assumptions. Every design requires a first-section hub. The search tests one additional site at a time.` }, details);
    if (D.shippers.some(id => id.startsWith('retail_zurich:'))) {
      html('p', { class: 'small muted', text: 'Retail assumption for this configurator: deliveries 04:00–07:00 with 30 minutes per stop, subject to local access times. The initial shipper quote uses the original case window of 05:00–10:00 and 10–20 minutes per stop.' }, details);
    }
    k('Investment', money(best.capex_chf), `budget ${money(D.params?.budget_chf)}`);
    k('Payback', best.payback_years != null ? `${fmt(best.payback_years, 1)} years` : 'none', best.payback_years != null ? 'investment ÷ annual operating cash flow' : 'the plan loses money at these inputs');
    k(`NPV over ${fmt(D.params?.horizon_years)} years`, money(best.npv_chf), '');
    if (base) { const d = best.profit_year - base.profit_year; k('Against the baseline', `${d >= 0 ? '+' : '−'}${money(Math.abs(d))}`, `profit a year vs ${esc(base.label)}`); }

    const grid = html('div', { class: 'cfg-cols' }, details);
    const pl = html('div', { class: 'panel cfg-pl' }, grid);
    html('div', { class: 'panel__head', html: '<h3>Profit and loss per day</h3>' }, pl).appendChild(originTag('live', 'objective terms'));
    const terms = [...(G.objective?.terms || []), { key: 'carbon', sign: '−', label: 'Additional carbon cost' }], max = Math.max(1, ...terms.map(t => Math.abs(termValue(best, t.key) || 0)));
    const tb = html('table', { class: 'pp-table cfg-table' }, pl);
    html('tr', { html: `<th>Term</th><th></th><th>Optimised</th>${base ? '<th>Baseline</th>' : ''}` }, tb);
    for (const t of terms) {
      const v = termValue(best, t.key) || 0;
      html('tr', { html: `<td>${t.sign === '+' ? '+' : '−'} ${esc(t.label)}</td>
        <td class="cfg-barcell"><div class="pp-bar"><span style="width:${Math.abs(v) / max * 100}%;background:var(${t.sign === '+' ? '--accent' : '--road'})"></span></div></td>
        <td class="n">${chf(v, 0)}</td>${base ? `<td class="n">${chf(termValue(base, t.key) || 0, 0)}</td>` : ''}` }, tb);
    }
    html('tr', { class: 'cfg-sum', html: `<td>= profit per day</td><td></td><td class="n">${chf(best.profit_day, 0)}</td>${base ? `<td class="n">${chf(base.profit_day, 0)}</td>` : ''}` }, tb);

    const log = html('div', { class: 'panel cfg-log' }, grid);
    html('div', { class: 'panel__head', html: '<h3>What the solver tried</h3>' }, log).appendChild(originTag('live', 'PyVRP per row'));
    const its = D.iterations || [], bestKey = best.depots.map(d => d.id).sort().join('|');
    const name = id => short(net.nodeById.get(id)?.name || S.custom.find(c => c.id === id)?.name || id);
    html('p', { class: 'panel__sub', text: `${fmt(its.reduce((s, it) => s + it.tried.length, 0))} configurations in ${fmt(its.length)} round${its.length === 1 ? '' : 's'}. The search starts with one first-section hub and tests affordable additions. Feasible plans are ranked by ${volume ? 'pallets, then profit' : 'daily profit'}. Each depot has its own modeled carrier fleet.` }, log);
    const wrap = html('div', { class: 'cfg-log__scroll' }, log);
    const locationRows = its.flatMap(it => it.tried).filter(t => t.feasible && t.eup_per_day > 0);
    const siteTable = html('table', { class: 'pp-table cfg-table' }, wrap);
    html('tr', { html: '<th>Best tested setup</th><th>Rent/day</th><th>Shifts</th><th>km</th><th>Pallets</th><th>CHF/pallet</th><th>Transit</th>' }, siteTable);
    for (const [label, central] of [['Edge sites only', false], ['Includes a city-centre site', true]]) {
      const row = locationRows.filter(t => t.locations?.includes('city centre') === central)
        .sort((a, b) => (volume && b.eup_per_day - a.eup_per_day) || b.profit_day - a.profit_day)[0];
      html('tr', { html: row ? `<td>${label}<small>${row.depots.map(id => esc(name(id))).join(' + ')}</small></td><td>${chf(row.rent_day, 0)}</td><td>${row.shifts}</td><td>${fmt(row.km)}</td><td>${fmt(row.eup_per_day, 1)}</td><td>${chf(row.cost_per_eup)}</td><td>${duration(row.minutes)}</td>` : `<td>${label}</td><td colspan="6">No feasible delivery plan tested in this selection.</td>` }, siteTable);
    }
    const lt = html('table', { class: 'pp-table cfg-table' }, wrap);
    html('tr', { html: '<th>Round</th><th>Warehouses</th><th>Pallets/day</th><th>Profit/day</th><th></th>' }, lt);
    for (const it of its) {
      const chosenKey = [...it.chosen].sort().join('|');
      for (const t of [...it.tried].sort((a, b) => Number(b.feasible) - Number(a.feasible) || (volume && b.eup_per_day - a.eup_per_day) || b.profit_day - a.profit_day)) {
        const kk = [...t.depots].sort().join('|');
        html('tr', { class: kk === bestKey ? 'is-best' : kk === chosenKey ? 'is-chosen' : '', html: `<td class="n">${it.step}</td><td>${t.depots.map(id => esc(name(id))).join(' + ')}</td>
          <td class="n">${t.feasible && t.eup_per_day != null ? fmt(t.eup_per_day, 1) : '–'}</td><td class="n">${t.feasible === false ? '–' : chf(t.profit_day, 0)}</td><td>${t.feasible === false ? '<span class="muted small">infeasible</span>' : kk === bestKey ? '<span class="tag tag--live tag--plain">chosen</span>' : kk === chosenKey ? '<span class="tag tag--plain">kept for next round</span>' : ''}</td>` }, lt);
      }
    }
  }

  function deliverables() {
    clear(delivEl);
    const D = S.result, dv = D.deliverables;
    if (!dv) { html('div', { class: 'empty', text: 'This API version does not return the deliverables block.' }, delivEl); return; }
    const card = (n, titleText, tags = []) => {
      const c = html('article', { class: 'panel deliv__card' }, delivEl);
      const h = html('div', { class: 'panel__head' }, c);
      html('h3', { html: `<span class="deliv__n">${n}</span> ${titleText}` }, h);
      const tg = html('span', { class: 'pp-tags' }, h);
      for (const [o, text] of tags) tg.appendChild(originTag(o, text));
      return c;
    };
    const kv = (host, rows) => { const dl = html('dl', { class: 'deliv__kv' }, host); for (const [k, v] of rows) html('div', { html: `<dt>${k}</dt><dd class="num">${v}</dd>` }, dl); };
    const ul = (host, items) => { const u = html('ul', { class: 'deliv__list' }, host); for (const x of items || []) html('li', { text: x }, u); };

    // 1 cost comparison
    const t = dv.tco, c1 = card(1, 'Cost comparison per pallet', [['live'], ['derived']]);
    kv(c1, [["Direct road today", chf(t.road_today_per_eup)], ['Hub chain without main haul', chf(t.hub_chain_excl_mainhaul_per_eup)],
      ['<b>Main haul may cost at most</b>', `<b class="accent">${chf(t.mainhaul_max_per_eup)}</b>`],
      ['Lead time, direct road', duration(t.lead_time_road_min)], ['Lead time, hub chain', duration(t.lead_time_hub_min)]]);
    const labels = Object.fromEntries((G.objective?.terms || []).map(x => [x.key, x.label.split(/[:(]/)[0].trim()]));
    html('p', { class: 'small muted', html: `Hub chain per pallet: ${Object.entries(t.parts_per_eup || {}).map(([key, v]) => `${esc(labels[key] || key)} <span class="num">${fmt(v, 2)}</span>`).join(' · ')}` }, c1);

    // 2 operating concept
    const o = dv.operations, c2 = card(2, 'Operating concept for a typical day', [['live', 'from the tours']]);
    const vt = html('table', { class: 'pp-table cfg-table' }, c2);
    html('tr', { html: '<th>Vehicle</th><th>Vehicles</th><th>Tours</th><th>km</th><th>Hours</th>' }, vt);
    for (const [label, v] of Object.entries(o.vehicles || {})) html('tr', { html: `<td>${esc(label)}</td><td class="n">${fmt(v.vehicles)}</td><td class="n">${fmt(v.trips)}</td><td class="n">${fmt(v.km, 0)}</td><td class="n">${fmt(v.hours, 0)}</td>` }, vt);
    kv(c2, [['Drivers', fmt(o.drivers)], ['First departure', clock(o.first_departure_h)], ['Last return', clock(o.last_return_h)],
      ['Hub staff', `${fmt(o.hub_staff_hours, 0)} h${o.hub_staff_fte_shifts != null ? ` · ${fmt(o.hub_staff_fte_shifts)} shifts` : ''}`]]);
    const wins = [...new Set(G.customers.filter(c => D.best.assignment[c.id]).map(c => window2(c.window)))];
    html('p', { class: 'small muted', text: `Delivery windows served: ${wins.join(', ')}. ${o.shifts || ''}` }, c2);

    // 3 revenue hypotheses
    const r = dv.revenue, c3 = card(3, 'Revenue hypotheses', [['derived', 'road benchmark less discount + premium'], ['assumption']]);
    const wt = html('table', { class: 'pp-table cfg-table' }, c3);
    const payerRows = new Map((D.ranking?.shippers || []).map(x => [x.id, x]));
    html('tr', { html: '<th>Paying shipper</th><th>Offer CHF/pallet</th><th>Delivered pallets</th><th>Revenue/day</th><th>Allocated cost/day</th><th>Profit/day</th>' }, wt);
    for (const s of (D.segments || G.segments)) {
      const row = payerRows.get(s.id);
      html('tr', { html: `<td><i class="dot" style="background:var(${net.segVar(s.id)})"></i> ${esc(segShort(s))}</td><td class="n">${fmt(s.price_per_eup, 2)}</td>
        <td class="n">${fmt(row?.eup, 2)}</td><td class="n">${chf(row?.revenue, 0)}</td><td class="n">${chf(row?.cost, 0)}</td><td class="n">${chf(row?.contribution, 0)}</td>` }, wt);
    }
    html('p', { class: 'small', html: `Revenue of the served customers: <b class="num">${chf(r.revenue_day, 0)}</b> a day. Price basis: ${esc(r.price_basis || '')}. The run includes <b>${chf(r.premium_day ?? 0)}</b> per day in assumed shipper premiums. The <a href="#q-wtp">willingness-to-pay matrix</a> gives the evidence and the hypotheses behind a quote.` }, c3);
    html('p', { class: 'small muted', text: 'Further revenue sources named by the model:' }, c3);
    ul(c3, r.extra_sources);

    // 4 pilot
    const p = dv.pilot, c4 = card(4, 'Pilot proposal', [['derived'], ['assumption', 'duration, partners']]);
    kv(c4, [['Where', esc(p.depot?.name || '–')], ['Customers', fmt(p.customers)], ['Duration', `${fmt(p.duration_weeks)} weeks`], ['Cost', money(p.cost_chf)]]);
    html('p', { class: 'small muted', text: 'KPIs' }, c4); ul(c4, p.kpis);
    html('p', { class: 'small muted', text: 'Partners' }, c4); ul(c4, p.partners);

    // 5 prototype
    const c5 = card(5, 'Prototype (handbook §6)', [['live']]);
    const list = html('ul', { class: 'deliv__list deliv__list--check' }, c5);
    html('li', { html: '<b>Cost model</b>: every parameter on a live slider, with sensitivity and break-even. <a href="#cost">Open the cost model</a>' }, list);
    html('li', { html: `<b>Route optimisation</b>: PyVRP, prize-collecting multi-depot VRP with time windows; ${fmt(D.best.routes.length)} tours in this plan. <a href="#routing">Routing and comparison</a>` }, list);
    const li = html('li', { html: '<b>Digital twin</b>: the live map replays the plan on real streets; scenarios change the inputs. <a href="earth.html#zurich">Open the live map</a><br>' }, list);
    for (const id of ['demand_peak', 'funicular_outage']) {
      const sc = state.meta?.scenarios?.find(x => x.id === id);
      if (!sc) continue;
      html('button', { class: 'btn btn--ghost btn--sm', type: 'button', title: sc.description || '', text: `Scenario: ${sc.label}`, style: 'margin:8px 6px 0 0',
        onclick: () => { update({ scenario: id }); document.getElementById('cost')?.scrollIntoView({ behavior: 'smooth' }); } }, li);
    }
  }

  // ── boot: the base scenario's optimum is what the page shows first ──
  net.set3d(true);
  controls(); drawMap(); partners(); customersPanel();
  html('div', { class: 'empty', text: 'Loading the pre-computed plan of the base scenario…' }, resultEl);
  try {
    const D = await defaultDesign();
    adopt(D);
    S.reference = D;
    if (readUrl() && !(isDefault() && S.mainhaulOverride == null)) {
      // a shared configuration: show its inputs over the base result and solve it
      S.result = D; S.resultKey = keyOf({}); S.resultScenario = 'base'; S.show = 'inputs';
      results(); deliverables();
      optimise();
    } else {
      S.show = 'inputs';
      controls(); drawMap(); customersPanel(); partners();
      resultEl.textContent = 'Run the one-warehouse reference or change the selections above.';
    }
  } catch (err) {
    clear(resultEl);
    status(`The design API did not answer (${err.message}). You can still set the options and press Optimise.`);
  }
}
