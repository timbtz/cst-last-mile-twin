/** 09 · Verdict (follows the live model) + 10 · Sources. */
import { $, html, clear } from '../lib/dom.js';
import { state, subscribe } from '../lib/state.js';
import { chf, clock, fmt, duration } from '../lib/format.js';

export async function initVerdict(root) {
  const host = $('.verdict', root);
  subscribe(st => {
    const res = st.result; if (!res) return;
    const r = res.results, P = res.params;
    clear(host);
    const sc = state.meta.scenarios.find(s => s.id === st.request.scenario);
    const ok = r.mainhaul_max_per_eup > 0;
    html('p', { class: 'verdict__big', html: ok
      ? `At <b>${fmt(P['demand.eup_per_day'])}</b> pallets a day to <b>${fmt(P['demand.stops_per_day'])}</b> stops, the hub chain beats the direct truck as long as the freight funicular costs at most <b>${chf(r.mainhaul_max_per_eup)}</b> per pallet.`
      : `At <b>${fmt(P['demand.eup_per_day'])}</b> pallets a day the hub chain is already <b>${chf(-r.mainhaul_max_per_eup)}</b> per pallet more expensive than the truck before any main-haul price. It needs more volume, denser drops or a dearer road.` }, host);
    const cmp = html('div', { class: 'verdict__cmp' }, host);
    const box = (title, rows) => {
      const c = html('div', { class: 'panel' }, cmp);
      html('h3', { text: title, style: 'margin:0 0 10px;font-size:17px' }, c);
      for (const [k, v] of rows) html('div', { class: 'prow__top', html: `<span class="muted">${k}</span><b class="num">${v}</b>` }, c);
    };
    box('Cost per pallet', [['Direct truck', chf(r.road_cost_per_eup)], ['Hub chain without main haul', chf(r.hub_cost_excl_mainhaul_per_eup)], ['Main-haul budget', chf(r.mainhaul_max_per_eup)]]);
    box('Time', [['Truck: last delivery', `${clock(r.road_last_delivery_h)} ${r.road_on_time ? '✓' : '✗'}`], ['Hub chain: last delivery', `${clock(r.hub_last_delivery_h)} ${r.hub_on_time ? '✓' : '✗'}`], ['Transit per pallet', `${duration(r.road_transit_min)} vs ${duration(r.hub_transit_min)}`]]);
    box('Public benefit', [['CO₂e truck', `${fmt(r.road_co2_kg_per_eup, 1)} kg/EUP`], ['CO₂e hub chain', `${fmt(r.hub_co2_kg_per_eup, 2)} kg/EUP`], ['Trucks off the A1 per day', fmt(res.routes.road.vehicles)]]);
    html('p', { class: 'note', html: `Scenario: <b>${sc?.label || 'Base case'}</b>. CST paused its planning on 22 September 2025 — “not abandoned, currently not realisable”. This model is the economic test of when the chain pays: change the assumptions in the <a href="#cost">cost model</a> and this verdict follows.` }, host);
  });

  // sources
  const list = $('.sources');
  if (list) for (const s of state.meta.sources) {
    const li = html('li', {}, list);
    li.append(s.url ? Object.assign(document.createElement('a'), { href: s.url, textContent: s.title, target: '_blank', rel: 'noopener' }) : s.title);
    html('small', { text: [s.publisher, s.date, s.note].filter(Boolean).join(' · ') }, li);
  }
}
