/**
 * 02 · Our system, step by step: a scroll-driven walk through the model on the real Zürich map.
 * One sticky stage (MapLibre map + a data panel). Each <article data-step> in the HTML maps to one
 * entry in STEPS: the graph (suppliers, customers, edges, depots, vehicles), its constraints, the
 * objective, the search, and the plan the solver returns. Numbers come from GET /api/graph and
 * POST /api/design only.
 */
import { $, $$, svg, html, clear, originTag } from '../lib/dom.js';
import { get } from '../lib/api.js';
import { tokens } from '../lib/theme.js';
import { fmt, chf, clock } from '../lib/format.js';
import { createCityMap, cssVar, reduced, robustBox } from '../lib/citymap.js';
import { sharedGraph, vehicleKind } from '../lib/tours.js';
import { graphData, defaultDesign, planTrips, termValue, planHours } from '../lib/design.js';
import { createNetMap, createClock, DEPOT_TOKENS, KIND_TOKEN, KIND_LABEL, VEHICLE_TOKEN, window2, esc, money } from './netmap.js';

const bboxOf = pts => {
  const xs = pts.map(p => p.lon), ys = pts.map(p => p.lat);
  return [[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]];
};
const median = a => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : NaN; };

export async function initSystem(root) {
  const mapEl = $('#system-map', root), panel = $('#system-panel', root), legendEl = $('#system-legend', root);
  const box = $('.stage__mapbox', root), steps = $$('.step', root);
  const put = (k, v) => $$(`[data-n="${k}"]`, root).forEach(el => { el.textContent = v; });

  let G;
  try { G = await graphData(); } catch (err) {
    clear(panel);
    html('div', { class: 'error-box', text: `The model graph is not available (${err.message}). Start the API and reload.` }, panel);
    return;
  }
  let city;
  try {
    city = await createCityMap(mapEl, { attributionEl: $('#system-attr', root), extraAttribution: ['Customers, sites, street graph © OpenStreetMap contributors'] });
  } catch (err) {
    html('div', { class: 'error-box', style: 'margin:14px', text: `The real map could not start: ${err.message}.` }, mapEl);
    return;
  }
  const net = createNetMap(city, G, { tipEl: $('#system-tip', root), boxEl: box });
  const D = { design: null, error: null, trips: null, constraints: null };
  window.__system = { map: city.map, net, D };          // handy for demos and debugging in the console
  const cityBox = robustBox(G.customers);
  const depotName = id => net.nodeById.get(id)?.name?.replace('Hub Zürich ', '') || id;

  // numbers in the step texts
  const totalEup = G.segments.reduce((s, x) => s + x.eup_per_day, 0);
  put('suppliers', fmt(G.suppliers.length)); put('segments', fmt(G.segments.length)); put('customers', fmt(G.customers.length));
  put('pallets', fmt(totalEup, 0)); put('edges', fmt(G.edges.length)); put('hubs', fmt(G.cst_hubs.length));
  put('candidates', fmt(G.candidates.length)); put('vehicles', fmt(G.vehicles.length));
  for (const n of G.notes || []) html('li', { text: n }, $('#system-notes', root));

  // ── shared styles ──
  const casing = () => (city.darkMap() ? '#0a0f15' : '#ffffff');
  const bySegment = (op = 0.92) => c => ({ color: net.segColor(c.segment), op });
  const faint = c => ({ color: tokens().muted, op: 0.28 });
  const depotBase = d => (d.kind === 'cst_hub'
    ? { fill: '#ffffff', stroke: tokens().cst, op: d.stage === 'open' ? 0.6 : 1 }
    : { fill: cssVar(KIND_TOKEN[d.kind] || '--muted'), stroke: casing(), op: 0.95 });
  const hubsOnly = d => (d.kind === 'cst_hub' ? depotBase(d) : null);
  const hubMarkers = () => G.cst_hubs.map(h => ({ lon: h.lon, lat: h.lat, text: h.name.replace('Hub Zürich ', ''), cls: 'map-chip--hub' }));
  const fitCity = (extra = {}) => city.fit(cityBox, 14, 1400, { maxZoom: 13, ...extra });

  // ── panel helpers ──
  function title(left, tags = []) {
    const p = html('p', { class: 'pp-title' }, panel);
    html('span', { text: left }, p);
    const t = html('span', { class: 'pp-tags' }, p);
    for (const [o, text] of tags) t.appendChild(originTag(o, text));
  }
  const tex = (latex, cls = 'pp-tex') => { const el = html('div', { class: `tex ${cls}`, 'data-tex': latex }, panel); window.renderTex?.(panel); return el; };
  const note = htmlText => html('p', { class: 'pp-note', html: htmlText }, panel);
  const legend = items => {
    clear(legendEl);
    for (const [color, label, round = true] of items) html('span', { html: `<i class="${round ? 'dot' : ''}" style="background:${color}"></i>${esc(label)}` }, legendEl);
  };
  const segLegend = () => G.segments.map(s => [`var(${net.segVar(s.id)})`, s.label.split('→')[0].trim()]);

  function needDesign() {
    if (D.design) return false;
    title('Solver result', [['live', 'PyVRP']]);
    if (D.error) {
      html('div', { class: 'error-box', text: `The design API did not answer: ${D.error}` }, panel);
      html('button', { class: 'btn btn--sm', type: 'button', text: 'Try again', style: 'margin-top:10px', onclick: loadDesign }, panel);
    } else {
      html('div', { class: 'empty', text: 'Solving the default configuration… it is pre-computed and normally answers at once; a first run takes one to three minutes.' }, panel);
    }
    return true;
  }

  // ── result view (shared by objective, algorithm, result) ──
  const clockUi = { time: null, slider: null, sub: null };
  const simClock = createClock({ el: box, range: [4, 12], loopS: 46, onTick: t => {
    const active = net.setTime(t);
    if (clockUi.time) clockUi.time.textContent = clock(t);
    if (clockUi.slider && document.activeElement !== clockUi.slider) clockUi.slider.value = t;
    if (clockUi.sub) clockUi.sub.textContent = `${active.length} vehicle${active.length === 1 ? '' : 's'} on the road`;
  } });
  const depotColor = () => {
    const ids = D.design.best.depots.map(d => d.id);
    return id => cssVar(DEPOT_TOKENS[Math.max(0, ids.indexOf(id)) % DEPOT_TOKENS.length]);
  };
  function resultView({ withClock = false, routesOp = 0.5 } = {}) {
    const best = D.design.best, col = depotColor(), unserved = new Set(best.unserved || []);
    const opened = new Set(best.depots.map(d => d.id));
    return {
      cust: c => (unserved.has(c.id) || !best.assignment?.[c.id] ? { color: tokens().faint, op: 0.55 } : { color: col(best.assignment[c.id]) }),
      custNote: c => (best.assignment?.[c.id] ? `${fmt(best.delivered_eup_by_stop?.[c.id] ?? c.eup, 2)} pallets delivered of ${fmt(c.eup, 2)}` : 'No delivery in this plan'),
      depot: d => (opened.has(d.id) ? { fill: col(d.id), stroke: '#ffffff', halo: true } : { ...depotBase(d), op: 0.3 }),
      depotNote: d => (opened.has(d.id) ? 'opened by the solver' : 'not opened'),
      routes: D.trips ? { trips: D.trips, color: t => col(t.route.depot_id), op: routesOp } : null,
      clock: withClock,
      markers: best.depots.map(d => ({ lon: d.lon, lat: d.lat, text: d.name.replace('Hub Zürich ', ''), cls: 'map-chip--hub' })),
    };
  }
  function resultLegend() {
    const best = D.design.best, col = DEPOT_TOKENS;
    legend([...best.depots.map((d, i) => [`var(${col[i % col.length]})`, `served from ${d.name.replace('Hub Zürich ', '')}`]),
      ['var(--faint)', `not served (${fmt(best.unserved?.length || 0)})`]]);
  }

  // ── steps ──
  let stopStep = null;
  const STEPS = {
    suppliers() {
      const H = G.consolidation_hub;
      city.fit(bboxOf([...G.suppliers, H, ...G.cst_hubs]), 46, 1600, { maxZoom: 11 });
      const names = new Map();
      for (const s of G.suppliers) names.set(`${s.lon},${s.lat}`, s);
      net.render({ flow: true, cust: c => ({ color: net.segColor(c.segment), op: 0.5 }), depot: hubsOnly,
        markers: [{ lon: H.lon, lat: H.lat, text: H.name, cls: 'map-chip--hub' },
          ...[...names.values()].map(s => ({ lon: s.lon, lat: s.lat, text: s.name.replace(/\s*\(.*?\)/, ''), cls: 'map-chip--sm' })),
          { lon: G.cst_hubs[0].lon, lat: G.cst_hubs[0].lat, text: 'CST city hubs Zürich', cls: 'map-chip--hub', anchor: 'top-left', offset: [8, 8] }] });
      legend([['var(--cst)', 'freight funicular Härkingen → Zürich', false], ['var(--muted)', 'supplier → consolidation hub', false]]);
      title('Origin nodes', [['research', 'real sites'], ['assumption', 'who ships what']]);
      for (const s of G.suppliers) {
        const segs = s.segments.map(id => net.segById.get(id)).filter(Boolean);
        html('div', { class: 'pp-row pp-row--wide', html: `<span><i class="dot" style="background:var(${net.segVar(s.segments[0])})"></i> ${esc(s.name)}</span>
          <span class="muted">${segs.map(x => esc(x.label.split('→')[0].trim())).join(', ')}</span><span class="num">${fmt(segs.reduce((a, x) => a + x.eup_per_day, 0), 0)} pal/day</span>` }, panel);
      }
      tex('s \\in S \\;\\longrightarrow\\; H_0 \\;\\xrightarrow{\\text{funicular}}\\; h \\in \\mathcal{H}_{CST} \\;\\longrightarrow\\; i \\in C');
    },

    customers() {
      fitCity();
      let focus = null;
      const draw = () => net.render({ cust: c => (focus && c.segment !== focus ? faint(c) : bySegment()(c)), depot: hubsOnly });
      draw();
      legend(segLegend());
      title('Customer nodes by segment', [['research', 'addresses: OSM'], ['assumption', 'volumes, windows, prices']]);
      const wrap = html('div', { class: 'pp-scroll' }, panel);
      const tb = html('table', { class: 'pp-table' }, wrap);
      html('tr', { html: '<th>Segment</th><th>Nodes</th><th>Pallets/day</th><th>Window</th><th>Service</th><th>CHF/pallet</th>' }, tb);
      for (const s of G.segments) {
        const tr = html('tr', { tabindex: 0, html: `<td><i class="dot" style="background:var(${net.segVar(s.id)})"></i> ${esc(s.label)}</td>
          <td class="n">${fmt(s.customers)}</td><td class="n">${fmt(s.eup_per_day, 0)}</td><td class="n">${window2(s.window)}</td>
          <td class="n">${fmt(s.service_min, 0)} min</td><td class="n">${fmt(s.price_per_eup, 0)}</td>` }, tb);
        const on = () => { focus = s.id; draw(); }, off = () => { focus = null; draw(); };
        tr.addEventListener('mouseenter', on); tr.addEventListener('mouseleave', off);
        tr.addEventListener('focus', on); tr.addEventListener('blur', off);
      }
      tex('i \\in C:\\quad \\big(q_i,\\ [e_i,\\, l_i],\\ s_i,\\ p_i\\big)');
      note('Each node carries its demand <b>q</b> in pallets, a time window <b>[e, l]</b>, a service time <b>s</b> and a price <b>p</b>. Hover a row to isolate a segment; hover a dot for one customer.');
    },

    edges() {
      city.move({ center: [median(G.customers.map(c => c.lon)), median(G.customers.map(c => c.lat))], zoom: 12.9, pitch: 0, bearing: 0 });
      let mode = 'drive';
      const readout = () => $('.pp-edge', panel);
      const draw = () => net.render({ net: mode, edges: true, cust: bySegment(0.95), depot: depotBase,
        onEdge: (e, a, b) => { const el = readout(); if (el) el.innerHTML = `<b>${esc(a?.name || '?')} → ${esc(b?.name || '?')}</b><span class="num">${fmt(e.km, 2)} km</span><span class="num">van ${fmt(e.min_van, 1)} min</span><span class="num">bike ${fmt(e.min_bike, 1)} min</span>`; } });
      sharedGraph().then(g => { net.setStreetGraph(g); if (current === 'edges') { draw(); meta(g); } });
      draw();
      legend([['var(--text-2)', 'candidate connection (model edge)', false], ['var(--cst)', 'depot connection', false], ['var(--lastmile)', 'hovered edge on real streets', false]]);
      title('Edges: who can follow whom', [['research', 'OSM street graph'], ['derived', 'distance, time']]);
      const tabs = html('div', { class: 'tabs tabs--sm', role: 'tablist', 'aria-label': 'Vehicle profile' }, panel);
      for (const [m, label] of [['drive', 'Van on roads'], ['bike', 'Bike on the cycle network']]) {
        html('button', { type: 'button', role: 'tab', 'aria-selected': String(m === mode), text: label, onclick: e => {
          mode = m; $$('button', tabs).forEach(b => b.setAttribute('aria-selected', String(b === e.currentTarget))); draw();
        } }, tabs);
      }
      const cust = G.edges.filter(e => e.kind === 'customer');
      const big = html('div', { class: 'pp-big' }, panel);
      big.innerHTML = `<div>Nodes<b>${fmt(G.customers.length + net.depots.length)}</b></div><div>Candidate edges<b>${fmt(G.edges.length)}</b></div>
        <div>Median edge<b>${fmt(median(cust.map(e => e.km)), 2)} km</b><small>van ${fmt(median(cust.map(e => e.min_van)), 1)} min · bike ${fmt(median(cust.map(e => e.min_bike)), 1)} min</small></div>`;
      html('div', { class: 'pp-edge', html: '<span class="muted">Hover a connection on the map: distance and drive time per vehicle profile.</span>' }, panel);
      tex('(i,j) \\in E:\\quad d_{ij}\\ [\\text{km}],\\qquad t^{\\,v}_{ij}\\ [\\text{min}]\\ \\ \\text{per vehicle profile } v');
      const metaEl = html('p', { class: 'pp-note' }, panel);
      function meta(g) {
        metaEl.innerHTML = g ? `Street graph behind it: <b>${fmt(g.nodeCount)}</b> nodes, <b>${fmt(g.edgeCount)}</b> street segments, ${fmt(g.meta.km_drive, 0)} km drivable, ${fmt(g.meta.km_bike, 0)} km cyclable.` : 'Street graph file missing: connections stay straight lines.';
      }
      metaEl.textContent = 'Loading the street graph…';
    },

    depots() {
      fitCity();
      net.render({ cust: faint, depot: depotBase, markers: hubMarkers() });
      const kinds = [...new Set(G.candidates.map(c => c.kind))];
      legend([['var(--cst)', 'CST city hub'], ...kinds.map(k => [`var(${KIND_TOKEN[k] || '--muted'})`, KIND_LABEL[k] || k])]);
      title('Candidate depots', [['cst', 'hub sites'], ['research', 'OSM sites'], ['assumption', 'investment, rent']]);
      const wrap = html('div', { class: 'pp-scroll' }, panel);
      const tb = html('table', { class: 'pp-table' }, wrap);
      html('tr', { html: '<th>Site</th><th>Area</th><th>Investment</th><th>Rent/year</th><th>Pallets/day</th>' }, tb);
      for (const d of net.depots) {
        html('tr', { html: `<td><i class="dot" style="background:var(${KIND_TOKEN[d.kind] || '--muted'})"></i> ${esc(d.name)}<small>${esc(KIND_LABEL[d.kind] || d.kind)}${d.stage ? ` · ${esc(String(d.stage).replace('_', ' '))}` : ''}</small></td>
          <td class="n">${fmt(d.area_m2)} m²</td><td class="n">${money(d.capex_chf)}</td><td class="n">${money(d.rent_chf_year)}</td><td class="n">${fmt(d.capacity_eup_day)}</td>` }, tb);
      }
      tex('y_j \\in \\{0,1\\}\\ \\ \\forall j \\in J,\\qquad F_j = R_j + a\\, I_j');
      note('Opening site <b>j</b> costs its rent <b>R</b> and the annuity <b>a</b> on the investment <b>I</b>. Circle size on the map is floor area.');
    },

    vehicles() {
      fitCity();
      let pick = null;
      const draw = () => {
        const v = G.vehicles.find(x => x.id === pick), ok = v ? new Set(v.segments_allowed) : null;
        net.render({ cust: c => (ok && !ok.has(c.segment) ? { color: tokens().faint, op: 0.3 } : bySegment()(c)), depot: hubsOnly });
        $$('.vcard', panel).forEach(el => el.setAttribute('aria-pressed', String(el.dataset.id === pick)));
      };
      draw();
      legend(segLegend());
      title('Vehicle types', [['cst', 'cost rates'], ['research', 'specs']]);
      const cards = html('div', { class: 'vcards' }, panel);
      for (const v of G.vehicles) {
        const kind = vehicleKind(v.id), all = v.segments_allowed.length === G.segments.length;
        const banned = G.segments.filter(s => !v.segments_allowed.includes(s.id));
        html('button', { class: 'vcard', type: 'button', 'data-id': v.id, 'aria-pressed': 'false', style: `--vc:var(${VEHICLE_TOKEN[kind]})`,
          html: `<h4>${esc(v.label)}</h4>
            <span class="vcard__cap">${fmt(v.capacity_eup, v.capacity_eup % 1 ? 1 : 0)}<small>pallets · ${fmt(v.payload_kg)} kg</small></span>
            <span class="vcard__l">${fmt(v.speed_kmh)} km/h in the city</span>
            <span class="vcard__l">CHF ${fmt(v.c_km, 2)}/km · ${fmt(v.c_h, 0)}/h</span>
            <span class="vcard__l">${fmt(v.co2_kg_km * 1000, 0)} g CO₂e/km${v.reefer ? ' · cooled' : ''}</span>
            <span class="vcard__used">${all ? 'may serve every segment' : `not for: ${banned.map(s => esc(s.label.split('→')[0].trim())).join(', ')}`}</span>`,
          onclick: () => { pick = pick === v.id ? null : v.id; draw(); } }, cards);
      }
      tex('c^{k}_{ij} = c^{km}_k\\, d_{ij} + c^{h}_k\\, t^{k}_{ij},\\qquad \\sum_{i \\in r} q_i \\le Q_k');
      note('Select a vehicle: customers it may not serve (cold chain, payload) turn grey on the map.');
    },

    constraints() {
      fitCity();
      const chilled = new Set(G.segments.filter(s => /chill|cold/.test(s.temp_class)).map(s => s.id));
      const seen = new Set(), marks = [];
      for (const s of G.segments) {
        const key = `${window2(s.window)}|${Math.round(s.service_min)}`;
        if (seen.has(key) || marks.length >= 5) continue;
        seen.add(key);
        const c = G.customers.find(x => x.segment === s.id);
        if (c) marks.push({ lon: c.lon, lat: c.lat, html: `${window2(s.window)} · ${fmt(s.service_min, 0)} min${chilled.has(s.id) ? ' · 2–8 °C' : ''}`, cls: 'map-chip--badge' });
      }
      const access = D.constraints?.find(c => c.id === 'old_town_access')?.value?.split('–')[0] || null;
      const shift = D.constraints?.find(c => c.id === 'driver_shift')?.value || null;
      const hub = G.cst_hubs.find(h => h.stage !== 'open') || G.cst_hubs[0];
      if (shift) marks.push({ lon: hub.lon, lat: hub.lat, text: `driver shift ${shift.replace(' per shift', '')}`, cls: 'map-chip--badge map-chip--rule' });
      net.render({ cust: c => ({ ...bySegment()(c), stroke: chilled.has(c.segment) ? tokens().lastmile : null }), depot: depotBase, markers: marks });
      legend([['var(--lastmile)', 'ring: chilled goods, refrigerated vehicle only'], ['var(--text-2)', 'badge: window · service time']]);
      title('Constraints on nodes, edges and vehicles', [['cst', 'case rules'], ['assumption', 'windows']]);
      const caps = G.vehicles.map(v => v.capacity_eup), pay = G.vehicles.map(v => v.payload_kg);
      const w0 = Math.min(...G.segments.map(s => s.window[0])), w1 = Math.max(...G.segments.map(s => s.window[1]));
      const rows = [
        ['Time window', 'e_i \\le \\tau_i \\le l_i', `${clock(w0)}–${clock(w1)} over all segments`],
        ['Service time', '\\tau_j \\ge \\tau_i + s_i + t_{ij}', `${fmt(Math.min(...G.segments.map(s => s.service_min)), 0)}–${fmt(Math.max(...G.segments.map(s => s.service_min)), 0)} min per stop`],
        ['Capacity', '\\textstyle\\sum_{i \\in r} q_i \\le Q_k', `${fmt(Math.min(...caps), 0)}–${fmt(Math.max(...caps), 0)} pallets`],
        ['Payload', '\\textstyle\\sum_{i \\in r} w_i\\, q_i \\le W_k', `${fmt(Math.min(...pay))}–${fmt(Math.max(...pay))} kg`],
        ['City access', '\\tau_i \\ge \\tau^{access}_{z(i)}\\ \\ (k\\ \\text{motor})', access ? `motor vehicles from ${access}` : 'see the rules section'],
        ['Shift', 'T_r \\le T^{max}', shift || 'see the rules section'],
        ['Cold chain', 'x^k_i = 0\\ \\ \\text{if } i \\text{ chilled},\\ k \\text{ not cooled}', `${fmt(chilled.size)} of ${fmt(G.segments.length)} segments`],
      ];
      const list = html('div', { class: 'pp-cons' }, panel);
      for (const [name, f, value] of rows) {
        const r = html('div', { class: 'pp-con' }, list);
        html('span', { class: 'pp-con__n', text: name }, r);
        html('span', { class: 'tex tex--inline', 'data-tex': f }, r);
        html('span', { class: 'pp-con__v num', text: value }, r);
      }
      window.renderTex?.(panel);
      const n = D.constraints?.length;
      note(`${n ? `<b>${fmt(n)}</b> rules of the case are documented with their source and how the model treats them` : 'Every rule of the case is documented with its source'} in <a href="#constraints">the rules section</a>.`);
    },

    objective() {
      fitCity();
      if (needDesign()) { net.render({ cust: bySegment(), depot: depotBase }); legend(segLegend()); return; }
      net.render(resultView({ routesOp: 0.45 }));
      resultLegend();
      const best = D.design.best;
      title('Objective, with the values of the chosen plan', [['live', 'PyVRP'], ['derived']]);
      tex(G.objective?.latex || '\\max\\ \\Pi = \\text{revenue} - \\text{cost}', 'pp-tex pp-tex--obj');
      const terms = G.objective?.terms || [];
      const max = Math.max(1, ...terms.map(t => Math.abs(termValue(best, t.key) || 0)));
      for (const t of terms) {
        const v = termValue(best, t.key) || 0;
        const row = html('div', { class: 'pp-row pp-row--term', title: t.label, html: `<span>${t.sign === '+' ? '+' : '−'} ${esc(t.label.split(/[:(]/)[0].replace(/\s[A-Z](_[a-z])?( per pallet)?$/, '').trim())}</span>
          <div class="pp-bar"><span style="width:0;background:var(${t.sign === '+' ? '--accent' : '--road'})"></span></div><span class="num">${chf(v, 0)}</span>` }, panel);
        requestAnimationFrame(() => requestAnimationFrame(() => { const b = $('.pp-bar span', row); if (b) b.style.width = `${Math.abs(v) / max * 100}%`; }));
      }
      html('div', { class: 'pp-row pp-row--term pp-row--sum', html: `<span>= profit per day</span><span></span><span class="num" style="color:var(${best.profit_day >= 0 ? '--good' : '--bad'})">${chf(best.profit_day, 0)}</span>` }, panel);
      tex(`T_{payback} = \\frac{I}{\\Pi_{year}} = \\frac{${fmt(best.capex_chf / 1e6, 2)}\\ \\text{M}}{${fmt(best.profit_year / 1e6, 2)}\\ \\text{M}} ${best.payback_years != null ? `= ${fmt(best.payback_years, 1)}\\ \\text{years}` : '\\ \\Rightarrow\\ \\text{no payback: the plan loses money}'}`);
      note(`All values in CHF per day for the default configuration; main haul priced at CHF ${fmt(D.design.params?.mainhaul_price_chf_eup, 0)} per pallet. Change the inputs in the <a href="#configurator">configurator</a>.`);
    },

    algorithm() {
      fitCity();
      if (needDesign()) { net.render({ cust: faint, depot: depotBase }); legend([]); return; }
      const its = D.design.iterations || [], bestIds = D.design.best.depots.map(d => d.id).sort().join('|');
      const bestIt = Math.max(0, its.findIndex(it => [...it.chosen].sort().join('|') === bestIds));
      let k = reduced() ? bestIt : 0, timer = 0;
      legend([['var(--accent)', 'kept from earlier rounds'], ['var(--warn)', 'tried in this round'], ['var(--muted)', 'not tried']]);
      const draw = () => {
        const it = its[k];
        if (!it) return;
        const prev = new Set(k > 0 ? its[k - 1].chosen : []), tried = new Set(it.tried.flatMap(t => t.depots)), chosen = new Set(it.chosen);
        net.render({ cust: faint,
          depot: d => (prev.has(d.id) ? { fill: tokens().accent, stroke: '#ffffff', halo: true }
            : tried.has(d.id) ? { fill: tokens().warn, stroke: chosen.has(d.id) ? tokens().accent : casing(), halo: chosen.has(d.id) }
              : { ...depotBase(d), op: 0.25 }),
          depotNote: d => { const t = it.tried.find(x => x.depots.includes(d.id) && !prev.has(d.id)); return t ? `tried in round ${it.step}: ${chf(t.profit_day, 0)} a day` : ''; },
          markers: it.chosen.map(id => net.nodeById.get(id)).filter(Boolean).map(d => ({ lon: d.lon, lat: d.lat, text: depotName(d.id), cls: 'map-chip--hub' })) });
        clear(panel);
        title(`Location search · round ${it.step} of ${its.length}`, [['live', 'PyVRP in the loop']]);
        const ctl = html('div', { class: 'controls pp-ctl' }, panel);
        its.forEach((x, i) => html('button', { class: 'btn btn--ghost btn--sm', type: 'button', 'aria-pressed': String(i === k), text: `Round ${x.step}`, onclick: () => { clearTimeout(timer); k = i; draw(); } }, ctl));
        const sorted = [...it.tried].sort((a, b) => Number(b.feasible) - Number(a.feasible) || b.profit_day - a.profit_day);
        const max = Math.max(1, ...sorted.filter(t => t.feasible).map(t => Math.abs(t.profit_day)));
        const chosenKey = [...it.chosen].sort().join('|');
        const wrap = html('div', { class: 'pp-scroll pp-scroll--short' }, panel);
        for (const t of sorted) {
          const isChosen = [...t.depots].sort().join('|') === chosenKey;
          const added = t.depots.filter(id => !prev.has(id)).map(depotName).join(' + ') || t.depots.map(depotName).join(' + ');
          html('div', { class: `pp-row pp-row--try${isChosen ? ' is-chosen' : ''}`, html: `<span>${k > 0 ? '+ ' : ''}${esc(added)}</span>
            <div class="pp-bar"><span style="width:${t.feasible ? Math.abs(t.profit_day) / max * 100 : 0}%;background:var(${t.profit_day >= 0 ? '--accent' : '--road'})"></span></div>
            <span class="num">${t.feasible ? chf(t.profit_day, 0) + (isChosen ? ' ✓' : '') : 'Infeasible'}</span>` }, wrap);
        }
        profitChart(its, k);
        tex('J^{(n+1)} = J^{(n)} \\cup \\Big\\{ \\arg\\max_{j \\notin J^{(n)}}\\ \\Pi^{\\,PyVRP}\\big(J^{(n)} \\cup \\{j\\}\\big) \\Big\\}');
        note(`Each row evaluates one depot setup. The solver chooses deliveries based on revenue, costs and available capacity. The bars show daily profit for feasible plans. The search keeps the set from round ${its[bestIt]?.step}.`);
        if (!reduced() && its.length > 1) timer = setTimeout(() => { k = (k + 1) % its.length; draw(); }, 4200);
      };
      draw();
      stopStep = () => clearTimeout(timer);
    },

    result() {
      if (needDesign()) { fitCity(); net.render({ cust: bySegment(), depot: depotBase }); legend(segLegend()); return; }
      fitCity({ pitch: 38, bearing: -12 });
      const best = D.design.best, base = D.design.baseline, range = planHours(best);
      net.setArrivals(best.routes);
      net.render(resultView({ withClock: true, routesOp: 0.42 }));
      resultLegend();
      title('Default scenario · best plan found', [['live', 'PyVRP'], ['illustrative', 'replay time-compressed']]);
      const row = html('div', { class: 'pp-clock' }, panel);
      clockUi.time = html('span', { class: 'pp-clock__t num', text: clock(simClock.time) }, row);
      const play = html('button', { class: 'btn btn--ghost btn--sm', type: 'button', text: simClock.still ? 'Static frame' : 'Pause', disabled: simClock.still,
        onclick: () => { simClock.play(!simClock.playing); play.textContent = simClock.playing ? 'Pause' : 'Play'; } }, row);
      clockUi.slider = html('input', { class: 'slider', type: 'range', min: range[0], max: range[1], step: 1 / 30, 'aria-label': 'Time of day',
        oninput: e => simClock.seek(Number(e.target.value)) }, row);
      clockUi.sub = html('span', { class: 'pp-clock__s' }, row);
      simClock.setRange(range);
      simClock.play(true);
      simClock.seek(simClock.still ? Math.min(range[1], range[0] + 2.5) : range[0] + 0.6);
      simClock.enable(true);
      const d = best.profit_year - (base?.profit_year ?? best.profit_year);
      const big = html('div', { class: 'pp-kpis' }, panel);
      big.innerHTML = [
        ['Warehouses opened', fmt(best.depots.length), best.depots.map(x => x.name.replace('Hub Zürich ', '')).join(', ')],
        ['Stops with deliveries', `${fmt(best.served)} / ${fmt(best.served + (best.unserved?.length || 0))}`, `daily pallets delivered / offered: ${fmt(best.eup_per_day, 0)} / ${fmt(D.design.demand?.offered_eup, 0)}`],
        ['Revenue per day', chf(best.revenue_day, 0), `${fmt(best.routes.length)} tours, ${fmt(best.distance_km, 0)} km`],
        ['Profit per year', money(best.profit_year), base ? `${d >= 0 ? '+' : '−'}${money(Math.abs(d)).replace('CHF ', 'CHF ')} vs ${base.label}` : ''],
        ['Investment', money(best.capex_chf), best.payback_years != null ? `payback ${fmt(best.payback_years, 1)} years` : 'no payback at these inputs'],
        [`NPV over ${fmt(D.design.params?.horizon_years)} years`, money(best.npv_chf), `price ${fmt((D.design.params?.price_discount ?? 0) * 100, 0)} % below today's cost`],
      ].map(([l, v, s]) => `<div><dt>${l}</dt><dd class="num">${v}</dd><small>${esc(s)}</small></div>`).join('');
      note(D.trips ? 'Tours follow real streets (vans on roads, bikes on the cycle network). Arrival times are the solver\'s.' : 'Snapping the tours onto the street graph…');
      stopStep = () => { simClock.enable(false); clockUi.time = clockUi.slider = clockUi.sub = null; net.setArrivals(null); };
    },
  };

  function profitChart(its, k) {
    const W = 600, Hh = 104, pad = { l: 8, r: 8, t: 16, b: 22 };
    // best configuration found for each number of warehouses (a round tries sets of one size)
    const byN = new Map();
    for (const it of its) for (const t of it.tried) if (t.feasible && (!byN.has(t.depots.length) || byN.get(t.depots.length) < t.profit_day)) byN.set(t.depots.length, t.profit_day);
    const bestN = D.design.best.depots.length, kN = its[k]?.tried[0]?.depots.length;
    byN.set(bestN, Math.max(byN.get(bestN) ?? -Infinity, D.design.best.profit_day));
    const pts = [...byN.entries()].sort((a, b) => a[0] - b[0]);
    const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
    const x0 = Math.min(...xs) - 0.5, x1 = Math.max(...xs) + 0.5, y0 = Math.min(0, ...ys), y1 = Math.max(0, ...ys);
    const X = v => pad.l + (v - x0) / (x1 - x0 || 1) * (W - pad.l - pad.r), Y = v => pad.t + (1 - (v - y0) / (y1 - y0 || 1)) * (Hh - pad.t - pad.b);
    const s = svg('svg', { viewBox: `0 0 ${W} ${Hh}`, class: 'chart mini', role: 'img', 'aria-label': 'Best profit per day found for each number of warehouses' }, panel);
    svg('line', { x1: pad.l, x2: W - pad.r, y1: Y(0), y2: Y(0), class: 'mini__target' }, s);
    svg('text', { x: pad.l, y: Y(0) - 4, text: 'CHF 0 / day' }, s);
    if (pts.length > 1) svg('path', { class: 'mini__line', d: pts.map((p, i) => `${i ? 'L' : 'M'}${X(p[0])} ${Y(p[1])}`).join('') }, s);
    pts.forEach((p, i) => {
      svg('circle', { cx: X(p[0]), cy: Y(p[1]), r: p[0] === kN ? 6 : 4, class: 'mini__pt', opacity: p[0] === kN ? 1 : 0.55 }, s);
      svg('text', { x: X(p[0]), y: Hh - 6, 'text-anchor': 'middle', text: `${p[0]} warehouse${p[0] === 1 ? '' : 's'}${p[0] === bestN ? ' · chosen' : ''}` }, s);
      svg('text', { x: X(p[0]), y: Y(p[1]) - 9, 'text-anchor': 'middle', class: 'mini__now-t', text: chf(p[1], 0) }, s);
    });
  }

  // ── step activation ──
  let current = null;
  const activate = (name, force = false) => {
    if (name === current && !force) return;
    current = name;
    steps.forEach(s => s.classList.toggle('is-active', s.dataset.step === name));
    stopStep?.(); stopStep = null;
    clear(panel);
    try { STEPS[name]?.(); } catch (err) {
      console.error(`[system] step ${name}`, err);
      html('div', { class: 'error-box', text: `This step could not be drawn: ${err.message}` }, panel);
    }
  };
  const phone = window.matchMedia('(max-width: 900px)').matches;
  const io = new IntersectionObserver(entries => {
    for (const e of entries) if (e.isIntersecting) activate(e.target.dataset.step);
  }, { rootMargin: phone ? '-72% 0px -22% 0px' : '-45% 0px -45% 0px' });
  steps.forEach(s => io.observe(s));
  activate('suppliers');

  // ── data that arrives later ──
  get('/api/constraints').then(r => { D.constraints = r.constraints; if (current === 'constraints') activate(current, true); }).catch(() => {});
  const needs = new Set(['objective', 'algorithm', 'result']);
  async function loadDesign() {
    D.error = null;
    if (needs.has(current)) activate(current, true);
    try {
      D.design = await defaultDesign();
      const best = D.design.best;
      put('iterations', fmt(D.design.iterations?.length || 0));
      put('tried', fmt((D.design.iterations || []).reduce((s, it) => s + it.tried.length, 0)));
      put('opened', fmt(best.depots.length)); put('served', fmt(best.served)); put('routes', fmt(best.routes.length));
      if (needs.has(current)) activate(current, true);
      D.trips = (await planTrips(best)).trips;
      if (needs.has(current) && current !== 'algorithm') activate(current, true);
    } catch (err) {
      D.error = err.message;
      if (needs.has(current)) activate(current, true);
    }
  }
  loadDesign();
}
