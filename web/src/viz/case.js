/**
 * Who · when · how: the case in three pictures.
 * WHO  — shippers, customer segments, counts, pallets per day and drop sizes of the selected demand case (GET /api/scenario/{case}).
 * WHEN — delivery windows, driving rules, funicular transit and hour-of-day traffic on one 24-hour axis.
 * HOW  — today's direct transport against the CST chain, with the two extra handling steps and their live cost.
 */
import { $, html, svg, clear, originTag } from '../lib/dom.js';
import { api } from '../lib/api.js';
import { state, subscribe, traced } from '../lib/state.js';
import { fmt, chf, clock, duration } from '../lib/format.js';
import { caseSel, onCase, caseButtons, CASE_INFO } from '../lib/cases.js';

const PALETTE = ['var(--rail)', 'var(--o-derived)', 'var(--road)', 'var(--cst)', 'var(--lastmile)', 'var(--warn)', 'var(--faint)'];
const FIXED = { P1: 'var(--rail)', V1: 'var(--o-derived)', B1: 'var(--road)', F1: 'var(--cst)' };
export const shipperColor = (id, i) => FIXED[id] || PALETTE[i % PALETTE.length];

const WHY = {
  pharma: 'Small, frequent, high-value drops to fixed addresses: a truck is poorly filled, a bundled van tour is dense.',
  cold_chain_2_8: 'Tiny volume that rides on the pharmacy tour in qualified 2–8 °C boxes. From 2027 basic insurance pays for vaccination in pharmacies.',
  bakery: 'Must be on the shelf before opening. The steady overnight funicular fits a fixed early window.',
  produce: 'Many small chilled drops in the same streets as the bakery: the textbook case for bundling.',
  retail: 'Full pallets in volume every morning: what the funicular is built for. Large drops, so the last mile is by e-truck.',
};
const TEMP = { ambient: 'ambient', ambient_15_25: '15–25 °C', chilled_2_8: 'chilled 2–8 °C', cold_chain_2_8: 'cold chain 2–8 °C' };
/** Pharmacies are served in two waves; the scenario table stores the envelope (06:30–15:30). */
const WAVES = { P1: [[6.5, 8], [13, 15.5]] };

export async function initCase(root) {
  const [shipperRows, traffic, regs] = await Promise.all([api.table('shipper'), api.traffic().catch(() => null), api.table('regulation')]);
  const meta = new Map(shipperRows.map(s => [s.id, s]));
  await caseButtons($('.case__switch', root));
  const who = $('.who', root), when = $('.when', root), how = $('.how', root);
  let scen = null;

  onCase(async id => {
    clear(who); html('div', { class: 'empty', text: 'Loading the demand case…' }, who);
    try {
      const s = await api.scenario(id);
      if (caseSel.id !== id) return;
      scen = s;
      renderWho(who, s, meta);
      renderWhen(when, s, traffic, regs);
      renderHow(how, s, meta);
    } catch (e) {
      clear(who); html('div', { class: 'error-box', text: `Demand case not available: ${e.message}` }, who);
    }
  });
  subscribe(() => { if (scen) { renderWhen(when, scen, traffic, regs); renderHow(how, scen, meta); } });
}

// ------------------------------------------------------------------ WHO

function renderWho(host, s, meta) {
  clear(host);
  const info = CASE_INFO[s.case_id] || {};
  const total = s.total_containers;
  const kp = html('div', { class: 'who__kpis' }, host);
  const kpi = (v, l, o) => { const d = html('div', { class: 'who__kpi' }, kp); html('b', { class: 'num', text: v }, d); html('span', { text: l }, d); d.appendChild(originTag(o)); };
  kpi(fmt(s.customers.length), 'delivery addresses', 'research');
  kpi(fmt(s.total_drops), 'drops per day', 'assumption');
  kpi(fmt(total, 0), 'pallets per day', 'assumption');
  kpi(fmt(total / s.total_drops, 2), 'pallets per drop (average)', 'derived');

  const grid = html('div', { class: 'who__grid' }, host);
  const list = html('div', { class: 'who__list' }, grid);
  const max = Math.max(...s.shippers.map(x => x.eup));
  s.shippers.forEach((sh, i) => {
    const m = meta.get(sh.shipper_id) || {};
    const color = shipperColor(sh.shipper_id, i);
    const row = html('article', { class: 'who__row' }, list);
    const head = html('div', { class: 'who__head' }, row);
    html('h4', { html: `<i style="background:${color}"></i>${sh.label}` }, head);
    html('span', { class: 'num', text: `${fmt(sh.eup, sh.eup < 10 ? 1 : 0)} pallets/day` }, head);
    const track = html('div', { class: 'who__track' }, row);
    html('div', { style: `width:${Math.max(1, (sh.eup / max) * 100)}%;background:${color}` }, track);
    const perDrop = sh.eup / sh.drops;
    const waves = WAVES[sh.shipper_id];
    const facts = [
      `<b>${fmt(sh.customers)}</b> addresses${sh.drops !== sh.customers ? ` · <b>${fmt(sh.drops)}</b> drops` : ''}`,
      `<b>${perDrop >= 1 ? fmt(perDrop, 1) : fmt(perDrop, 2)}</b> pallets per drop${perDrop < 1 ? ` (${fmt(sh.rc / sh.drops, sh.rc / sh.drops < 0.1 ? 2 : 1)} roll containers)` : ''}`,
      waves ? waves.map(w => `${clock(w[0])}–${clock(w[1])}`).join(' and ') : `${clock(sh.w0)}–${clock(sh.w1)}`,
      TEMP[sh.temp_class] || sh.temp_class,
    ];
    html('p', { class: 'who__facts', html: facts.join(' · ') }, row);
    const why = WHY[sh.temp_class === 'cold_chain_2_8' ? 'cold_chain_2_8' : m.sector];
    if (why) html('p', { class: 'who__why', html: `<b>Why it fits the hub model:</b> ${why}` }, row);
  });
  const tags = html('p', { class: 'who__tags small muted' }, list);
  tags.appendChild(originTag('research', 'locations: OpenStreetMap, store locators'));
  tags.appendChild(originTag('assumption', 'volumes, drop sizes, windows'));
  tags.appendChild(originTag('assumption', 'why it fits: our reasoning'));
  html('span', { html: ` Sources and estimates per shipper in docs/research. ${info.products ? `Product groups: ${info.products}.` : ''}` }, tags);

  // dot map of the real addresses
  const fig = html('figure', { class: 'who__map' }, grid);
  const W = 360, H = 320, pad = 14;
  const lats = s.customers.map(c => c.lat), lons = s.customers.map(c => c.lon);
  const la0 = Math.min(...lats, s.hub.lat), la1 = Math.max(...lats, s.hub.lat), lo0 = Math.min(...lons, s.hub.lon), lo1 = Math.max(...lons, s.hub.lon);
  const k = Math.cos(((la0 + la1) / 2) * Math.PI / 180);
  const sc = Math.min((W - 2 * pad) / ((lo1 - lo0) * k || 1), (H - 2 * pad) / ((la1 - la0) || 1));
  const px = lon => pad + ((lon - lo0) * k) * sc + ((W - 2 * pad) - (lo1 - lo0) * k * sc) / 2;
  const py = lat => H - pad - (lat - la0) * sc - ((H - 2 * pad) - (la1 - la0) * sc) / 2;
  const g = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart', role: 'img', 'aria-label': `Map of ${s.customers.length} delivery addresses and the city hub` }, fig);
  const idx = new Map(s.shippers.map((x, i) => [x.shipper_id, i]));
  for (const c of s.customers) {
    const sid = c.shippers[0];
    svg('circle', { cx: px(c.lon).toFixed(1), cy: py(c.lat).toFixed(1), r: 2.4, fill: shipperColor(sid, idx.get(sid) ?? 0), opacity: .8 }, g);
  }
  const hx = px(s.hub.lon), hy = py(s.hub.lat);
  svg('rect', { x: hx - 6, y: hy - 6, width: 12, height: 12, rx: 3, fill: 'var(--text)', stroke: 'var(--surface)', 'stroke-width': 2 }, g);
  svg('text', { x: hx + (hx > W - 130 ? -10 : 10), y: hy + 4, 'text-anchor': hx > W - 130 ? 'end' : 'start', text: s.hub.name.replace('Hub Zürich ', 'Hub '), style: 'fill:var(--text);font-weight:600;paint-order:stroke;stroke:var(--surface-2);stroke-width:4px;stroke-linejoin:round' }, g);
  html('figcaption', { class: 'small muted', html: `${info.area || ''}. Every dot is a real address; the square is the CST city hub of the federal plan.` }, fig);
}

// ------------------------------------------------------------------ WHEN

function renderWhen(host, s, traffic, regs) {
  clear(host);
  const res = state.result; if (!res) return;
  const S = res.schedule || {}, P = res.params;
  const ban = regs.find(r => r.id === 'night_ban_heavy');
  const hm = t => { const [h, m] = t.split(':').map(Number); return h + m / 60; };
  const b0 = ban ? hm(ban.start_time) : 22, b1 = ban ? hm(ban.end_time) : 5;
  const tf = traced('funicular.transit_min', null, res)?.value ?? 0;

  const rows = [];
  rows.push({ label: 'Trucks over 3.5 t', bars: [[0, b1, 'bad', 'night ban'], [b0, 24, 'bad', '']], note: `no driving ${clock(b0)}–${clock(b1)}; fresh food exempt (VRV 91a lit. g)` });
  rows.push({ label: 'Old town, Kreis 4', bars: [[5, 12, 'ok', 'old-town delivery 05:00–12:00'], [0, 5.5, 'warnline', '']], note: 'Selected Kreis 4 zones until 05:30 (district proxy)' });
  rows.push({ label: 'Quiet hours', bars: [[0, 7, 'quiet', 'quiet unloading'], [22, 24, 'quiet', '']], note: 'city noise rules 22:00–07:00' });
  rows.push({ label: 'Freight funicular', bars: [[0, 24, 'cst-soft', ''], [S.goods_ready_h ?? 2, (S.goods_ready_h ?? 2) + tf / 60, 'cst', `${Math.round(P['geo.funicular_distance_km'])} km · ${duration(tf)}`]], note: 'runs around the clock at 36 km/h' });
  s.shippers.forEach((sh, i) => {
    const waves = WAVES[sh.shipper_id] || [[sh.w0, sh.w1]];
    rows.push({ label: sh.label.split('→')[0].replace(/\(.*?\)/g, '').trim(), bars: waves.map(w => [w[0], w[1], 'win', `${clock(w[0])}–${clock(w[1])}`]), color: shipperColor(sh.shipper_id, i) });
  });

  const W = 860, L = 168, R = 24, rowH = 30, T = 26, TR = traffic ? 74 : 0;
  const H = T + rows.length * rowH + 30 + TR;
  const x = h => L + (h / 24) * (W - L - R);
  const wrap = html('div', { class: 'hscroll' }, host);
  const g = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart when__svg', role: 'img', 'aria-label': 'Delivery windows, driving rules, funicular transit and traffic over 24 hours' }, wrap);
  for (let h = 0; h <= 24; h += 2) {
    svg('line', { x1: x(h), x2: x(h), y1: T - 6, y2: H - 22, stroke: 'var(--line)' }, g);
    svg('text', { x: x(h), y: 12, 'text-anchor': 'middle', text: clock(h === 24 ? 0 : h) }, g);
  }
  const FILL = { bad: 'var(--bad)', ok: 'var(--good)', quiet: 'var(--faint)', cst: 'var(--cst)', 'cst-soft': 'var(--cst)' };
  const OP = { bad: .28, ok: .22, quiet: .2, cst: .95, 'cst-soft': .12 };
  rows.forEach((r, i) => {
    const y = T + i * rowH;
    svg('text', { x: 0, y: y + 16, text: r.label.length > 25 ? r.label.slice(0, 24) + '…' : r.label, style: 'fill:var(--text-2);font-weight:500;font-family:var(--font);font-size:12.5px' }, g);
    for (const [a, b, kind, text] of r.bars) {
      if (kind === 'warnline') { svg('line', { x1: x(a), x2: x(b), y1: y + 22, y2: y + 22, stroke: 'var(--warn)', 'stroke-width': 3 }, g); continue; }
      const fill = kind === 'win' ? r.color : FILL[kind];
      svg('rect', { x: x(a), y: y + 3, width: Math.max(2, x(b) - x(a)), height: 18, rx: 4, fill, opacity: kind === 'win' ? .9 : OP[kind] }, g);
      if (text) {
        const inside = x(b) - x(a) > text.length * 6.4 + 8;
        svg('text', { x: inside ? x(a) + 5 : x(b) + 5, y: y + 16, text, style: `fill:${inside && (kind === 'win' || kind === 'cst') ? 'var(--bg)' : 'var(--text-2)'}` }, g);
      }
    }
  });
  const mark = (h, label, color) => {
    if (!Number.isFinite(h)) return;
    svg('line', { x1: x(h), x2: x(h), y1: T - 4, y2: T + rows.length * rowH, stroke: color, 'stroke-width': 1.6, 'stroke-dasharray': '4 3' }, g);
    svg('text', { x: x(h) + 4, y: T + rows.length * rowH + 12, text: label, style: `fill:${color}` }, g);
  };
  mark(S.hub_arrival_h, `pallets in the city hub ${clock(S.hub_arrival_h)}`, 'var(--cst)');
  if (traffic) {
    const y0 = T + rows.length * rowH + 24, hgt = 46, vmax = Math.max(...traffic.hours.map(h => h.kmh));
    svg('text', { x: 0, y: y0 + 16, text: 'City traffic speed', style: 'fill:var(--text-2);font-weight:500;font-family:var(--font);font-size:12.5px' }, g);
    svg('text', { x: 0, y: y0 + 32, text: 'km/h by hour of day' }, g);
    for (const h of traffic.hours) {
      const bh = (h.kmh / vmax) * hgt, slow = h.kmh <= 21;
      svg('rect', { x: x(h.hour) + 1.5, y: y0 + hgt - bh, width: x(1) - x(0) - 3, height: bh, rx: 2, fill: slow ? 'var(--road)' : 'var(--lastmile)', opacity: slow ? .85 : .55 }, g);
      if (h.hour % 2 === 1 || slow) svg('text', { x: x(h.hour + .5), y: y0 + hgt - bh - 3, 'text-anchor': 'middle', text: fmt(h.kmh, 0), style: 'font-size:10px' }, g);
    }
  }
  const notes = html('ul', { class: 'when__notes' }, host);
  const li = (t, origin, label) => { const l = html('li', {}, notes); l.appendChild(originTag(origin, label)); html('span', { html: ` ${t}` }, l); };
  li(`Goods are ready at the consolidation hub at <b>${clock(S.goods_ready_h)}</b>. The funicular needs <b>${duration(tf)}</b> for ${Math.round(P['geo.funicular_distance_km'])} km (36 km/h plus the goods lift), so pallets are in the city hub at <b>${clock(S.hub_arrival_h)}</b> and vans start at <b>${clock(S.lastmile_start_h)}</b>.`, 'live');
  li(`Night ban for vehicles over 3.5 t ${clock(b0)}–${clock(b1)}. The model assumes eligible fresh bread and produce qualify for an exemption. A general-freight truck can leave from ${clock(b1)}. Vans up to 3.5 t and cargo bikes may drive at night.`, 'cst', ban?.source_ref ? `CST · ${ban.source_ref}` : undefined);
  li('Old-town pedestrian zones take deliveries 05:00–12:00, some zones in Kreis 4 restrict night driving until 05:30, and unloading must be quiet until 07:00.', 'research');
  li('Delivery windows per shipper are our estimates from opening hours and trade practice; pharmacies get a morning and an afternoon wave.', 'assumption');
  if (traffic) li(`Hour-of-day speeds for routing: ${fmt(Math.max(...traffic.hours.map(h => h.kmh)), 0)} km/h before 06:00, down to ${fmt(Math.min(...traffic.hours.map(h => h.kmh)), 0)} km/h in the evening peak (TomTom Traffic Index 2025). Early windows mean tours run before the jam.`, 'research');
}

// ------------------------------------------------------------------ HOW

function renderHow(host, s, meta) {
  clear(host);
  const res = state.result; if (!res) return;
  const r = res.results, P = res.params;
  const bd = k => Object.fromEntries(res.breakdown[k].map(b => [b.key, b.chf_per_eup]));
  const R = bd('road'), Hc = bd('hub');
  const tf = traced('funicular.transit_min', null, res)?.value ?? 0, tlh = traced('road.linehaul_min', null, res)?.value ?? 0;
  const info = CASE_INFO[s.case_id] || {};
  const veh = id => state.meta.vehicles.find(v => v.id === id)?.label || id;

  const flow = html('div', { class: 'how__flows' }, host);
  const lane = (cls, title, sub) => { const l = html('div', { class: `how__lane how__lane--${cls}` }, flow); html('p', { class: 'how__lanehead', html: `<b>${title}</b> ${sub}` }, l); return html('div', { class: 'how__row' }, l); };
  const node = (row, { t, sub, cls = '', badge = null, val = null }) => {
    const n = html('div', { class: `how__node ${cls}` }, row);
    html('b', { text: t }, n);
    if (sub) html('span', { html: sub }, n);
    if (val) html('em', { class: 'num', html: val }, n);
    if (badge) html('span', { class: 'how__badge', html: badge }, n);
    return n;
  };
  const arrow = (row, text, cls = '') => html('div', { class: `how__arrow ${cls}`, html: `<span>${text}</span>` }, row);

  const a = lane('road', 'Today: direct road logistics', '· no extra handling');
  node(a, { t: 'Consolidation hub', sub: 'Härkingen · truck loaded once', val: chf(R.handling_consol) });
  arrow(a, `direct truck · ${Math.round(P['geo.road_distance_km'])} km · ${duration(tlh)} line haul`, 'how__arrow--long how__arrow--road');
  node(a, { t: 'B2B customers', sub: `${veh(res.choices.road_vehicle)} drives every stop`, val: `${chf(r.road_cost_per_eup)} / pallet` });

  const b = lane('cst', 'CST: tiered chain', '· two extra handling steps');
  node(b, { t: 'Consolidation hub', sub: 'goods bundled into CST containers<br>1 pallet or 2 roll containers', badge: '+1 handling', val: chf(Hc.handling_consol) });
  arrow(b, '', 'how__arrow--cst');
  node(b, { t: 'Freight funicular', sub: `main haul · ${Math.round(P['geo.funicular_distance_km'])} km · ${duration(tf)}`, cls: 'how__node--unknown', val: `X ≤ ${chf(r.mainhaul_max_per_eup)}` });
  arrow(b, '', 'how__arrow--cst');
  node(b, { t: 'Distribution hub', sub: `${s.hub.name.replace('Hub ', '')}<br>unload container ${chf(Hc.container_unload)} + cross-dock ${chf(Hc.handling_dist)}`, badge: '+1 handling', val: chf((Hc.container_unload || 0) + (Hc.handling_dist || 0)) });
  arrow(b, '', 'how__arrow--lm');
  node(b, { t: 'Last mile', sub: 'e-vans · refrigerated e-vans<br>cargo bikes · optional micro-hubs', cls: 'how__node--key', val: chf((Hc.lastmile_km || 0) + (Hc.lastmile_h || 0) + (Hc.night || 0)) });
  arrow(b, '', 'how__arrow--lm');
  node(b, { t: 'B2B customers', sub: 'pharmacies, shops, restaurants', val: `${chf(r.hub_cost_excl_mainhaul_per_eup)} + X` });

  const extra = (Hc.container_unload || 0) + (Hc.handling_dist || 0);
  const p = html('p', { class: 'note how__note' }, host);
  p.appendChild(originTag('live'));
  html('span', { html: ` Per pallet, from the cost model. The handbook's diagram marks one extra handling at each hub. Loading at the consolidation hub costs the same in both chains (${chf(R.handling_consol)}), so what the last mile has to earn back is the unloading of the CST container (its own handling step, our assumption) plus the cross-dock onto the last-mile vehicle: <b>${chf(extra)}</b> per pallet, and the hub space (${chf(Hc.hub_space)}).` }, p);

  const today = html('div', { class: 'how__today' }, host);
  html('h4', { text: 'How these goods travel today' }, today);
  const ul = html('ul', {}, today);
  for (const [k, v] of info.today || []) html('li', { html: `<b>${k}.</b> ${v}` }, ul);
  const base = [...new Set(s.shippers.map(sh => meta.get(sh.shipper_id)?.baseline_vehicle).filter(Boolean))];
  const banned = s.shippers.filter(sh => meta.get(sh.shipper_id)?.night_ban).length;
  html('li', { html: `<b>Road baseline in the model.</b> ${base.map(veh).join(', ')}; the night ban applies to ${banned} of ${s.shippers.length} shippers.` }, ul);
  const t = html('p', { class: 'small muted' }, today);
  t.appendChild(originTag('research', 'existing transport: public sources')); t.appendChild(originTag('assumption', 'baseline vehicle per shipper'));
}
