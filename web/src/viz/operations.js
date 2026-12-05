/**
 * Operating concept: vehicles, tours, staff and shifts over a typical day.
 * Starts with the cost model's analytic plan (instant) and upgrades to the routed PyVRP day plan of the
 * selected case (POST /api/scenario/{case}/route): one route = one vehicle and one driver shift.
 */
import { $, html, svg, clear, originTag } from '../lib/dom.js';
import { routedCase } from '../lib/api.js';
import { state, subscribe } from '../lib/state.js';
import { fmt, chf, clock } from '../lib/format.js';
import { caseSel, onCase, caseButtons, CASE_INFO } from '../lib/cases.js';

const VCOL = { van35_bev: 'var(--lastmile)', 'van35_bev:reefer': 'var(--o-derived)', cargobike_bev: 'var(--cst)', truck18_bev: 'var(--road)', 'truck18_bev:reefer': 'var(--warn)' };
const vcol = id => VCOL[id] || 'var(--muted)';
const vlabel = id => {
  const [base, mod] = id.split(':');
  const l = state.meta.vehicles.find(v => v.id === base)?.label || base;
  return mod === 'reefer' ? `${l}, refrigerated` : l;
};

export async function initOperations(root) {
  await caseButtons($('.ops__switch', root), 'Demand case for the day plan');
  const host = $('.ops', root);
  let routed = null;

  const analytic = box => {
    const res = state.result; if (!res) return;
    clear(box);
    const lm = res.routes.lastmile, P = res.params, S = res.schedule || {};
    html('p', { class: 'note', html: `<b>Cost-model plan (${fmt(P['demand.eup_per_day'])} pallets, ${fmt(P['demand.stops_per_day'], 0)} stops):</b> ${lm.vehicles} × ${vlabel(lm.vehicle)}, ${lm.tours} tours (${lm.tours_per_vehicle} per vehicle, ${lm.stops_per_tour} stop(s) each), ${fmt(lm.duration_h, 1)} driver-hours, first van out at ${clock(S.lastmile_start_h)}, last delivery ${clock(lm.last_delivery_h)}. Follows the sliders.` }, box).prepend(originTag('live'), ' ');
  };

  onCase(id => {
    routed = null; clear(host);
    const a = html('div', {}, host);
    analytic(a);
    const out = html('div', {}, host);
    const ctl = html('div', { class: 'controls' }, out);
    const btn = html('button', { class: 'btn', type: 'button', text: `Load the routed day: ${CASE_INFO[id]?.short || id}` }, ctl);
    const note = html('span', { class: 'small muted', text: 'PyVRP day plan, cached on the server; a first solve takes 20–60 s.' }, ctl);
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      const t0 = performance.now();
      const timer = setInterval(() => { note.textContent = `Solving… ${Math.round((performance.now() - t0) / 1000)} s`; }, 500);
      try {
        const r = await routedCase(id);
        clearInterval(timer);
        if (caseSel.id !== id) return;
        routed = r; clear(out); renderDay(out, r);
      } catch (e) { clearInterval(timer); note.textContent = `Not available: ${e.message}`; note.style.color = 'var(--bad)'; btn.disabled = false; }
    });
    host._analytic = a;
  });
  subscribe(() => { if (host._analytic?.isConnected) analytic(host._analytic); if (routed) { /* routed plan is independent of the sliders */ } });
}

function renderDay(host, r) {
  const P = state.result.params;
  const routes = [...r.routes].sort((a, b) => a.start_h - b.start_h || a.end_h - b.end_h);
  const types = [...new Set(routes.map(x => x.vehicle_id))];
  const hours = routes.reduce((s, x) => s + x.duration_h, 0);
  const longest = Math.max(...routes.map(x => x.duration_h));
  const trips = routes.reduce((s, x) => s + (x.trips || 1), 0);
  const stops = routes.reduce((s, x) => s + x.stops.length, 0);

  const kp = html('div', { class: 'kpis ops__kpis' }, host);
  const tile = (v, l, s) => { const d = html('div', { class: 'kpi' }, kp); html('div', { class: 'kpi__label', text: l }, d); html('div', { class: 'kpi__value', html: v }, d); html('div', { class: 'kpi__sub', html: s }, d); };
  tile(fmt(routes.length), 'Vehicles = driver shifts', types.map(t => `${routes.filter(x => x.vehicle_id === t).length} × ${vlabel(t)}`).join('<br>'));
  tile(fmt(trips), 'Tours from the hub', `${fmt(stops)} stops · ${fmt(stops / trips, 1)} stops per tour · reload at the hub between tours`);
  tile(`${fmt(hours, 0)} h`, 'Driver-hours on the road', `longest shift ${fmt(longest, 1)} h (limit 9 h) · average ${fmt(hours / routes.length, 1)} h`);
  tile(`${clock(Math.min(...routes.map(x => x.start_h)))}–${clock(Math.max(...routes.map(x => x.end_h)))}`, 'First departure – last return', `last delivery ${clock(Math.max(...routes.map(x => x.last_delivery_h ?? x.end_h)))}`);
  tile(chf(r.cost_per_eup), 'Last mile per pallet', `${chf(r.cost_chf, 0)} a day · ${fmt(r.distance_km, 0)} km · ${fmt(r.eup, 0)} pallets`);

  // ---- per half hour: drivers on the road, pallets leaving the hub, hub staff
  const t0 = Math.floor(Math.min(4, ...routes.map(x => x.start_h))), t1 = Math.ceil(Math.max(...routes.map(x => x.end_h)));
  const slots = [];
  for (let h = t0; h < t1; h += 0.5) slots.push(h);
  const drivers = slots.map(h => routes.filter(x => x.start_h < h + 0.5 && x.end_h > h).length);
  const stepMin = P['handling.time_per_step_min'];
  const out = slots.map(() => 0);
  for (const x of routes) {
    const byTrip = new Map();
    for (const s of x.schedule || []) { const e = byTrip.get(s.trip) || { eup: 0, first: Infinity }; e.eup += s.eup || 0; e.first = Math.min(e.first, s.arrive_h); byTrip.set(s.trip, e); }
    if (!byTrip.size) byTrip.set(0, { eup: x.eup, first: x.start_h });
    [...byTrip.values()].forEach((e, i) => {
      const depart = i === 0 ? x.start_h : e.first - 0.25;            // later trips: loaded shortly before their first stop
      const k = Math.max(0, Math.min(slots.length - 1, Math.floor((depart - 0.5 - t0) * 2)));   // staged in the half hour before departure
      out[k] += e.eup;
    });
  }
  const staff = out.map(e => Math.ceil((e * 2 * stepMin) / 30 - 1e-9));     // two handling steps per pallet, 30 min per slot
  const peakDrivers = Math.max(...drivers), peakStaff = Math.max(...staff, 1);
  const staffHours = staff.reduce((s, v) => s + v, 0) / 2;

  // ---- gantt
  const p1 = html('div', { class: 'panel' }, host);
  const h1 = html('div', { class: 'panel__head' }, p1);
  html('h3', { text: 'Every vehicle through the day' }, h1);
  h1.appendChild(originTag('live', r.cached ? 'PyVRP · cached' : 'PyVRP · solved'));
  html('p', { class: 'panel__sub', text: 'One bar per vehicle and driver shift, from leaving the hub to the final return. Ticks are deliveries.' }, p1);
  const W = 860, L = 34, R = 26, rowH = routes.length > 60 ? 5 : routes.length > 30 ? 8 : 13, T = 22;
  const H = T + routes.length * rowH + 128;
  const x = h => L + ((h - t0) / (t1 - t0)) * (W - L - R);
  const g = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart ops__svg', role: 'img', 'aria-label': `Shift chart of ${routes.length} vehicles and the staff needed per half hour` }, html('div', { class: 'hscroll' }, p1));
  for (let h = t0; h <= t1; h++) {
    svg('line', { x1: x(h), x2: x(h), y1: T - 4, y2: H - 18, stroke: 'var(--line)' }, g);
    svg('text', { x: x(h), y: 12, 'text-anchor': 'middle', text: clock(h) }, g);
  }
  routes.forEach((rt, i) => {
    const y = T + i * rowH;
    const bar = svg('rect', { x: x(rt.start_h), y: y + 1, width: Math.max(2, x(rt.end_h) - x(rt.start_h)), height: rowH - 2, rx: Math.min(3, rowH / 3), fill: vcol(rt.vehicle_id), opacity: .8 }, g);
    svg('title', { text: `${vlabel(rt.vehicle_id)} · ${clock(rt.start_h)}–${clock(rt.end_h)} · ${rt.stops.length} stops · ${rt.trips || 1} tour(s) · ${fmt(rt.eup, 1)} pallets · ${fmt(rt.distance_km, 1)} km` }, bar);
    if (rowH >= 8) for (const s of rt.schedule || []) svg('line', { x1: x(s.arrive_h), x2: x(s.arrive_h), y1: y + 2, y2: y + rowH - 2, stroke: 'var(--surface)', 'stroke-width': 1, opacity: .8 }, g);
  });
  // headcount strip
  const y0 = T + routes.length * rowH + 34, hh = 62;
  svg('text', { x: L, y: y0 - 10, text: `drivers on the road (peak ${peakDrivers}) and hub staff staging pallets (peak ${peakStaff})`, style: 'fill:var(--text-2)' }, g);
  const sw = x(0.5) - x(0);
  slots.forEach((h, i) => {
    const dh = (drivers[i] / peakDrivers) * hh;
    svg('rect', { x: x(h) + 1, y: y0 + hh - dh, width: sw - 2, height: dh, fill: 'var(--lastmile)', opacity: .35 }, g);
    if (staff[i] > 0) {
      const sh = Math.max(3, (staff[i] / peakDrivers) * hh);
      const b = svg('rect', { x: x(h) + sw * .25, y: y0 + hh - sh, width: sw * .5, height: sh, fill: 'var(--o-assumption)' }, g);
      svg('title', { text: `${clock(h)}: ${fmt(out[i], 1)} pallets staged → ${staff[i]} hub staff` }, b);
    }
    if (drivers[i] === peakDrivers && drivers[i - 1] !== peakDrivers) svg('text', { x: x(h) + sw / 2, y: y0 + hh - dh - 3, 'text-anchor': 'middle', text: drivers[i] }, g);
  });
  const leg = html('div', { class: 'legend' }, p1);
  for (const t of types) html('span', { html: `<i style="background:${vcol(t)};height:10px"></i>${vlabel(t)}` }, leg);
  html('span', { html: '<i style="background:var(--lastmile);opacity:.35;height:10px"></i>drivers on the road' }, leg);
  html('span', { html: '<i style="background:var(--o-assumption);height:10px"></i>hub staff (derived)' }, leg);

  // ---- shifts table
  const p2 = html('div', { class: 'panel' }, host);
  html('div', { class: 'panel__head', html: '<h3>Shifts and headcount</h3>' }, p2).appendChild(originTag('derived'));
  const bands = [['Early', -Infinity, 5.5], ['Morning', 5.5, 9], ['Midday and afternoon', 9, Infinity]];
  const t = html('table', { class: 'tbl' }, html('div', { class: 'hscroll' }, p2));
  html('tr', { html: '<th>Shift start</th><th>Drivers</th><th>Vehicles</th><th>Hours on the road</th><th>Average shift</th><th>Stops</th>' }, html('thead', {}, t));
  const tb = html('tbody', {}, t);
  for (const [name, a, b] of bands) {
    const rs = routes.filter(x => x.start_h >= a && x.start_h < b);
    if (!rs.length) continue;
    const hs = rs.reduce((s, x) => s + x.duration_h, 0);
    html('tr', { html: `<td class="lbl">${name}<small>${clock(Math.min(...rs.map(x => x.start_h)))}–${clock(Math.max(...rs.map(x => x.end_h)))}</small></td><td class="n">${rs.length}</td><td>${[...new Set(rs.map(x => x.vehicle_id))].map(v => `${rs.filter(x => x.vehicle_id === v).length} × ${vlabel(v)}`).join(', ')}</td><td class="n">${fmt(hs, 1)}</td><td class="n">${fmt(hs / rs.length, 1)} h</td><td class="n">${fmt(rs.reduce((s, x) => s + x.stops.length, 0))}</td>` }, tb);
  }
  html('tr', { html: `<td class="lbl">Hub team<small>unload CST containers, cross-dock, stage tours</small></td><td class="n">${peakStaff} at peak</td><td>pallet trucks, dock from ${clock(P['route.lastmile_start_h'])}</td><td class="n">${fmt(staffHours, 1)}</td><td class="n">–</td><td class="n">${fmt(r.eup, 0)} pallets</td>` }, tb);
  const fte = hours / 8.4;
  const n = html('p', { class: 'note' }, p2);
  n.appendChild(originTag('assumption', 'hub staffing rule'));
  html('span', { html: ` One route is one driver and one vehicle; no shift exceeds 9 hours, and the dispatcher must schedule duty-free breaks before dispatch. Reload time counts as work. The day needs about <b>${fmt(fte, 1)} full-time drivers</b> (${fmt(hours, 0)} h ÷ 8.4 h), many of them on short early shifts that can be combined with afternoon tours. Hub staff per half hour = pallets staged × 2 handling steps × ${fmt(stepMin)} min ÷ 30 min; the night funicular arrivals are buffered in the hub, so the team works ahead of each departure wave. Delivery interval: every delivery day (Mon–Sat), ${r.case_id === 'zurich' ? 'pharmacies twice a day' : 'one or two waves per store'}.` }, n);
}
