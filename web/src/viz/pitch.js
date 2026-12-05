import { graphData } from '../lib/design.js';
import { api } from '../lib/api.js';
import { subscribe } from '../lib/state.js';
import { chf, fmt, duration } from '../lib/format.js';
import { html } from '../lib/dom.js';

export function initPitch() {
  const put = (key, value) => document.querySelectorAll(`[data-pitch="${key}"]`).forEach(el => { el.textContent = value; });
  subscribe(({ result }) => {
    if (!result) return;
    const p = result.params, r = result.results;
    put('km', fmt(p['geo.road_distance_km']));
    put('unload', chf(p['handling.cst_container_unload_chf']));
    put('fee', chf(p['mainhaul.price_chf_eup']));
    put('roadtime', duration(r.road_transit_min));
    put('hubtime', duration(r.hub_transit_min));
    put('trips', fmt(result.routes.road.tours));
    put('carbon', `${fmt(r.road_co2_kg_per_eup, 2)} → ${fmt(r.hub_co2_kg_per_eup, 2)} kg`);
  });
  graphData().then(g => {
    const receiver = g.customers.find(c => c.customer_type === 'pharmacy') || g.customers[0];
    put('address', receiver.name);
    put('volume', `${fmt(receiver.eup, 3)} pallets / drop`);
    const truck = g.vehicles.find(v => v.id === 'truck18_bev');
    put('truck', truck ? `${chf(truck.c_km)} / km` : 'See vehicle rates');
  }).catch(() => ['address', 'truck', 'volume'].forEach(key => put(key, 'Unavailable')));
}

export async function pitchBundling(host) {
  const row = (await api.bundling('zurich'))?.steps.find(s => s.shippers.length === 2 && s.shippers.includes('B1') && s.shippers.includes('F1'));
  if (!row?.feasible) { host.textContent = 'No feasible two-shipper comparison available.'; return; }
  host.replaceChildren();
  const dl = html('dl', { class: 'pitch-metrics' }, host);
  for (const [label, value] of [['Separate tours / pallet', chf(row.cost_per_eup_separate)], ['Shared tours / pallet', chf(row.cost_per_eup_bundled)], ['Tours · separate → shared', `${row.routes_separate} → ${row.routes_bundled}`]]) {
    const cell = html('div', {}, dl);
    html('dt', { text: label }, cell);
    html('dd', { text: value }, cell);
  }
  html('p', { class: 'note', text: `Bakery and produce · ${fmt(row.eup_per_day)} pallets/day · ${fmt(row.stops)} stops · costs before main haul` }, host);
}
