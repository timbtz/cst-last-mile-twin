import test from 'node:test';
import assert from 'node:assert/strict';
import { corridorCost } from '../src/viz/corridor.js';
import { warehouseProjection } from '../src/viz/warehouse-economics.js';

const inputs = { km: 50, shell: 32, equipment: 400, interest: 0, opex: 2, intensity: 0.02, power: 0.2, wear: 0.8, hours: 16, other: 0, backhaul: 0 };
const capacity = { hourly: 1800, daily: 60000 };
test('monthly recovery and paid returns use both directions once', () => {
  const cost = corridorCost(inputs, 100, 20, 300, capacity);
  assert.equal(cost.capital, 2e9);
  assert.equal(cost.annualFixed, 140e6);
  assert.equal(cost.monthly, (140e6 + 30000) / 12);
  const back = corridorCost({ ...inputs, backhaul: 100 }, 100, 20, 300, capacity);
  assert.equal(back.fee - 1, (cost.fee - 1) / 2);
  const target = corridorCost(inputs, cost.required(25), 20, 300, capacity);
  assert.ok(Math.abs(target.fee - 25) < 1e-9);
});
test('capacity limits apply per direction and across the whole system', () => {
  assert.equal(corridorCost(inputs, 28801, 30, 300, capacity).fee, null);
  assert.equal(corridorCost({ ...inputs, hours: 24, backhaul: 100 }, 31000, 30, 300, capacity).feasible, false);
  assert.equal(corridorCost(inputs, 0, 30, 300, capacity).fee, null);
});
test('derived corridor fee replaces the scenario fee in operator profit', () => {
  const run = { best: { eup_per_day: 10, costs_day: { routing: 500, mainhaul: 250 }, revenue_day: 1000,
    depots: [{}], profit_year: 75000 }, deliverables: { tco: { road_base_per_eup: 90 } } };
  const p = warehouseProjection(run, 0, false, 300, 30);
  assert.equal(p.cost, 80);
  assert.equal(p.annual, 60000);
});

test('5% financing pays off the principal once and marginal cost is independent of volume', () => {
  for (const years of [20, 30]) {
    const settings = { ...inputs, interest: 5 };
    const c = corridorCost(settings, 100, years, 300, capacity);
    assert.equal(c.firstYearInterest, 100e6);
    let balance = c.capital;
    for (let year = 0; year < years; year++) balance = balance * 1.05 - c.annualCapital;
    assert.ok(Math.abs(balance) < 0.01);
    const extra = corridorCost(settings, 101, years, 300, capacity);
    assert.equal(c.energyPerPallet, 0.2);
    assert.equal(c.marginal, 1);
    assert.ok(Math.abs((extra.monthly - c.monthly) * 12 / 300 - c.marginal) < 1e-8);
    assert.equal(c.monthlyFixed, extra.monthlyFixed);
    assert.ok(extra.fee < c.fee);
  }
});
