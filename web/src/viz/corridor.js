import { cityFreight } from './city-demand.js';
import { $, html } from '../lib/dom.js';
import { lineChart, legend } from '../lib/chart.js';
import { chf, fmt } from '../lib/format.js';

// Daily volumes are paid full-pallet equivalents. Each direction has its own hourly limit.
export function corridorCost(inputs, delivered, years, days, capacity, movements = null) {
  const capital = (inputs.km * inputs.shell + inputs.equipment) * 1e6;
  const interest = inputs.interest / 100;
  const annualCapital = capital * (interest ? interest / -Math.expm1(-years * Math.log1p(interest)) : 1 / years);
  const annualOperations = capital * inputs.opex / 100;
  const annualFixed = annualCapital + annualOperations;
  const energyPerPallet = inputs.km * inputs.intensity * inputs.power;
  const marginal = energyPerPallet + inputs.wear;
  const forward = movements?.forward ?? (delivered + inputs.other);
  const reverse = movements?.reverse ?? (forward * inputs.backhaul / 100);
  const volume = forward + reverse;
  const perDirection = capacity.hourly * inputs.hours;
  const feasible = Math.max(forward, reverse) <= perDirection + 1e-7 && volume <= capacity.daily + 1e-7;
  const required = target => target > marginal
    ? annualFixed / ((target - marginal) * days) : null;
  return {
    capital, annualCapital, annualOperations, firstYearInterest: capital * interest, energyPerPallet, marginal,
    annualFixed, monthlyFixed: annualFixed / 12, forward, reverse, volume, feasible,
    monthly: feasible ? (annualFixed + volume * days * marginal) / 12 : null,
    fee: feasible && volume > 0 ? annualFixed / (volume * days) + marginal : null,
    required, perDirection,
  };
}

export function initCorridor(root, redraw) {
  const form = $('form', root);
  form.addEventListener('submit', event => event.preventDefault());
  form.addEventListener('input', redraw);
  const basis = $('#corridor-basis', root);
  basis.addEventListener('change', redraw);
  document.addEventListener('city-freight-change', redraw);
  return function render(runs, days, capacity) {
    const rows = $('#corridor-rows', root);
    const summary = $('#corridor-summary', root);
    const demand = $('#corridor-demand', root);
    const costs = new Map();
    const price = $('#corridor-price',root);
    price.textContent = 'Waiting for the selected freight volume…';
    rows.replaceChildren();
    const calculation = $('#corridor-calculation', root), financing = $('#corridor-financing', root);
    calculation.replaceChildren();
    financing.replaceChildren();
    const chart = $('#corridor-curve', root), key = $('#corridor-terms', root);
    chart.replaceChildren();
    key.replaceChildren();
    const reference = runs.get(1);
    if (!reference) { summary.textContent = 'Waiting for the one-warehouse reference.'; return costs; }
    const market = basis.value === 'market';
    const flows = market ? cityFreight : null;
    for (const name of ['other','backhaul']) form.elements[name].disabled = market;
    demand.textContent = market
      ? 'The selected demand scenario supplies the scheduled pallet movements in each direction. This scenario assumes a paying contract for each scheduled movement. Unserved demand earns no fee.'
      : `The routed case offers ${fmt(reference.demand.offered_eup)} pallets/day. Its one-warehouse plan delivers ${fmt(reference.best.eup_per_day, 1)}. Additional contracts and paying returns are assumptions.`;
    if (!form.checkValidity() || (market && !flows)) { summary.textContent = 'Waiting for valid demand and corridor assumptions.'; return costs; }
    const inputs = Object.fromEntries(Array.from(new FormData(form), ([key, value]) => [key, Number(value)]));
    const base = corridorCost(inputs, reference.best.eup_per_day, 30, days, capacity, flows);
    price.textContent = base.fee == null ? 'No break-even price at this volume.' :
      chf(base.fee)+' per pallet at '+fmt(base.volume)+' paying movements/day over 30 years.';
    const required = base.required(25);
    const maxPaid = market ? flows.available : Math.min(capacity.daily, base.perDirection * (1 + inputs.backhaul / 100));
    const monthly = x => chf(x / 12, 0);
    const line = (heading, body) => {
      const p = html('p', {}, calculation);
      html('strong', { text: heading + ' ' }, p);
      p.append(body);
    };
    line('Construction.', `${fmt(inputs.km)} km × ${chf(inputs.shell)}M/km + ${chf(inputs.equipment, 0)}M in equipment and works = ${chf(base.capital / 1e9, 2)} billion financed.`);
    line('Repayment over 30 years.', `${inputs.interest ? 'Annual payment = investment × r / [1 − (1 + r)⁻³⁰], where r = ' + fmt(inputs.interest, 2) + '% per year.' : 'At zero interest, annual principal repayment = investment ÷ 30.'} The level payment is ${chf(base.annualCapital, 0)}/year. In year one, ${chf(base.firstYearInterest, 0)} is interest on the opening balance and ${chf(base.annualCapital - base.firstYearInterest, 0)} repays principal.${inputs.interest ? ' Interest declines as the balance falls.' : ''}`);
    line('Fixed monthly cost.', `${monthly(base.annualCapital)} financing + ${monthly(base.annualOperations)} fixed operations = ${chf(base.monthlyFixed, 0)}/month on average, including months with no freight.`);
    line('Marginal cost.', `${fmt(inputs.km)} km × ${fmt(inputs.intensity, 3)} kWh/pallet-km × ${chf(inputs.power)}/kWh + ${chf(inputs.wear)} variable wear and service = ${chf(base.marginal)} per additional pallet within available capacity.`);
    if (base.fee != null) {
      line('Break-even price.', `${chf(base.monthlyFixed, 0)} ÷ ${fmt(base.volume * days / 12, 1)} paid pallets/month + ${chf(base.marginal)} = ${chf(base.fee)}/pallet for the one-site reference and selected freight.`);
    }
    if (maxPaid > 0) {
      const averageAt = share => chf(base.annualFixed / (days * maxPaid * share) + base.marginal);
      line('Using the built capacity.', `At the selected operating hours, half utilisation costs ${averageAt(0.5)}/pallet. Full utilisation (${fmt(maxPaid)} paying pallets/day) costs ${averageAt(1)}/pallet. These are throughput scenarios; signed demand determines what can actually run.`);
    }
    for (const rate of [...new Set([3, 4, 5, inputs.interest])].sort((a, b) => a - b)) {
      for (const years of [20, 30]) {
        const c = corridorCost({ ...inputs, interest: rate }, reference.best.eup_per_day, years, days, capacity, flows);
        const tr = html('tr', {}, financing);
        for (const v of [fmt(rate, 2) + '%', years, monthly(c.annualCapital), monthly(c.annualOperations), chf(c.monthlyFixed, 0)]) {
          html('td', { text: String(v) }, tr);
        }
      }
    }
    const target = required === null ? 'Variable cost alone reaches CHF 25/pallet or more.' :
      `To recover costs at CHF 25 over 30 years takes ${fmt(Math.ceil(required))} paid pallet movements/day across both directions${required > maxPaid ? ', above capacity at this operating schedule' : ''}.`;
    summary.textContent = `Investment ${chf(base.capital / 1e9, 2)} billion. ${target} At ${fmt(inputs.hours)} hours/day, each direction can carry up to ${fmt(base.perDirection)} pallets, subject to the ${fmt(capacity.daily)} system-wide daily ceiling.`;
    // Total paid movements on this corridor, holding the chosen return share fixed.
    const volumes = [...new Set([100, 500, 1000, 2000, 5000, 10000, 20000, maxPaid, base.volume])]
      .filter(q => q > 0 && q <= maxPaid).sort((a, b) => a - b);
    const series = [20, 30].map(years => {
      const { annualFixed } = corridorCost(inputs, reference.best.eup_per_day, years, days, capacity, flows);
      return { label: years + ' years', color: years === 20 ? 'var(--road)' : 'var(--accent)',
        points: volumes.map(q => [q, base.marginal + annualFixed / (days * q)]) };
    });
    lineChart(chart, series, { log: true, xLabel: 'Paid pallets/day · both directions (log scale)', yLabel: 'CHF / pallet',
      hlines: [{ y: 25, label: 'CHF 25' }], aria: 'Break-even main-haul charge at different corridor volumes' });
    legend(key, series);
    for (const [sites, run] of [...runs].sort(([a], [b]) => a - b)) {
      const byTerm = new Map();
      for (const years of [20, 30]) {
        const c = corridorCost(inputs, run.best.eup_per_day, years, days, capacity, flows);
        byTerm.set(years, c);
        const row = html('tr', {}, rows);
        for (const value of [sites, years, fmt(c.forward, 1), fmt(c.reverse, 1), chf(c.monthlyFixed, 0),
          chf(c.fee == null ? null : c.fee - c.marginal), chf(c.marginal), c.feasible ? chf(c.monthly, 0) : 'Over capacity', chf(c.fee)]) {
          html('td', { text: String(value) }, row);
        }
      }
      costs.set(sites, byTerm);
    }
    return costs;
  };
}
