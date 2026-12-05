/**
 * The six business questions of the handbook, each answered with live data:
 * break-even (POST /api/breakeven), main haul, bundling, hub location, load unit, willingness to pay,
 * plus additional revenue sources and the public benefit.
 */
import { $, html, clear, originTag } from '../lib/dom.js';
import { api, latest, routedCase, hubOptions } from '../lib/api.js';
import { state, subscribe, traced } from '../lib/state.js';
import { fmt, chf, pct } from '../lib/format.js';
import { lineChart, legend, hbars } from '../lib/chart.js';
import { caseSel, onCase, caseButtons, CASE_INFO } from '../lib/cases.js';

export async function initQuestions(root) {
  await caseButtons($('.q__switch', root), 'Demand case for the routed answers');
  breakEven($('#q-breakeven', root));
  mainHaul($('#q-mainhaul', root));
  bundling($('#q-bundling', root));
  hubs($('#q-hubs', root));
  await Promise.all([loadUnit($('#q-loadunit', root)), wtp($('#q-wtp', root))]);
  revenue($('#q-revenue', root));
  benefit($('#q-benefit', root));
}

const body = card => $('.qcard__body', card);
const answer = (card, htmlText, bad = false) => { const a = $('.qcard__answer', card); a.innerHTML = htmlText; a.classList.toggle('is-bad', bad); };

/** Button that starts a (possibly slow) solver call once and shows elapsed seconds. */
function solveButton(host, label, run, render) {
  const box = html('div', { class: 'controls' }, host);
  const btn = html('button', { class: 'btn btn--sm', type: 'button', text: label }, box);
  const note = html('span', { class: 'small muted', text: 'PyVRP solve, cached on the server; the first run takes 20–60 s.' }, box);
  const go = async () => {
    btn.disabled = true;
    const t0 = performance.now();
    const timer = setInterval(() => { note.textContent = `Solving… ${Math.round((performance.now() - t0) / 1000)} s`; }, 500);
    try { const out = await run(); clearInterval(timer); box.remove(); render(out); }
    catch (e) { clearInterval(timer); note.textContent = `Not available: ${e.message}`; note.className = 'small'; note.style.color = 'var(--bad)'; btn.disabled = false; }
  };
  btn.addEventListener('click', go);
  return { go, box };
}

// ---------------------------------------------------------------- 1 · break-even

function breakEven(card) {
  const host = body(card);
  html('div', { class: 'empty', text: 'Computing the break-even curves…' }, host);
  const run = latest(req => api.breakeven(req), 350);
  const AX = [
    ['pallets_per_stop', 'Pallets per stop', 'pallets per stop', v => fmt(v, 1), false],
    ['stop_spacing_km', 'Distance between stops', 'km between stops', v => fmt(v, 2), false],
    ['eup_per_day', 'Daily volume', 'pallets per day (log scale)', v => fmt(v, 0), true],
  ];
  subscribe(st => {
    if (!st.result) return;
    run(st.request).then(d => {
      clear(host);
      const X = d.target_x, allX = Object.values(d.curves).flat().map(p => p.x_max);
      answer(card, d.answer, Math.min(...allX) <= 0);
      const kp = html('div', { class: 'be__kpis' }, host);
      const kpi = (v, l) => { const k = html('div', {}, kp); html('b', { class: 'num', text: v }, k); html('span', { html: l }, k); };
      kpi(chf(d.extra_handling_chf_per_eup), 'extra handling per pallet<br>(unload CST container + cross-dock)');
      kpi(chf(d.base.mainhaul_max_per_eup), `X<sub>max</sub> now: ${fmt(d.base.pallets_per_stop, 1)} pallets/stop, ${fmt(d.base.stop_spacing_km, 2)} km apart, ${fmt(d.base.eup_per_day)} pallets/day`);
      kpi(chf(X), 'assumed main-haul price X<br>(slider in the cost model)');
      const grid = html('div', { class: 'be__grid' }, host);
      for (const [key, title, xLabel, f, log] of AX) {
        const c = html('figure', { class: 'be__chart' }, grid);
        const pts = d.curves[key], th = d.thresholds[key];
        const plot = html('div', { class: 'be__plot' }, html('div', { class: 'hscroll' }, c));
        lineChart(plot, [
          { label: 'Direct truck', color: 'var(--road)', points: pts.map(p => [p.x, p.road]) },
          { label: 'Hub chain without main haul', color: 'var(--lastmile)', points: pts.map(p => [p.x, p.chain]) },
          { label: 'X max', color: 'var(--accent)', points: pts.map(p => [p.x, p.x_max]), dash: '6 4', width: 2 },
        ], {
          log, xLabel, yLabel: 'CHF per pallet', band: [0, 1], aria: `${title}: cost per pallet of truck and hub chain, and the maximum main-haul price`,
          hlines: [{ y: X, label: `X = ${fmt(X, 0)}`, color: 'var(--muted)' }],
          vlines: [
            { x: d.base[key], label: `now ${f(d.base[key])}`, color: 'var(--text)' },
            { x: th.recovered_at, label: `handling recovered ${f(th.recovered_at ?? 0)}`, color: 'var(--bad)', dash: '2 2' },
            { x: th.competitive_at, label: `beats truck at X: ${f(th.competitive_at ?? 0)}`, color: 'var(--accent)', dash: '6 3' },
          ],
        });
        const side = th.better_when === 'above' ? ['at or above', 'more', 'fewer'] : ['at or below', 'fewer', 'more'];
        const unit = xLabel.replace(' (log scale)', '');
        const min = Math.min(...pts.map(p => p.x_max)), max = Math.max(...pts.map(p => p.x_max));
        const rec = th.recovered_at != null ? `The extra handling is recovered ${side[0]} <b>${f(th.recovered_at)}</b> ${unit}.`
          : min > 0 ? 'The extra handling is recovered over the whole range.' : 'The extra handling is never recovered in this range.';
        const comp = th.competitive_at != null ? `With the main haul at ${chf(X, 0)} the chain beats the truck ${side[0]} <b>${f(th.competitive_at)}</b> ${unit}.`
          : min >= X ? `Even at ${chf(X, 0)} main haul the chain wins everywhere.` : `At ${chf(X, 0)} main haul the chain does not win anywhere in this range.`;
        const now = pts.reduce((best, p) => (Math.abs(p.x - d.base[key]) < Math.abs(best.x - d.base[key]) ? p : best), pts[0]);
        html('figcaption', { html: `<h4>${title}</h4><p>${rec}</p><p>${comp}</p><p class="muted small">X<sub>max</sub> runs from ${chf(min, 0)} to ${chf(max, 0)} over the range; now ${f(d.base[key])} ${unit} → about ${chf(now.x_max, 0)}.</p>` }, c);
      }
      legend(host, [{ label: 'direct truck', color: 'var(--road)' }, { label: 'hub chain without main haul', color: 'var(--lastmile)' },
        { label: 'gap = X max (also dashed, same scale)', color: 'var(--accent)', dash: true }, { label: 'now', color: 'var(--text)', dash: true }]);
      const n = html('p', { class: 'note' }, host);
      n.appendChild(originTag('live', 'POST /api/breakeven'));
      html('span', { html: ' One input is swept at a time, everything else stays as set in the cost model. Pallets per stop changes the number of stops at constant volume; distance between stops changes the delivery area; daily volume adds customers at constant drop size. The curves follow the jury sliders. Why small drops favour the chain: an 18 t truck that must make many small stops before the deadline needs more trucks, a van fleet from the city hub does not.' }, n);
    }).catch(e => {
      clear(host);
      html('div', { class: 'empty', text: `Break-even endpoint not available yet (POST /api/breakeven): ${e.message}` }, host);
      answer(card, 'Waiting for the break-even endpoint.');
    });
  });
}

// ---------------------------------------------------------------- 2 · main haul

function mainHaul(card) {
  const host = body(card);
  const bars = html('div', {}, host), routed = html('div', { class: 'q__routed' }, host);
  const run = latest(async req => Promise.all(state.meta.scenarios.map(async s => ({ s, r: (await api.evaluate({ ...req, scenario: s.id })).results }))), 400);
  subscribe(st => {
    const res = st.result; if (!res) return;
    const X = res.results.mainhaul_max_per_eup;
    answer(card, X > 0
      ? `Up to <b>${chf(X)}</b> per pallet: that is what the direct truck costs (${chf(res.results.road_cost_per_eup)}) minus everything in the hub chain except the funicular (${chf(res.results.hub_cost_excl_mainhaul_per_eup)}).`
      : `No budget: the hub chain is ${chf(-X)} per pallet above the truck before any main-haul price.`, X <= 0);
    run(st.request).then(rows => {
      clear(bars);
      html('h4', { class: 'q__h', text: 'X max by what-if scenario (cost model, current sliders)' }, bars);
      hbars(bars, rows.map(({ s, r }) => ({ label: s.label, value: r.mainhaul_max_per_eup, text: chf(r.mainhaul_max_per_eup), strong: s.id === st.request.scenario, sub: s.id === 'base' ? null : s.description })));
    }).catch(() => {});
  });
  onCase(id => {
    clear(routed);
    html('h4', { class: 'q__h', text: `Routed portfolio: ${CASE_INFO[id]?.short || id}` }, routed);
    const out = html('div', {}, routed);
    const render = r => {
      const p = r.portfolio;
      hbars(out, [
        { label: 'Direct trucks, each shipper on its own', value: p.road_cost_per_eup, text: chf(p.road_cost_per_eup), color: 'var(--road)' },
        { label: 'Bundled hub chain without main haul (PyVRP tours)', value: p.chain_cost_per_eup, text: chf(p.chain_cost_per_eup), color: 'var(--lastmile)' },
        { label: '<b>X max for the whole portfolio</b>', value: p.mainhaul_max_per_eup, text: chf(p.mainhaul_max_per_eup), strong: true },
      ]);
      html('p', { class: 'small muted', html: `${fmt(p.eup_per_day, 0)} pallets a day, ${fmt(r.n_stops)} stops, ${r.routes.length} routes. Real addresses, assumed volumes.` }, out);
    };
    solveButton(out, 'Solve this case', () => routedCase(id), render);
  });
}

// ---------------------------------------------------------------- 3 · bundling

function bundling(card) {
  const host = body(card);
  onCase(async id => {
    clear(host);
    answer(card, 'More shippers on the same tours raise the drop size and the stop density, so the last-mile cost per pallet falls while each shipper\'s own truck stays as expensive as before.');
    let steps = null;
    try { steps = await api.bundling(id); } catch { /* endpoint not there yet */ }
    if (caseSel.id !== id) return;
    if (steps?.steps?.length) {
      const pts = steps.steps;
      lineChart(html('div', { class: 'q__chart' }, host), [
        { label: 'Separate', color: 'var(--road)', points: pts.map((s, i) => [i + 1, s.cost_per_eup_separate]) },
        { label: 'Bundled', color: 'var(--lastmile)', points: pts.map((s, i) => [i + 1, s.cost_per_eup_bundled]) },
      ], { xLabel: 'shippers on the tours', yLabel: 'CHF per pallet', band: [0, 1], xTicks: pts.map((_, i) => i + 1), aria: 'Cost per pallet as shippers are added, separate and bundled' });
      legend(host, [{ label: 'each shipper on its own tours', color: 'var(--road)' }, { label: 'bundled on shared tours', color: 'var(--lastmile)' }]);
      const t = html('table', { class: 'tbl' }, html('div', { class: 'hscroll' }, host));
      html('tr', { html: '<th>Step</th><th>Pallets/day</th><th>Stops</th><th>Separate</th><th>Bundled</th><th>Saving</th>' }, html('thead', {}, t));
      const tb = html('tbody', {}, t);
      for (const s of pts) html('tr', { html: `<td class="lbl">${s.label}</td><td class="n">${fmt(s.eup_per_day, 0)}</td><td class="n">${fmt(s.stops)}</td><td class="n">${fmt(s.cost_per_eup_separate, 2)}</td><td class="n">${fmt(s.cost_per_eup_bundled, 2)}</td><td class="n">${fmt(s.saving_pct, 0)} %</td>` }, tb);
      const last = pts[pts.length - 1];
      answer(card, `With ${pts.length} shippers on shared tours the hub chain costs <b>${chf(last.cost_per_eup_bundled)}</b> per pallet before the main haul, instead of ${chf(last.cost_per_eup_separate)} when each runs its own last-mile tours (<b>−${fmt(last.saving_pct, 0)} %</b>; last mile alone ${chf(last.lastmile_per_eup_separate)} → ${chf(last.lastmile_per_eup_bundled)}).`);
      if (steps.note) html('p', { class: 'note', text: steps.note }, host);
      return;
    }
    const st = html('p', { class: 'note' }, host);
    st.appendChild(originTag('illustrative', 'step-by-step curve: coming'));
    html('span', { html: ' The endpoint that adds shippers one by one (POST /api/scenario/{case}/bundling) is not built yet. Until then: the two end points from the routed portfolio, each shipper with its own direct trucks against all of them on one bundled chain.' }, st);
    const out = html('div', {}, host);
    const names = await api.scenario(id).then(sc => new Map(sc.shippers.map(x => [x.shipper_id, x.label.split('→')[0].replace(/\(.*?\)/g, '').trim()]))).catch(() => new Map());
    const name = sid => sid.split('+').map(k => names.get(k) || names.get([...names.keys()].find(n => n.endsWith(`:${k}`))) || k.split(':').pop()).join(' + ');
    const render = r => {
      const p = r.portfolio;
      const rows = p.segments.map(s => ({ label: `${name(s.shipper)} alone · ${fmt(s.eup, s.eup < 10 ? 1 : 0)} pallets, ${fmt(s.drops)} drops, ${s.road_vehicles} vehicle(s)`, value: s.road_cost_per_eup, text: chf(s.road_cost_per_eup), color: 'var(--road)' }));
      rows.push({ label: '<b>All shippers bundled through the hub (without main haul)</b>', value: p.chain_cost_per_eup, text: chf(p.chain_cost_per_eup), color: 'var(--lastmile)', strong: true });
      hbars(out, rows);
      const lm = p.chain_parts_chf_day.lastmile / p.eup_per_day;
      answer(card, `Alone, the shippers pay <b>${chf(Math.min(...p.segments.map(s => s.road_cost_per_eup)), 0)}–${chf(Math.max(...p.segments.map(s => s.road_cost_per_eup)), 0)}</b> per pallet by direct truck or van. Bundled through one hub the chain costs <b>${chf(p.chain_cost_per_eup)}</b> per pallet before the main haul (last mile ${chf(lm)}), on ${r.routes.length} shared routes.`);
      html('p', { class: 'small muted', text: 'Chilled and ambient goods share a tour in refrigerated e-vans (+20 % vehicle rate, data pack) or in qualified passive boxes for vaccines.' }, out);
    };
    solveButton(out, 'Solve this case', () => routedCase(id), render);
  });
}

// ---------------------------------------------------------------- 4 · hub location

const IN_CITY = ['hub_zurich_zentrum_nord', 'hub_zurich_zentrum_sued'];

function hubs(card) {
  const host = body(card);
  onCase(id => {
    clear(host);
    answer(card, 'A hub inside the city shortens every stem and lets small vehicles and bikes work; a city-edge hub is cheaper per square metre but pays for it in van hours.');
    const rent = html('p', { class: 'note' }, host);
    api.table('hub_rent').then(rows => {
      const pick = k => rows.find(r => new RegExp(k, 'i').test(`${r.id} ${r.label}`));
      const c = pick('centre|center|innen|city'), e = pick('edge|rand|periph');
      rent.appendChild(originTag('cst', 'rents: 3_Hubflaechen'));
      html('span', { html: ` Market rents per m² and year: ${[c, e].filter(Boolean).map(r => `${r.label} CHF ${fmt(r.low_chf_m2_year)}–${fmt(r.high_chf_m2_year)}`).join(' · ') || rows.map(r => `${r.label} ${fmt(r.low_chf_m2_year)}–${fmt(r.high_chf_m2_year)}`).join(' · ')}. In the model the rent is the slider "Distribution hub rent" (CHF ${fmt(state.result.params['hub.rent_chf_m2_year'])} → ${chf(state.result.breakdown.hub.find(b => b.key === 'hub_space')?.chf_per_eup)} per pallet at the cost-model volume).` }, rent);
    }).catch(() => {});
    const out = html('div', {}, host);
    const render = r => {
      const best = Math.min(...[...r.single, ...r.combined].map(x => x.cost_per_eup));
      const row = x => {
        const inCity = x.hubs.every(h => IN_CITY.includes(h)), multi = x.hubs.length > 1;
        return { label: `${x.label.replace(/Hub Zürich /g, '')} <span class="tag tag--plain tag--sm">${multi ? `${x.hubs.length} hubs` : inCity ? 'in the city' : 'city edge'}</span>`, value: x.cost_per_eup, text: `${chf(x.cost_per_eup)} · ${fmt(x.distance_km, 0)} km · ${x.routes} routes`,
          color: multi ? 'var(--o-derived)' : inCity ? 'var(--cst)' : 'var(--road)', strong: x.cost_per_eup === best };
      };
      html('h4', { class: 'q__h', text: 'Last-mile cost per pallet by arrival hub' }, out);
      hbars(out, [...r.single].sort((a, b) => a.cost_per_eup - b.cost_per_eup).map(row));
      if (r.combined?.length) { html('h4', { class: 'q__h', text: 'Several hubs open at once' }, out); hbars(out, r.combined.map(row), { max: Math.max(...r.single.map(x => x.cost_per_eup)) }); }
      const city = r.single.filter(x => IN_CITY.includes(x.hubs[0])), edge = r.single.filter(x => !IN_CITY.includes(x.hubs[0]));
      if (city.length && edge.length) {
        const avg = a => a.reduce((s, x) => s + x.cost_per_eup, 0) / a.length, km = a => a.reduce((s, x) => s + x.distance_km, 0) / a.length;
        const d = avg(edge) - avg(city);
        const bestSingle = [...r.single].sort((x, y) => x.cost_per_eup - y.cost_per_eup)[0], bestCombo = [...(r.combined || [])].sort((x, y) => x.cost_per_eup - y.cost_per_eup)[0];
        answer(card, `For ${CASE_INFO[id]?.short || id}: from a hub in the city the last mile costs <b>${chf(avg(city))}</b> per pallet, from the city edge <b>${chf(avg(edge))}</b> (${d >= 0 ? '+' : '−'}${chf(Math.abs(d))}, ${fmt(km(edge) - km(city), 0)} more km a day). Best single arrival: <b>${bestSingle.label.replace('Hub Zürich ', '')}</b>${bestCombo && bestCombo.cost_per_eup < bestSingle.cost_per_eup ? `; with several hubs open (${bestCombo.label.toLowerCase()}) it falls to <b>${chf(bestCombo.cost_per_eup)}</b>` : ''}.`);
      }
      html('p', { class: 'small muted', text: `${fmt(r.stops)} stops, ${fmt(r.eup_per_day, 0)} pallets a day. ${r.note || ''} The same fleet at every hub; the rent difference comes on top.` }, out);
    };
    solveButton(out, 'Compare the hubs', () => hubOptions(id), render);
  });
}

// ---------------------------------------------------------------- 5 · load unit

async function loadUnit(card) {
  const host = body(card);
  const rates = await api.table('handling_rate');
  const rate = id => rates.find(r => r.id === id);
  const table = html('div', { class: 'hscroll' }, host), notes = html('div', {}, host);
  subscribe(st => {
    const res = st.result; if (!res) return;
    clear(table);
    const P = res.params;
    const unload = P['handling.cst_container_unload_chf'];
    const full = traced('handling.cost_per_step', 'full', res)?.value, xd = traced('handling.cost_per_step', 'excl_building', res)?.value;
    const move = rate('pallet_move'), cd = rate('cross_dock');
    answer(card, `Roll containers for small drops, Euro pallets for large ones. One CST container holds 1 pallet or 2 roll containers; unloading it is its own handling step at <b>${chf(unload)}</b> per pallet (our assumption), and the cross-dock onto the last-mile vehicle adds <b>${chf(xd)}</b>.`);
    const t = html('table', { class: 'tbl lu' }, table);
    html('tr', { html: '<th>Load unit</th><th>In one CST container</th><th>Last-mile vehicle</th><th>Unload + cross-dock per pallet</th><th>We use it for</th>' }, html('thead', {}, t));
    const tb = html('tbody', {}, t);
    const row = (a, b, c, d, e) => html('tr', { html: `<td class="lbl">${a}</td><td>${b}</td><td>${c}</td><td class="n">${d}</td><td>${e}</td>` }, tb);
    row('Euro pallet<small>1,200 × 800 mm, up to 1 t</small>', '1', 'e-van (5 by floor, 3 at 250 kg each), e-truck 18 t (18)', `${fmt(unload, 2)} + ${fmt(xd, 2)} = <b>${fmt(unload + xd, 2)}</b>`, 'Supermarkets, bakery branches: drops of 1 pallet and more');
    row('Roll container<small>½ pallet, rolls through the shop door</small>', '2', 'e-van, cargo bike (1 per trip: about 165 kg legal payload)', `${fmt(unload, 2)} + ${fmt(xd, 2)} = <b>${fmt(unload + xd, 2)}</b><small> same per pallet; two units to move</small>`, 'Pharmacies, restaurants, convenience shops: drops under 1 pallet');
    row('Micro-hub box<small>swap body parked in the district</small>', 'filled at the hub from pallets or roll containers', 'feeder e-truck to the micro-hub, then cargo bikes', `${fmt(unload, 2)} + ${fmt(xd, 2)} + ${fmt(xd, 2)} = <b>${fmt(unload + 2 * xd, 2)}</b><small> one more handling at the micro-hub</small>`, 'Dense car-free streets (old town, Langstrasse); what-if in the routing section');
    clear(notes);
    const n = html('p', { class: 'note' }, notes);
    n.appendChild(originTag('cst', 'handling: 4_Umschlag'));
    n.append(' ');
    n.appendChild(originTag('assumption', 'CST container unloading'));
    html('span', { html: ` Basis: full cost. One handling step costs ${chf(full)} with the building share and ${chf(xd)} without it (the hub space is charged separately). For comparison, market prices with margin: ${move ? `${move.label.toLowerCase()} CHF ${fmt(move.chf_low, 2)}` : ''}${cd ? `, ${cd.label.toLowerCase()} CHF ${fmt(cd.chf_low, 2)}` : ''}. The data pack gives no rate for unloading the CST container or for chilled handling; both are our assumptions and have sliders.` }, n);
  });
}

// ---------------------------------------------------------------- 6 · willingness to pay

async function wtp(card) {
  const host = body(card);
  const sur = await api.table('surcharge');
  const S = id => sur.find(s => s.id === id);
  const val = s => (s ? (s.kind.startsWith('pct') ? `+${fmt(s.value * 100, 0)} %` : `CHF ${fmt(s.value, 0)}`) : '–');
  answer(card, 'The shipper usually signs the transport contract. Test whether the buyer will pay for the service and whether the receiving site can use it.');
  const anchors = html('div', { class: 'wtp__anchors' }, host);
  html('span', { class: 'small muted', text: 'Published road-service benchmarks in the case data' }, anchors);
  for (const id of ['delivery_by_0800', 'fixed_time_30min', 'time_window_2h', 'slot_booking', 'off_hours', 'refrigerated']) {
    const s = S(id); if (!s) continue;
    anchors.appendChild(originTag('cst', `${s.label}: ${val(s)}${s.kind.includes('shipment') ? ' per shipment' : s.kind === 'pct_hourly_rate' ? ' of hourly rates' : s.kind === 'pct_vehicle_rate' ? ' of vehicle rates' : ''} · ${s.source_ref}`));
  }
  const by08 = S('delivery_by_0800'), w2 = S('time_window_2h'), off = S('off_hours'), ref = S('refrigerated');
  const COLS = ['Tight time window', 'Zero-emission delivery', 'Night / early delivery', 'No storage in the city'];
  const L = { 3: 'high', 2: 'medium', 1: 'low', 0: 'none' };
  const ROWS = [
    ['Pharma wholesaler', 'shipper · pays', [[3, `Pharmacies order twice a day; anchor ${val(w2)} per 2-hour window`], [1, 'Check the wholesaler’s tender criteria'], [1, 'Confirm secure handover and receiving hours'], [2, 'Could replace a regional depot']]],
    ['Pharmacies', 'receiver · benefits', [[3, 'Same-day medicines are the service promise'], [1, 'Nice to have'], [0, 'Check whether unattended receipt is possible'], [3, 'Small back rooms, twice-daily delivery is the stock']]],
    ['Bakery chain', 'shipper and receiver · pays', [[3, `Before opening or the day is lost; anchor ${val(by08)} for delivery by 08:00`], [2, 'Brand value, quiet in residential streets'], [3, `Check avoided morning labour and night receiving costs; benchmark ${val(off)} off-hours`], [1, 'Bakes daily, no stock']]],
    ['Fruit & veg wholesaler', 'shipper · pays', [[2, 'Kitchens need goods before prep'], [1, 'Check the wholesaler’s procurement budget'], [2, `Early drops; refrigerated ${val(ref)}`], [2, 'A city cross-dock saves its own depot']]],
    ['Restaurants', 'receiver · benefits', [[2, 'Before 10:00, staff is cooking afterwards'], [1, 'Menu marketing at best'], [0, 'Closed'], [3, 'No storage space: daily fresh drops']]],
    ['Grocery retailers', 'shipper and receiver · pays', [[2, 'Shelves filled before opening'], [3, 'Test for a priced zero-emission clause in the procurement tender'], [3, 'Night ban is the bottleneck; a hub supplied at night is worth money'], [2, 'Smaller back rooms mean more sales floor']]],
    ['City of Zürich', 'public beneficiary · may co-fund', [[0, '–'], [3, 'Air and climate goals'], [2, 'Only if quiet: e-vans, roll containers on rubber'], [1, 'Frees kerb space, not paid per pallet']]],
  ];
  const t = html('table', { class: 'tbl wtp' }, html('div', { class: 'hscroll' }, host));
  html('tr', { html: `<th>Segment</th>${COLS.map(c => `<th>${c}</th>`).join('')}` }, html('thead', {}, t));
  const tb = html('tbody', {}, t);
  for (const [seg, role, cells] of ROWS) {
    html('tr', { html: `<td class="lbl">${seg}<small>${role}</small></td>${cells.map(([lvl, why]) => `<td class="wtp__c wtp__c--${lvl}"><b>${'●'.repeat(lvl)}${'○'.repeat(3 - lvl)}</b> <span class="sr-only">${L[lvl]}</span>${why}</td>`).join('')}` }, tb);
  }
  const n = html('p', { class: 'note' }, host);
  n.appendChild(originTag('assumption', 'hypotheses, not interviews'));
  html('span', { html: ' ●●● high · ●● medium · ● low · ○ none. The ratings are interview hypotheses. Swiss Post’s published transport terms price a two-hour window at CHF 50 per consignment. At 16 pallets per consignment this is CHF 3.13 per pallet. The CHF 80 by-08:00 tariff would be CHF 5 per pallet. Use one comparable service and the actual consignment size. Verify the payer’s existing invoice, shipment size and acceptance of the proposed fee. For night deliveries deduct receiving costs. For storage count only space the receiver can actually release and savings the payer can capture. For zero-emission delivery check the tender and the actual last-mile vehicle. <a href="https://www.post.ch/-/media/post/gk/dokumente/konditionen-transportlogistik.pdf?la=de">Swiss Post Cargo terms (July 2026), §3</a>.' }, n);
}

// ---------------------------------------------------------------- extra revenue + public benefit

function revenue(host) {
  if (!host) return;
  api.table('hub_reference_build').then(rows => {
    const city = rows.find(r => r.hub === 'city');
    const items = [
      ['Returns and reverse flows', 'The funicular runs both ways. Returns, recyclables and unsold goods ride back in containers that would otherwise return empty.', 'assumption'],
      ['Empties and load-carrier management', 'Pooling, washing and re-issuing roll containers, crates and pallets at the hub. Data-pack anchor: pallet exchange is charged at 4 % of the freight price.', 'cst'],
      ['Renting out hub space', city ? `The CST reference city hub has ${fmt(city.complementary_area_m2)} m² of complementary space out of ${fmt(city.gross_floor_area_m2)} m² (${pct(city.complementary_area_m2 / city.gross_floor_area_m2, 0)}) to let to third parties.` : 'Complementary space in the hub building.', 'cst'],
      ['Services for the municipality', 'Consolidated deliveries to city buildings, schools and construction sites; waste and recycling collection on the return leg.', 'assumption'],
      ['Value-added handling', 'Picking and goods receipt for shippers without a city depot. Data-pack market rates: picking CHF 1.50 for the first item, goods receipt CHF 1.50–2.50 per position.', 'cst'],
    ];
    clear(host);
    for (const [t, d, o] of items) { const li = html('li', {}, host); html('b', { text: t }, li); html('span', { text: ` ${d} ` }, li); li.appendChild(originTag(o)); }
  }).catch(() => {});
}

function benefit(host) {
  if (!host) return;
  subscribe(st => {
    const res = st.result; if (!res) return;
    clear(host);
    const r = res.results, P = res.params, q = P['demand.eup_per_day'], days = P['demand.operating_days_year'];
    const road = res.routes.road, lm = res.routes.lastmile;
    const tile = (v, l, s) => { const d = html('div', { class: 'kpi' }, host); html('div', { class: 'kpi__label', text: l }, d); html('div', { class: 'kpi__value', html: v }, d); html('div', { class: 'kpi__sub', html: s }, d); };
    tile(`${fmt(road.vehicles)}`, 'Heavy trucks off the road per day', `${fmt(road.tours * days)} truck trips a year into the city, replaced by ${lm.vehicles} ${lm.vehicles === 1 ? 'e-van' : 'e-vans'}`);
    tile(`${fmt((road.distance_km - lm.distance_km) * days, 0)} km`, 'Road kilometres avoided per year', `${fmt(road.distance_km, 0)} truck-km a day against ${fmt(lm.distance_km, 0)} van-km`);
    tile(`${fmt(r.road_co2_kg_per_eup, 1)} → ${fmt(r.hub_co2_kg_per_eup, 2)} kg`, 'CO₂e per pallet', `−${fmt((1 - r.hub_co2_kg_per_eup / r.road_co2_kg_per_eup) * 100, 0)} % · ${fmt((r.road_co2_kg_per_eup - r.hub_co2_kg_per_eup) * q * days / 1000, 1)} t CO₂e a year at ${fmt(q)} pallets a day`);
    tile('quiet', 'Noise', 'Electric vans and bikes instead of diesel trucks during the 22:00–07:00 quiet hours (qualitative)');
  });
}
