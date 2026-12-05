/**
 * The cost logic in five pictures: tour cost → truck per pallet → hub chain per pallet → X_max → time.
 * Every bar is drawn from the live /api/evaluate result (trace, breakdown, routes), and the two jury
 * knobs from the handbook (pallets per stop, hourly wage) sit on top so the pictures move with them.
 */
import { $, html, clear, originTag } from '../lib/dom.js';
import { state, subscribe, update, effective, traced } from '../lib/state.js';
import { fmt, chf, clock, duration, withUnit } from '../lib/format.js';
import { stackBar } from '../lib/chart.js';
import { SEG_COLORS, sliderSpec, costParameterLabel } from './cost.js';

const KNOBS = ['demand.pallets_per_stop', 'labour.wage_index', 'demand.eup_per_day'];

export async function initDerive(root) {
  const host = $('.derive', root), knobs = $('.derive__knobs', root);
  const sync = [];
  for (const key of KNOBS) {
    const p = state.meta.parameters.find(x => x.key === key);
    if (!p) continue;
    const log = p.low > 0 && p.high / p.low >= 50;
    const label = costParameterLabel(p);
    const box = html('label', { class: 'knob' }, knobs);
    const top = html('span', { class: 'knob__top' }, box);
    html('span', { text: label }, top);
    const val = html('b', { class: 'num' }, top);
    const input = html('input', { type: 'range', class: 'slider', min: log ? 0 : p.low, max: log ? 1000 : p.high, step: log ? 1 : sliderSpec(p).step, 'aria-label': label }, box);
    const from = s => (log ? Math.round(p.low * (p.high / p.low) ** (s / 1000)) : Math.round(+s * 100) / 100);
    const to = v => (log ? (Math.log(v / p.low) / Math.log(p.high / p.low)) * 1000 : v);
    input.addEventListener('input', () => {
      const v = from(input.value);
      val.textContent = withUnit(v, p.unit);
      const o = { ...state.request.overrides, [key]: v };
      // pallets per stop and daily volume define the stops; drop a manual stop count so the knob takes effect
      if (key !== 'labour.wage_index') delete o['demand.stops_per_day'];
      if (key === 'demand.eup_per_day' && !('demand.pallets_per_stop' in o)) o['demand.pallets_per_stop'] = state.result.params['demand.pallets_per_stop'];
      update({ overrides: o });
    });
    sync.push(() => {
      const v = key === 'demand.pallets_per_stop' ? (state.result?.params[key] ?? effective(key)) : effective(key);
      val.textContent = withUnit(Math.round(v * 100) / 100, p.unit);
      if (document.activeElement !== input) input.value = to(v);
    });
  }
  if (knobs.children.length) {
    const reset = html('button', { class: 'btn btn--ghost btn--sm', type: 'button', text: 'Reset' }, knobs);
    reset.addEventListener('click', () => { const o = { ...state.request.overrides }; for (const k of [...KNOBS, 'demand.stops_per_day']) delete o[k]; update({ overrides: o }); });
  }

  subscribe(st => {
    for (const f of sync) f();
    const res = st.result; if (!res) return;
    clear(host);
    const r = res.results, P = res.params, q = P['demand.eup_per_day'];
    const road = res.routes.road, lm = res.routes.lastmile;
    const veh = id => state.meta.vehicles.find(v => v.id === id)?.label || id;
    const seg = side => res.breakdown[side].filter(b => b.key !== 'mainhaul').map(b => ({ label: b.label, value: b.chf_per_eup, color: SEG_COLORS[b.key] || 'var(--muted)', mark: side === 'hub' && ['container_unload', 'handling_dist'].includes(b.key) }));
    const scale = Math.max(r.road_cost_per_eup, r.hub_cost_excl_mainhaul_per_eup, 1) * 1.02;

    const step = (n, title, lead, tex) => {
      const c = html('article', { class: 'dstep' }, host);
      const h = html('div', { class: 'dstep__head' }, c);
      html('span', { class: 'dstep__n num', text: n }, h);
      html('h3', { text: title }, h);
      html('p', { class: 'dstep__lead', html: lead }, c);
      if (tex) html('div', { class: 'tex dstep__tex', 'data-tex': tex }, c);
      return html('div', { class: 'dstep__viz' }, c);
    };
    const legendOf = (v, parts) => html('div', { class: 'bd-legend', html: parts.filter(p => p.value > 0).map(p => `<span><i style="background:${p.color}${p.mark ? ';outline:2px solid var(--text);outline-offset:1px' : ''}"></i>${p.label} ${fmt(p.value, 2)}</span>`).join('') }, v);

    // 1 — a tour costs kilometres and hours
    let v = step('1', 'A tour costs kilometres and hours',
      'The data pack gives every vehicle two full-cost rates: one per kilometre (energy, tyres, maintenance) and one per hour (vehicle, <b>driver included</b>). A day of tours is priced by both.',
      "C = D \\cdot c_{km} + T \\cdot c_{h}");
    const tourScale = Math.max(road.cost_chf, lm.cost_chf);
    for (const [label, t, col] of [[`Direct truck · ${veh(road.vehicle)} · ${road.vehicles} vehicle(s), ${road.tours} tour(s)`, road, 'var(--road)'], [`Last mile · ${veh(lm.vehicle)} · ${lm.vehicles} vehicle(s), ${lm.tours} tour(s)`, lm, 'var(--lastmile)']]) {
      const km = t.distance_km * t.c_km, hrs = t.cost_chf - km;
      stackBar(v, [
        { label: `${fmt(t.distance_km, 0)} km × CHF ${fmt(t.c_km, 2)}`, value: km, color: col },
        { label: `${fmt(t.duration_h, 1)} h × CHF ${fmt(t.c_h, 2)}`, value: hrs, color: `color-mix(in srgb, ${col} 55%, var(--text))` },
      ], { scale: tourScale, total: t.cost_chf, title: label });
      html('p', { class: 'dstep__eq num', html: `<span style="color:${col}">■</span> ${fmt(t.distance_km, 0)} km × ${fmt(t.c_km, 2)} = <b>${fmt(km, 0)}</b> &nbsp;+&nbsp; <span style="color:color-mix(in srgb, ${col} 55%, var(--text))">■</span> ${fmt(t.duration_h, 1)} h × ${fmt(t.c_h, 2)} = <b>${fmt(hrs, 0)}</b> &nbsp;→&nbsp; CHF ${fmt(t.cost_chf, 0)} per day` }, v);
    }
    html('p', { class: 'note', html: `Hours dominate: the truck spends ${fmt(traced('road.linehaul_min', null, res)?.value * 2 / 60 * road.tours, 1)} h a day on the motorway alone, the van never leaves the city. The hourly wage knob scales the driver's share of the hourly rate.` }, v).prepend(originTag('cst', 'rates: CST data pack'), ' ');

    // 2 — the truck per pallet
    const roadParts = seg('road');
    v = step('2', 'The direct truck, per pallet',
      `Tour cost plus surcharges (congestion, fuel) and the night bonus, divided by the <b>${fmt(q)}</b> pallets delivered, plus loading at the consolidation hub. This is the benchmark.`,
      'c_{road} = \\frac{C_{tour} + C_{sur} + C_{night}}{q} + c_{h,consol}');
    stackBar(v, roadParts, { scale, total: r.road_cost_per_eup, title: 'Direct truck', unit: 'CHF' });
    legendOf(v, roadParts);

    // 3 — the hub chain per pallet
    const hubParts = seg('hub');
    const extra = hubParts.filter(p => p.mark).reduce((a, p) => a + p.value, 0);
    v = step('3', 'The hub chain, per pallet, without the main haul',
      `The same loading, then <b>two extra handling steps</b> at the city hub (outlined: ${chf(extra)}), the hub space, and the last mile by ${veh(lm.vehicle).toLowerCase()}. The funicular itself is left out: its price is the unknown.`,
      'c_{chain} = c_{h,consol} + \\underbrace{c_{unload} + c_{h,dist}}_{\\text{extra handling}} + c_{space} + c_{lm}');
    stackBar(v, hubParts, { scale, total: r.hub_cost_excl_mainhaul_per_eup, title: 'Hub chain without main haul', unit: 'CHF' });
    legendOf(v, hubParts);

    // 4 — the gap is the main-haul budget
    const X = r.mainhaul_max_per_eup, price = r.mainhaul_price_per_eup;
    v = step('4', 'The gap is what the main haul may cost',
      X >= 0
        ? `Put both bars on one scale. The truck's bar is longer by <b class="accent">${chf(X)}</b>: the most the funicular may charge per pallet before the chain loses. At the assumed price of ${chf(price)} the chain ${r.saving_per_eup >= 0 ? `saves ${chf(r.saving_per_eup)}` : `costs ${chf(-r.saving_per_eup)} more`} per pallet.`
        : `Here the hub chain is already <b style="color:var(--bad)">${chf(-X)}</b> per pallet dearer than the truck before any main-haul price. The last mile has not recovered the extra handling.`,
      'X_{max} = c_{road} - c_{chain}');
    stackBar(v, [{ label: 'Direct truck', value: r.road_cost_per_eup, color: 'var(--road)' }], { scale, total: r.road_cost_per_eup, title: 'Direct truck c<sub>road</sub>' });
    stackBar(v, [{ label: 'Hub chain without main haul', value: r.hub_cost_excl_mainhaul_per_eup, color: 'var(--lastmile)' }],
      { scale, total: r.hub_cost_excl_mainhaul_per_eup, title: 'Hub chain c<sub>chain</sub>', ghost: X > 0 ? { value: X, label: `Main-haul budget ${chf(X)}`, text: `X max ${fmt(X, 1)}` } : null });
    html('p', { class: 'dstep__eq num', html: `${fmt(r.road_cost_per_eup, 2)} − ${fmt(r.hub_cost_excl_mainhaul_per_eup, 2)} = <b class="${X >= 0 ? 'accent' : ''}" ${X < 0 ? 'style="color:var(--bad)"' : ''}>${chf(X)} per pallet</b>` }, v);

    // 5 — time
    const hs = P['handling.time_per_step_min'];
    const tlh = traced('road.linehaul_min', null, res)?.value ?? 0, tfu = traced('funicular.transit_min', null, res)?.value ?? 0;
    const tScale = Math.max(r.road_transit_min, r.hub_transit_min) * 1.02;
    v = step('5', 'And the time per pallet',
      `Door-to-door minutes for an average pallet. On a clear road the truck is faster in transit, but the funicular works through the night ban and traffic, so what counts is the <b>last delivery against the ${clock(P['demand.deadline_h'])} deadline</b>.`,
      't_{hub} = t_{load} + t_{f} + t_{unload} + t_{xdock} + \\tfrac12\\,T_{tour,lm}');
    stackBar(v, [
      { label: 'Load', value: hs, color: 'var(--faint)' }, { label: 'Line haul', value: tlh, color: 'var(--road)' },
      { label: 'Average wait in the tour', value: Math.max(0, r.road_transit_min - hs - tlh), color: 'color-mix(in srgb, var(--road) 55%, var(--surface))' },
    ], { scale: tScale, total: r.road_transit_min, title: `Direct truck · last delivery <b>${clock(r.road_last_delivery_h)}</b> ${r.road_on_time ? '✓' : '✗ late'}`, unit: 'min' });
    stackBar(v, [
      { label: 'Load', value: hs, color: 'var(--faint)' }, { label: 'Funicular', value: tfu, color: 'var(--cst)' },
      { label: 'Unload + cross-dock', value: 2 * hs, color: 'var(--o-cst)', mark: true },
      { label: 'Average wait in the tour', value: Math.max(0, r.hub_transit_min - 3 * hs - tfu), color: 'var(--lastmile)' },
    ], { scale: tScale, total: r.hub_transit_min, title: `Hub chain · last delivery <b>${clock(r.hub_last_delivery_h)}</b> ${r.hub_on_time ? '✓' : '✗ late'}`, unit: 'min' });
    html('div', { class: 'bd-legend', html: `<span><i style="background:var(--road)"></i>line haul ${duration(tlh)}</span><span><i style="background:var(--cst)"></i>funicular ${duration(tfu)}</span><span><i style="background:var(--o-cst);outline:2px solid var(--text);outline-offset:1px"></i>two extra handling steps ${duration(2 * hs)}</span><span><i style="background:var(--lastmile)"></i>last-mile tour</span>` }, v);
    html('p', { class: 'note', html: `Transit ${duration(r.road_transit_min)} by truck against ${duration(r.hub_transit_min)} through the hub, excluding planned overnight staging. Handling minutes per step are our assumption.` }, v);

    window.renderTex?.(host);
  });
}
