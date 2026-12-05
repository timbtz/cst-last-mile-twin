import { graphData, defaultDesign } from '../lib/design.js';
import { stackBar } from '../lib/chart.js';
import { SEG_COLORS } from './cost.js';
import { api, latest } from '../lib/api.js';
import { subscribe } from '../lib/state.js';
import { chf, fmt, duration, clock } from '../lib/format.js';
import { html } from '../lib/dom.js';

export function initPitch() {
  const put = (key, value) => document.querySelectorAll(`[data-pitch="${key}"]`).forEach(el => { el.textContent = value; });
  const breakEven = latest(req => api.breakeven(req), 150);
  subscribe(({ result, request }) => {
    if (!result) return;
    const p = result.params, r = result.results;
    const stacks = document.getElementById('pitch-stacks');
    stacks.replaceChildren();
    const scale = Math.max(r.road_cost_per_eup, r.hub_cost_excl_mainhaul_per_eup + p['mainhaul.price_chf_eup']);
    for (const [chain, label] of [['road', 'Direct truck'], ['hub', 'CST including the assumed fee']]) {
      const parts = result.breakdown[chain].map(b => ({ label: b.label, value: b.chf_per_eup, color: SEG_COLORS[b.key] || 'var(--muted)' }));
      stackBar(stacks, parts, { scale, total: parts.reduce((sum, b) => sum + b.value, 0), title: label });
    }
    const delta = r.hub_cost_per_eup - r.road_cost_per_eup;
    const increase = r.road_cost_per_eup > 0 ? delta / r.road_cost_per_eup * 100 : null;
    const roadParity = increase > 0 ? ` A ${fmt(increase, 1)}% increase in the all-in truck benchmark would close the gap at today's CST costs.` : '';
    document.getElementById('bakery-verdict').textContent =
      `At a ${chf(r.mainhaul_price_per_eup)} funicular fee, the operator spends ${chf(r.hub_cost_per_eup)} per pallet. Charging the bakery the truck price leaves ${chf(Math.abs(delta))} per pallet ${delta > 0 ? 'uncovered' : 'in margin'}.${roadParity}`;
    const thresholds = document.getElementById('pitch-thresholds');
    breakEven(request).then(d => {
      const conditions = Object.entries({ pallets_per_stop: 'Pallets/stop', stop_spacing_km: 'Stop spacing (km)', eup_per_day: 'Pallets/day' }).map(([key, label]) => {
        const pts = d.curves[key], wins = pts.filter(v => v.x_max >= d.target_x);
        const range = rows => fmt(rows[0].x, 1) + '–' + fmt(rows.at(-1).x, 1);
        let value = wins.map(v => fmt(v.x, 2)).join(', ');
        if (!wins.length) value = 'none within ' + range(pts);
        else if (wins.length === pts.length) value = 'all tested within ' + range(pts);
        return label + ' · ' + value;
      });
      thresholds.textContent = 'Bakery inputs that matched or beat truck cost in the sweep, changing one variable at a time. ' + conditions.join('  |  ');
    }).catch(() => { thresholds.textContent = 'Break-even thresholds unavailable.'; });
    put('km', fmt(p['geo.road_distance_km']));
    put('unload', chf(p['handling.cst_container_unload_chf']));
    put('fee', chf(p['mainhaul.price_chf_eup']));
    put('roadtime', duration(r.road_transit_min));
    put('hubtime', duration(r.hub_transit_min));
    put('trips', fmt(result.routes.road.tours));
    put('carbon', `${fmt(r.road_co2_kg_per_eup, 2)} → ${fmt(r.hub_co2_kg_per_eup, 2)} kg`);
  });
  defaultDesign().then(run => {
    const first = run.best.routes[0];
    const offer = document.getElementById('pitch-offer');
    if (first?.eup > 0) {
      offer.textContent = `Mixed Zürich reference · one ${first.label} tour bills ${chf(first.revenue / first.eup)}/pallet at a break-even quote of ${chf(first.attributable_cost / first.eup)}. At ${fmt(first.eup, 2)} pallets, its ${chf(first.contribution)} tour contribution helps pay daily site rent and capital.`;
    }
    const host = document.getElementById('pitch-shifts');
    const ops = run.deliverables.operations;
    html('p', { class: 'kicker', text: 'Mixed Zürich reference · weekday' }, host);
    const dl = html('dl', { class: 'pitch-metrics' }, host);
    for (const [label, value] of [
      ['Hub labour', fmt(ops.hub_staff_hours, 1) + ' staff-hours'],
      ['First dispatch', clock(ops.first_departure_h)],
      ['Driver shifts', fmt(ops.drivers)],
      ['Last return', clock(ops.last_return_h)],
    ]) {
      const cell = html('div', {}, dl);
      html('dt', { text: label }, cell);
      html('dd', { text: value }, cell);
    }
  }).catch(() => { document.getElementById('pitch-shifts').textContent = 'Reference day plan unavailable.'; });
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
