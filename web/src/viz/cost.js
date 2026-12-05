/**
 * 07 · Live cost model (the case's required deliverable).
 * Sliders are generated from /api/meta parameters (with origin labels); every
 * change re-evaluates via the shared state (debounced). Shows KPI tiles, the
 * schedule of both chains, cost breakdown bars, live formulas, warnings,
 * a tornado chart (/api/sensitivity) and a volume curve (/api/volume-curve).
 */
import { $, html, svg, clear } from '../lib/dom.js';
import { api, latest } from '../lib/api.js';
import { state, subscribe, update, effective } from '../lib/state.js';
import { chf, clock, duration, fmt, pct, withUnit, auto } from '../lib/format.js';
import { formulaPanel } from '../lib/formula.js';

const GROUPS = [
  ['result', 'Main haul (the unknown)', true],
  ['demand', 'Demand (jury knob: pallets per stop)', true],
  ['labour', 'Labour (jury knob: hourly wage)', true],
  ['road', 'Road chain (direct truck)', true],
  ['route', 'Routing in the city', false],
  ['lastmile', 'Last mile', false],
  ['handling', 'Handling', false],
  ['hub', 'Distribution hub', false],
  ['geo', 'Geography', false],
  ['emissions', 'Emissions', false],
  ['vehicle_energy', 'E-truck energy', false],
  ['staff', 'Hub staff', false],
  ['funicular', 'Funicular', false],
  ['network', 'Network (Swiss graph)', false],
];

const VEHICLE_LABEL = id => state.meta?.vehicles.find(v => v.id === id)?.label || id;

export const costParameterLabel = p => p.key === 'demand.eup_per_day' ? 'Worked example · pallets per day' : p.label;

/** Slider mapping: log scale for wide positive ranges, otherwise linear with a nice step. */
export function sliderSpec(p) {
  const lo = p.low, hi = p.high;
  if (p.unit === 'h (clock)') return { log: false, min: lo, max: hi, step: 0.25 };
  if (lo > 0 && hi / lo >= 50) return { log: true, min: lo, max: hi, step: 'any' };
  const range = hi - lo;
  const raw = range / 200, mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map(m => m * mag).find(s => s >= raw) || mag;
  return { log: false, min: lo, max: hi, step };
}
const toSlider = (spec, v) => (spec.log ? (Math.log(v / spec.min) / Math.log(spec.max / spec.min)) * 1000 : v);
const fromSlider = (spec, s) => {
  if (!spec.log) return +s;
  const v = spec.min * (spec.max / spec.min) ** (s / 1000);
  return v >= 100 ? Math.round(v / 5) * 5 : v >= 10 ? Math.round(v) : Math.round(v * 10) / 10;
};

export async function initCost(root) {
  const meta = state.meta;
  const ctrl = $('.cost__controls', root);
  const rows = new Map();

  // ---------------- scenarios
  const scen = $('.cost__scenarios', ctrl);
  const scenBtns = new Map();
  for (const s of meta.scenarios) {
    const b = html('button', { class: 'btn btn--ghost btn--sm', type: 'button', 'aria-pressed': 'false', text: s.label, title: s.description }, scen);
    b.addEventListener('click', () => update({ scenario: s.id }));
    scenBtns.set(s.id, b);
  }
  const scenNote = html('p', { class: 'small muted' }, ctrl);
  ctrl.insertBefore(scenNote, $('.cost__choices', ctrl));

  // ---------------- choices
  const choicesEl = $('.cost__choices', ctrl);
  const selects = new Map();
  for (const [key, label] of [['road_vehicle', 'Direct truck'], ['lastmile_vehicle', 'Last-mile vehicle']]) {
    const c = meta.choices[key]; if (!c) continue;
    const l = html('label', {}, choicesEl);
    l.append(label);
    const sel = html('select', { 'aria-label': label }, l);
    for (const o of c.options) html('option', { value: o, text: VEHICLE_LABEL(o) }, sel);
    sel.addEventListener('change', () => update({ choices: { ...state.request.choices, [key]: sel.value } }));
    selects.set(key, sel);
  }

  // ---------------- sliders
  const sl = $('.cost__sliders', ctrl);
  const params = meta.parameters.filter(p => p.origin !== 'derived' && p.low != null && p.high != null);
  const cats = [...GROUPS.map(g => g[0]), ...new Set(params.map(p => p.category).filter(c => !GROUPS.some(g => g[0] === c)))];
  for (const cat of cats) {
    const ps = params.filter(p => (cat === 'network' ? p.key.startsWith('network.') || p.category === 'network' : p.category === cat && !p.key.startsWith('network.')));
    if (!ps.length) continue;
    const g = GROUPS.find(x => x[0] === cat);
    const det = html('details', { class: 'pgroup', open: g ? g[2] : false }, sl);
    html('summary', { text: `${g ? g[1] : cat} · ${ps.length}` }, det);
    for (const p of ps) rows.set(p.key, makeRow(det, p));
  }

  function makeRow(host, p) {
    const row = html('div', { class: 'prow', 'data-key': p.key }, host);
    const top = html('div', { class: 'prow__top' }, row);
    const id = `p-${p.key.replace(/\W/g, '-')}`;
    const lab = html('label', { for: id, title: `${p.key}${p.note ? ` — ${p.note}` : ''}${p.source_ref ? ` · ${p.source_ref}` : ''}` }, top);
    html('span', { class: `dot dot--${p.origin}`, title: p.origin }, lab);
    html('span', { text: costParameterLabel(p) }, lab);
    const val = html('span', { class: 'prow__val' }, top);
    const reset = html('button', { class: 'btn btn--ghost btn--sm', type: 'button', text: '↺', title: 'Reset this value', hidden: true, style: 'padding:0 7px;margin-left:4px' }, top);
    reset.addEventListener('click', () => { const o = { ...state.request.overrides }; delete o[p.key]; update({ overrides: o }); });
    let input, spec = null;
    const set = v => update({ overrides: { ...state.request.overrides, [p.key]: v } });
    if (p.unit === 'on/off') {
      const t = html('label', { class: 'toggle' }, row);
      input = html('input', { type: 'checkbox', id }, t);
      t.append(p.note ? p.note.split('.')[0] : '');
      input.addEventListener('change', () => set(input.checked ? 1 : 0));
    } else {
      spec = sliderSpec(p);
      input = html('input', { type: 'range', id, min: spec.log ? 0 : spec.min, max: spec.log ? 1000 : spec.max, step: spec.log ? 1 : spec.step }, row);
      const ends = html('div', { class: 'prow__ends' }, row);
      html('span', { text: withUnit(p.low, p.unit) }, ends); html('span', { text: withUnit(p.high, p.unit) }, ends);
      input.addEventListener('input', () => { const v = fromSlider(spec, input.value); val.textContent = withUnit(v, p.unit); set(v); });
    }
    return {
      sync() {
        const v = effective(p.key);
        const changed = p.key in state.request.overrides;
        row.classList.toggle('is-changed', changed || v !== p.value);
        reset.hidden = !changed;
        if (document.activeElement !== input) {
          if (p.unit === 'on/off') input.checked = !!v;
          else input.value = toSlider(spec, v);
        }
        val.textContent = withUnit(v, p.unit);
      },
    };
  }

  $('[data-reset]', ctrl).addEventListener('click', () => update({ overrides: {}, choices: {}, scenario: 'base' }));

  // ---------------- outputs
  const out = $('.cost__out', root);
  const kpiEl = $('.kpis', out);
  const tiles = {};
  const tile = (k, label, cls = '') => {
    const t = html('div', { class: `kpi ${cls}` }, kpiEl);
    html('div', { class: 'kpi__label', text: label }, t);
    const v = html('div', { class: 'kpi__value', text: '…' }, t);
    const s = html('div', { class: 'kpi__sub' }, t);
    tiles[k] = { v, s };
  };
  tile('xmax', 'Max main-haul price per pallet', 'kpi--key');
  tile('road', 'Direct truck per pallet');
  tile('chain', 'Hub chain without main haul');
  tile('saving', 'Saving at the assumed main-haul price');
  tile('co2', 'CO₂e per pallet');
  tile('last', 'Last delivery: truck vs hub chain');
  tile('transit', 'Transit per pallet: truck vs hub');
  for (const k of ['co2', 'last', 'transit']) tiles[k].v.classList.add('kpi__value--pair');
  tile('util', 'Funicular share used');

  // schedule timeline panel (inserted after KPIs)
  const schedPanel = html('div', { class: 'panel' });
  kpiEl.after(schedPanel);
  const sh = html('div', { class: 'panel__head' }, schedPanel);
  html('h3', { text: 'The night of both chains' }, sh);
  html('span', { class: 'tag tag--live', text: 'live model' }, sh);
  const schedHost = html('div', { class: 'sched' }, schedPanel);

  // formulas panel (after breakdown panel)
  const bdPanel = $('.breakdown', out).closest('.panel');
  const fPanel = html('div', { class: 'panel' });
  bdPanel.after(fPanel);
  const fh = html('div', { class: 'panel__head' }, fPanel);
  html('h3', { text: 'The equations behind the numbers' }, fh);
  const fTabs = html('div', { class: 'tabs', role: 'tablist' }, fPanel);
  const fBody = html('div', { class: 'stage__formula', style: 'border-top:0;min-height:0' }, fPanel);
  const FORMULAS = [
    ['mainhaul.max_cost_per_eup', null, 'Max main haul'], ['road.cost_per_eup', null, 'Truck per pallet'],
    ['hub.chain_cost_excl_mainhaul', null, 'Hub chain'], ['route.cost_chf', 'road', 'Truck tour'], ['route.cost_chf', 'lastmile', 'Last-mile tours'],
    ['road.linehaul_min', null, 'Line haul'], ['hub.space_cost_per_eup', null, 'Hub space'], ['funicular.transit_min', null, 'Funicular time'],
  ];
  let fSel = 0;
  FORMULAS.forEach(([, , label], i) => {
    const b = html('button', { type: 'button', role: 'tab', 'aria-selected': String(i === 0), text: label }, fTabs);
    b.addEventListener('click', () => { fSel = i; [...fTabs.children].forEach((x, j) => x.setAttribute('aria-selected', String(j === i))); drawFormula(); });
  });
  const drawFormula = () => {
    const [key, scope] = FORMULAS[fSel];
    if (!state.meta.equations.some(e => e.key === key)) { clear(fBody); return; }
    const res = state.result, r = res?.results;
    const parts = side => (res?.breakdown[side] || []).filter(b => b.chf_per_eup > 0).map(b => `${b.label} <b>${chf(b.chf_per_eup)}</b>`).join(' · ');
    const extra = !r ? null
      : key === 'mainhaul.max_cost_per_eup' ? `c<sub>road</sub> = <b>${chf(r.road_cost_per_eup)}</b> − c<sub>chain</sub> = <b>${chf(r.hub_cost_excl_mainhaul_per_eup)}</b> → X<sub>max</sub> = <b class="accent">${chf(r.mainhaul_max_per_eup)}</b>`
      : key === 'road.cost_per_eup' ? parts('road')
      : key === 'hub.chain_cost_excl_mainhaul' ? parts('hub').replace(/Main haul[^·]*·\s*/, '')
      : null;
    formulaPanel(fBody, key, { scope, extra });
  };

  const bdHost = $('.breakdown', out), warnEl = $('.warnings', out);
  const tornadoHost = $('.tornado', out), volHost = $('.volume', out);
  html('div', { class: 'empty', text: 'Computing sensitivity…' }, tornadoHost);
  html('div', { class: 'empty', text: 'Computing volume curve…' }, volHost);

  const runSens = latest(req => api.sensitivity(req), 450);
  const runVol = latest(req => api.volumeCurve(req), 450);

  subscribe(st => {
    for (const [id, b] of scenBtns) b.setAttribute('aria-pressed', String(st.request.scenario === id));
    const sc = meta.scenarios.find(s => s.id === st.request.scenario);
    scenNote.textContent = sc && sc.id !== 'base' ? sc.description : 'Data-pack values and our default assumptions.';
    for (const [key, sel] of selects) sel.value = st.request.choices[key] || meta.choices[key].default;
    for (const r of rows.values()) r.sync();
    if (st.error) { warnEl.innerHTML = ''; html('li', { text: `Model error: ${st.error.message}` }, warnEl); return; }
    const res = st.result; if (!res) return;
    renderKpis(res); renderSchedule(schedHost, res); renderBreakdown(bdHost, res); drawFormula(); window.renderTex?.(fBody);
    clear(warnEl);
    for (const w of res.warnings) html('li', { text: w }, warnEl);
    runSens(st.request).then(s => renderTornado(tornadoHost, s)).catch(e => { clear(tornadoHost); html('div', { class: 'error-box', text: e.message }, tornadoHost); });
    runVol(st.request).then(v => renderVolume(volHost, v, res.params['demand.eup_per_day'])).catch(e => { clear(volHost); html('div', { class: 'error-box', text: e.message }, volHost); });
  });

  function renderKpis(res) {
    const r = res.results;
    tiles.xmax.v.textContent = chf(r.mainhaul_max_per_eup);
    tiles.xmax.v.classList.toggle('is-bad', r.mainhaul_max_per_eup < 0);
    tiles.xmax.s.textContent = r.mainhaul_max_per_eup >= 0
      ? 'The funicular may cost up to this per pallet and the whole chain still matches the direct truck.'
      : 'Even with a free main haul the hub chain is more expensive here.';
    tiles.road.v.textContent = chf(r.road_cost_per_eup);
    tiles.road.s.textContent = `${VEHICLE_LABEL(res.choices.road_vehicle)} · ${res.routes.road.vehicles} vehicle(s), ${res.routes.road.tours} tour(s)`;
    tiles.chain.v.textContent = chf(r.hub_cost_excl_mainhaul_per_eup);
    tiles.chain.s.textContent = `${VEHICLE_LABEL(res.choices.lastmile_vehicle)} · ${res.routes.lastmile.vehicles} vehicle(s), ${res.routes.lastmile.tours} tour(s)`;
    tiles.saving.v.textContent = chf(r.saving_per_eup);
    tiles.saving.v.classList.toggle('is-bad', r.saving_per_eup < 0);
    tiles.saving.s.textContent = `at X = ${chf(r.mainhaul_price_per_eup)} → hub chain ${chf(r.hub_cost_per_eup)}`;
    tiles.co2.v.textContent = `${fmt(r.road_co2_kg_per_eup, 1)} → ${fmt(r.hub_co2_kg_per_eup, 2)} kg`;
    tiles.co2.s.textContent = r.road_co2_kg_per_eup > 0 ? `−${fmt((1 - r.hub_co2_kg_per_eup / r.road_co2_kg_per_eup) * 100, 0)} % with the hub chain` : '';
    tiles.last.v.innerHTML = `${clock(r.road_last_delivery_h)} <span class="muted">vs</span> ${clock(r.hub_last_delivery_h)}`;
    tiles.last.s.innerHTML = `truck ${r.road_on_time ? '<span class="accent">on time</span>' : '<span style="color:var(--bad)">late</span>'} · hub chain ${r.hub_on_time ? '<span class="accent">on time</span>' : '<span style="color:var(--bad)">late</span>'} · deadline ${clock(res.params['demand.deadline_h'])}`;
    tiles.transit.v.innerHTML = `${duration(r.road_transit_min)} <span class="muted">vs</span> ${duration(r.hub_transit_min)}`;
    tiles.transit.s.textContent = 'truck vs hub chain, excluding planned overnight waiting';
    tiles.util.v.textContent = r.funicular_utilisation == null ? '–' : pct(r.funicular_utilisation, r.funicular_utilisation < 0.01 ? 2 : 1);
    tiles.util.s.textContent = 'of one direction\'s capacity before the last-mile start';
  }
}

// ---------------------------------------------------------------- schedule

export function renderSchedule(host, res) {
  clear(host);
  const S = res.schedule;
  if (!S) { html('div', { class: 'empty', text: 'Schedule not available from this API version.' }, host); return; }
  const r = res.results, P = res.params;
  const tlh = res.trace.find(t => t.key === 'road.linehaul_min')?.value ?? 0;
  const roadArrive = S.truck_depart_h + tlh / 60;
  const times = [S.goods_ready_h, S.truck_depart_h, S.hub_arrival_h, S.lastmile_start_h, S.deadline_h, S.motor_access_h, r.road_last_delivery_h, r.hub_last_delivery_h].filter(Number.isFinite);
  const t0 = Math.floor(Math.min(...times, 0) * 2) / 2, t1 = Math.ceil(Math.max(...times) * 2) / 2 + 0.5;
  const W = 720, H = 168, L = 96, R = 14, x = h => L + ((h - t0) / (t1 - t0)) * (W - L - R);
  const s = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart sched__svg', role: 'img', 'aria-label': 'Timeline of the truck and the hub chain' }, host);
  // night-ban zone (22–05) clipped to domain
  const b0 = Math.max(t0, 22 - 24), b1 = Math.min(t1, 5);
  if (b1 > b0) {
    svg('rect', { x: x(b0), y: 18, width: x(b1) - x(b0), height: 112, fill: 'var(--bad)', opacity: S.truck_banned ? .1 : .04 }, s);
    svg('text', { x: x(b0) + 4, y: 14, text: S.truck_banned ? 'night ban > 3.5 t applies' : 'night ban > 3.5 t (fresh food exempt)', style: 'fill:var(--bad)' }, s);
  }
  for (let h = Math.ceil(t0); h <= t1; h++) {
    svg('line', { x1: x(h), x2: x(h), y1: 18, y2: 134, stroke: 'var(--line)' }, s);
    svg('text', { x: x(h), y: 150, 'text-anchor': 'middle', text: clock(h) }, s);
  }
  const lane = (y, label, color) => { svg('text', { x: 0, y: y + 14, text: label, style: 'fill:var(--text-2);font-weight:500' }, s); return (a, b, opts = {}) => {
    if (!(b > a)) return;
    svg('rect', { x: x(a), y, width: Math.max(2, x(b) - x(a)), height: 22, rx: 5, fill: opts.fill || color, opacity: opts.op ?? .85, ...(opts.dash ? { stroke: color, 'stroke-dasharray': '3 3', fill: 'transparent' } : {}) }, s);
    if (opts.label && x(b) - x(a) > 46) svg('text', { x: x(a) + 5, y: y + 15, text: opts.label, style: `fill:${opts.ink || 'var(--bg)'}` }, s);
  }; };
  const truck = lane(36, 'Direct truck', 'var(--road)');
  truck(S.goods_ready_h, S.truck_depart_h, { dash: true, label: 'wait', ink: 'var(--road)' });
  truck(S.truck_depart_h, roadArrive, { label: `line haul ${duration(tlh)}` });
  truck(roadArrive, r.road_last_delivery_h, { fill: 'color-mix(in srgb, var(--road) 60%, var(--surface))', label: 'stops', ink: 'var(--text)' });
  const hub = lane(84, 'Hub chain', 'var(--cst)');
  hub(S.goods_ready_h, S.hub_arrival_h, { label: 'funicular' });
  hub(S.hub_arrival_h, S.lastmile_start_h, { dash: true, label: 'staged', ink: 'var(--cst)' });
  hub(S.lastmile_start_h, r.hub_last_delivery_h, { fill: 'var(--lastmile)', label: 'last mile' });
  const mark = (h, label, color, y = 128) => {
    if (!Number.isFinite(h)) return;
    svg('line', { x1: x(h), x2: x(h), y1: 22, y2: 134, stroke: color, 'stroke-width': 2, 'stroke-dasharray': '4 3' }, s);
    const right = x(h) > W - 120;
    svg('text', { x: right ? x(h) - 4 : x(h) + 4, y, 'text-anchor': right ? 'end' : 'start', text: label, style: `fill:${color}` }, s);
  };
  mark(S.deadline_h, `deadline ${clock(S.deadline_h)}`, 'var(--bad)', 30);
  if (Number.isFinite(S.motor_access_h)) mark(S.motor_access_h, `city access ${clock(S.motor_access_h)}`, 'var(--warn)', 128);
  html('p', { class: 'small muted', html: `Goods ready at the consolidation hub ${clock(S.goods_ready_h)} · truck leaves ${clock(S.truck_depart_h)}${S.truck_banned ? ' (night ban)' : ''} · pallets in the Zürich hub ${clock(S.hub_arrival_h)} · vans start ${clock(S.lastmile_start_h)}.` }, host);
}

// ---------------------------------------------------------------- breakdown

export const SEG_COLORS = {
  handling_consol: 'var(--faint)', vehicle_km: 'var(--road)', vehicle_h: 'color-mix(in srgb, var(--road) 65%, var(--text))',
  surcharges: 'var(--warn)', night: 'var(--o-derived)', mainhaul: 'var(--cst)', container_unload: 'var(--o-cst)',
  handling_dist: 'color-mix(in srgb, var(--o-cst) 60%, var(--surface))', hub_space: 'color-mix(in srgb, var(--o-derived) 55%, var(--surface))',
  lastmile_km: 'var(--lastmile)', lastmile_h: 'color-mix(in srgb, var(--lastmile) 60%, var(--text))',
};

export function renderBreakdown(host, res) {
  clear(host);
  const sides = [['road', 'Direct truck', res.results.road_cost_per_eup], ['hub', 'Hub chain (with assumed main haul)', res.results.hub_cost_per_eup]];
  const max = Math.max(...sides.map(s => s[2]), 1);
  const seen = new Map();
  for (const [key, label, total] of sides) {
    const row = html('div', { class: 'bd-row' }, host);
    const head = html('div', { class: 'bd-row__head' }, row);
    html('span', { text: label }, head);
    html('b', { text: chf(total) }, head);
    const bar = html('div', { class: 'bd-bar', style: `width:${(total / max) * 100}%` }, row);
    for (const seg of res.breakdown[key]) {
      if (seg.chf_per_eup <= 0) continue;
      const color = SEG_COLORS[seg.key] || 'var(--muted)';
      seen.set(seg.label, { color, variable: seg.variable });
      const el = html('div', { class: `bd-seg ${seg.variable ? 'bd-seg--variable' : ''}`, style: `flex:0 0 ${(seg.chf_per_eup / total) * 100}%;background-color:${color}`, title: `${seg.label}: ${chf(seg.chf_per_eup)}` }, bar);
      if (seg.chf_per_eup / max > 0.09) html('span', { text: fmt(seg.chf_per_eup, 1) }, el);
    }
  }
  const leg = html('div', { class: 'bd-legend' }, host);
  for (const [label, { color, variable }] of seen) html('span', { html: `<i style="background:${color}"></i>${label}${variable ? ' (assumed X)' : ''}` }, leg);
}

// ---------------------------------------------------------------- tornado

export function renderTornado(host, data) {
  clear(host);
  const [head, ...rows] = data;
  const top = rows.filter(r => r.swing > 1e-6).slice(0, 12);
  if (!top.length) { html('div', { class: 'empty', text: 'No sensitivity rows.' }, host); return; }
  const base = head.base_value;
  const lo = Math.min(base, ...top.flatMap(r => [r.y_low, r.y_high])), hi = Math.max(base, ...top.flatMap(r => [r.y_low, r.y_high]));
  const W = 720, rowH = 26, L = 250, R = 60, H = top.length * rowH + 34;
  const x = v => L + ((v - lo) / (hi - lo || 1)) * (W - L - R);
  const s = svg('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': 'Sensitivity of the maximum main-haul price' }, host);
  svg('line', { x1: x(base), x2: x(base), y1: 4, y2: H - 24, class: 'base' }, s);
  svg('text', { x: x(base), y: H - 8, 'text-anchor': 'middle', text: `base ${chf(base)}` }, s);
  top.forEach((r, i) => {
    const y = 6 + i * rowH;
    const lbl = svg('text', { x: L - 10, y: y + 15, 'text-anchor': 'end', class: 'lbl', text: r.label.length > 34 ? r.label.slice(0, 33) + '…' : r.label }, s);
    svg('title', { text: `${r.label} (${r.key}, ${r.origin})\nlow ${withUnit(r.low, r.unit)} → ${chf(r.y_low)}\nhigh ${withUnit(r.high, r.unit)} → ${chf(r.y_high)}` }, lbl);
    for (const [v, cls] of [[r.y_low, 'bar-low'], [r.y_high, 'bar-high']]) {
      svg('rect', { x: Math.min(x(base), x(v)), y: y + 3, width: Math.max(1, Math.abs(x(v) - x(base))), height: rowH - 8, rx: 3, class: cls }, s);
    }
    const right = Math.max(r.y_low, r.y_high), left = Math.min(r.y_low, r.y_high);
    svg('text', { x: x(right) + 4, y: y + 15, text: auto(right) }, s);
    if (x(left) - L > 30) svg('text', { x: x(left) - 4, y: y + 15, 'text-anchor': 'end', text: auto(left) }, s);
  });
  html('div', { class: 'legend', html: '<span><i style="background:var(--road)"></i>parameter at its low end</span><span><i style="background:var(--cst)"></i>parameter at its high end</span>' }, host);
}

// ---------------------------------------------------------------- volume curve

export function renderVolume(host, rows, current) {
  clear(host);
  if (!rows?.length) { html('div', { class: 'empty', text: 'No data.' }, host); return; }
  const W = 720, H = 300, L = 56, R = 16, T = 14, B = 40;
  const xs = rows.map(r => r.eup_per_day);
  const x0 = Math.log(Math.min(...xs)), x1 = Math.log(Math.max(...xs));
  const ymax = Math.max(...rows.flatMap(r => [r.road_cost_per_eup, r.hub_cost_excl_mainhaul_per_eup])) * 1.08;
  const ymin = Math.min(0, ...rows.map(r => r.hub_cost_excl_mainhaul_per_eup));
  const x = v => L + ((Math.log(v) - x0) / (x1 - x0 || 1)) * (W - L - R);
  const y = v => T + (1 - (v - ymin) / (ymax - ymin || 1)) * (H - T - B);
  const s = svg('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': 'Cost per pallet by daily volume' }, host);
  const nice = [0, 10, 20, 25, 50, 75, 100, 150, 200, 300, 400, 500];
  const step = nice.find(n => n > 0 && (ymax - ymin) / n <= 6) || 100;
  for (let v = Math.ceil(ymin / step) * step; v <= ymax; v += step) {
    svg('line', { x1: L, x2: W - R, y1: y(v), y2: y(v), class: 'grid' }, s);
    svg('text', { x: L - 6, y: y(v) + 4, 'text-anchor': 'end', text: fmt(v) }, s);
  }
  for (const v of xs) svg('text', { x: x(v), y: H - B + 16, 'text-anchor': 'middle', text: fmt(v) }, s);
  svg('text', { x: W - R, y: H - 6, 'text-anchor': 'end', text: 'pallets per day (log scale)' }, s);
  svg('text', { x: 4, y: T + 4, text: 'CHF/EUP' }, s);
  const pts = k => rows.map(r => [x(r.eup_per_day), y(r[k])]);
  const road = pts('road_cost_per_eup'), hub = pts('hub_cost_excl_mainhaul_per_eup');
  svg('path', { d: `M${road.map(p => p.join(' ')).join('L')}L${[...hub].reverse().map(p => p.join(' ')).join('L')}Z`, class: 'gap' }, s);
  svg('path', { d: `M${road.map(p => p.join(' ')).join('L')}`, class: 'road-line' }, s);
  svg('path', { d: `M${hub.map(p => p.join(' ')).join('L')}`, class: 'hub-line' }, s);
  rows.forEach((r, i) => {
    svg('circle', { cx: road[i][0], cy: road[i][1], r: 3.5, fill: r.road_on_time ? 'var(--road)' : 'var(--surface)', stroke: 'var(--road)', 'stroke-width': 1.5 }, s);
    svg('circle', { cx: hub[i][0], cy: hub[i][1], r: 3.5, fill: r.hub_on_time ? 'var(--cst)' : 'var(--surface)', stroke: 'var(--cst)', 'stroke-width': 1.5 }, s);
  });
  if (current >= Math.min(...xs) && current <= Math.max(...xs)) {
    svg('line', { x1: x(current), x2: x(current), y1: T, y2: H - B, class: 'now' }, s);
    svg('text', { x: x(current) + 4, y: T + 10, text: `now: ${fmt(current)}/day` }, s);
  }
  html('div', { class: 'legend', html: '<span><i style="background:var(--road)"></i>direct truck</span><span><i style="background:var(--cst)"></i>hub chain without main haul</span><span><i style="background:var(--accent-soft);height:10px"></i>main-haul budget</span><span>hollow dot = misses the deadline</span>' }, host);
}
