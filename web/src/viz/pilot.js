/**
 * Minimum viable pilot: where, how long, at what cost, with which KPIs and partners.
 * The cost and the KPI baselines come from the live cost model, so the proposal follows the sliders.
 */
import { $, html, clear, originTag } from '../lib/dom.js';
import { state, subscribe, traced } from '../lib/state.js';
import { fmt, chf, clock, duration } from '../lib/format.js';

const WEEKS = { setup: 2, run: 8, review: 2 };

export async function initPilot(root) {
  const host = $('.pilot', root);
  subscribe(st => {
    const res = st.result; if (!res) return;
    clear(host);
    const r = res.results, P = res.params, q = P['demand.eup_per_day'];
    const road = res.routes.road, lm = res.routes.lastmile;
    const days = WEEKS.run * 6;
    const tlh = traced('road.linehaul_min', null, res)?.value ?? 0;
    // the funicular does not exist yet: one consolidated shuttle truck stands in for the main haul
    const shuttleH = (2 * tlh) / 60 + 1, shuttleDay = 2 * P['geo.road_distance_km'] * road.c_km + shuttleH * road.c_h;
    const chainDay = r.hub_cost_excl_mainhaul_per_eup * q;
    const setup = 25000;
    const total = (chainDay + shuttleDay) * days + setup;

    for (const [key, value] of Object.entries({ budget: chf(total, 0), weeks: '2 + 8 + 2 weeks', target: '98%' })) {
      document.querySelector(`[data-pitch="${key}"]`).textContent = value;
    }
    const grid = html('div', { class: 'pilot__grid' }, host);
    const card = (k, title, bodyHtml, origin, label) => {
      const c = html('article', { class: 'card pilot__card' }, grid);
      html('span', { class: 'card__num', text: k }, c);
      html('h3', { text: title }, c);
      html('div', { class: 'pilot__body', html: bodyHtml }, c);
      c.appendChild(originTag(origin, label));
    };
    card('Where', 'Kreis 1, 4 and 5 from Zürich Zentrum Nord',
      `<p>The old town, Langstrasse and Zürich West: the densest mix of pharmacies, bakeries and restaurants, the strictest access rules (delivery 05:00–12:00, no night driving in Kreis 4 until 05:30), and within ${fmt(P['geo.hub_to_area_km'], 0)} km of the planned city hub.</p>
       <p>Start with the handbook's own case: one bakery chain, <b>${fmt(q)} pallets a day to ${fmt(P['demand.stops_per_day'], 0)} shops before ${clock(P['demand.deadline_h'])}</b>. Add the fruit and vegetable wholesaler in week ${WEEKS.setup + 4} and the pharmacy wave in week ${WEEKS.setup + 6} to measure bundling.</p>`, 'research', 'district choice: density by Kreis');
    card('How long', `${WEEKS.setup + WEEKS.run + WEEKS.review} weeks`,
      `<ul><li><b>Weeks 1–${WEEKS.setup}:</b> rent a dock, brief drivers, baseline measurement of today's truck</li>
       <li><b>Weeks ${WEEKS.setup + 1}–${WEEKS.setup + WEEKS.run}:</b> ${days} delivery days (Mon–Sat), a second shipper from week ${WEEKS.setup + 4}, a third from week ${WEEKS.setup + 6}</li>
       <li><b>Weeks ${WEEKS.setup + WEEKS.run + 1}–${WEEKS.setup + WEEKS.run + WEEKS.review}:</b> evaluation against the KPIs, decision to scale</li></ul>`, 'assumption', 'our plan');
    card('What it costs', `${chf(total, 0)} for the whole pilot`,
      `<ul><li>Hub and last mile: ${chf(r.hub_cost_excl_mainhaul_per_eup)} × ${fmt(q)} pallets = <b>${chf(chainDay, 0)}</b> a day (${lm.vehicles} × e-van, handling, ${fmt(traced('hub.area_m2', null, res)?.value ?? 0)} m² of dock space)</li>
       <li>Stand-in for the funicular: one consolidated truck shuttle from Härkingen within permitted hours, <b>${chf(shuttleDay, 0)}</b> a day = ${chf(shuttleDay / q)} per pallet (${fmt(2 * P['geo.road_distance_km'])} km, ${fmt(shuttleH, 1)} h)</li>
       <li>One-off set-up (dock equipment, IT, signage): ${chf(setup, 0)}</li>
       <li>${days} delivery days → <b>${chf(total / (days * q))}</b> per pallet all-in (${chf((chainDay + shuttleDay) / q)} without the set-up), against ${chf(r.road_cost_per_eup)} for today's truck. The truck shuttle is the expensive part the funicular replaces.</li></ul>`, 'live', 'cost model · set-up is an assumption');
    card('With whom', 'Five partners, each with a reason',
      `<ul><li><b>Bakery chain</b> with about ten city branches: the anchor shipper with a hard morning deadline</li>
       <li><b>Fruit and vegetable wholesaler</b> for restaurants: same streets, chilled, proves bundling</li>
       <li><b>Galexis or another pharma wholesaler</b> and the pharmacies: twice-daily drops, vaccines at 2–8 °C</li>
       <li><b>City of Zürich</b> (Tiefbauamt, urban logistics): dock or kerb space, access permits, noise and traffic measurement</li>
       <li><b>CST</b> with an e-van carrier and a cargo-bike operator: hub operation, data, the path to the real funicular</li></ul>`, 'assumption', 'proposed, not yet contacted');

    const kp = html('div', { class: 'panel pilot__kpis' }, host);
    const head = html('div', { class: 'panel__head' }, kp);
    html('h3', { text: 'KPIs and success criteria' }, head);
    head.appendChild(originTag('live', 'baselines from the cost model'));
    const t = html('table', { class: 'tbl' }, html('div', { class: 'hscroll' }, kp));
    html('tr', { html: '<th>KPI</th><th>Model today</th><th>Pilot target</th><th>How it is measured</th>' }, html('thead', {}, t));
    const tb = html('tbody', {}, t);
    const row = (a, b, c, d) => html('tr', { html: `<td class="lbl">${a}</td><td class="n">${b}</td><td class="n">${c}</td><td>${d}</td>` }, tb);
    row('Hub and last-mile cost per pallet', chf(r.hub_cost_excl_mainhaul_per_eup), `≤ ${chf(r.hub_cost_excl_mainhaul_per_eup * 1.1)}`, 'Vehicle hours and km, handling minutes, dock rent ÷ pallets delivered');
    row('Main-haul budget X max', chf(r.mainhaul_max_per_eup), `≥ ${chf(Math.max(0, r.mainhaul_max_per_eup * 0.9))}`, 'Measured truck baseline minus measured chain cost');
    row('On-time deliveries', r.hub_on_time ? `last drop ${clock(r.hub_last_delivery_h)}` : 'late', `≥ 98 % before ${clock(P['demand.deadline_h'])}`, 'Proof-of-delivery timestamps');
    row('Pallets per stop', fmt(q / P['demand.stops_per_day'], 1), 'rising with every added shipper', 'Delivery notes; shared addresses counted once');
    row('Handling time per step', `${fmt(P['handling.time_per_step_min'])} min`, `≤ ${fmt(P['handling.time_per_step_min'])} min`, 'Time study at the dock: unloading and cross-dock');
    row('Damage and loss per handling', 'not modelled', '≤ 0.1 % of pallets', 'Claims per pallet handled');
    row('Transit time per pallet', duration(r.hub_transit_min), `≤ ${duration(r.hub_transit_min * 1.1)}`, 'Scan at the consolidation hub and at delivery');
    row('CO₂e per pallet', `${fmt(r.hub_co2_kg_per_eup, 2)} kg`, `≤ ${fmt(r.road_co2_kg_per_eup * 0.2, 1)} kg (−80 % vs truck)`, 'Vehicle km × emission factors of the data pack');
    row('Heavy-truck trips into the pilot area', `${fmt(road.tours)} a day today`, '0 during the delivery window', 'Counted with the city at two cordon points');
    row('Receiver satisfaction', '–', '≥ 4 of 5', 'Short survey of shops and pharmacies, weeks 6 and 10');
    html('p', { class: 'note', html: `<b>Go / no-go:</b> scale to the whole city if the measured chain cost stays within 10 % of the model, on-time reaches 98 %, and at least two shippers share tours. The pilot also tests the willingness-to-pay hypotheses above: each shipper is offered the 08:00 guarantee and zero-emission delivery as priced options.` }, kp);
  });
}
