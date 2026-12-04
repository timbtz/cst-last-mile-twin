/**
 * 08 · Routing: the Zürich scenario (GET /api/scenario/zurich) on a map, and on
 * demand the PyVRP solution (POST /api/scenario/zurich/route) with routes,
 * schedules and the portfolio result. Falls back to zurich.json / a schematic
 * view while the endpoints are not available.
 */
import { $, html, clear, tooltip, reducedMotion } from '../lib/dom.js';
import { loadGeo, projection, bboxOf, polyline, along } from '../lib/geo.js';
import { get, post } from '../lib/api.js';
import { tokens, alpha, onThemeChange } from '../lib/theme.js';
import { state } from '../lib/state.js';
import { chf, clock, fmt, auto } from '../lib/format.js';
import { mulberry32 } from '../lib/rng.js';

const SHIPPER_COLORS = ['--c-pharma', '--road', '--lastmile', '--o-derived', '--warn', '--rail'];
const colorFor = (T, i) => [T.cst, T.road, T.lastmile, T['o-derived'], T.warn, T.rail][i % 6];
const cacheKey = req => JSON.stringify(req);
const routeCache = new Map();
// Demand case: ?case=<id> (default: the pharma + bakery + produce case). Cases come from GET /api/cases.
const CASE = new URLSearchParams(location.search).get('case') || 'zurich';

export async function initRouting(root) {
  const canvas = $('canvas.zurich-canvas', root), caption = $('.routing__caption', root), srcTag = $('[data-zurich-source]', root);
  const spec = $('.routing__spec', root);
  const [scenario, zgeo, cases] = await Promise.all([get(`/api/scenario/${CASE}`).catch(() => null), loadGeo('zurich'),
    get('/api/cases').catch(() => [])]);

  // ------------- data assembly (endpoint > geo file > schematic)
  let customers = [], hub = null, districts = zgeo?.outline || [], lakes = zgeo?.lakes || [], shippers = [];
  if (scenario) {
    customers = scenario.customers.map(c => ({ ...c, lon: +c.lon, lat: +c.lat }));
    hub = scenario.hub; shippers = scenario.shippers || [];
    srcTag.replaceWith(html('span', { class: 'tag tag--research', text: 'scenario API' }));
  } else if (zgeo && (zgeo.nodes.length || zgeo.outline.length)) {
    customers = zgeo.nodes.filter(n => !String(n.kind).includes('hub'));
    hub = zgeo.nodes.find(n => String(n.kind).includes('hub'));
    srcTag.replaceWith(html('span', { class: 'tag tag--research', text: 'zurich.json' }));
  } else {
    const rng = mulberry32(5);
    hub = { name: 'Zürich distribution hub', lon: 8.505, lat: 47.392 };
    customers = Array.from({ length: 60 }, (_, i) => {
      const a = rng() * Math.PI * 2, r = 3.2 * Math.sqrt(rng());
      return { id: `c${i}`, name: `Customer ${i + 1}`, lon: 8.5417 + r * Math.cos(a) / 75.4, lat: 47.3769 + r * Math.sin(a) / 111.3, shippers: [['pharma', 'bakery', 'produce'][i % 3]] };
    });
    lakes = [[[8.535, 47.367], [8.548, 47.36], [8.56, 47.345], [8.575, 47.33], [8.56, 47.328], [8.545, 47.345], [8.53, 47.36]]];
    srcTag.replaceWith(html('span', { class: 'tag tag--illustrative', text: 'schematic — scenario API unavailable' }));
  }
  const shipperIds = [...new Set([...shippers.map(s => s.shipper_id), ...customers.flatMap(c => c.shippers || [])])];

  // ------------- map
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  let routes = null, anim = 0, t0 = 0;
  const allPts = [...customers.map(c => [c.lon, c.lat]), ...(hub ? [[hub.lon, hub.lat]] : []), ...districts.flat()];
  const bb = bboxOf(allPts) || [8.45, 47.33, 8.62, 47.43];
  const pad = 0.004; const bbox = [bb[0] - pad, bb[1] - pad, bb[2] + pad, bb[3] + pad];
  let P, W, H;
  function resize() {
    const r = canvas.getBoundingClientRect(); W = r.width; H = r.height;
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    P = projection(bbox, W, H, 14);
    draw();
  }
  function draw(time = 0) {
    const T = tokens(), c = canvas.getContext('2d');
    c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, W, H);
    const ring = pts => { c.beginPath(); pts.forEach((p, i) => { const [x, y] = P(p); i ? c.lineTo(x, y) : c.moveTo(x, y); }); c.closePath(); };
    for (const d of districts) { ring(d); c.fillStyle = alpha(T.land, .9); c.fill(); c.strokeStyle = T['land-line']; c.lineWidth = .8; c.stroke(); }
    for (const l of lakes) { ring(l); c.fillStyle = T.lake; c.fill(); }
    if (routes) {
      routes.routes.forEach((rt, i) => {
        const pts = (rt.path || []).map(P); if (pts.length < 2) return;
        c.beginPath(); pts.forEach(([x, y], j) => j ? c.lineTo(x, y) : c.moveTo(x, y));
        c.strokeStyle = alpha(colorFor(T, i), .75); c.lineWidth = 2; c.stroke();
        if (time && !reducedMotion()) {
          const pl = polyline(pts), f = ((time / 1000) * 0.08 + i * 0.13) % 1, p = along(pl, f * pl.length);
          c.beginPath(); c.arc(p.x, p.y, 4, 0, Math.PI * 2); c.fillStyle = colorFor(T, i); c.fill();
        }
      });
    }
    for (const cu of customers) {
      const [x, y] = P([cu.lon, cu.lat]);
      const k = shipperIds.indexOf((cu.shippers || [])[0]);
      c.beginPath(); c.arc(x, y, (cu.shippers || []).length > 1 ? 4 : 3, 0, Math.PI * 2);
      c.fillStyle = colorFor(T, Math.max(0, k)); c.fill();
      if ((cu.shippers || []).length > 1) { c.lineWidth = 1.5; c.strokeStyle = T.text; c.stroke(); }
    }
    if (hub) { const [x, y] = P([hub.lon, hub.lat]); c.fillStyle = T.cst; c.strokeStyle = T.surface; c.lineWidth = 2; c.fillRect(x - 7, y - 7, 14, 14); c.strokeRect(x - 7, y - 7, 14, 14); }
  }
  new ResizeObserver(resize).observe(canvas);
  onThemeChange(() => draw());

  const tip = tooltip(canvas.parentElement);
  canvas.addEventListener('mousemove', ev => {
    const r = canvas.getBoundingClientRect(), x = ev.clientX - r.left, y = ev.clientY - r.top;
    let best = null, bd = 9;
    for (const cu of customers) { const [cx, cy] = P([cu.lon, cu.lat]); const d = Math.hypot(cx - x, cy - y); if (d < bd) { bd = d; best = cu; } }
    if (!best) return tip.hide();
    tip.show(`<b>${best.name || best.label || best.id}</b>${best.district ? `<br>${best.district}` : ''}<br>${(best.shippers || []).join(' + ') || ''}`, x + canvas.offsetLeft, y + canvas.offsetTop);
  });
  canvas.addEventListener('mouseleave', () => tip.hide());

  // ------------- caption + shipper table
  caption.innerHTML = scenario
    ? `${fmt(customers.length)} customers · ${fmt(scenario.total_drops)} drops · ${fmt(scenario.total_rc)} roll containers ≈ ${fmt(scenario.total_containers)} CST containers per day. Shared addresses have an outline.`
    : `${fmt(customers.length)} customer locations (${scenario === null && !zgeo ? 'illustrative' : 'from zurich.json'}). Colours by shipper.`;

  const panel = html('div', { class: 'panel', style: 'margin-top:16px' }, root.querySelector('.wrap'));
  const ph = html('div', { class: 'panel__head' }, panel);
  html('h3', { text: 'Optimised tours (PyVRP)' }, ph);
  const status = html('span', { class: 'tag tag--plain', text: scenario ? 'ready' : 'endpoint unavailable' }, ph);
  if (shippers.length) {
    const t = html('table', { class: 'tbl', style: 'margin-top:12px' }, html('div', { class: 'hscroll' }, panel));
    const hr = html('tr', {}, html('thead', {}, t));
    for (const h of ['Shipper', 'Temperature', 'Customers', 'Drops', 'Roll cont.', 'EUP', 'Window']) html('th', { text: h }, hr);
    const tb = html('tbody', {}, t);
    shippers.forEach((s, i) => {
      const tr = html('tr', {}, tb);
      html('td', { class: 'lbl', html: `<span class="dot" style="background:${colorFor(tokens(), i)}"></span> ${s.label}` }, tr);
      for (const v of [s.temp_class, s.customers, s.drops, s.rc, s.eup]) html('td', { class: typeof v === 'number' ? 'n' : '', text: typeof v === 'number' ? auto(v) : v }, tr);
      html('td', { class: 'n', text: `${clock(s.w0)}–${clock(s.w1)}` }, tr);
    });
  }
  const ctl = html('div', { class: 'controls', style: 'margin-top:12px' }, panel);
  if (cases.length > 1) {                            // switch demand case (reloads the section's data)
    const l = html('label', { class: 'toggle', style: 'gap:6px' }, ctl);
    l.append('case');
    const sel = html('select', { 'aria-label': 'Demand case', style: 'font:13px var(--mono);padding:4px 6px;border-radius:8px;border:1px solid var(--line-strong);background:var(--surface-2);color:var(--text)' }, l);
    for (const c of cases) html('option', { value: c.case_id, text: c.title, selected: c.case_id === CASE }, sel);
    sel.addEventListener('change', () => {
      const u = new URL(location.href); u.searchParams.set('case', sel.value); u.hash = 'routing'; location.href = u.toString();
    });
  }
  // Same defaults as the server's pre-computed run (cst/warm.py), so the first solve is instant.
  const fleet = { van35_bev: 60, 'van35_bev:reefer': 30, cargobike_bev: 40 };
  for (const [k, label] of [['van35_bev', 'e-vans'], ['van35_bev:reefer', 'e-vans 2–8 °C'], ['cargobike_bev', 'cargo bikes']]) {
    const l = html('label', { class: 'toggle', style: 'gap:6px' }, ctl);
    l.append(label);
    const inp = html('input', { type: 'number', min: 0, max: 99, value: fleet[k], style: 'width:56px;font:13px var(--mono);padding:4px 6px;border-radius:8px;border:1px solid var(--line-strong);background:var(--surface-2);color:var(--text)', 'aria-label': `${label} in the fleet` }, l);
    inp.addEventListener('change', () => { fleet[k] = Math.max(0, +inp.value || 0); });
  }
  const btn = html('button', { class: 'btn', type: 'button', text: 'Solve tours', disabled: !scenario }, ctl);
  const out = html('div', { style: 'margin-top:14px' }, panel);
  if (!scenario) html('div', { class: 'empty', text: 'The routing endpoint (POST /api/scenario/zurich/route) is not available yet. The cost model above uses the continuous tour approximation meanwhile.' }, out);

  btn.addEventListener('click', async () => {
    const req = { fleet: { ...fleet }, runtime_s: 20 };
    const key = cacheKey(req);
    btn.disabled = true; clear(out);
    const prog = html('div', { class: 'empty' }, out);
    const started = performance.now();
    const timer = setInterval(() => { prog.textContent = `Solving with PyVRP… ${Math.round((performance.now() - started) / 1000)} s (typically 20–30 s)`; }, 250);
    status.textContent = 'solving';
    try {
      const res = routeCache.get(key) || await post(`/api/scenario/${CASE}/route`, req);
      routeCache.set(key, res);
      routes = res;
      renderSolution(out, res);
      status.className = 'tag tag--live'; status.textContent = 'solved';
      cancelAnimationFrame(anim);
      const loop = now => { draw(now - t0); anim = requestAnimationFrame(loop); };
      t0 = performance.now(); anim = requestAnimationFrame(loop);
    } catch (e) {
      clear(out); html('div', { class: 'error-box', text: e.message }, out);
      status.textContent = 'failed';
    } finally { clearInterval(timer); btn.disabled = false; }
  });

  // ------------- where should goods arrive? (POST /api/scenario/{case}/hubs)
  const hp = html('div', { class: 'panel', style: 'margin-top:16px' }, root.querySelector('.wrap'));
  const hh = html('div', { class: 'panel__head' }, hp);
  html('h3', { text: 'Where should goods arrive? CST city hubs compared' }, hh);
  const hstatus = html('span', { class: 'tag tag--plain', text: scenario ? 'ready' : 'endpoint unavailable' }, hh);
  html('p', { class: 'panel__sub', text: 'Last-mile cost from each candidate hub of the federal plan alone, and with several hubs open at once (the solver decides which hub serves which customer).' }, hp);
  const hbtn = html('button', { class: 'btn btn--ghost', type: 'button', text: 'Compare hubs', disabled: !scenario }, html('div', { class: 'controls' }, hp));
  const hout = html('div', { style: 'margin-top:12px' }, hp);
  hbtn.addEventListener('click', async () => {
    hbtn.disabled = true; hstatus.textContent = 'solving (≈1 min first time)'; clear(hout);
    try {
      const r = await post(`/api/scenario/${CASE}/hubs`, {});
      const t = html('table', { class: 'tbl' }, html('div', { class: 'hscroll' }, hout));
      const hr = html('tr', {}, html('thead', {}, t));
      for (const h of ['Arrival', 'CHF / day', 'CHF / pallet', 'km', 'Routes', 'Customers per hub']) html('th', { text: h }, hr);
      const tb = html('tbody', {}, t);
      for (const x of [...r.single, ...r.combined]) {
        const tr = html('tr', {}, tb);
        html('td', { class: 'lbl', html: `${x.label === r.best ? '<b>' : ''}${x.label}${x.label === r.best ? ' ★</b>' : ''}` }, tr);
        for (const v of [x.cost_chf, x.cost_per_eup, x.distance_km, x.routes]) html('td', { class: 'n', text: auto(v) }, tr);
        html('td', { class: 'small', text: Object.entries(x.per_hub).map(([k, v]) => `${k.replace('hub_zurich_', '')}: ${v.stops}`).join(' · ') }, tr);
      }
      html('p', { class: 'note', text: `${fmt(r.stops)} stops, ${fmt(r.eup_per_day, 0)} pallets/day. ${r.note}` }, hout);
      hstatus.className = 'tag tag--live'; hstatus.textContent = r.cached ? 'cached' : 'solved';
    } catch (e) { html('div', { class: 'error-box', text: e.message }, hout); hstatus.textContent = 'failed'; }
    finally { hbtn.disabled = false; }
  });

  // ------------- compare options: suppliers × vehicles × hubs (POST /api/compare/{case})
  if (scenario) {
    const cp = html('div', { class: 'panel', style: 'margin-top:16px' }, root.querySelector('.wrap'));
    const ch = html('div', { class: 'panel__head' }, cp);
    html('h3', { text: 'Compare options: same customers, same rules, solved three ways' }, ch);
    const cst = html('span', { class: 'tag tag--plain', text: 'ready' }, ch);
    html('p', { class: 'panel__sub', text: 'Pick suppliers, the vehicles for today\'s road delivery and for the CST last mile, and the city hub(s). PyVRP solves A) road, every supplier with its own trucks from Härkingen (today), B) one road carrier bundling them, C) the CST chain — with the night ban, city access times and delivery windows applied to all.' }, cp);
    const grid = html('div', { class: 'compare-grid' }, cp);
    const group = (title, items, checked) => {
      const box = html('fieldset', { class: 'compare-box' }, grid);
      html('legend', { text: title }, box);
      const inputs = items.map(([value, label]) => {
        const l = html('label', { class: 'compare-opt' }, box);
        const i = html('input', { type: 'checkbox', value, checked: checked(value) }, l);
        l.append(` ${label}`);
        return i;
      });
      return () => inputs.filter(i => i.checked).map(i => i.value);
    };
    const pickShippers = group('Suppliers', shippers.map(s => [s.shipper_id, s.label]), () => true);
    const pickRoad = group('Road vehicles (today)', [['truck18_diesel', 'Truck 18 t diesel'], ['van35_diesel', 'Van 3.5 t diesel'],
      ['truck18_bev', 'Truck 18 t electric'], ['semi40_diesel', 'Semi 40 t diesel']], v => ['truck18_diesel', 'van35_diesel'].includes(v));
    const pickCst = group('CST last-mile vehicles', [['van35_bev', 'E-van'], ['van35_bev:reefer', 'E-van refrigerated'],
      ['cargobike_bev', 'E-cargo bike'], ['truck18_bev', 'E-truck 18 t'], ['truck18_bev:reefer', 'E-truck refrigerated']],
      v => CASE === 'zurich' ? ['van35_bev', 'van35_bev:reefer', 'cargobike_bev'].includes(v) : ['truck18_bev', 'truck18_bev:reefer', 'van35_bev'].includes(v));
    const pickHubs = group('CST city hubs', [['hub_zurich_zentrum_nord', 'Zentrum Nord'], ['hub_zurich_zentrum_sued', 'Zentrum Süd'],
      ['hub_zurich_oerlikon', 'Oerlikon'], ['hub_zurich_nord', 'Nord'], ['hub_zurich_ost', 'Ost']], v => v === 'hub_zurich_zentrum_nord');
    const cbtn = html('button', { class: 'btn', type: 'button', text: 'Compare' }, html('div', { class: 'controls', style: 'margin-top:10px' }, cp));
    const cout = html('div', { style: 'margin-top:12px' }, cp);
    const fleetOf = (ids, n) => Object.fromEntries(ids.map(id => [id, n]));
    cbtn.addEventListener('click', async () => {
      const body = { shippers: pickShippers(), road_fleet: fleetOf(pickRoad(), 40), cst_fleet: fleetOf(pickCst(), 40), hubs: pickHubs(), runtime_s: 6 };
      if (!body.shippers.length || !Object.keys(body.road_fleet).length || !Object.keys(body.cst_fleet).length || !body.hubs.length) {
        clear(cout); html('div', { class: 'empty', text: 'Pick at least one supplier, road vehicle, CST vehicle and hub.' }, cout); return;
      }
      cbtn.disabled = true; clear(cout); cst.textContent = 'solving (≈30–60 s first time)';
      const t0 = performance.now();
      const prog = html('div', { class: 'empty' }, cout);
      const timer = setInterval(() => { prog.textContent = `PyVRP is solving the three options… ${Math.round((performance.now() - t0) / 1000)} s`; }, 250);
      try {
        const r = await post(`/api/compare/${CASE}`, body);
        clear(cout);
        const k = html('div', { class: 'kpis' }, cout);
        for (const [label, v, key] of [['CST may charge (vs today)', chf(r.mainhaul_max_vs_today), true],
          ['…vs a bundling road carrier', chf(r.mainhaul_max_vs_bundled_road)], ['Pallets per day', fmt(r.eup_per_day, 0)], ['Stops', fmt(r.stops)]]) {
          const t = html('div', { class: `kpi ${key ? 'kpi--key' : ''}` }, k);
          html('div', { class: 'kpi__label', text: label }, t); html('div', { class: 'kpi__value', text: v }, t);
        }
        const t = html('table', { class: 'tbl', style: 'margin-top:12px' }, html('div', { class: 'hscroll' }, cout));
        const hr = html('tr', {}, html('thead', {}, t));
        for (const h of ['Option', 'CHF / day', 'CHF / pallet', 'km', 'Routes', 'kg CO₂e', 'All served']) html('th', { text: h }, hr);
        const tb = html('tbody', {}, t);
        for (const o of r.options) {
          const tr = html('tr', {}, tb);
          html('td', { class: 'lbl', html: o.option === r.best ? `<b>${o.option} ★</b>` : o.option }, tr);
          for (const v of [o.cost_chf_day, o.cost_per_eup, o.distance_km, o.routes, o.co2_kg]) html('td', { class: 'n', text: auto(v) }, tr);
          html('td', { class: 'n', text: o.feasible && !o.unserved ? 'yes' : `no (${o.unserved})` }, tr);
        }
        const t2 = html('table', { class: 'tbl', style: 'margin-top:12px' }, html('div', { class: 'hscroll' }, cout));
        const hr2 = html('tr', {}, html('thead', {}, t2));
        for (const h of ['Today, per supplier', 'Pallets', 'Stops', 'Routes', 'CHF / pallet']) html('th', { text: h }, hr2);
        const tb2 = html('tbody', {}, t2);
        for (const p of r.per_supplier) {
          const tr = html('tr', {}, tb2);
          html('td', { class: 'lbl', text: p.label }, tr);
          for (const v of [p.eup, p.stops, p.routes, p.cost_per_eup]) html('td', { class: 'n', text: auto(v) }, tr);
        }
        html('p', { class: 'note', text: `CST chain includes the main haul at the assumed CHF ${fmt(r.mainhaul_price, 0)} per pallet. ${r.note}` }, cout);
        cst.className = 'tag tag--live'; cst.textContent = r.cached ? 'cached' : 'solved';
      } catch (e) { clear(cout); html('div', { class: 'error-box', text: e.message }, cout); cst.textContent = 'failed'; }
      finally { clearInterval(timer); cbtn.disabled = false; }
    });
  }

  html('p', { class: 'note', html: 'Fleet notes: Swiss-legal e-cargo bikes carry about 165 kg, so they take roll containers, not full pallets. Vaccines need 2–8 °C (GDP); from January 2027 basic insurance pays for vaccinations in pharmacies, which means more small chilled drops.' }, spec);
}

function renderSolution(host, res) {
  clear(host);
  const pf = res.portfolio;
  if (pf) {
    const k = html('div', { class: 'kpis' }, host);
    for (const [label, v, key] of [['Truck per pallet', chf(pf.road_cost_per_eup)], ['Hub chain per pallet', chf(pf.chain_cost_per_eup)], ['Max main-haul price', chf(pf.mainhaul_max_per_eup), true], ['Pallets per day', fmt(pf.eup_per_day, 1)]]) {
      const t = html('div', { class: `kpi ${key ? 'kpi--key' : ''}`, style: key ? 'grid-column:auto' : '' }, k);
      html('div', { class: 'kpi__label', text: label }, t); html('div', { class: 'kpi__value', text: v }, t);
    }
  }
  const tbl = html('table', { class: 'tbl', style: 'margin-top:12px' }, html('div', { class: 'hscroll' }, host));
  const hr = html('tr', {}, html('thead', {}, tbl));
  for (const h of ['Vehicle', 'Trips', 'Stops', 'Start', 'End', 'km', 'CHF', 'kg CO₂e']) html('th', { text: h }, hr);
  const tb = html('tbody', {}, tbl);
  for (const r of res.routes || []) {
    const tr = html('tr', {}, tb);
    html('td', { class: 'lbl', text: r.label || r.vehicle_id }, tr);
    for (const v of [r.trips, Array.isArray(r.stops) ? r.stops.length : r.stops]) html('td', { class: 'n', text: fmt(v) }, tr);
    html('td', { class: 'n', text: clock(r.start_h) }, tr); html('td', { class: 'n', text: clock(r.end_h) }, tr);
    for (const v of [r.distance_km, r.cost_chf, r.co2_kg]) html('td', { class: 'n', text: auto(v) }, tr);
  }
}
