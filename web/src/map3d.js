import { createCityMap, cssVar, robustBox } from './lib/citymap.js';
import { graphData, defaultDesign, runDesign, planTrips, planHours } from './lib/design.js';
import { createNetMap, createClock, TYPE_TOKENS, CARRIER_TOKENS, KIND_TOKEN } from './viz/netmap.js';
import { tokens } from './lib/theme.js';
import { fmt, clock } from './lib/format.js';

const FIVE_HUBS = [
  { name: 'Zentrum Nord (Inner)', cost: 62.65, col: '#10b981' },
  { name: 'Zentrum Sud (Inner)', cost: 64.17, col: '#06b6d4' },
  { name: 'Oerlikon (Edge)', cost: 72.54, col: '#f59e0b' },
  { name: 'Zurich Ost (Edge)', cost: 85.77, col: '#f43f5e' },
  { name: 'Zurich Nord (Edge)', cost: 86.45, col: '#f43f5e' }
];

const HUB_ECON = {
  inner_city: { annual_fixed_chf: 731142.0, sublease_net_annual_chf: 471955.0 },
  city_edge: { annual_fixed_chf: 649790.0, sublease_net_annual_chf: 0.0 }
};

function computeReturn(opts) {
  const daily_vol = opts.daily_vol ?? 1200;
  const drop_size = opts.drop_size ?? 2.20;
  const wage = opts.wage ?? 36.51;
  const stem_km = 50.0;
  const congestion_pct = opts.congestion_pct ?? 0.0728;
  const hub_mode = opts.hub_mode ?? 'inner_city';
  const assumed_main_haul = opts.assumed_main_haul ?? 18.0;
  const wf = wage / 36.51;
  const op_days = 300.0;

  const road_drop = Math.max(1.0, Math.min(2.2, drop_size * 0.73));
  const road_pal = Math.min(15.0, Math.max(6.0, 8.1 * road_drop));
  const road_km = 2.0 * stem_km + 18.0;
  const road_h = (2.0 * stem_km / 72.0) + (18.0 / 16.0) + 0.45 + ((road_pal / road_drop) * 0.295) + 0.40;
  const road_eup = (((road_km * 1.36 + road_h * 90.92) * 1.075 + 0.46 * 90.92 * 0.50) * (1.0 + 0.08 + congestion_pct)) / road_pal;

  const consol = 5.20 * (0.62 + 0.38 * wf);
  const unload = 1.73 * (0.65 + 0.35 * wf);
  const staging = 3.60 * (0.58 + 0.42 * wf);
  const chilled = (unload + staging) * 0.20 * 0.375;
  const cfg = HUB_ECON[hub_mode];
  const space = cfg.annual_fixed_chf / (daily_vol * op_days);

  const bike_share = hub_mode === 'inner_city' ? 0.28 : 0.08;
  const van_share = 1.0 - bike_share;
  const van_hr = 27.02 + 42.00 * wf;
  const van_load = Math.min(3.0, Math.max(1.4, 1.18 * drop_size));
  const van_stops = van_load / drop_size;
  const van_km = (hub_mode === 'inner_city' ? 6.2 : 13.0) + Math.max(0.5, van_stops) * (hub_mode === 'inner_city' ? 1.25 : 1.75);
  const van_h = 0.13 + (van_km / (hub_mode === 'inner_city' ? 19.5 : 21.0)) + (van_stops * 0.14) + (0.03 * van_load);
  const van_cost = (van_km * 0.48 + van_h * van_hr) / van_load;

  const bike_km = hub_mode === 'inner_city' ? 4.2 : 8.6;
  const bike_stops = Math.max(1.0, 1.0 / Math.min(1.0, drop_size));
  const bike_h = 0.07 + (bike_km / 18.0) + (bike_stops * 0.13);
  const bike_cost = bike_km * 0.18 + bike_h * (3.60 + wage * 1.10);

  const cst_gross = consol + unload + staging + chilled + space + van_share * van_cost + bike_share * bike_cost + 4.15 * wf + 1.25;
  const max_mh_gross = road_eup - cst_gross;
  const sublease = cfg.sublease_net_annual_chf / (daily_vol * op_days);
  const net_parity = (max_mh_gross + sublease + 2.02) - assumed_main_haul;
  const comm_return = net_parity + 8.45;
  const annual_m = (comm_return * daily_vol * op_days) / 1e6;

  // Wave 1 Restaurant Spotlight
  const g_drop = Math.max(1.0, Math.min(2.0, drop_size * 0.66));
  const g_pal = Math.min(13.5, Math.max(6.0, 8.1 * g_drop));
  const g_h = (2.0 * stem_km / 72.0) + (18.0 / 16.0) + 0.45 + ((g_pal / g_drop) * 0.295) + 0.40;
  const g_road = (((road_km * 1.36 + g_h * 90.92) * 1.11 + 45.46) * (1.0 + 0.08 + congestion_pct)) / g_pal;
  const g_cst = consol + unload + staging + ((unload + staging) * 0.20 * 0.55) + space + van_cost + 6.45 * wf + 1.65;
  const gastro_return = (g_road - g_cst - assumed_main_haul) + 2.00 + 6.00;

  return { road_eup, cst_gross, max_mh_gross, net_parity, comm_return, annual_m, g_road, g_cst, gastro_return };
}

function renderFiveHubBars() {
  const host = document.getElementById('fiveHubBars');
  host.innerHTML = FIVE_HUBS.map(h => {
    const w = Math.round((h.cost / 95) * 100);
    return `<div class="mini-bar-row">
      <span class="lbl">${h.name}</span>
      <div class="mini-bar-track"><div class="mini-bar-fill" style="width:${w}%;background:${h.col};"></div></div>
      <span class="mini-bar-val">CHF ${h.cost.toFixed(1)}</span>
    </div>`;
  }).join('');
}

const sens = { drop_size: 2.2, assumed_main_haul: 18, wage: 36.51, congestion_pct: 0.0728, hub_mode: 'inner_city' };

function refreshSensitivity() {
  const r = computeReturn(sens);
  const kG = document.getElementById('kGastro');
  kG.textContent = `${r.gastro_return >= 0 ? '+' : ''}CHF ${r.gastro_return.toFixed(2)}`;
  kG.className = `kv ${r.gastro_return >= 0 ? 'green' : 'rose'}`;
  document.getElementById('kGastroSub').textContent = `Camion CHF ${r.g_road.toFixed(2)} vs CST CHF ${r.g_cst.toFixed(2)} + tunnel ${sens.assumed_main_haul}`;

  const kC = document.getElementById('kComm');
  kC.textContent = `${r.comm_return >= 0 ? '+' : ''}CHF ${r.comm_return.toFixed(2)}`;
  kC.className = `kv ${r.comm_return >= 0 ? 'green' : 'rose'}`;
  document.getElementById('kAnnual').textContent = `CHF ${r.annual_m.toFixed(2)}M / anno`;

  const kP = document.getElementById('kParity');
  kP.textContent = `${r.net_parity >= 0 ? '+' : ''}CHF ${r.net_parity.toFixed(2)}`;
  kP.className = `kv ${r.net_parity >= 0 ? 'cyan' : 'rose'}`;
  document.getElementById('kMaxMh').textContent = `Max tunnel: CHF ${r.max_mh_gross.toFixed(2)}`;

  // Mini Tornado SVG
  const baseV = r.net_parity;
  const rows = [
    { lbl: 'Drop Size', lo: computeReturn({ ...sens, drop_size: 3.5 }).net_parity, hi: computeReturn({ ...sens, drop_size: 1.2 }).net_parity },
    { lbl: 'Tunnel Fee', lo: computeReturn({ ...sens, assumed_main_haul: 25 }).net_parity, hi: computeReturn({ ...sens, assumed_main_haul: 12 }).net_parity },
    { lbl: 'Hourly Wage', lo: computeReturn({ ...sens, wage: 50 }).net_parity, hi: computeReturn({ ...sens, wage: 30 }).net_parity },
    { lbl: 'Hub Edge/In', lo: computeReturn({ ...sens, hub_mode: 'city_edge' }).net_parity, hi: computeReturn({ ...sens, hub_mode: 'inner_city' }).net_parity },
    { lbl: 'Congestion', lo: computeReturn({ ...sens, congestion_pct: 0.0728 }).net_parity, hi: computeReturn({ ...sens, congestion_pct: 0.25 }).net_parity }
  ];
  const tx = v => 105 + ((Math.max(-5, Math.min(45, v)) + 5) / 50) * 235;
  const bx = tx(baseV);
  let html = `<line x1="${bx}" y1="6" x2="${bx}" y2="122" stroke="#e2e8f0" stroke-dasharray="3 3"/>`;
  rows.forEach((it, i) => {
    const y = 8 + i * 23;
    const xLo = tx(Math.min(it.lo, it.hi)), xHi = tx(Math.max(it.lo, it.hi));
    html += `<text x="2" y="${y + 13}" fill="#cbd5e1" font-size="10" font-weight="600">${it.lbl}</text>`;
    if (xLo < bx) html += `<rect x="${xLo}" y="${y + 3}" width="${Math.max(1, bx - xLo)}" height="13" fill="#f43f5e" rx="2"/>`;
    if (xHi > bx) html += `<rect x="${bx}" y="${y + 3}" width="${Math.max(1, xHi - bx)}" height="13" fill="#10b981" rx="2"/>`;
    html += `<text x="${xHi + 4}" y="${y + 13}" fill="#6ee7b7" font-size="9.5" font-weight="700">+${Math.max(it.lo, it.hi).toFixed(0)}</text>`;
  });
  document.getElementById('svgMiniTornado').innerHTML = html;
}

async function boot() {
  renderFiveHubBars();
  refreshSensitivity();

  const bind = (id, outId, key, fn, mult = 1) => {
    const el = document.getElementById(id);
    el.addEventListener('input', () => {
      sens[key] = parseFloat(el.value) * mult;
      document.getElementById(outId).textContent = fn(parseFloat(el.value));
      refreshSensitivity();
    });
  };
  bind('sDrop', 'vDrop', 'drop_size', v => `${v.toFixed(2)} EUP`);
  bind('sMh', 'vMh', 'assumed_main_haul', v => `CHF ${v}`);
  bind('sWage', 'vWage', 'wage', v => `CHF ${v.toFixed(2)}`);
  bind('sCong', 'vCong', 'congestion_pct', v => `${v.toFixed(1)}%`, 0.01);

  document.getElementById('btnModeInner').onclick = () => {
    sens.hub_mode = 'inner_city';
    document.getElementById('btnModeInner').classList.add('active');
    document.getElementById('btnModeEdge').classList.remove('active');
    refreshSensitivity();
  };
  document.getElementById('btnModeEdge').onclick = () => {
    sens.hub_mode = 'city_edge';
    document.getElementById('btnModeEdge').classList.add('active');
    document.getElementById('btnModeInner').classList.remove('active');
    refreshSensitivity();
  };

  // Boot real 3D MapLibre + PyVRP graph
  const hudStatus = document.getElementById('hudStatus');
  const hudClock = document.getElementById('hudClock');
  const mapEl = document.getElementById('map3d');
  const mapBox = document.getElementById('mapBox');
  const tipEl = document.getElementById('mapTip');

  try {
    const G = await graphData();
    const city = await createCityMap(mapEl, { controls: true });
    const net = createNetMap(city, G, { tipEl, boxEl: mapBox });
    const TYPES = G.customer_types || [];
    const CARRIERS = G.carriers || [];
    const typeVar = id => TYPE_TOKENS[Math.max(0, TYPES.findIndex(t => t.id === id)) % TYPE_TOKENS.length];
    const carrierVar = id => CARRIER_TOKENS[Math.max(0, CARRIERS.findIndex(c => c.id === id)) % CARRIER_TOKENS.length];
    const carrierOf = route => String(route.vehicle_id).split('|')[0];
    const shortName = s => String(s).replace('Hub Zürich ', '').replace('Hub Zurich ', '');

    let is3D = true;
    let currentPlan = null;
    const tripCache = new WeakMap();

    const simClock = createClock({
      el: mapBox,
      range: [4.5, 11.5],
      loopS: 38,
      onTick: t => {
        const active = net.setTime(t);
        hudClock.textContent = clock(t);
        if (currentPlan) {
          hudStatus.textContent = `${currentPlan.depots.length} Hub(s) Active | ${active.length} PyVRP vehicles moving`;
        }
      }
    });

    function moveCamera(plan) {
      if (is3D) {
        const d = plan?.depots?.[0];
        city.move({ center: d ? [(d.lon + 2 * 8.532) / 3, (d.lat + 2 * 47.376) / 3] : [8.528, 47.378], zoom: 13.7, pitch: 60, bearing: -18 }, 1100);
      } else {
        city.fit(robustBox(G.customers), 28, 900, { maxZoom: 12.8 });
      }
    }

    function drawPlan(plan) {
      currentPlan = plan;
      const opened = new Map(plan.depots.map(d => [d.id, d]));
      const maxEup = Math.max(1, ...plan.depots.map(d => d.eup || 0));
      const trips = tripCache.get(plan);
      net.set3d(is3D);
      net.setArrivals(plan.routes);
      net.render({
        cust: c => {
          const served = !!plan.assignment?.[c.id];
          return served ? { color: cssVar(typeVar(c.customer_type)) || '#f59e0b', op: 0.92 } : { color: '#475569', op: 0.22 };
        },
        custNote: c => (plan.assignment?.[c.id] ? `${fmt(plan.delivered_eup_by_stop?.[c.id] ?? c.eup, 2)} EUP delivered` : 'Excluded in this hub plan'),
        depot: d => (opened.has(d.id) ? { fill: '#10b981', stroke: '#ffffff', halo: true } : { fill: cssVar(KIND_TOKEN[d.kind] || '--muted') || '#64748b', stroke: '#0f172a', op: 0.3 }),
        depotNote: d => (opened.has(d.id) ? `OPENED HUB: ${fmt(opened.get(d.id).eup, 0)} EUP/day` : 'Candidate hub (not opened)'),
        columns: d => (opened.has(d.id) ? { h: 120 + 300 * (opened.get(d.id).eup || 0) / maxEup, color: '#10b981' } : null),
        routes: trips ? { trips, color: t => cssVar(carrierVar(carrierOf(t.route))) || '#06b6d4', op: 0.85 } : null,
        clock: true,
        markers: plan.depots.map(d => ({ lon: d.lon, lat: d.lat, text: `${shortName(d.name)} (${fmt(d.eup, 0)} pal/d)`, cls: 'map-chip--hub' }))
      });

      const range = planHours(plan);
      simClock.setRange(range);
      simClock.seek(range[0] + 0.8);
      simClock.enable(true);
      if (!trips) {
        hudStatus.textContent = 'Snapping PyVRP tours to Zurich streets...';
        planTrips(plan).then(res => {
          tripCache.set(plan, res.trips);
          if (currentPlan === plan) drawPlan(plan);
        });
      }
    }

    async function loadScenario(twoHubs) {
      hudStatus.textContent = twoHubs ? 'Loading 2-Hub PyVRP Scale Plan...' : 'Loading 1-Hub PyVRP Phase 1 Plan...';
      document.getElementById('btn1Hub').classList.toggle('active', !twoHubs);
      document.getElementById('btn2Hub').classList.toggle('active', twoHubs);
      document.getElementById('hubWhy').innerHTML = twoHubs
        ? '<strong>Perche 2 hub in Fase 2 (e mai 5):</strong> superati ~1,200 pallet/giorno il 1o hub satura lo spazio. PyVRP apre automaticamente il 2o hub centrale (Zentrum Sud: 969 + 913 = 1,882 pal/g, CHF 3.88M/anno) ma scarta sempre i 3 hub periferici!'
        : '<strong>Perche 1 solo hub oggi:</strong> stare in centro dimezza i km (-46% km e -CHF 10.29/pallet vs periferia), abilita le bici cargo nel Kreis 1 ed evita CHF 512k/anno + CHF 1M per un secondo capannone finche restiamo sotto ~1,200 pallet/giorno.';

      const D = twoHubs ? await runDesign({ max_depots: 2, overrides: { 'mainhaul.price_chf_eup': 10 } }) : await defaultDesign();
      moveCamera(D.best);
      drawPlan(D.best);
    }

    document.getElementById('btn1Hub').onclick = () => loadScenario(false);
    document.getElementById('btn2Hub').onclick = () => loadScenario(true);
    document.getElementById('btn3d').onclick = () => {
      is3D = !is3D;
      document.getElementById('btn3d').textContent = is3D ? '3D View' : '2D View';
      document.getElementById('btn3d').classList.toggle('active', is3D);
      if (currentPlan) { moveCamera(currentPlan); drawPlan(currentPlan); }
    };
    document.getElementById('btnPlay').onclick = () => {
      const next = !simClock.playing;
      simClock.play(next);
      document.getElementById('btnPlay').textContent = next ? 'Pause Routes' : 'Play Routes';
      document.getElementById('btnPlay').classList.toggle('active', next);
    };

    await loadScenario(false);
  } catch (err) {
    hudStatus.textContent = `Map error: ${err.message}`;
  }
}

boot();
