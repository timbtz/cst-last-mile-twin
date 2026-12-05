/**
 * The pitch page: one sticky map of the Zurich agglomeration, driven by scroll steps, then three panels
 * with the money. All numbers come from web/data/pitch.json (built by `uv run python -m cst.pitch`).
 */
import { createCityMap, fc, point, line, reduced } from '../lib/citymap.js';
import { fmt, clock } from '../lib/format.js';
import { drawClock, drawStack, drawSegBars, drawVolume, drawYears, segColor } from './charts.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
const hours = w => `${clock(w[0])}–${clock(w[1])}`;
const TUNNEL_VIA = [[7.85728, 47.33631], [8.08869, 47.38271], [8.13795, 47.38899], [8.36319, 47.42918]];
const VEHICLE_COLOR = v => (v.startsWith('truck') ? '#35d399' : v.startsWith('van') ? '#5ad1ff' : '#ffd166');
const FORMATS = {
  int: v => fmt(v, 0), one: v => fmt(v, 1), chf: v => `CHF ${fmt(v, 2)}`, chf0: v => `CHF ${fmt(v, 0)}`,
  text: v => v, pct0: v => `${fmt(v * 100, 0)}%`, pctinv: v => `${fmt((1 - v) * 100, 0)}%`, t: v => fmt(v / 1000, 1),
};

const HUB_COLORS = ['#35d399', '#5ad1ff', '#ffd166', '#b394ff'];
let D, city, MAP, state = { step: 'hero', t: 6, hidden: new Set(['build']) };


async function boot() {
  const [pitch, agglo, corridor, streets] = await Promise.all([fetch('data/pitch.json').then(ok), fetch('data/geo/agglo.json').then(ok),
    fetch('data/geo/truck_corridor.json').then(ok).catch(() => null), fetch('data/geo/cst_streets.json').then(ok).catch(() => null)]);
  D = pitch;
  onStreets(D.cst.routes, streets);
  D.demand.eup_total_out = D.demand.eup_back + D.demand.eup_out;
  D.demand.return_share = D.demand.eup_total_out / D.demand.eup_in;
  D.demand.tunnel_hours = D.demand.eup_in / D.capacity.per_hour_dir;
  D.cst.cost_day = D.cst.per_eup_excl * D.demand.paying;
  D.corridor_km = corridor ? Math.min(...corridor.gates.map(g => g.km)) : D.capacity.distance_km;
  D.byId = new Map(D.sites.map(s => [s.id, s]));
  D.hubById = new Map(D.hubs.candidates.map(h => [h.id, h]));
  D.open = Object.fromEntries(D.segments.map(s => [s.id, s.open_by_hour]));
  D.delivered = Object.fromEntries(D.segments.map(s => [s.id, Array(24).fill(0)]));
  for (const s of D.sites) if (s.arrive_h != null) D.delivered[s.seg][Math.floor(s.arrive_h) % 24] += s.eup_in + s.eup_out;
  for (const r of [...D.cst.routes, ...D.road.routes]) r.cum = cumulative(r.path);
  D.line.peak_share = D.line.peak_section_day / D.capacity.per_day_dir;
  D.streamById = new Map(D.streams.map(s => [s.id, s]));
  D.hubColor = new Map(D.hubs.chosen.map((id, i) => [id, HUB_COLORS[i % HUB_COLORS.length]]));
  D.gates = corridor;
  searchInit();

  fill();
  texts();
  panels();
  ticks();
  steps();
  try { await mapInit(agglo, corridor); } catch (err) {
    console.warn('[pitch] map unavailable', err);
    $('#map-note').textContent = 'The map could not be loaded. The numbers below do not depend on it.';
  }
  apply(state.step);
}
function ok(r) { if (!r.ok) throw new Error(`${r.url}: ${r.status}`); return r.json(); }

/* ───────────────────────── numbers in the text ───────────────────────── */

function fill() {
  for (const el of $$('[data-v]')) {
    const v = el.dataset.v.split('.').reduce((o, k) => o?.[k], D);
    el.textContent = v == null ? '–' : (FORMATS[el.dataset.f] || FORMATS.int)(v);
  }
}

function segRow(s, extra = '') {
  const out = s.eup_back + s.eup_out;
  return `<div class="segrow"><div class="segrow__h"><i style="background:${segColor(s.id)}"></i>${s.label}<b>${fmt(s.eup_in, 0)}</b></div>
    <div class="segrow__m"><span class="chip">${s.windows.map(hours).join(' · ')}</span><span class="chip">${s.service_min} min a stop</span>
    <span class="chip">${fmt(s.sites, 0)} sites</span>${out >= 1 ? `<span class="chip">${fmt(out, 0)} back</span>` : ''}${extra}</div>
    <div class="segrow__t">${s.top.map(t => `${t.name.replace(/ · .*/, '')} ${fmt(t.eup, 0)}`).join(' · ')}</div></div>`;
}

function texts() {
  const seg = Object.fromEntries(D.segments.map(s => [s.id, s]));
  for (const el of $$('[data-segs]')) el.innerHTML = el.dataset.segs.split(',').map(id => segRow(seg[id])).join('');
  $('#road-segments').innerHTML = [...D.segments].sort((a, b) => b.eup_in - a.eup_in).slice(0, 4).map(s =>
    `<div class="segrow"><div class="segrow__h"><i style="background:${segColor(s.id)}"></i>${s.label}<b>CHF ${fmt(s.road_per_eup, 0)}</b></div></div>`).join('');

  const totals = Array.from({ length: 24 }, (_, h) => D.segments.reduce((a, s) => a + s.open_by_hour[h], 0));
  const peak = totals.indexOf(Math.max(...totals));
  $('#peak-hour').textContent = `${clock(peak)}–${clock(peak + 1)}`;

  const chosen = D.hubs.options.find(o => o.chosen);
  $('#hub-title').textContent = chosen.hubs.length === 1 ? `One hub: ${chosen.label}.` : `${['', '', 'Two', 'Three', 'Four'][chosen.hubs.length]} hubs on one line: ${chosen.label}.`;
  $('#hub-line').innerHTML = `It earns <b>CHF ${fmt(chosen.margin_day, 0)}</b> a day against the truck over ${fmt(chosen.tunnel_km, 0)} km of tunnel, so it can pay <b>CHF ${fmt(chosen.afford_per_km / 1e6, 1)} m per km</b>. The runners-up:`;
  hubRows($('#hub-bars'), null, 5);
  const total = D.streams.reduce((a, t) => a + t.eup_in + t.eup_out, 0);
  $('#streams').innerHTML = D.streams.map(t => `<div class="segrow"><div class="segrow__h"><i style="background:${t.color}"></i>${t.label} · ${t.via}<b>${fmt(t.eup_in + t.eup_out, 0)}</b></div>
    <div class="segrow__m"><span class="chip">${fmt((t.eup_in + t.eup_out) / total * 100, 0)}%</span><span class="chip">${t.entry ? `by truck to hub ${D.hubById.get(t.entry).name}` : 'through the tunnel'}</span></div>
    <div class="segrow__t">${t.sources}</div></div>`).join('');
  $('#line-hubs').innerHTML = D.line.hubs.map(h => `<div class="segrow"><div class="segrow__h"><i style="background:${D.hubColor.get(h.id)}"></i>Hub ${h.name}<b>${fmt(h.eup, 0)}</b></div>
    <div class="segrow__m"><span class="chip">${fmt(h.sites, 0)} sites</span>${D.streams.filter(t => t.entry === h.id).map(t => `<span class="chip">takes in ${t.label.toLowerCase()}</span>`).join('')}</div></div>`).join('');

  $('#fleet').innerHTML = D.cst.fleet.map(f => `<div class="segrow"><div class="segrow__h"><i style="background:${VEHICLE_COLOR(f.vehicle)}"></i>${f.label}<b>${fmt(f.vehicles, 0)}</b></div>
    <div class="segrow__m"><span class="chip">${fmt(f.shifts, 0)} shifts</span><span class="chip">${fmt(f.eup, 0)} pallets out</span><span class="chip">${fmt(f.back, 0)} back</span></div></div>`).join('');

  const O = D.optional;
  $('#legend').innerHTML = '<div class="legend__h mono">Layers · click to switch</div>'
    + [...D.segments, { ...O, off: true }].map(s => `<button type="button" data-seg="${s.id}" aria-pressed="${!s.off}" title="${s.basis}">
      ${s.label}${s.off ? ' (not counted)' : ''} <b>${fmt(s.eup_in, 0)}</b><i style="background:${segColor(s.id)}"></i></button>`).join('');
  for (const b of $$('#legend button')) b.addEventListener('click', () => {
    const on = b.getAttribute('aria-pressed') !== 'true';
    b.setAttribute('aria-pressed', on);
    on ? state.hidden.delete(b.dataset.seg) : state.hidden.add(b.dataset.seg);
    if (MAP) city.map.setFilter('zh-sites', ['!', ['in', ['get', 'seg'], ['literal', [...state.hidden]]]]);
    if (STEPS[state.step].clock) time();
  });
  const C = D.canton;
  $('#canton').innerHTML = D.segments.map(s => `<div class="segrow"><div class="segrow__h"><i style="background:${segColor(s.id)}"></i>${s.label}<b>${fmt(s.eup_in, 0)}</b></div>
    <div class="segrow__t">Canton ${fmt(C[s.id].low, 0)} to ${fmt(C[s.id].high, 0)} a day · ${fmt(C[s.id].share * 100, 0)}% of it in this area</div></div>`).join('');
  $('#foot').innerHTML = [...D.meta.notes, `Routing: ${D.meta.solver}. Vehicle, handling and rent rates: CST case data pack. Tunnel investment: ${D.tunnel.note}`,
    'Map: <span id="foot-attr"></span>'].map(t => `<div>${t}</div>`).join('');
}

/* ───────────────────────── panels: money and the tunnel ───────────────────────── */

const annuity = (i, n) => i / (1 - (1 + i) ** -n);
/** Tunnel cost per pallet for a hub set, if this area's own pallets carry the whole tunnel. */
const tunnelPerPallet = (o, ckm) => o.tunnel_km * ckm * (annuity(D.tunnel.interest, D.tunnel.life_years) + D.tunnel.opex_share) / (D.demand.paying * D.economics.days);
const upsideOf = (o, ckm) => D.road.per_eup - o.chain_excl_per_eup - tunnelPerPallet(o, ckm);
const signed = (v, d = 2) => `${v < 0 ? '−' : '+'}CHF ${fmt(Math.abs(v), d)}`;

/** Lines ranked by what they can pay per km of tunnel; with a tunnel cost, also what is left after paying it. */
function hubRows(container, ckm, limit = 99) {
  const rows = D.hubs.options.map(o => ({ o, up: ckm ? upsideOf(o, ckm) : 0 })).sort((a, b) => b.o.afford_per_km - a.o.afford_per_km);
  const span = Math.max(...rows.map(r => r.o.afford_per_km), 1), yr = D.demand.paying * D.economics.days / 1e6;
  container.innerHTML = rows.slice(0, limit).map((r, i) => `<div style="display:grid;grid-template-columns:1fr auto;gap:2px 10px;margin-top:10px;font-size:13.5px;align-items:baseline">
    <span style="color:${i ? 'var(--text-2)' : 'var(--text)'};font-weight:${i ? 400 : 600}">${r.o.label}${r.o.chosen ? ' <span class="chip">on the map</span>' : ''}</span>
    <span class="num" style="font-weight:600;color:${i ? 'var(--text-2)' : 'var(--accent)'}">CHF ${fmt(r.o.afford_per_km / 1e6, 1)} m / km</span>
    <span style="grid-column:1/3;height:6px;border-radius:3px;background:var(--line);overflow:hidden"><span style="display:block;height:100%;width:${(Math.max(0, r.o.afford_per_km) / span * 100).toFixed(1)}%;background:${i ? 'var(--line-strong)' : 'var(--accent)'}"></span></span>
    <span class="mono" style="grid-column:1/3;font-size:10px">CHF ${fmt(r.o.margin_day, 0)} a day margin · ${fmt(r.o.tunnel_km, 0)} km tunnel${ckm ? ` · after tunnel <span style="color:${r.up >= 0 ? 'var(--accent)' : 'var(--road)'}">${signed(r.up * yr, 1)} m a year</span>` : ''}</span></div>`).join('');
  return rows;
}

function panels() {
  const q = D.demand.paying, r = D.road.parts, c = D.cst.parts, E = D.economics, T = D.tunnel;
  const chosen = D.hubs.options.find(o => o.chosen);
  const L = { vol: $('#l-vol'), grow: $('#l-grow'), shock: $('#l-shock') }, CK = [$('#ckm-a'), $('#ckm-b')];
  const PRESETS = { base: { grow: 2, shock: 0, year: null }, pricing: { grow: 2, shock: 15, year: 2030 }, strict: { grow: 3, shock: 25, year: 2032 } };
  let shockYear = null, ckm = T.capex_per_km;
  L.vol.value = Math.round(q / 500) * 500;
  const years = Array.from({ length: 19 }, (_, i) => 2027 + i);
  const CHAIN_GROWTH = 0.01;                       // labour-driven; the chain has no fuel and little distance

  const update = () => {
    for (const el of CK) el.value = ckm / 1e6;
    const capex = chosen.tunnel_km * ckm, label = `CHF ${fmt(ckm / 1e6, 0)} m · ${fmt(chosen.tunnel_km, 0)} km = CHF ${fmt(capex / 1e9, 2)} bn`;
    $('#ckm-a-o').textContent = label; $('#ckm-b-o').textContent = label;

    // money: upside against the truck with the whole tunnel on our own pallets
    const tun = tunnelPerPallet(chosen, ckm), up = upsideOf(chosen, ckm), all = D.cst.per_eup_excl + tun;
    $('#up-n').innerHTML = `${signed(up)}<small>per pallet, ${up >= 0 ? 'cheaper than' : 'more than'} the truck</small>`;
    $('#up-n').className = `big ${up >= 0 ? 'big--good' : 'big--bad'}`;
    $('#up-chain').textContent = `CHF ${fmt(all, 2)}`;
    $('#up-pct').textContent = `${up >= 0 ? '−' : '+'}${fmt(Math.abs(up) / D.road.per_eup * 100, 0)}%`;
    $('#up-chain-day').textContent = `CHF ${fmt(all * q, 0)}`;
    $('#up-day').textContent = signed(up * q, 0);
    const best = [...hubRows($('#hub-table'), ckm)].sort((a, b) => b.up - a.up)[0];
    const flip = (D.road.per_eup - chosen.chain_excl_per_eup) * q * E.days / (chosen.tunnel_km * (annuity(T.interest, T.life_years) + T.opex_share));
    $('#up-line').innerHTML = (up >= 0 ? `<b>${signed(up * q * E.days / 1e6, 1)} m a year</b> against the truck, on Zurich's volume alone. `
      : `<span class="bad">${signed(up * q * E.days / 1e6, 1)} m a year</span> on Zurich's volume alone. `)
      + `The chain wins below <b>CHF ${fmt(flip / 1e6, 0)} m per km</b>. Most money left at this cost: <b>${best.o.label}</b>.`;
    drawStack($('#stack'), $('#stack-key'), {
      road: [{ k: 'Driver and vehicle time', v: r.time / q, c: '#ff8a4c' }, { k: 'Distance', v: r.km / q, c: '#ffb38a' },
        { k: 'Congestion and fuel surcharge', v: r.surcharge / q, c: '#ffd9c2' }, { k: 'Loading', v: r.handling / q, c: '#8a97a4' }],
      chain: [{ k: 'Last mile', v: (c.routing_km + c.routing_time) / q, c: '#5ad1ff' }, { k: 'Three handling steps', v: c.handling / q, c: '#b394ff' }, { k: 'Trucks to the hub, other approaches', v: c.feeder / q, c: '#ffb38a' },
        { k: 'Hub rent and fit-out', v: (c.rent + c.capital) / q, c: '#e8edf2' }, { k: 'Tunnel', v: tun, c: '#35d399' }],
      upside: up,
    });
    drawSegBars($('#segbars'), D.segments.map(s => ({ id: s.id, label: s.label, v: s.x_max - tun, q: s.eup_in + s.eup_out })).sort((a, b) => b.v - a.v));

    // the tunnel as an investment: a fixed annual cost, spread over the pallets that use it
    const vol = +L.vol.value, g = +L.grow.value / 100, shock = +L.shock.value / 100;
    const sy = shock > 0 ? (shockYear || 2030) : null;
    const annual = capex * (annuity(T.interest, T.life_years) + T.opex_share);
    const truck = years.map(y => D.road.per_eup * (1 + g) ** (y - 2027) * (sy && y >= sy ? 1 + shock : 1));
    const city = years.map(y => D.cst.per_eup_excl * (1 + CHAIN_GROWTH) ** (y - 2027));
    const xReq = annual / (vol * E.days);
    const chain = city.map(v => v + xReq);
    const cross = years.find((y, i) => chain[i] <= truck[i]) ?? null;
    const xNow = truck[0] - city[0], iLater = years.indexOf(2040), xLater = truck[iLater] - city[iLater];
    const need = annual / (xNow * E.days), needLater = annual / (xLater * E.days);
    $('#l-vol-o').textContent = `${fmt(vol, 0)} · CHF ${fmt(xReq, 0)} a pallet`;
    $('#l-grow-o').textContent = `${fmt(g * 100, 2)}% a year`;
    $('#l-shock-o').textContent = shock > 0 ? `+${fmt(shock * 100, 0)}% from ${sy}` : 'none';
    drawVolume($('#volume'), { annual, days: E.days, xMax: xNow, xMaxLater: xLater, laterYear: 2040, ours: q, chosen: vol, need, capacity: D.capacity.system_day });
    drawYears($('#years'), $('#years-key'), { years, truck, chain, cross, shockYear: sy });
    $('#need-n').innerHTML = `${fmt(need, 0)}<small>pallets a day</small>`;
    $('#need-n').className = `big ${need <= q ? 'big--good' : need <= D.capacity.system_day ? '' : 'big--bad'}`;
    const times = need / q, share = need / D.capacity.system_day;
    $('#need-line').innerHTML = `That is <b>${fmt(times, 1)}×</b> the Zurich B2B volume in this model and <b>${fmt(share * 100, 0)}%</b> of the tunnel's capacity. `
      + (cross === years[0] ? `At ${fmt(vol, 0)} pallets a day the chain is already cheaper than the truck.`
        : cross ? `At ${fmt(vol, 0)} pallets a day the chain overtakes the truck in <b>${cross}</b>.`
          : `<span class="bad">At ${fmt(vol, 0)} pallets a day the truck stays cheaper through 2045.</span>`)
      + ` By 2040 the break-even falls to ${fmt(needLater, 0)}.`;
    answers({ need, up, ckm, flip, chosen });
  };
  for (const el of CK) el.addEventListener('input', () => { ckm = +el.value * 1e6; update(); });
  $('#ckm-refs').innerHTML = Object.entries(T.capex_per_km_refs || {}).map(([k, v]) => `<button type="button" data-ckm="${v}">${k[0].toUpperCase() + k.slice(1)}: ${fmt(v / 1e6, 0)} m</button>`).join('');
  for (const b of $$('#ckm-refs button')) b.addEventListener('click', () => { ckm = +b.dataset.ckm; update(); });
  for (const el of Object.values(L)) el.addEventListener('input', () => { $$('#presets button').forEach(b => b.classList.remove('on')); update(); });
  for (const b of $$('#presets button')) b.addEventListener('click', () => {
    const p = PRESETS[b.dataset.preset];
    L.grow.value = p.grow; L.shock.value = p.shock; shockYear = p.year;
    $$('#presets button').forEach(x => x.classList.toggle('on', x === b));
    update();
  });
  update();
}

function answers({ need, up, ckm, flip, chosen }) {
  const q = D.demand.paying;
  $('#a1').innerHTML = `<b>CHF ${fmt(D.cst.per_eup_excl, 2)}</b> a pallet from ${chosen.hubs.length === 1 ? 'one hub' : `${chosen.hubs.length} hubs`} against <b>CHF ${fmt(D.road.per_eup, 2)}</b> by truck, `
    + `with ${fmt((1 - (D.cst.km + D.line.feeder_km) / D.road.km) * 100, 0)}% fewer kilometres on the road and ${fmt((1 - D.cst.co2_kg / D.road.co2_kg) * 100, 0)}% less CO₂. Every window is met.`;
  $('#a2-h').textContent = up >= 0 ? `Tunnel included, we are CHF ${fmt(up, 2)} a pallet cheaper.` : `Tunnel included, we are CHF ${fmt(-up, 2)} a pallet dearer.`;
  $('#a2').innerHTML = `At CHF ${fmt(ckm / 1e6, 0)} m per km of tunnel, carried by Zurich's pallets alone. The chain beats the truck below <b>CHF ${fmt(flip / 1e6, 0)} m per km</b>. The line ${chosen.label} can pay the most per km of all ${fmt(D.hubs.screen.n, 0)} lines tested.`;
  $('#a3-h').textContent = need <= q ? 'Zurich alone fills it.' : `It needs ${fmt(Math.round(need / 500) * 500, 0)} pallets a day.`;
  $('#a3').innerHTML = `Zurich's business freight in this model supplies <b>${fmt(q, 0)}</b>. Every pallet from other hubs on the line lowers the tunnel share, and the return direction still runs <b>${fmt((1 - D.demand.return_share) * 100, 0)}% empty</b>.`;
}

/* ───────────────────────── chapters and steps ───────────────────────── */

function ticks() {
  const nav = $('#ticks'), chapters = $$('[data-chapter]');
  nav.innerHTML = chapters.map(c => `<a href="#${c.id}" title="${c.dataset.chapter}" aria-label="${c.dataset.chapter}"></a>`).join('');
  const links = $$('a', nav);
  const io = new IntersectionObserver(es => {
    for (const e of es) if (e.isIntersecting) links.forEach((a, i) => a.classList.toggle('on', chapters[i] === e.target));
  }, { rootMargin: '-45% 0px -45% 0px' });
  chapters.forEach(c => io.observe(c));
}

function steps() {
  const els = $$('[data-step]');
  const io = new IntersectionObserver(es => {
    for (const e of es) {
      if (!e.isIntersecting) continue;
      els.forEach(x => x.classList.toggle('on', x === e.target));
      apply(e.target.dataset.step, e.target);
    }
  }, { rootMargin: '-48% 0px -48% 0px' });
  els.forEach(el => io.observe(el));
  let raf = 0;
  addEventListener('scroll', () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; scrub(); }); }, { passive: true });
}

/** A tall step maps its scroll progress onto the hours of the day. */
function scrub() {
  const el = $('.step.on[data-scrub]');
  if (!el) return;
  const [a, b] = el.dataset.scrub.split(',').map(Number), r = el.getBoundingClientRect();
  const p = Math.max(0, Math.min(1, (innerHeight * 0.5 - r.top) / (r.height - innerHeight * 0.2)));
  if (STEPS[el.dataset.step]?.search) return searchDraw(p);
  state.t = a + (b - a) * p;
  time();
}

const VIEWS = {
  hero: { center: [8.5405, 47.3745], zoom: 13.6, pitch: 58, bearing: -18 },
  corridor: { bounds: [[7.76, 47.24], [8.66, 47.5]] },
  agglo: { bounds: [[8.37, 47.29], [8.68, 47.475]] },
  streams: { bounds: [[8.2, 47.2], [8.74, 47.53]] },
  city: { bounds: [[8.44, 47.325], [8.63, 47.44]] },
  ops: { center: [8.53, 47.392], zoom: 11.7, pitch: 45, bearing: -12 },
};
const ALL = null;
// what the map shows at each step: camera, site mode, lines, hubs, the number top right
const STEPS = {
  hero: { view: 'hero', sites: ['faint'], three: true },
  question: { view: 'agglo', sites: ['faint'], munis: true, tunnel: true, hubs: 'chosen' },
  'today-routes': { view: 'corridor', sites: ['faint'], road: true, origin: true, hud: () => [`CHF ${fmt(D.road.cost_day, 0)}`, `a day to move ${fmt(D.demand.paying, 0)} pallets by truck`] },
  'today-cost': { view: 'corridor', sites: ['faint'], road: true, origin: true, hud: () => [`${fmt(D.road.km / D.demand.paying, 1)}<small>km</small>`, 'of truck driving behind every pallet'] },
  'demand-all': { view: 'agglo', sites: ['all'], munis: true, legend: ALL, hud: () => [fmt(D.demand.eup_in, 0), 'pallets a day into the agglomeration'] },
  'seg-food': { view: 'agglo', sites: ['segs', ['food']], munis: true, legend: ['food'], hud: () => segHud(['food']) },
  'seg-gastro': { view: 'city', sites: ['segs', ['gastro']], munis: true, legend: ['gastro'], hud: () => segHud(['gastro']) },
  'seg-nonfood': { view: 'agglo', sites: ['segs', ['nonfood']], munis: true, legend: ['nonfood'], hud: () => segHud(['nonfood']) },
  'seg-b2b': { view: 'agglo', sites: ['segs', ['b2b', 'build']], munis: true, legend: ['b2b', 'build'], hud: () => segHud(['b2b']) },
  day: { view: 'agglo', sites: ['time'], munis: true, legend: ALL, clock: 'open' },
  back: { view: 'agglo', sites: ['out'], munis: true, tunnel: true, hubs: 'chosen', hud: () => [fmt(D.demand.eup_total_out, 0), 'pallets a day back out of the city'] },
  tunnel: { view: 'corridor', sites: ['faint'], tunnel: true, origin: true, hubs: 'chosen', hud: () => [`${fmt(D.capacity.per_hour_dir, 0)}<small>/h</small>`, 'pallets each way, day and night'] },
  streams: { view: 'streams', sites: ['stream'], origin: true, streams: true, hud: () => [`${fmt((D.streams[0].eup_in + D.streams[0].eup_out) / D.streams.reduce((a, t) => a + t.eup_in + t.eup_out, 0) * 100, 0)}%`, 'of the pallets come from the west; the rest from three other sides'] },
  candidates: { view: 'agglo', sites: ['faint'], munis: true, hubs: 'all', hud: () => [fmt(D.hubs.screen.n, 0), 'ways to lay one line through these hubs'] },
  search: { view: 'agglo', sites: ['faint'], munis: true, hubs: 'all', search: true },
  hubs: { view: 'agglo', sites: ['faint'], munis: true, tunnel: true, hubs: 'chosen', hud: () => [`CHF ${fmt(D.economics.afford_per_km / 1e6, 1)} m`, 'per km of tunnel this line can pay'] },
  line: { view: 'agglo', sites: ['hub'], tunnel: true, hubs: 'chosen', feeders: true, pulse: true, hud: () => [fmt(D.line.moved, 0), 'pallets a day cross the city underground'] },
  ops: { view: 'ops', sites: ['served'], tunnel: true, hubs: 'chosen', cst: true, clock: 'delivered' },
  panel: { view: null, sites: ['faint'] },
};
const segHud = ids => [fmt(D.segments.filter(s => ids.includes(s.id)).reduce((a, s) => a + s.eup_in, 0), 0), 'pallets a day into this segment'];

function apply(name) {
  const S = STEPS[name];
  if (!S) return;
  state.step = name;
  const hud = S.hud?.();
  $('#hud').classList.toggle('off', !hud);
  if (hud) { $('#hud-n').innerHTML = hud[0]; $('#hud-l').textContent = hud[1]; }
  $('#legend').classList.toggle('off', S.legend === undefined);
  for (const el of $$('#legend button')) el.classList.toggle('dim', !!S.legend && !S.legend.includes(el.dataset.seg));
  $('#clock').classList.toggle('off', !S.clock);
  if (S.clock) scrub(), time();
  if (S.search) scrub();
  if (!MAP) return;
  const m = city.map, vis = (id, on) => m.getLayer(id) && m.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');
  vis('zh-munis', S.munis); vis('zh-munis-line', S.munis);
  vis('zh-road', S.road); vis('zh-corr', S.road); vis('zh-jam', S.road); vis('zh-jam-glow', S.road);
  for (const el of D.jams || []) el.style.display = S.road ? '' : 'none'; vis('zh-cst', S.cst); vis('zh-heads', S.cst);
  vis('zh-tunnel', S.tunnel); vis('zh-tunnel-glow', S.tunnel);
  vis('zh-streams', S.streams); vis('zh-try', S.search); vis('zh-try-glow', S.search); vis('zh-try-hubs', S.search);
  vis('zh-feeders', S.feeders); vis('zh-pulse', S.pulse); pulse(!!S.pulse);
  vis('zh-origin', S.origin); vis('zh-origin-label', S.origin);
  vis('zh-hubs', !!S.hubs); vis('zh-hubs-label', !!S.hubs);
  if (S.hubs && m.getLayer('zh-hubs')) {
    const f = S.hubs === 'all' ? null : ['==', ['get', 'chosen'], 1];
    m.setFilter('zh-hubs', f); m.setFilter('zh-hubs-label', f);
  }
  sitesPaint(S.sites);
  if (city.basemaps.state.buildings !== !!S.three) city.basemaps.setBuildings(!!S.three);
  if (S.view) camera(VIEWS[S.view]);
}

function camera(v) {
  const wide = innerWidth > 860, pad = wide ? { left: Math.min(520, innerWidth * 0.4), right: 60, top: 90, bottom: STEPS[state.step].clock ? 230 : 70 } : { left: 20, right: 20, top: 80, bottom: 260 };
  if (v.bounds) city.fit(v.bounds, pad, 1600, { maxZoom: 13 });
  else city.move({ ...v, padding: v === VIEWS.hero ? { left: 0, right: 0, top: 0, bottom: 0 } : pad }, 1800);
}

function sitesPaint([mode, arg]) {
  const m = city.map;
  if (!m.getLayer('zh-sites')) return;
  const t = state.t, key = mode === 'out' ? 'qo' : 'q';
  const op = {
    faint: 0.16, all: 0.85, stream: 0.85, hub: 0.9,
    segs: ['case', ['in', ['get', 'seg'], ['literal', arg || []]], 0.95, 0.05],
    time: ['case', ['all', ['<=', ['get', 'w0'], t], ['>=', ['get', 'w1'], t]], 0.95, 0.07],
    out: ['case', ['>', ['get', 'qo'], 0], 0.95, 0.04],
    served: ['case', ['<=', ['get', 'arr'], t], 0.95, 0.16],
  }[mode];
  const R = ['+', 1.4, ['*', 1.45, ['sqrt', ['get', key]]]];
  m.setPaintProperty('zh-sites', 'circle-radius', ['interpolate', ['linear'], ['zoom'], 9, ['*', 0.5, R], 11, ['*', 0.95, R], 13.5, ['*', 1.9, R]]);
  m.setPaintProperty('zh-sites', 'circle-opacity', op);
  m.setPaintProperty('zh-sites', 'circle-stroke-opacity', mode === 'faint' ? 0 : typeof op === 'number' ? 0.5 : ['case', ['>', op, 0.5], 0.7, 0]);
  m.setPaintProperty('zh-sites', 'circle-color', mode === 'faint' ? '#9fb0c0' : mode === 'stream' ? ['get', 'scolor'] : mode === 'hub' ? ['get', 'hcolor'] : mode === 'served' ? ['case', ['<=', ['get', 'arr'], t], ['get', 'color'], '#9fb0c0'] : ['get', 'color']);
}

/** The clock moved: update the panel, the lit sites and the vehicles. */
function time() {
  const S = STEPS[state.step], t = state.t;
  if (!S?.clock) return;
  $('#clock-t').textContent = clock(t);
  const delivered = S.clock === 'delivered';
  $('#clock-svg').setAttribute('viewBox', delivered ? '0 0 900 110' : '0 0 900 150');
  drawClock($('#clock-svg'), { segments: D.segments.filter(s => !state.hidden.has(s.id)), series: delivered ? D.delivered : D.open, t, rows: !delivered, range: delivered ? [4, 22] : [3, 23] });
  if (delivered) {
    const out = D.cst.routes.filter(r => r.t0 <= t && r.t1 >= t).length;
    const done = D.sites.reduce((a, s) => a + (s.arrive_h != null && s.arrive_h <= t ? s.eup_in : 0), 0);
    $('#clock-s').innerHTML = `<b>${fmt(out, 0)}</b> vehicles out · <b>${fmt(done, 0)}</b> of ${fmt(D.demand.eup_in, 0)} pallets delivered`;
  } else {
    const shown = D.sites.filter(s => !state.hidden.has(s.seg)), open = shown.filter(s => s.window[0] <= t && s.window[1] >= t);
    $('#clock-s').innerHTML = `<b>${fmt(open.length, 0)}</b> of ${fmt(shown.length, 0)} sites can receive · <b>${fmt(open.reduce((a, s) => a + s.eup_in + s.eup_out, 0), 0)}</b> pallets due`;
  }
  if (!MAP) return;
  sitesPaint(S.sites);
  if (S.cst) {
    const m = city.map;
    m.setFilter('zh-cst', ['<=', ['get', 't0'], t]);
    m.getSource('zh-heads')?.setData(fc(D.cst.routes.filter(r => r.t0 <= t && r.t1 >= t).map(r => point(...along(r, (t - r.t0) / (r.t1 - r.t0)), { color: VEHICLE_COLOR(r.v) }))));
  }
}

/* ───────────────────────── map ───────────────────────── */

/** Swap each tour's stop-to-stop line for the streets it drives, when the street file matches this plan. */
function onStreets(routes, streets) {
  if (!streets || streets.routes.length !== routes.length) return;
  routes.forEach((r, i) => {
    const s = streets.routes[i];
    if (s.g && s.n === r.path.length) { r.path = polyline(s.g); r.street_km = s.km; }
  });
  D.streets = streets.meta;
}
/** Encoded polyline (precision 5) to [[lon, lat], ...]. */
function polyline(s) {
  const out = [];
  for (let i = 0, lat = 0, lon = 0; i < s.length;) {
    for (let axis = 0; axis < 2; axis++) {
      let shift = 0, acc = 0, b;
      do { b = s.charCodeAt(i++) - 63; acc |= (b & 31) << shift; shift += 5; } while (b >= 32);
      const d = acc & 1 ? ~(acc >> 1) : acc >> 1;
      if (axis) lon += d; else lat += d;
    }
    out.push([lon / 1e5, lat / 1e5]);
  }
  return out;
}
function cumulative(path) {
  const cum = [0];
  for (let i = 1; i < path.length; i++) cum.push(cum[i - 1] + Math.hypot((path[i][0] - path[i - 1][0]) * 0.68, path[i][1] - path[i - 1][1]));
  return cum;
}
function along(r, f) {
  const d = f * r.cum.at(-1);
  let i = 1;
  while (i < r.cum.length - 1 && r.cum[i] < d) i++;
  const span = r.cum[i] - r.cum[i - 1] || 1, k = (d - r.cum[i - 1]) / span, a = r.path[i - 1], b = r.path[i];
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
}

/** Today's trucks on real roads: each tour takes the motorway approach of its origin nearest to its first and last stop. */
function truckRoads(corridor) {
  const origins = D.streams.map(t => ({ id: t.origin.id, stream: t.id, p: D.road.routes.find(r => r.depot === t.origin.id)?.path[0] || [t.origin.lon, t.origin.lat] }));
  const home = new Map(origins.map(o => [o.id, o]));
  if (!corridor) return { legs: D.road.routes.map(r => line(r.path, {})), corr: [], jam: [], gates: [] };
  const gates = corridor.gates.map(g => ({ ...g, n: 0 }));
  const dist = (g, p) => Math.hypot((g.lon - p[0]) * 0.68, g.lat - p[1]);
  const legs = [];
  for (const r of D.road.routes) {
    const o = home.get(r.depot), mine = gates.filter(g => (g.stream || 'west') === o.stream);
    const near = p => mine.reduce((a, g) => (dist(g, p) < dist(a, p) ? g : a)), depot = p => Math.abs(p[0] - o.p[0]) < 1e-4 && Math.abs(p[1] - o.p[1]) < 1e-4;
    let trip = [];
    for (const p of [...r.path, o.p]) {
      if (!depot(p)) { trip.push(p); continue; }
      if (trip.length) {
        const a = near(trip[0]), b = near(trip.at(-1));
        a.n++; b.n++;
        legs.push(line([[a.lon, a.lat], ...trip, [b.lon, b.lat]], {}));
      }
      trip = [];
    }
  }
  const URBAN_LON = 8.39;                              // from the Limmattal on, the west approach runs through built-up area
  const urban = g => ((g.stream || 'west') === 'west' ? g.path.filter(p => p[0] >= URBAN_LON) : g.path.slice(Math.floor(g.path.length * 0.55)));
  return { legs, gates, corr: gates.map(g => line(g.path, { n: g.n })), jam: gates.map(g => line(urban(g), { n: g.n })) };
}

/** The tunnel as drawn: from the origin along the Limmattal, then through the hubs in line order. */
function tunnelPath(hubs) {
  const C = D.consolidation;
  return [[C.lon, C.lat], ...TUNNEL_VIA.filter(p => p[0] > C.lon + 0.01 && p[0] < hubs[0].lon - 0.01), ...hubs.map(h => [h.lon, h.lat])];
}

/* ───────────────────────── the line search ───────────────────────── */

let SEARCH = null;
function searchInit() {
  const E = D.economics, q = D.demand.paying, base = D.road.per_eup, C = D.hubs.candidates;
  const of = (h, km, excl) => ({ h, km, chain: excl * q, margin: (base - excl) * q, afford: (base - excl) * q * E.days / (km * E.annual_factor) });
  const all = D.hubs.screen.lines.map(([h, km, est]) => of(h, km, est));
  const n = all.length, m = 47, seq = [];
  for (let i = 0; i < m; i++) seq.push({ ...all[(i * 7919 + 13) % n], no: Math.round(1 + i * (n - 2) / m) });
  const ch = D.hubs.options.find(o => o.chosen);
  seq.push({ ...of(ch.hubs.map(id => C.findIndex(c => c.id === id)), ch.tunnel_km, ch.chain_excl_per_eup), no: n, routed: true });
  SEARCH = { seq, n, i: -1, max: Math.max(...seq.map(x => x.afford), 1) };
}
function searchDraw(p) {
  const { seq, n, max } = SEARCH, i = Math.min(seq.length - 1, Math.floor(p * seq.length * 1.04));
  if (i === SEARCH.i) return;
  SEARCH.i = i;
  const C = D.hubs.candidates, x = seq[i], hubs = x.h.map(k => C[k]), name = l => l.h.map(k => C[k].name).join(' – ');
  const best = seq.slice(0, i + 1).reduce((a, b) => (b.afford > a.afford ? b : a));
  const bars = seq.map((l, k) => { const hgt = Math.max(1.5, Math.max(0, l.afford) / max * 40); return `<rect x="${k * 6.6}" y="${44 - hgt}" width="4.6" height="${hgt}" rx="1" fill="${k > i ? 'rgba(159,176,192,.14)' : l === best ? '#35d399' : k === i ? '#ffffff' : 'rgba(159,176,192,.55)'}"/>`; }).join('');
  $('#search').innerHTML = `<div class="search__no mono">Line ${fmt(x.no, 0)} of ${fmt(n, 0)}${x.routed ? ' · routed in full' : ''}</div>
    <div class="search__name">${name(x)}</div>
    <dl><dt>Truck, same demand</dt><dd>CHF ${fmt(D.road.cost_day, 0)}</dd>
    <dt>Our city chain</dt><dd>− CHF ${fmt(x.chain, 0)}</dd>
    <dt>Margin a day</dt><dd class="${x.margin >= 0 ? '' : 'bad'}">${signed(x.margin, 0).replace('+', '')}</dd>
    <dt>Tunnel</dt><dd>${fmt(x.km, 1)} km</dd></dl>
    <div class="search__k"><span>can pay per km</span><b>CHF ${fmt(x.afford / 1e6, 1)} m</b></div>
    <svg viewBox="0 0 316 46" aria-hidden="true">${bars}</svg>
    <div class="search__best mono">Best so far · ${name(best)} · CHF ${fmt(best.afford / 1e6, 1)} m</div>`;
  if (!MAP) return;
  city.map.getSource('zh-try')?.setData(fc([line(tunnelPath(hubs), {})]));
  city.map.getSource('zh-try-hubs')?.setData(fc(hubs.map(h => point(h.lon, h.lat, {}))));
}

/** Pallets riding the chosen line, both ways. */
let pulseRaf = 0;
function pulse(on) {
  cancelAnimationFrame(pulseRaf); pulseRaf = 0;
  if (!on || !MAP) return;
  const r = { path: tunnelPath(D.hubs.chosen.map(id => D.hubById.get(id))).filter(p => p[0] > 8.36) };
  r.cum = cumulative(r.path);
  const N = 16, draw = now => {
    const ph = reduced() ? 0.3 : (now / 9000) % 1, pts = [];
    for (let k = 0; k < N; k++) {
      pts.push(point(...along(r, (ph + k / N) % 1), { color: '#ffffff' }));
      pts.push(point(...along(r, 1 - ((ph + (k + 0.5) / N) % 1)), { color: '#35d399' }));
    }
    city.map.getSource('zh-pulse')?.setData(fc(pts));
    if (!reduced()) pulseRaf = requestAnimationFrame(draw);
  };
  pulseRaf = requestAnimationFrame(draw);
}

async function mapInit(agglo, corridor) {
  city = await createCityMap($('#map'), { view: VIEWS.hero, controls: false, attributionEl: $('#map-attr'), extraAttribution: ['Sites © OpenStreetMap contributors', 'Boundaries: Kanton Zürich'] });
  const m = city.map;
  for (const h of ['scrollZoom', 'boxZoom', 'dragRotate', 'dragPan', 'keyboard', 'doubleClickZoom', 'touchZoomRotate', 'touchPitch']) m[h]?.disable();
  m.cooperativeGestures?.disable?.();
  $('#map').style.pointerEvents = 'none';
  $('#map-note').remove();

  const chosen = new Set(D.hubs.chosen), C = D.consolidation, roads = truckRoads(corridor);
  const maxN = Math.max(1, ...roads.gates.map(g => g.n)), W = ['interpolate', ['linear'], ['get', 'n'], 0, 2, maxN, 11];
  const chosenHubs = D.hubs.chosen.map(id => D.hubById.get(id));
  const data = {
    'zh-munis': fc(agglo.municipalities.flatMap(mu => mu.rings.map(r => ({ type: 'Feature', properties: { name: mu.name }, geometry: { type: 'Polygon', coordinates: [r] } })))),
    'zh-sites': fc([...D.sites, ...D.optional.sites].map(s => point(s.lon, s.lat, { seg: s.seg, q: s.eup_in + s.eup_out, qo: s.eup_out, w0: s.window[0], w1: s.window[1], arr: s.arrive_h ?? 99, color: segColor(s.seg),
      scolor: D.streamById.get(s.stream)?.color || '#9fb0c0', hcolor: D.hubColor.get(s.hub) || '#9fb0c0' }))),
    'zh-road': fc(roads.legs), 'zh-corr': fc(roads.corr), 'zh-jam': fc(roads.jam),
    'zh-cst': fc(D.cst.routes.map(r => line(r.path, { t0: r.t0, color: VEHICLE_COLOR(r.v) }))),
    'zh-heads': fc([]),
    'zh-tunnel': fc([line(tunnelPath(chosenHubs), {})]),
    'zh-try': fc([]), 'zh-try-hubs': fc([]), 'zh-pulse': fc([]),
    'zh-streams': fc(D.streams.map(t => { const g = corridor?.gates.find(x => x.id === (t.id === 'west' ? 'west' : `in_${t.id}`)); return line(g ? g.path : [[t.origin.lon, t.origin.lat], [8.54, 47.378]], { color: t.color, q: t.eup_in + t.eup_out }); })),
    'zh-feeders': fc(D.streams.filter(t => t.entry).map(t => { const h = D.hubById.get(t.entry); return line([[t.origin.lon, t.origin.lat], [h.lon, h.lat]], { color: t.color }); })),
    'zh-hubs': fc(D.hubs.candidates.map(h => point(h.lon, h.lat, { name: h.name.replace('Zürich ', ''), chosen: chosen.has(h.id) ? 1 : 0 }))),
    'zh-origin': fc(D.streams.map(t => point(t.origin.lon, t.origin.lat, { name: t.id === 'west' ? `${C.name} · consolidation hub` : `${t.origin.name} · from the ${t.label.toLowerCase()}` }))),
  };
  city.layers(() => {
    const font = city.basemaps.font(), accent = css('--accent') || '#35d399';
    for (const [id, d] of Object.entries(data)) if (!m.getSource(id)) m.addSource(id, { type: 'geojson', data: d });
    const add = l => { if (!m.getLayer(l.id)) m.addLayer(l); };
    add({ id: 'zh-munis', type: 'fill', source: 'zh-munis', paint: { 'fill-color': '#9fb0c0', 'fill-opacity': 0.05 } });
    add({ id: 'zh-munis-line', type: 'line', source: 'zh-munis', paint: { 'line-color': '#9fb0c0', 'line-opacity': 0.35, 'line-width': 0.8 } });
    add({ id: 'zh-road', type: 'line', source: 'zh-road', paint: { 'line-color': css('--road') || '#ff8a4c', 'line-opacity': 0.16, 'line-width': 0.9 } });
    add({ id: 'zh-corr', type: 'line', source: 'zh-corr', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': css('--road') || '#ff8a4c', 'line-width': W, 'line-opacity': 0.9 } });
    add({ id: 'zh-jam-glow', type: 'line', source: 'zh-jam', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#ff2d3f', 'line-width': ['+', W, 10], 'line-opacity': 0.25, 'line-blur': 8 } });
    add({ id: 'zh-jam', type: 'line', source: 'zh-jam', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#ff2d3f', 'line-width': W } });
    add({ id: 'zh-tunnel-glow', type: 'line', source: 'zh-tunnel', paint: { 'line-color': accent, 'line-opacity': 0.22, 'line-width': 9, 'line-blur': 6 } });
    add({ id: 'zh-tunnel', type: 'line', source: 'zh-tunnel', paint: { 'line-color': accent, 'line-width': 2.6, 'line-dasharray': [2, 1.4] } });
    add({ id: 'zh-streams', type: 'line', source: 'zh-streams', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-opacity': 0.85, 'line-width': ['interpolate', ['linear'], ['get', 'q'], 0, 2, 9000, 16] } });
    add({ id: 'zh-feeders', type: 'line', source: 'zh-feeders', paint: { 'line-color': ['get', 'color'], 'line-width': 2.4, 'line-dasharray': [1, 1.6], 'line-opacity': 0.9 } });
    add({ id: 'zh-try-glow', type: 'line', source: 'zh-try', paint: { 'line-color': '#ffffff', 'line-opacity': 0.2, 'line-width': 10, 'line-blur': 6 } });
    add({ id: 'zh-try', type: 'line', source: 'zh-try', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#ffffff', 'line-width': 3 } });
    add({ id: 'zh-cst', type: 'line', source: 'zh-cst', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-opacity': 0.45, 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 1, 13, 2.2] } });
    add({ id: 'zh-sites', type: 'circle', source: 'zh-sites', layout: { 'circle-sort-key': ['-', ['get', 'q']] },
      filter: ['!', ['in', ['get', 'seg'], ['literal', [...state.hidden]]]],
      paint: { 'circle-color': ['get', 'color'], 'circle-radius': 3, 'circle-opacity': 0.2, 'circle-stroke-color': '#05080c', 'circle-stroke-width': 0.8 } });
    add({ id: 'zh-heads', type: 'circle', source: 'zh-heads', paint: { 'circle-color': ['get', 'color'], 'circle-radius': 3.6, 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 1.2 } });
    add({ id: 'zh-hubs', type: 'circle', source: 'zh-hubs', paint: { 'circle-color': ['case', ['==', ['get', 'chosen'], 1], accent, '#05080c'], 'circle-radius': ['case', ['==', ['get', 'chosen'], 1], 9, 6],
      'circle-stroke-color': ['case', ['==', ['get', 'chosen'], 1], '#ffffff', accent], 'circle-stroke-width': 2.2 } });
    add({ id: 'zh-try-hubs', type: 'circle', source: 'zh-try-hubs', paint: { 'circle-color': '#ffffff', 'circle-radius': 8, 'circle-stroke-color': '#05080c', 'circle-stroke-width': 2 } });
    add({ id: 'zh-pulse', type: 'circle', source: 'zh-pulse', paint: { 'circle-color': ['get', 'color'], 'circle-radius': 3.4, 'circle-stroke-color': '#05080c', 'circle-stroke-width': 1 } });
    add({ id: 'zh-origin', type: 'circle', source: 'zh-origin', paint: { 'circle-color': '#ffffff', 'circle-radius': 7, 'circle-stroke-color': accent, 'circle-stroke-width': 3 } });
    if (font) {
      const label = (id, source) => add({ id, type: 'symbol', source, layout: { 'text-field': ['get', 'name'], 'text-font': font, 'text-size': 12.5, 'text-offset': [0, 1.3], 'text-anchor': 'top', 'text-allow-overlap': true },
        paint: { 'text-color': '#ffffff', 'text-halo-color': '#05080c', 'text-halo-width': 1.6 } });
      label('zh-hubs-label', 'zh-hubs'); label('zh-origin-label', 'zh-origin');
    }
    if (MAP) apply(state.step);
  });
  // jam signs where the approaches enter the city
  D.jams = roads.gates.map(g => {
    const el = document.createElement('div');
    el.className = 'jam';
    el.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2 1.5 21h21L12 2Z" fill="#ff2d3f" stroke="#fff" stroke-width="1.5" stroke-linejoin="round"/><path d="M12 9v6M12 17.6v.4" stroke="#fff" stroke-width="2" stroke-linecap="round"/></svg><span><b>${fmt(g.n, 0)}</b> truck passes a day<br>morning jam: 20 km/h</span>`;
    new maplibregl.Marker({ element: el, anchor: 'bottom' }).setLngLat([g.lon, g.lat]).addTo(m);
    return el;
  });
  MAP = true;
  const attr = $('#foot-attr');
  if (attr) attr.innerHTML = $('#map-attr').innerHTML;
  if (reduced()) state.t = 8;
  apply(state.step);
}

boot().catch(err => { console.error(err); const n = $('#map-note'); if (n) n.textContent = `Could not load the model data: ${err.message}`; });
