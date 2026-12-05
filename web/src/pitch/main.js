/**
 * The pitch page: one sticky map of the Zurich agglomeration, driven by scroll steps, then three panels
 * with the money. All numbers come from web/data/pitch.json (built by `uv run python -m cst.pitch`).
 */
import { createCityMap, fc, point, line, reduced } from '../lib/citymap.js';
import { fmt, clock } from '../lib/format.js';
import { drawClock, drawTrajectory, drawCumulative, segColor } from './charts.js';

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

// where each approach's freight starts from, for the wide view (schematic: direction, not route)
const FAR = {
  west: [{ name: 'Basel · Rhine ports · Germany · France', p: [7.6, 47.56] }, { name: 'Bern · Romandie · Mittelland', p: [7.45, 46.96] }],
  north: [{ name: 'Schaffhausen · southern Germany', p: [8.64, 47.74] }],
  northeast: [{ name: 'St. Gallen · Lake Constance · Austria', p: [9.37, 47.44] }],
  south: [{ name: 'Gotthard · Italy · Central Switzerland', p: [8.6, 46.72] }],
};
const HUB_COLORS = ['#35d399', '#5ad1ff', '#ffd166', '#b394ff'];
// what a dot on the map is: site kind -> [singular, plural]
const KIND = {
  supermarket: ['supermarket', 'supermarkets'], gastro_zone: ['restaurant, café and bakery zone', 'restaurant, café and bakery zones'],
  hospital: ['hospital', 'hospitals'], campus: ['university canteen', 'university canteens'], cash_carry: ['cash-and-carry store', 'cash-and-carry stores'],
  electronics: ['electronics store', 'electronics stores'], department_store: ['department store', 'department stores'], mall: ['mall', 'malls'],
  diy: ['DIY store', 'DIY stores'], furniture: ['furniture store', 'furniture stores'], pharmacy: ['pharmacy', 'pharmacies'],
  b2b_cluster: ['business cluster (assumed)', 'business clusters (assumed)'],
};
// who runs today's truck for a site
const CARRIER = { MIG: 'Migros', COOP: 'Coop', ALDI: 'Aldi', LIDL: 'Lidl', DEN: 'Denner', IND: 'independent grocer', pharma: 'pharma wholesaler',
  nonfood: 'non-food carrier', gastro: 'gastro wholesaler', b2b: 'B2B carrier', outbound: 'outbound freight' };
const kindName = (k, n = 1) => (KIND[k] || [k, k])[n === 1 ? 0 : 1];
let D, city, MAP, state = { step: 'hero', t: 6, hidden: new Set(['build']) };


async function boot() {
  const [pitch, agglo, corridor, streets, bundleStreets] = await Promise.all([fetch('data/pitch.json').then(ok), fetch('data/geo/agglo.json').then(ok),
    fetch('data/geo/truck_corridor.json').then(ok).catch(() => null), fetch('data/geo/cst_streets.json').then(ok).catch(() => null),
    fetch('data/geo/bundle_streets.json').then(ok).catch(() => null)]);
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
  bundleInit(bundleStreets);

  fill();
  texts();
  panels();
  ticks();
  steps();
  keys();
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
    <div class="segrow__m">${kindsOf(s.id).map(t => `<span class="chip">${t}</span>`).join('')}</div>
    <div class="segrow__t">${s.top.map(t => `${t.name.replace(/ · .*/, '')} ${fmt(t.eup, 0)}`).join(' · ')}</div></div>`;
}

// what rides back from a segment's stops: examples, our assumption like the return shares themselves
const TAKE_BACK = {
  food: ['Empty crates and roll containers', 'Cardboard and film for recycling', 'Deposit bottles'],
  gastro: ['Reusable crates and roll containers', 'Empty kegs and deposit bottles', 'Cardboard'],
  nonfood: ['Customer returns', 'Cardboard and packaging', 'Empty pallets'],
  b2b: ['Finished goods on their way out of the city', 'Bagged flour, baled cardboard, beer', 'Empty pallets and load carriers'],
};

/** A 24-hour dial with the delivery windows as arcs, and the length of one stop as a slice of an hour in the middle. */
function segClock(s) {
  const C = 80, R = 62, color = segColor(s.id), pt = (h, r) => { const a = (h / 24) * 2 * Math.PI - Math.PI / 2; return [C + r * Math.cos(a), C + r * Math.sin(a)]; };
  const arc = (h0, h1, r) => { const [x0, y0] = pt(h0, r), [x1, y1] = pt(h1, r); return `M${x0.toFixed(1)} ${y0.toFixed(1)} A${r} ${r} 0 ${h1 - h0 > 12 ? 1 : 0} 1 ${x1.toFixed(1)} ${y1.toFixed(1)}`; };
  const ticks = Array.from({ length: 24 }, (_, h) => { const [x0, y0] = pt(h, R + 9), [x1, y1] = pt(h, R + (h % 6 ? 12 : 15)); return `<line x1="${x0.toFixed(1)}" y1="${y0.toFixed(1)}" x2="${x1.toFixed(1)}" y2="${y1.toFixed(1)}" stroke="rgba(159,176,192,${h % 6 ? 0.35 : 0.8})" stroke-width="1"/>`; }).join('');
  const labels = [[0, '00'], [6, '06'], [12, '12'], [18, '18']].map(([h, t]) => { const [x, y] = pt(h, R + 25); return `<text x="${x.toFixed(1)}" y="${(y + 3.5).toFixed(1)}" text-anchor="middle" class="segclock__h">${t}</text>`; }).join('');
  const wins = s.windows.map(([a, b]) => `<path d="${arc(a, b, R)}" fill="none" stroke="${color}" stroke-width="13" stroke-linecap="butt" opacity="${s.windows.length > 1 ? 0.6 : 1}"/>`).join('');
  // the stop: a slice of one hour
  const m = Math.min(59.9, s.service_min), r = 30, e = (m / 60) * 2 * Math.PI - Math.PI / 2, ex = C + r * Math.cos(e), ey = C + r * Math.sin(e);
  const slice = `<circle cx="${C}" cy="${C}" r="${r}" fill="rgba(159,176,192,.1)"/><path d="M${C} ${C} L${C} ${C - r} A${r} ${r} 0 ${m > 30 ? 1 : 0} 1 ${ex.toFixed(1)} ${ey.toFixed(1)} Z" fill="#e8edf2" opacity=".9"/>`;
  return `<svg viewBox="-28 -28 216 216" class="segclock" role="img" aria-label="Delivery ${s.windows.map(hours).join(', ')}; ${s.service_min} minutes a stop">
    <circle cx="${C}" cy="${C}" r="${R}" fill="none" stroke="rgba(159,176,192,.16)" stroke-width="13"/>${wins}${ticks}${labels}${slice}</svg>`;
}

function segCard(s) {
  const out = s.eup_back + s.eup_out;
  return `<div class="segcard__top">${segClock(s)}
      <div class="segcard__n">
        <div><b>${fmt(s.eup_in, 0)}</b><span class="mono">pallets a day in</span></div>
        <div><b>${fmt(s.sites, 0)}</b><span class="mono">sites</span></div>
      </div></div>
    <div class="segcard__key">
      <span><i style="background:${segColor(s.id)}"></i>Delivery window <b>${s.windows.map(hours).join(' · ')}</b></span>
      <span><i style="background:#e8edf2"></i>One stop takes <b>${s.service_min} min</b></span>
    </div>
    <div class="segrow__m">${kindsOf(s.id).map(t => `<span class="chip">${t}</span>`).join('')}</div>
    ${out >= 1 ? `<div class="segcard__back"><div class="mono">What we take back · ${fmt(out, 0)} pallets a day</div><ul>${TAKE_BACK[s.id].map(t => `<li>${t}</li>`).join('')}</ul></div>` : ''}`;
}

/** What the dots of a segment are: counts by site kind, then the hand-placed sites by name. */
function kindsOf(seg) {
  const n = new Map(), named = [];
  for (const s of D.sites) {
    if (s.seg !== seg || s.id.endsWith(':out')) continue;          // a sender's outbound lot is the same dot
    if (s.kind === 'named') named.push(s.name);
    else n.set(s.kind, (n.get(s.kind) || 0) + 1);
  }
  return [...[...n].sort((a, b) => b[1] - a[1]).map(([k, c]) => `${fmt(c, 0)} ${kindName(k, c)}`), ...named];
}

function texts() {
  const seg = Object.fromEntries(D.segments.map(s => [s.id, s]));
  for (const el of $$('[data-segs]')) el.innerHTML = el.dataset.segs.split(',').map(id => segRow(seg[id])).join('');
  for (const el of $$('[data-seg-card]')) el.innerHTML = segCard(seg[el.dataset.segCard]);
  $('#road-segments').innerHTML = [...D.segments].sort((a, b) => b.eup_in - a.eup_in).slice(0, 4).map(s =>
    `<div class="segrow"><div class="segrow__h"><i style="background:${segColor(s.id)}"></i>${s.label}<b>CHF ${fmt(s.road_per_eup, 0)}</b></div></div>`).join('');

  const totals = Array.from({ length: 24 }, (_, h) => D.segments.reduce((a, s) => a + s.open_by_hour[h], 0));
  const peak = totals.indexOf(Math.max(...totals));
  $('#peak-hour').textContent = `${clock(peak)}–${clock(peak + 1)}`;

  const chosen = D.hubs.options.find(o => o.chosen);
  $('#hub-title').textContent = `${chosen.label}.`;
  hubTexts();
  const total = D.streams.reduce((a, t) => a + t.eup_in + t.eup_out, 0);
  $('#streams-far').innerHTML = D.streams.map(t => `<div class="segrow"><div class="segrow__h"><i style="background:${t.color}"></i>${t.label}<b>${fmt((t.eup_in + t.eup_out) / total * 100, 0)}%</b></div>
    <div class="segrow__m"><span class="chip">${fmt(t.eup_in, 0)} in</span><span class="chip">${fmt(t.eup_out, 0)} out</span></div>
    <div class="segrow__t">${t.sources}</div></div>`).join('');
  $('#streams').innerHTML = D.streams.map(t => `<div class="segrow"><div class="segrow__h"><i style="background:${t.color}"></i>${t.origin.name} · ${t.via}<b>${fmt(t.eup_in + t.eup_out, 0)}</b></div>
    <div class="segrow__m"><span class="chip">${t.entry ? `by truck to hub ${D.hubById.get(t.entry).name}` : 'through the tunnel'}</span></div></div>`).join('');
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
    <div class="segrow__t">${kindsOf(s.id).join(' · ')}</div>
    <div class="segrow__t">Canton ${fmt(C[s.id].low, 0)} to ${fmt(C[s.id].high, 0)} a day · ${fmt(C[s.id].share * 100, 0)}% of it in this area</div></div>`).join('');
  bundleTexts();
  $('#foot').innerHTML = [...D.meta.notes, `Routing: ${D.meta.solver}. Vehicle, handling and rent rates: CST case data pack. Tunnel investment: ${D.tunnel.note}`,
    'Map: <span id="foot-attr"></span>'].map(t => `<div>${t}</div>`).join('');
}

/** The chosen line and its rivals; depends on how the tunnel is financed. */
function hubTexts() {
  const chosen = D.hubs.options.find(o => o.chosen), T = D.tunnel;
  $('#hub-line').innerHTML = `It earns <b>CHF ${fmt(chosen.margin_day, 0)}</b> a day against the truck over ${fmt(chosen.tunnel_km, 0)} km of tunnel, so it can pay <b>CHF ${fmt(chosen.afford_per_km / 1e6, 1)} m per km</b>. Against the best line from every other start, from two ends, and with no approach tunnel:`;
  const two = D.hubs.options.filter(o => o.best_of_anchor && o.anchor.length === 2).sort((x, y) => y.afford_per_km - x.afford_per_km)[0];
  hubRows($('#hub-bars'), null, 7, o => o.chosen || o === two || (o.best_of_anchor && o.anchor.length < 2));
  $('#hub-basis').textContent = `${fmt(D.economics.days, 0)} operating days a year. Tunnel financed over ${T.life_years} years at ${fmt(T.interest * 100, 2)}%, plus ${fmt(T.opex_share * 100, 1)}% a year for upkeep.`;
}
/** Financing changed: what every line can pay per km changes with it. */
function refinance() {
  const E = D.economics, T = D.tunnel;
  E.annual_factor = annuity(T.interest, T.life_years) + T.opex_share;
  for (const o of D.hubs.options) o.afford_per_km = o.margin_day * E.days / (o.tunnel_km * E.annual_factor);
  E.afford_per_km = D.hubs.options.find(o => o.chosen).afford_per_km;
  hubTexts();
  searchInit();
  if (state.step === 'hubs') apply('hubs');
}

/* ───────────────────────── bundling: the tour with the most shippers ───────────────────────── */

/** Pick the tour that bundles the most shippers (then customer groups, then stops) and what today's trucks spend on the same stops. */
function bundleInit(streets) {
  const better = (a, b) => { for (let k = 0; k < a.length; k++) if (a[k] !== b[k]) return a[k] > b[k]; return false; };
  let best = null;
  for (const r of D.cst.routes) {
    const seen = new Map();
    for (const [id, t] of r.stops) if (!seen.has(id) && D.byId.has(id)) seen.set(id, t);
    const ss = [...seen.keys()].map(id => D.byId.get(id));
    const score = [new Set(ss.map(s => s.carrier)).size, new Set(ss.map(s => s.seg)).size, ss.length];
    if (!best || better(score, best.score)) best = { r, score, stops: ss.map(s => ({ s, t: seen.get(s.id) })) };
  }
  if (!best) return;
  const ids = new Set(best.stops.map(x => x.s.id)), q = s => s.eup_in + s.eup_out;
  // today's tours that call at any of these stops; each counts with the share of its km that goes to them, by pallets
  const road = D.road.routes.filter(r => r.stops.some(([id]) => ids.has(id)));
  // today's tours on real streets (scripts/geo/build_bundle_streets.py), when the file matches this plan; kept apart from r.path
  if (streets && streets.tour === D.cst.routes.indexOf(best.r))
    for (const e of streets.routes) { const rr = D.road.routes[e.i]; if (rr && e.g && e.n === rr.path.length) rr.street = polyline(e.g); }
  // the same tours counted inside the city only: each starts and ends at this tour's hub instead of its far origin
  const hubAt = D.hubById.get(best.r.depot), H = hubAt ? [hubAt.lon, hubAt.lat] : best.r.path[0];
  const leg = (a, b) => Math.hypot((a[0] - b[0]) * 75500, (a[1] - b[1]) * 111200) * 1.3 / 1000;   // straight line × 1.3, as the model
  let km = 0, hours = 0, cityKm = 0, cityHours = 0;
  for (const r of road) {
    const w = r.stops.map(([id]) => (D.byId.has(id) ? q(D.byId.get(id)) : 0)), tot = w.reduce((a, b) => a + b, 0) || 1;
    const share = r.stops.reduce((a, [id], k) => a + (ids.has(id) ? w[k] : 0), 0) / tot;
    km += r.km * share;
    hours += (r.t1 - r.t0) * share;
    const p = r.path.map(x => (leg(x, r.path[0]) < 0.04 ? H : x));
    let k = 0;
    for (let i = 1; i < p.length; i++) k += leg(p[i - 1], p[i]);
    const svc = r.stops.reduce((a, [id]) => a + (D.byId.get(id)?.service_min || 15) / 60, 0);
    cityKm += k * share;
    cityHours += (k / (r.v.startsWith('van') ? 22 : 20) + svc) * share;   // routing.py city speeds: truck 20, van 22 km/h
  }
  const origin = new Map([[D.consolidation.id, D.consolidation.name], ...D.streams.map(t => [t.origin.id, t.origin.name])]);
  const pad = ps => {
    const xs = ps.map(p => p[0]), ys = ps.map(p => p[1]), dx = (Math.max(...xs) - Math.min(...xs)) * 0.12 + 0.004, dy = (Math.max(...ys) - Math.min(...ys)) * 0.12 + 0.003;
    return [[Math.min(...xs) - dx, Math.min(...ys) - dy], [Math.max(...xs) + dx, Math.max(...ys) + dy]];
  };
  const box = ps => { const xs = ps.map(p => p[0]), ys = ps.map(p => p[1]); return [[Math.min(...xs) - 0.0008, Math.min(...ys) - 0.0006], [Math.max(...xs) + 0.0008, Math.max(...ys) + 0.0006]]; };
  VIEWS.bundle = { bounds: box(best.r.path), maxZoom: 17, tight: true };   // the whole street path, as close as the screen allows
  const anim = tourAnimation(best.r, best.stops);
  const [[x0, y0], [x1, y1]] = pad(best.r.path), wx = (x1 - x0) * 0.45, wy = (y1 - y0) * 0.45;
  VIEWS.bundleToday = { bounds: [[x0 - wx, y0 - wy], [x1 + wx, y1 + wy]], maxZoom: 15 };
  D.bundle = { ...best, ...anim, ids: [...ids], carriers: best.score[0], km: best.r.km,          // same basis as today's trucks (straight line × 1.3)
   
    road: { routes: road, trucks: road.length, km, hours, cityKm, cityHours, origins: [...new Set(road.map(r => origin.get(r.depot) || r.depot))] } };
}

const RUN_COLORS = ['#35d399', '#5ad1ff', '#ffd166', '#ff8fab', '#b394ff'];
const metres = (a, b) => Math.hypot((a[0] - b[0]) * 75500, (a[1] - b[1]) * 111200);

/** Split a tour into its runs (hub, stops, back to the hub) and key its stops to distances along the path, for the animation.
 *  The stop-to-stop path (r.raw) marks every hub return exactly; each of its points is located on the drawn street path. */
function tourAnimation(r, stops) {
  const path = r.path, raw = r.raw || r.path, hub = raw[0];
  const near = (from, p) => {                       // first close approach to p at or after index from
    let k = from, best = Infinity;
    for (let i = from; i < path.length; i++) {
      const d = metres(path[i], p);
      if (d < best) { best = d; k = i; } else if (best < 150 && d > best + 200) break;
    }
    return k;
  };
  const at = [];
  let j = 0;
  for (const p of raw) { j = near(j, p); at.push(j); }
  const home = raw.map((p, i) => i > 0 && metres(p, hub) < 30);
  const ends = at.filter((_, i) => home[i]);
  const runs = [];
  let s0 = 0;
  for (const e of ends) { if (e > s0) runs.push(path.slice(s0, e + 1)); s0 = e; }
  const split = runs.length > 1;
  const stopAt = at.filter((_, i) => i > 0 && !home[i]);
  const visits = [];
  r.stops.forEach(([id, t], n) => {
    const s = D.byId.get(id);
    if (!s) return;
    const k = stopAt.length === r.stops.length ? stopAt[n] : near(visits.at(-1)?.k ?? 0, [s.lon, s.lat]);
    visits.push({ s, t, k, d: r.cum[k], run: split ? ends.filter(e => e < k).length : 0, svc: (s.service_min || 15) / 60 });
  });
  // wait at a stop for its service time, but never past half the gap to the next arrival (the model's times include the drive and reloads)
  visits.forEach((v, i) => { v.hold = Math.max(0, Math.min(v.svc, ((visits[i + 1]?.t ?? r.t1) - v.t) * 0.5)); });
  const keys = [{ t: r.t0, d: 0 }];
  for (const v of visits) keys.push({ t: v.t, d: v.d }, { t: v.t + v.hold, d: v.d });
  keys.push({ t: Math.max(r.t1, keys.at(-1).t), d: r.cum.at(-1) });
  for (let i = 1; i < keys.length; i++) keys[i].t = Math.max(keys[i].t, keys[i - 1].t);
  // animation progress mixes clock time and distance: a 1-minute drive between close stops still shows as driving
  const T = keys.at(-1).t - keys[0].t || 1, L = keys.at(-1).d || 1;
  for (const k of keys) k.u = 0.4 * (k.t - keys[0].t) / T + 0.6 * k.d / L;
  const runOf = new Map();
  for (const v of visits) if (!runOf.has(v.s.id)) runOf.set(v.s.id, v.run);
  for (const x of stops) x.run = runOf.get(x.s.id) ?? 0;
  return { runs: split ? runs : [path], visits, keys };
}

/** Clock time and distance along the tour at animation progress u (0 to 1). */
function tourAt(keys, u) {
  if (u <= 0) return keys[0];
  for (let i = 1; i < keys.length; i++) {
    const a = keys[i - 1], b = keys[i];
    if (u <= b.u) { const f = b.u === a.u ? 1 : (u - a.u) / (b.u - a.u); return { t: a.t + (b.t - a.t) * f, d: a.d + (b.d - a.d) * f }; }
  }
  return keys.at(-1);
}
function atDistance(r, d) {
  let i = 1;
  while (i < r.cum.length - 1 && r.cum[i] < d) i++;
  const span = r.cum[i] - r.cum[i - 1] || 1, k = Math.max(0, Math.min(1, (d - r.cum[i - 1]) / span)), a = r.path[i - 1], b = r.path[i];
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
}

/** The truck drives the tour on a loop; stops fill in as it reaches them and the card's clock follows. */
let tourRaf = 0, truck = null, lastLon = null;
const TRUCK_SVG = '<svg viewBox="0 0 30 18" aria-hidden="true"><rect x="1" y="2.5" width="17" height="10.5" rx="1.5" fill="#fff" stroke="#05080c" stroke-width="1.4"/>'
  + '<path d="M18 5.5h5.6l4.4 4.4V13H18z" fill="#35d399" stroke="#05080c" stroke-width="1.4" stroke-linejoin="round"/><path d="M19.8 7h3.2l2.6 2.6h-5.8z" fill="#05080c" opacity=".55"/>'
  + '<circle cx="6.5" cy="14.3" r="2.4" fill="#05080c" stroke="#fff" stroke-width="1.1"/><circle cx="23" cy="14.3" r="2.4" fill="#05080c" stroke="#fff" stroke-width="1.1"/></svg>';
function bundleAnim(on) {
  cancelAnimationFrame(tourRaf); tourRaf = 0;
  const B = D.bundle;
  if (truck) truck.getElement().style.display = on ? '' : 'none';
  if (!B) return;
  const r = B.r, LOOP = 16000, HOLD = 2500, items = $$('#bundle-stops li[data-i]');
  const frame = now => {
    const ph = reduced() ? 1 : Math.min(1, (now % (LOOP + HOLD)) / LOOP), { t, d } = tourAt(B.keys, ph);
    const done = B.stops.map(x => x.t <= t + 1e-6);
    const next = done.indexOf(false);
    $('#bundle-clock').innerHTML = `<b>${clock(t)}</b> · ${next < 0 ? 'back at the hub, all stops served' : `next: stop ${next + 1}, ${B.stops[next].s.name}`}`;
    items.forEach((li, i) => { li.classList.toggle('done', done[i]); li.classList.toggle('next', i === next); });
    if (MAP) {
      const m = city.map;
      const pos = atDistance(r, d);
      if (!truck) {
        const el = document.createElement('div');
        el.className = 'tourtruck';
        el.innerHTML = TRUCK_SVG;
        truck = new maplibregl.Marker({ element: el }).setLngLat(pos).addTo(m);
      }
      truck.setLngLat(pos);
      if (lastLon != null && Math.abs(pos[0] - lastLon) > 1e-6) truck.getElement().classList.toggle('left', pos[0] < lastLon);
      lastLon = pos[0];
      m.getSource('zh-bundle-n')?.setData(fc(B.stops.map(({ s, run }, i) => point(s.lon, s.lat, { n: String(i + 1), name: s.name, color: RUN_COLORS[run % RUN_COLORS.length], done: done[i] ? 1 : 0 }))));
    }
    if (on && !reduced()) tourRaf = requestAnimationFrame(frame);
  };
  if (on) tourRaf = requestAnimationFrame(frame);
}

function bundleTexts() {
  const B = D.bundle;
  if (!B) return;
  const r = B.r, hub = D.hubById.get(r.depot)?.name.replace('Zürich ', '') || r.depot;
  const kinds = new Map();
  for (const { s } of B.stops) kinds.set(s.kind, (kinds.get(s.kind) || 0) + 1);
  const mix = [...kinds].map(([k, n]) => (n === 1 ? `a ${kindName(k)}` : `${n} ${kindName(k, n)}`));
  const list = mix.length > 1 ? `${mix.slice(0, -1).join(', ')} and ${mix.at(-1)}` : mix[0];
  $('#bundle-h').textContent = `One electric truck, ${B.stops.length} stops, ${B.carriers} shippers.`;
  $('#bundle-p').innerHTML = `It leaves hub ${hub} at <b>${clock(r.t0)}</b> and is back at <b>${clock(r.t1)}</b>`
    + (r.trips > 1 ? `, reloading at the hub between ${r.trips} runs` : '') + `. ${list[0].toUpperCase() + list.slice(1)} share one vehicle.`;
  const multi = new Set(B.stops.map(x => x.run)).size > 1;
  $('#bundle-stops').innerHTML = B.stops.map(({ s, t, run }, i) => (multi && (i === 0 || B.stops[i - 1].run !== run)
    ? `<li class="run"><i style="background:${RUN_COLORS[run % RUN_COLORS.length]}"></i>Run ${run + 1}${run ? ' · reloaded at the hub' : ' · from the hub'}</li>` : '')
    + `<li data-i="${i}"><span class="t">${clock(t)}</span><span><b>${s.name}</b> <span class="k">${kindName(s.kind)} · today: ${CARRIER[s.carrier] || s.carrier}</span></span></li>`).join('');
  $('#bundle-out').textContent = fmt(r.eup, 0);
  $('#bundle-back').textContent = fmt(r.back, 0);
  $('#bundle-km').textContent = fmt(B.km, 0);
  $('#bundle-n').textContent = fmt(D.cst.routes.length, 0);
  const R = B.road, Rd = D.road.parts, Cp = D.cst.parts;
  // driving cost at the model's own rates: CHF per km and per hour, today's trucks with their surcharges
  const roadRate = { km: Rd.km / D.road.km, h: Rd.time / D.road.hours, sur: Rd.surcharge / (Rd.km + Rd.time) };
  const roadCost = (R.cityKm * roadRate.km + R.cityHours * roadRate.h) * (1 + roadRate.sur);
  const hubH = r.t1 - r.t0, hubCost = B.km * Cp.routing_km / D.cst.km + hubH * Cp.routing_time / D.cst.hours;
  const vans = R.routes.filter(x => x.v.startsWith('van')).length, trucks = R.trucks - vans;
  $('#bundle-today-h').textContent = `${R.trucks} delivery tours today. With the hub, one.`;
  const row = (k, a, b) => `<tr><th>${k}</th><td class="vs__road">${a}</td><td class="vs__hub">${b}</td></tr>`;
  $('#vs-body').innerHTML = [
    row('Vehicles', `${trucks} diesel truck${trucks === 1 ? '' : 's'}${vans ? ` + ${vans} van${vans === 1 ? '' : 's'}` : ''}`, '1 electric truck'),
    row('Companies driving', `${B.carriers} carriers`, '1 operator'),
    row('Tours', fmt(R.trucks, 0), r.trips > 1 ? `1 (${r.trips} runs)` : '1'),
    row('Counted from', `Hub ${hub}, same start`, `Hub ${hub}`),
    row('Driving in the city', `${fmt(R.cityKm, 0)} km`, `${fmt(B.km, 0)} km`),
    row('Vehicle hours', `${fmt(R.cityHours, 1)} h`, `${fmt(hubH, 1)} h`),
    row('Driving cost', `CHF ${fmt(roadCost, 0)}`, `CHF ${fmt(hubCost, 0)}`),
  ].join('');
  $('#bt-verdict').innerHTML = `Driving these ${B.stops.length} stops costs <b>CHF ${fmt(roadCost - hubCost, 0)} less</b> a day, <b>${fmt((1 - hubCost / roadCost) * 100, 0)}%</b> less than today.`;
}

/* ───────────────────────── panels: money and the tunnel ───────────────────────── */

const annuity = (i, n) => i / (1 - (1 + i) ** -n);
/** Tunnel cost per pallet for a hub set, if this area's own pallets carry the whole tunnel. */
const tunnelPerPallet = (o, ckm) => o.tunnel_km * ckm * (annuity(D.tunnel.interest, D.tunnel.life_years) + D.tunnel.opex_share) / (D.demand.paying * D.economics.days);
const upsideOf = (o, ckm) => D.road.per_eup - o.chain_excl_per_eup - tunnelPerPallet(o, ckm);
const signed = (v, d = 2) => `${v < 0 ? '−' : '+'}CHF ${fmt(Math.abs(v), d)}`;

/** Lines ranked by what they can pay per km of tunnel; with a tunnel cost, also what is left after paying it. */
function hubRows(container, ckm, limit = 99, pick = () => true) {
  const rows = D.hubs.options.filter(pick).map(o => ({ o, up: ckm ? upsideOf(o, ckm) : 0 })).sort((a, b) => b.o.afford_per_km - a.o.afford_per_km);
  const span = Math.max(...rows.map(r => r.o.afford_per_km), 1), yr = D.demand.paying * D.economics.days / 1e6;
  container.innerHTML = rows.slice(0, limit).map((r, i) => `<div style="display:grid;grid-template-columns:1fr auto;gap:2px 10px;margin-top:10px;font-size:13.5px;align-items:baseline">
    <span style="color:${i ? 'var(--text-2)' : 'var(--text)'};font-weight:${i ? 400 : 600}">${r.o.label}${r.o.chosen ? ' <span class="chip">on the map</span>' : ''}</span>
    <span class="num" style="font-weight:600;color:${i ? 'var(--text-2)' : 'var(--accent)'}">CHF ${fmt(r.o.afford_per_km / 1e6, 1)} m / km</span>
    <span style="grid-column:1/3;height:6px;border-radius:3px;background:var(--line);overflow:hidden"><span style="display:block;height:100%;width:${(Math.max(0, r.o.afford_per_km) / span * 100).toFixed(1)}%;background:${i ? 'var(--line-strong)' : 'var(--accent)'}"></span></span>
    <span class="mono" style="grid-column:1/3;font-size:10px">CHF ${fmt(r.o.margin_day, 0)} a day margin · ${fmt(r.o.tunnel_km, 0)} km tunnel${ckm ? ` · after tunnel <span style="color:${r.up >= 0 ? 'var(--accent)' : 'var(--road)'}">${signed(r.up * yr, 1)} m a year</span>` : ''}</span></div>`).join('');
  return rows;
}

function panels() {
  const q = D.demand.paying, E = D.economics, T = D.tunnel;
  const chosen = D.hubs.options.find(o => o.chosen);
  const L = { vol: $('#l-vol'), grow: $('#l-grow'), co2: $('#l-co2'), term: $('#l-term'), rate: $('#l-rate'), build: $('#c-build') }, CK = [$('#ckm-a'), $('#ckm-b')];
  const PRESETS = { flat: { grow: 0, co2: 0 }, base: { grow: 1.5, co2: 0 }, plus5: { grow: 5, co2: 0 }, co2: { grow: 1.5, co2: 120 } };
  // sourced reference points for each lever (value, label); the page lists the sources under the levers
  const REFS = {
    'l-grow': [[1, '1.0%: cost index 2010–26'], [1.5, '1.5%: 2016–26'], [4.5, '4.5%: the 2023 jump']],
    'l-co2': [[90, '90: EU allowance (EUR)'], [120, '120: Swiss CO₂ levy'], [430, '430: climate cost, ARE']],
    'l-rate': [[0.6, '0.6%: Confederation 10-year'], [3.3, '3.3%: regulated grid return'], [4, '4%: our assumption']],
    'l-term': [[40, '40: our assumption'], [55, '55: Channel Tunnel, original'], [100, '100: Gotthard design life']],
  };
  let ckm = T.capex_per_km;
  L.vol.value = Math.round(q / 500) * 500; L.term.value = T.life_years; L.rate.value = T.interest * 100;
  const CHAIN_GROWTH = 0.01, Y0 = 2027;            // our chain grows with wages; it has no fuel and little distance
  const money = (v, d = 0) => `${v < 0 ? '−' : '+'}CHF ${Math.abs(v) >= 1000 ? `${fmt(Math.abs(v) / 1000, 2)} bn` : `${fmt(Math.abs(v), d)} m`}`;

  // on the route: fixed numbers
  const saved = D.road.per_eup - D.cst.per_eup_excl, lessKm = 1 - (D.cst.km + D.line.feeder_km) / D.road.km, lessCo2 = 1 - D.cst.co2_kg / D.road.co2_kg;
  $('#c8 h2').textContent = `Same freight. ${fmt(saved / D.road.per_eup * 100, 0)}% cheaper on the route.`;
  $('#r-truck').textContent = `CHF ${fmt(D.road.per_eup, 2)}`;
  $('#r-ours').textContent = `CHF ${fmt(D.cst.per_eup_excl, 2)}`;
  $('#r-bar').style.width = `${(D.cst.per_eup_excl / D.road.per_eup * 100).toFixed(1)}%`;
  $('#r-year').textContent = money(saved * q * E.days / 1e6, 1);
  $('#r-km').textContent = `−${fmt(lessKm * 100, 0)}%`;
  $('#r-co2').textContent = `−${fmt(lessCo2 * 100, 0)}%`;

  const update = () => {
    for (const el of CK) el.value = ckm / 1e6;
    const capex = chosen.tunnel_km * ckm, term = T.life_years;
    $('#ckm-a-o').textContent = `CHF ${fmt(ckm / 1e6, 0)} m`;
    $('#ckm-b-o').textContent = `CHF ${fmt(ckm / 1e6, 0)} m · ${fmt(chosen.tunnel_km, 0)} km = CHF ${fmt(capex / 1e9, 2)} bn`;

    // the tunnel: what the line can pay, and what is left at a given cost
    const up = upsideOf(chosen, ckm), flip = chosen.afford_per_km;
    $('#t-afford').innerHTML = `CHF ${fmt(flip / 1e6, 1)} m<small>per kilometre of tunnel</small>`;
    $('#t-basis').textContent = `${fmt(chosen.tunnel_km, 0)} km from ${D.line.nodes[0].name} to ${D.line.nodes.at(-1).name}, financed over ${term} years at ${fmt(T.interest * 100, 2)}%. Built for less, every franc below is profit.`;
    $('#t-after').innerHTML = `${money(up * q * E.days / 1e6, 1)}<small>a year against the truck, ${fmt(chosen.tunnel_km, 0)} km at CHF ${fmt(ckm / 1e6, 0)} m = CHF ${fmt(capex / 1e9, 2)} bn</small>`;
    $('#t-after').className = `big ${up >= 0 ? 'big--good' : 'big--bad'}`;

    // year by year: the same demand by truck only or by our system (CHF m)
    const vol = +L.vol.value, k = vol / q, g = +L.grow.value / 100, co2 = +L.co2.value, build = L.build.checked;
    const years = Array.from({ length: term + 6 }, (_, i) => Y0 + i), debt = capex * annuity(T.interest, term), upkeep = capex * T.opex_share;
    const tCO2 = kg => kg / 1000 * E.days * k;
    const run = (gr, price) => {
      const truck = years.map((y, i) => (D.road.per_eup * vol * E.days * (1 + gr) ** i + price * tCO2(D.road.co2_kg)) / 1e6);
      const ours = years.map((y, i) => (D.cst.per_eup_excl * vol * E.days * (1 + CHAIN_GROWTH) ** i + price * tCO2(D.cst.co2_kg) + (build ? (i < term ? debt : 0) + upkeep : 0)) / 1e6);
      let acc = 0;
      const cum = years.map((y, i) => (acc += truck[i] - ours[i]));
      return { truck, ours, cum, over: cum[term - 1] };
    };
    const R = run(g, co2), gap = R.truck.map((v, i) => v - R.ours[i]);
    const from = gap.findIndex((v, i) => v >= 0 && gap.slice(i).every(x => x >= 0)), cross = from < 0 ? null : years[from];
    const back = R.cum.findIndex((v, i) => v >= 0 && R.cum.slice(i).every(x => x >= 0)), payback = back < 0 ? null : years[back];
    const solve = (f, hi) => { if (f(0) >= 0) return 0; if (f(hi) < 0) return null; let a = 0, b = hi; for (let n = 0; n < 40; n++) { const mid = (a + b) / 2; f(mid) >= 0 ? b = mid : a = mid; } return b; };
    const gNeed = solve(x => run(x, co2).over, 0.2), cNeed = solve(x => run(g, x).over, 5000);
    $('#l-vol-o').textContent = `${fmt(vol, 0)}`;
    $('#l-grow-o').textContent = `${fmt(g * 100, 2)}% a year`;
    $('#l-co2-o').textContent = co2 ? `CHF ${fmt(co2, 0)} a tonne` : 'none';
    $('#l-term-o').textContent = `${term} years`;
    $('#l-rate-o').textContent = `${fmt(T.interest * 100, 2)}%`;
    for (const el of [$('#ckm-b'), L.term, L.rate]) el.disabled = !build;
    const scen = `Road cost +${fmt(g * 100, 1)}% a year${co2 ? `, CO₂ at CHF ${fmt(co2, 0)} a tonne` : ''}`;
    const fin = build ? `tunnel at CHF ${fmt(ckm / 1e6, 0)} m per km over ${term} years at ${fmt(T.interest * 100, 2)}%` : 'construction not counted';

    drawTrajectory($('#traj'), $('#traj-key'), { years, truck: R.truck, ours: R.ours, cross, debtEnd: Y0 + term, build });
    $('#pay-n').textContent = cross === Y0 ? 'Day one' : cross ? `${cross}` : 'Never';
    $('#pay-n').className = `big ${cross && cross <= Y0 + term ? 'big--good' : 'big--bad'}`;
    $('#pay-k').textContent = cross ? 'Cheaper than the truck from' : `Cheaper than the truck by ${years.at(-1)}`;
    $('#pay-line').textContent = `${scen}; ${fin}.`;

    drawCumulative($('#cum'), { years, cum: R.cum, payback });
    $('#p-cum-k').textContent = `Against the truck over ${term} years`;
    $('#p-cum').textContent = money(R.over);
    $('#p-cum').className = `big ${R.over >= 0 ? 'big--good' : 'big--bad'}`;
    $('#p-line').textContent = `${scen}; ${fin}.${payback && payback > Y0 && R.over >= 0 ? ` Early losses are recovered in ${payback}.` : ''}`;
    $('#p-now').textContent = money(gap[0], 1);
    $('#p-req').textContent = gNeed === 0 ? 'Already there' : gNeed == null ? 'Over +20%' : `+${fmt(gNeed * 100, 1)}% a year`;
    $('#p-req-k').textContent = gNeed === 0 ? `pays for itself within ${term} years` : `road cost growth at which it pays for itself${cNeed && cNeed > co2 ? `, or CO₂ at CHF ${fmt(Math.ceil(cNeed / 10) * 10, 0)} a tonne` : ''}`;

    // the answer
    $('#a1-h').textContent = `CHF ${fmt(saved, 2)} a pallet cheaper.`;
    $('#a1').textContent = `CHF ${fmt(D.cst.per_eup_excl, 2)} against ${fmt(D.road.per_eup, 2)} by truck. Every window met.`;
    $('#a2-h').textContent = `Pays CHF ${fmt(flip / 1e6, 1)} m per km.`;
    $('#a2').textContent = `The best of ${fmt(D.hubs.screen.n, 0)} lines: ${chosen.label}.`;
    $('#a3-h').textContent = R.over >= 0 ? `${money(R.over)} over ${term} years.` : gNeed ? `Pays for itself at +${fmt(gNeed * 100, 1)}% a year.` : `${money(R.over)} over ${term} years.`;
    $('#a3').textContent = R.over >= 0 ? `${scen}; ${fin}.` : `Road cost growth needed over ${term} years; ${fin}. At +${fmt(g * 100, 1)}% it ends ${money(R.over)}.`;
  };
  for (const el of CK) el.addEventListener('input', () => { ckm = +el.value * 1e6; update(); });
  $('#ckm-refs').innerHTML = Object.entries(T.capex_per_km_refs || {}).map(([k, v]) => `<button type="button" data-ckm="${v}">${k[0].toUpperCase() + k.slice(1)}: ${fmt(v / 1e6, 0)} m</button>`).join('');
  for (const b of $$('#ckm-refs button')) b.addEventListener('click', () => { ckm = +b.dataset.ckm; update(); });
  const fin = () => { T.life_years = +L.term.value; T.interest = +L.rate.value / 100; refinance(); update(); };
  L.term.addEventListener('input', fin); L.rate.addEventListener('input', fin); L.build.addEventListener('change', update);
  for (const box of $$('[data-refs]')) {
    const input = $(`#${box.dataset.refs}`);
    box.innerHTML = REFS[box.dataset.refs].map(([v, label]) => `<button type="button" data-ref="${v}">${label}</button>`).join('');
    for (const b of $$('button', box)) b.addEventListener('click', () => { input.value = b.dataset.ref; input.dispatchEvent(new Event('input')); });
  }
  const mark = name => $$('[data-preset]').forEach(x => x.classList.toggle('on', x.dataset.preset === name));
  for (const el of [L.vol, L.grow, L.co2]) el.addEventListener('input', () => { mark(null); update(); });
  for (const b of $$('[data-preset]')) b.addEventListener('click', () => {
    const p = PRESETS[b.dataset.preset];
    L.grow.value = p.grow; L.co2.value = p.co2;
    mark(b.dataset.preset);
    update();
  });
  update();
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

/** Arrow keys, Page Up/Down and Space move slide by slide; a tall step plays in four moves. */
function keys() {
  const stops = () => {
    const ih = innerHeight, out = [0];
    for (const el of $$('[data-step], .slide')) {
      const r = el.getBoundingClientRect(), top = r.top + scrollY;
      if (el.classList.contains('slide')) out.push(top);
      else if (el.dataset.scrub) for (const f of [0.02, 0.35, 0.68, 1]) out.push(top + f * (r.height - ih * 0.2) - ih * 0.5);
      else out.push(top + r.height / 2 - ih / 2);
    }
    const max = document.documentElement.scrollHeight - ih;
    return [...new Set(out.map(v => Math.round(Math.max(0, Math.min(max, v)))))].sort((x, y) => x - y);
  };
  addEventListener('keydown', e => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.target.closest?.('input, select, textarea, summary, [contenteditable]')) return;
    const dir = ['ArrowRight', 'ArrowDown', 'PageDown', ' '].includes(e.key) ? 1 : ['ArrowLeft', 'ArrowUp', 'PageUp'].includes(e.key) ? -1 : 0;
    if (!dir || (e.key === ' ' && e.target.closest?.('button, a'))) return;
    e.preventDefault();
    const all = stops(), y = scrollY;
    const to = dir > 0 ? all.find(v => v > y + 12) : all.filter(v => v < y - 12).at(-1);
    if (to != null) scrollTo({ top: to, behavior: reduced() ? 'auto' : 'smooth' });
  });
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
  streams: { bounds: [[8.06, 47.2], [8.74, 47.53]] },
  far: { bounds: [[7.35, 46.68], [9.45, 47.78]] },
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
  'streams-far': { view: 'far', sites: ['stream'], streams: true, far: true, hud: () => [`${fmt((D.streams[0].eup_in + D.streams[0].eup_out) / D.streams.reduce((a, t) => a + t.eup_in + t.eup_out, 0) * 100, 0)}%`, 'of the pallets come and go by the west'] },
  streams: { view: 'streams', sites: ['stream'], origin: true, streams: true, hud: () => ['4', 'consolidation points, one where each approach reaches the area'] },
  candidates: { view: 'streams', sites: ['faint'], munis: true, hubs: 'all', origin: true, streams: true, hud: () => [fmt(D.hubs.screen.n, 0), 'lines tested: every start, every order of hubs'] },
  search: { view: 'streams', sites: ['faint'], munis: true, hubs: 'all', origin: true, search: true },
  hubs: { view: 'streams', sites: ['faint'], munis: true, tunnel: true, hubs: 'chosen', origin: true, feeders: true, hud: () => [`CHF ${fmt(D.economics.afford_per_km / 1e6, 1)} m`, 'per km of tunnel this line can pay'] },
  line: { view: 'agglo', sites: ['hub'], tunnel: true, hubs: 'chosen', feeders: true, pulse: true, hud: () => [fmt(D.line.moved, 0), 'pallets a day cross the city underground'] },
  ops: { view: 'ops', sites: ['served'], tunnel: true, hubs: 'chosen', cst: true, clock: 'delivered' },
  bundle: { view: 'bundle', sites: ['none'], hubs: 'chosen', bundle: true, hud: () => [fmt(D.bundle?.carriers ?? 0, 0), 'shippers on one tour'] },
  'bundle-today': { view: 'bundleToday', sites: ['bundle'], hubs: 'chosen', bundle: true, bundleRoad: true, hud: () => [fmt(D.bundle?.road.trucks ?? 0, 0), 'delivery tours today for the same stops'] },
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
  vis('zh-streams', S.streams); vis('zh-far', S.far); for (const el of D.farMarks || []) el.style.display = S.far ? '' : 'none';
  vis('zh-try-feeders', S.search); vis('zh-try', S.search); vis('zh-try-glow', S.search); vis('zh-try-hubs', S.search);
  vis('zh-feeders', S.feeders); vis('zh-pulse', S.pulse); pulse(!!S.pulse);
  vis('zh-origin', S.origin); vis('zh-origin-label', S.origin);
  const tour = !!(S.bundle && !S.bundleRoad);
  vis('zh-bundle', S.bundleRoad); vis('zh-bundle-glow', S.bundleRoad); vis('zh-bundle-road', S.bundleRoad);
  for (const id of ['zh-bundle-runs', 'zh-bundle-runs-glow', 'zh-bundle-dot', 'zh-bundle-n', 'zh-bundle-name']) vis(id, tour);
  bundleAnim(tour);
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
  const wide = innerWidth > 860, pad = wide ? (v.tight ? { left: Math.min(540, innerWidth * 0.4), right: 24, top: 64, bottom: 28 }   // a single tour: use every pixel next to the card
    : { left: Math.min(520, innerWidth * 0.4), right: 60, top: 90, bottom: STEPS[state.step].clock ? 230 : 70 }) : { left: 20, right: 20, top: 80, bottom: 260 };
  // MapLibre adds the padding a previous step left on the map to a fit's own padding; a tight view starts from none
  if (v.tight) city.map.setPadding({ top: 0, right: 0, bottom: 0, left: 0 });
  if (v.bounds) city.fit(v.bounds, pad, 1600, { maxZoom: v.maxZoom ?? 13 });
  else city.move({ ...v, padding: v === VIEWS.hero ? { left: 0, right: 0, top: 0, bottom: 0 } : pad }, 1800);
}

function sitesPaint([mode, arg]) {
  const m = city.map;
  if (!m.getLayer('zh-sites')) return;
  const t = state.t, key = mode === 'out' ? 'qo' : 'q';
  const op = {
    none: 0,
    bundle: ['case', ['in', ['get', 'id'], ['literal', D.bundle?.ids || []]], 1, 0.04],
    faint: 0.16, all: 0.85, stream: 0.85, hub: 0.9,
    segs: ['case', ['in', ['get', 'seg'], ['literal', arg || []]], 0.95, 0.05],
    time: ['case', ['all', ['<=', ['get', 'w0'], t], ['>=', ['get', 'w1'], t]], 0.95, 0.07],
    out: ['case', ['>', ['get', 'qo'], 0], 0.95, 0.04],
    served: ['case', ['<=', ['get', 'arr'], t], 0.95, 0.16],
  }[mode];
  const R = ['+', 1.4, ['*', 1.45, ['sqrt', ['get', key]]]];
  m.setPaintProperty('zh-sites', 'circle-radius', ['interpolate', ['linear'], ['zoom'], 9, ['*', 0.5, R], 11, ['*', 0.95, R], 13.5, ['*', 1.9, R]]);
  m.setPaintProperty('zh-sites', 'circle-opacity', op);
  m.setPaintProperty('zh-sites', 'circle-stroke-opacity', mode === 'faint' || mode === 'none' ? 0 : typeof op === 'number' ? 0.5 : ['case', ['>', op, 0.5], 0.7, 0]);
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
    if (s.g && s.n === r.path.length) { r.raw = r.path; r.path = polyline(s.g); r.street_km = s.km; }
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
/** A gently curved line between two points. */
function arc(a, b, bend = 0.12, n = 24) {
  const c = [(a[0] + b[0]) / 2 - (b[1] - a[1]) * bend, (a[1] + b[1]) / 2 + (b[0] - a[0]) * bend];
  return Array.from({ length: n + 1 }, (_, i) => { const t = i / n, u = 1 - t; return [u * u * a[0] + 2 * u * t * c[0] + t * t * b[0], u * u * a[1] + 2 * u * t * c[1] + t * t * b[1]]; });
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

/** The tunnel as drawn: through the hubs in line order, with an approach tunnel at one or both ends (stream ids). */
function tunnelPath(hubs, anchor = D.hubs.anchor) {
  const end = k => { const o = D.streamById.get(k).origin; return [o.lon, o.lat]; };
  const via = (k, hub) => (k === 'west' ? TUNNEL_VIA.filter(p => p[0] > end(k)[0] + 0.01 && p[0] < hub.lon - 0.01) : []);
  const mid = hubs.map(h => [h.lon, h.lat]);
  return [...(anchor[0] ? [end(anchor[0]), ...via(anchor[0], hubs[0])] : []), ...mid,
    ...(anchor[1] ? [...via(anchor[1], hubs.at(-1)).reverse(), end(anchor[1])] : [])];
}

/* ───────────────────────── the line search ───────────────────────── */

let SEARCH = null;
function searchInit() {
  const E = D.economics, q = D.demand.paying, base = D.road.per_eup, C = D.hubs.candidates;
  const of = (h, km, excl) => ({ h, km, chain: excl * q, margin: (base - excl) * q, afford: (base - excl) * q * E.days / (km * E.annual_factor) });
  const all = D.hubs.screen.lines.map(([a, h, km, est]) => ({ ...of(h, km, est), a: D.hubs.anchors[a].ends }));
  const n = D.hubs.screen.n, m = 47, seq = [];
  for (let i = 0; i < m; i++) seq.push({ ...all[(i * 7919 + 13) % all.length], no: Math.round(1 + i * (n - 2) / m) });
  const ch = D.hubs.options.find(o => o.chosen);
  seq.push({ ...of(ch.hubs.map(id => C.findIndex(c => c.id === id)), ch.tunnel_km, ch.chain_excl_per_eup), a: ch.anchor, no: n, routed: true });
  SEARCH = { seq, n, i: -1, max: Math.max(...seq.map(x => x.afford), 1) };
}
function searchDraw(p) {
  const { seq, n, max } = SEARCH, i = Math.min(seq.length - 1, Math.floor(p * seq.length * 1.04));
  if (i === SEARCH.i) return;
  SEARCH.i = i;
  const C = D.hubs.candidates, x = seq[i], hubs = x.h.map(k => C[k]), end = k => D.streamById.get(k).origin.name,
    name = l => (l.a[0] ? `${end(l.a[0])} → ` : 'City only: ') + l.h.map(k => C[k].name).join(' – ') + (l.a[1] ? ` → ${end(l.a[1])}` : '');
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
  city.map.getSource('zh-try')?.setData(fc([line(tunnelPath(hubs, x.a), {})]));
  city.map.getSource('zh-try-hubs')?.setData(fc(hubs.map(h => point(h.lon, h.lat, {}))));
  city.map.getSource('zh-try-feeders')?.setData(fc(D.streams.filter(t => !x.a.includes(t.id)).map(t => {
    const o = t.origin, h = hubs.reduce((a, b) => (Math.hypot((b.lon - o.lon) * 0.68, b.lat - o.lat) < Math.hypot((a.lon - o.lon) * 0.68, a.lat - o.lat) ? b : a));
    return line([[o.lon, o.lat], [h.lon, h.lat]], { color: t.color });
  })));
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
    'zh-sites': fc([...D.sites, ...D.optional.sites].map(s => point(s.lon, s.lat, { id: s.id, seg: s.seg, q: s.eup_in + s.eup_out, qo: s.eup_out, w0: s.window[0], w1: s.window[1], arr: s.arrive_h ?? 99, color: segColor(s.seg),
      scolor: D.streamById.get(s.stream)?.color || '#9fb0c0', hcolor: D.hubColor.get(s.hub) || '#9fb0c0' }))),
    'zh-road': fc(roads.legs), 'zh-corr': fc(roads.corr), 'zh-jam': fc(roads.jam),
    'zh-cst': fc(D.cst.routes.map(r => line(r.path, { t0: r.t0, color: VEHICLE_COLOR(r.v) }))),
    'zh-heads': fc([]),
    'zh-tunnel': fc([line(tunnelPath(chosenHubs), {})]),
    'zh-try': fc([]), 'zh-try-hubs': fc([]), 'zh-pulse': fc([]), 'zh-try-feeders': fc([]),
    'zh-far': fc(D.streams.flatMap(t => FAR[t.id].map((f, i) => line(arc(f.p, [t.origin.lon, t.origin.lat]), { color: t.color, q: (t.eup_in + t.eup_out) / (i ? 2.5 : 1) })))),
    'zh-bundle': fc(D.bundle ? [line(D.bundle.r.path, {})] : []),
    'zh-bundle-n': fc([]),
    'zh-bundle-runs': fc(D.bundle ? D.bundle.runs.map((p, i) => line(p, { color: RUN_COLORS[i % RUN_COLORS.length], run: i })) : []),
    'zh-bundle-road': fc(D.bundle ? D.bundle.road.routes.map(r => line(r.street || r.path, {})) : []),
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
    add({ id: 'zh-far', type: 'line', source: 'zh-far', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-opacity': 0.55, 'line-width': ['interpolate', ['linear'], ['get', 'q'], 0, 3, 9000, 26] } });
    add({ id: 'zh-try-feeders', type: 'line', source: 'zh-try-feeders', paint: { 'line-color': ['get', 'color'], 'line-width': 2.2, 'line-dasharray': [1, 1.6], 'line-opacity': 0.9 } });
    add({ id: 'zh-feeders', type: 'line', source: 'zh-feeders', paint: { 'line-color': ['get', 'color'], 'line-width': 2.4, 'line-dasharray': [1, 1.6], 'line-opacity': 0.9 } });
    add({ id: 'zh-try-glow', type: 'line', source: 'zh-try', paint: { 'line-color': '#ffffff', 'line-opacity': 0.2, 'line-width': 10, 'line-blur': 6 } });
    add({ id: 'zh-try', type: 'line', source: 'zh-try', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#ffffff', 'line-width': 3 } });
    add({ id: 'zh-cst', type: 'line', source: 'zh-cst', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-opacity': 0.45, 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 1, 13, 2.2] } });
    add({ id: 'zh-sites', type: 'circle', source: 'zh-sites', layout: { 'circle-sort-key': ['-', ['get', 'q']] },
      filter: ['!', ['in', ['get', 'seg'], ['literal', [...state.hidden]]]],
      paint: { 'circle-color': ['get', 'color'], 'circle-radius': 3, 'circle-opacity': 0.2, 'circle-stroke-color': '#05080c', 'circle-stroke-width': 0.8 } });
    add({ id: 'zh-bundle-road', type: 'line', source: 'zh-bundle-road', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': css('--road') || '#ff8a4c', 'line-opacity': 0.85, 'line-width': 2.4 } });
    add({ id: 'zh-bundle-glow', type: 'line', source: 'zh-bundle', paint: { 'line-color': accent, 'line-opacity': 0.25, 'line-width': 10, 'line-blur': 6 } });
    add({ id: 'zh-bundle', type: 'line', source: 'zh-bundle', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': accent, 'line-width': 3.4 } });
    add({ id: 'zh-bundle-runs-glow', type: 'line', source: 'zh-bundle-runs', paint: { 'line-color': ['get', 'color'], 'line-opacity': 0.22, 'line-width': 12, 'line-blur': 6 } });
    add({ id: 'zh-bundle-runs', type: 'line', source: 'zh-bundle-runs', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': ['interpolate', ['linear'], ['zoom'], 14, 4, 17, 7], 'line-offset': ['interpolate', ['linear'], ['zoom'], 14, ['*', ['get', 'run'], 3], 17, ['*', ['get', 'run'], 6]] } });
    add({ id: 'zh-bundle-dot', type: 'circle', source: 'zh-bundle-n', paint: { 'circle-radius': 12, 'circle-color': ['case', ['==', ['get', 'done'], 1], ['get', 'color'], '#05080c'], 'circle-stroke-color': ['get', 'color'], 'circle-stroke-width': 2.5 } });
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
      add({ id: 'zh-bundle-name', type: 'symbol', source: 'zh-bundle-n', layout: { 'text-field': ['get', 'name'], 'text-font': font, 'text-size': 12.5, 'text-variable-anchor': ['left', 'right', 'top', 'bottom', 'top-left', 'bottom-left', 'top-right', 'bottom-right'], 'text-radial-offset': 1.25, 'text-max-width': 12, 'text-padding': 2 },
        paint: { 'text-color': '#ffffff', 'text-halo-color': '#05080c', 'text-halo-width': 1.8 } });
      add({ id: 'zh-bundle-n', type: 'symbol', source: 'zh-bundle-n', layout: { 'text-field': ['get', 'n'], 'text-font': font, 'text-size': 13, 'text-allow-overlap': true, 'text-padding': 9 },
        paint: { 'text-color': ['case', ['==', ['get', 'done'], 1], '#05080c', '#ffffff'] } });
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
  D.farMarks = D.streams.map(t => {
    const el = document.createElement('div');
    el.className = 'far';
    el.style.setProperty('--c', t.color);
    el.innerHTML = `<b>${FAR[t.id][0].name}</b><span>${fmt(t.eup_in, 0)} in · ${fmt(t.eup_out, 0)} out</span>`;
    new maplibregl.Marker({ element: el, anchor: t.id === 'south' ? 'top' : 'bottom' }).setLngLat(FAR[t.id][0].p).addTo(m);
    return el;
  }).concat(FAR.west.slice(1).map(f => {
    const el = document.createElement('div');
    el.className = 'far'; el.style.setProperty('--c', D.streams[0].color); el.innerHTML = `<b>${f.name}</b>`;
    new maplibregl.Marker({ element: el, anchor: 'top' }).setLngLat(f.p).addTo(m);
    return el;
  }));
  MAP = true;
  const attr = $('#foot-attr');
  if (attr) attr.innerHTML = $('#map-attr').innerHTML;
  if (reduced()) state.t = 8;
  apply(state.step);
}

boot().catch(err => { console.error(err); const n = $('#map-note'); if (n) n.textContent = `Could not load the model data: ${err.message}`; });
