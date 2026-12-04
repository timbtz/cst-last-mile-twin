/** 05 · The CST chain: two lanes (truck vs hub chain), legs sized by time, each with time and cost per pallet. */
import { $, html, clear } from '../lib/dom.js';
import { state, subscribe, traced } from '../lib/state.js';
import { chf, duration, clock } from '../lib/format.js';

export async function initChain(root) {
  const host = $('.chain', root), note = $('.chain__note', root);
  subscribe(st => {
    const res = st.result; if (!res) return;
    clear(host);
    const P = res.params, r = res.results, bd = k => Object.fromEntries(res.breakdown[k].map(b => [b.key, b.chf_per_eup]));
    const R = bd('road'), H = bd('hub');
    const step = P['handling.time_per_step_min'];
    const tlh = traced('road.linehaul_min', null, res)?.value ?? 0;
    const tf = traced('funicular.transit_min', null, res)?.value ?? 0;
    const road = res.routes.road, lm = res.routes.lastmile;
    const roadTour = road.stops_per_tour * (road.stop_min + road.inter_stop_min);
    const lmTour = (P['route.load_min_per_tour'] || 0) + lm.stops_per_tour * (lm.stop_min + lm.inter_stop_min);
    const roadDrive = (R.vehicle_km || 0) + (R.vehicle_h || 0) + (R.surcharges || 0) + (R.night || 0);
    const lmCost = (H.lastmile_km || 0) + (H.lastmile_h || 0) + (H.night || 0);

    lane('Direct truck', r.road_cost_per_eup, [
      { cls: 'road', name: 'Load truck', min: step, chf: R.handling_consol },
      { cls: 'road', name: `Line haul${P['road.linehaul_delay_min'] ? ' + road works' : ''}`, min: tlh, chf: null, sub: `${Math.round(P['geo.road_distance_km'])} km at ${Math.round(P['road.speed_linehaul_kmh'])} km/h` },
      { cls: 'road', name: 'City stops', min: roadTour, chf: roadDrive, sub: 'truck km, hours, surcharges' },
    ]);
    lane('Hub chain', r.hub_cost_per_eup, [
      { cls: 'cst', name: 'Load CST container', min: step, chf: H.handling_consol },
      { cls: 'cst', name: 'Freight funicular', min: tf, chf: H.mainhaul, unknown: true, sub: `${Math.round(P['geo.funicular_distance_km'])} km at 36 km/h · budget ≤ ${chf(r.mainhaul_max_per_eup)}` },
      { cls: 'hub', name: 'Unload + cross-dock', min: 2 * step, chf: (H.container_unload || 0) + (H.handling_dist || 0) },
      { cls: 'hub', name: 'Hub space', min: 6, chf: H.hub_space, sub: 'rent per pallet' },
      { cls: 'lm', name: 'Last mile', min: lmTour, chf: lmCost, sub: `${lm.vehicles} × ${state.meta.vehicles.find(v => v.id === lm.vehicle)?.label || lm.vehicle}` },
    ]);
    html('div', { class: 'chain__axis', html: '<span>time per pallet →</span><span>leg width ∝ minutes (excluding planned overnight staging)</span>' }, host);
    const S = res.schedule;
    note.innerHTML = `On a clear road the truck is faster door to door (<b>${duration(r.road_transit_min)}</b> vs <b>${duration(r.hub_transit_min)}</b>). ` +
      (S ? `But the funicular works through the night: pallets are in the Zürich hub at <b>${clock(S.hub_arrival_h)}</b> and the vans start at <b>${clock(S.lastmile_start_h)}</b>, ` : '') +
      `so the last delivery is at <b>${clock(r.hub_last_delivery_h)}</b> vs <b>${clock(r.road_last_delivery_h)}</b> for the truck. ` +
      `The dashed leg is the unknown: the funicular may cost up to <b>${chf(r.mainhaul_max_per_eup)}</b> per pallet.`;
  });

  function lane(title, total, legs) {
    const l = html('div', { class: 'lane' }, host);
    const h = html('div', { class: 'lane__head' }, l);
    html('h4', { text: title }, h);
    html('span', { class: 'num', text: `${chf(total)} / pallet` }, h);
    const row = html('div', { class: 'lane__legs' }, l);
    for (const g of legs) {
      const el = html('div', { class: `leg leg--${g.cls} ${g.unknown ? 'leg--unknown' : ''}`, style: `flex:${Math.max(4, g.min)} 1 0` }, row);
      html('h5', { text: g.name }, el);
      html('div', { class: 'leg__v', html: `<b>${duration(g.min)}</b>${g.chf != null ? ` · <b>${chf(g.chf)}</b>${g.unknown ? ' (assumed)' : ''}` : ''}${g.sub ? `<br>${g.sub}` : ''}` }, el);
    }
  }
}
