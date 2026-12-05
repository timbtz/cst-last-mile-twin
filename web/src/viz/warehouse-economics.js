import { initCorridor } from './corridor.js';
import { $, html } from '../lib/dom.js';
import { defaultDesign } from '../lib/design.js';
import { lineChart, legend } from '../lib/chart.js';
import { chf, fmt } from '../lib/format.js';
import { state } from '../lib/state.js';

const COLORS = ['var(--accent)', 'var(--road)', 'var(--o-derived)'];

// Keep each solver plan's served stops and costs fixed during the price sensitivity.
export function warehouseProjection(run, uplift, indexed, days, fee = run.params.mainhaul_price_chf_eup) {
  const b = run.best;
  const extraRevenue = indexed ? b.revenue_day * uplift : 0;
  const feeDelta = fee * b.eup_per_day - b.costs_day.mainhaul;
  const unitCost = feeDelta + Object.values(b.costs_day).reduce((sum, x) => sum + x, 0);
  return {
    sites: b.depots.length, pallets: b.eup_per_day,
    quote: b.eup_per_day ? (b.revenue_day + extraRevenue) / b.eup_per_day : null,
    cost: b.eup_per_day ? unitCost / b.eup_per_day : null,
    road: b.eup_per_day ? run.deliverables.tco.road_base_per_eup * (1 + uplift) : null,
    annual: b.profit_year + (extraRevenue - feeDelta) * days,
  };
}

export async function initWarehouseEconomics(root) {
  const runs = new Map();
  const uplift = $('#warehouse-uplift', root), contract = $('#warehouse-contract', root);
  const progress = $('#warehouse-progress', root);
  const days = state.meta.parameters.find(p => p.key === 'demand.operating_days_year').value;

  const feeMode = $('#warehouse-fee', root);
  const value = key => state.meta.parameters.find(p => p.key === key).value;
  const capacity = { hourly: value('funicular.eup_per_h_dir'), daily: value('funicular.eup_per_day_system') };
  const renderCorridor = initCorridor($('#corridor-cost', root), draw);
  feeMode.addEventListener('change', draw);
  function draw() {
    const rate = Number(uplift.value) / 100;
    $('#warehouse-uplift-value', root).textContent = fmt(rate * 100) + '%';
    const corridor = renderCorridor(runs, days, capacity);
    const plans = [];
    for (const [sites, run] of [...runs].sort(([a], [b]) => a - b)) {
      const fee = feeMode.value === 'case' ? run.params.mainhaul_price_chf_eup : corridor.get(sites)?.get(Number(feeMode.value))?.fee;
      if (fee != null) plans.push(warehouseProjection(run, rate, contract.value === 'indexed', days, fee));
    }
    if (!plans.length) {
      for (const id of ['warehouse-rows','warehouse-profit-chart','warehouse-road-chart','warehouse-legend','warehouse-road-legend','warehouse-method']) {
        $('#' + id, root).replaceChildren();
      }
      $('#warehouse-conclusion', root).textContent = runs.size ? 'No plan can be priced with these corridor inputs.' : '';
      return;
    }
    const horizon = [...runs.values()][0].params.horizon_years;
    const years = Array.from({ length: horizon + 1 }, (_, year) => year);
    const series = plans.map(p => ({
      label: p.sites === 1 ? '1 warehouse' : p.sites + ' warehouses',
      color: COLORS[p.sites - 1], points: years.map(year => [year, year * p.annual / 1e6]),
    }));
    lineChart($('#warehouse-profit-chart', root), series, {
      xLabel: 'Year', yLabel: 'Cumulative profit · CHF million', aria: 'Cumulative operator profit by warehouse count',
    });
    const key = $('#warehouse-legend', root);
    key.replaceChildren();
    legend(key, series);
    const rows = $('#warehouse-rows', root);
    rows.replaceChildren();
    for (const p of plans) {
      const tr = html('tr', {}, rows);
      for (const value of [p.sites, fmt(p.pallets, 1), chf(p.quote), chf(p.cost), chf(p.road), chf(p.annual, 0)]) {
        html('td', { text: String(value) }, tr);
      }
    }
    const best = plans.reduce((a, b) => a.annual >= b.annual ? a : b);
    const count = best.sites === 1 ? '1 warehouse' : best.sites + ' warehouses';
    const roadChart = $('#warehouse-road-chart', root);
    const roadLegend = $('#warehouse-road-legend', root);
    roadLegend.replaceChildren();
    $('#warehouse-road-caption', root).textContent = `Road versus CST for the ${count} plan`;
    if (best.pallets > 0) {
      const roadBase = runs.get(best.sites).deliverables.tco.road_base_per_eup;
      const scenarios = [0, 25, 50, 75, 100];
      const costs = [
        { label: 'Direct truck', color: 'var(--road)', points: scenarios.map(x => [x, roadBase * (1 + x / 100)]) },
        { label: 'CST incl. main haul', color: 'var(--accent)', points: scenarios.map(x => [x, best.cost]) },
      ];
      lineChart(roadChart, costs, { xLabel: 'Increase in road prices (%)', yLabel: 'CHF / delivered pallet',
        vlines: [{ x: rate * 100, label: fmt(rate * 100) + '%' }], aria: 'Full-chain cost against direct road as road prices rise' });
      legend(roadLegend, costs);
    } else roadChart.textContent = 'No delivered pallets to compare.';
    $('#warehouse-conclusion', root).textContent = `The one-warehouse local operator earns ${chf(best.annual, 0)}/year, or ${chf(best.annual * horizon, 0)} over ${horizon} years at these volumes and prices.`;
    $('#warehouse-method', root).textContent = `Operating projection at ${fmt(days)} delivery days/year and constant volumes. Profit deducts routing, transfers, main haul, rent and annualised investment. Road cost covers each plan’s delivered freight. Fee and price changes re-rank the existing routes at their delivered volumes; the live search below can redesign them.`;
  }

  uplift.addEventListener('input', draw);
  contract.addEventListener('change', draw);
  async function load() {
    progress.textContent = 'Loading the one-warehouse plan…';
    try {
      runs.set(1, await defaultDesign());
      draw();
      progress.textContent = '';
    } catch (error) {
      progress.textContent = error.message + ' ';
      html('button', { type: 'button', class: 'btn btn--sm', text: 'Retry', onclick: load }, progress);
    }
  }
  await load();
}
