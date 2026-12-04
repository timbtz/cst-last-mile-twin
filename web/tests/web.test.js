import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { fmt, chf, clock, duration, withUnit, auto } from '../src/lib/format.js';
import { normalize, projection, shortestPath, resolveId, polyline, along, bboxOf } from '../src/lib/geo.js';
import { encodeState, decodeState } from '../src/lib/state.js';
import { FALLBACK } from '../src/data/network-fallback.js';
import { sliderSpec } from '../src/viz/cost.js';

const here = p => fileURLToPath(new URL(p, import.meta.url));

test('format: Swiss numbers, money, clock, durations', () => {
  assert.match(fmt(1234.5, 1), /^1['’]234\.5$/);      // ICU may use ' or ’
  assert.equal(chf(60.454), 'CHF 60.45');
  assert.equal(clock(6.8744), '06:52');
  assert.equal(clock(25.5), '01:30');
  assert.equal(duration(125.8), '2 h 06 min');
  assert.equal(duration(45), '45 min');
  assert.equal(auto(20), '20');                     // integers without decimals
  assert.equal(withUnit(7, 'h (clock)'), '07:00');
  assert.equal(withUnit(1, 'on/off'), 'on');
});

test('geo: fallback normalises and every truck destination is reachable by road', () => {
  const g = normalize(FALLBACK, 'fallback');
  assert.ok(g.outline.length >= 1 && g.lakes.length >= 5);
  const hub = g.nodes.find(n => n.id === 'hub_haerkingen');
  assert.equal(hub.kind, 'consolidation_hub');
  for (const c of g.cities.filter(c => c.pop >= 35)) assert.ok(shortestPath(g, 'hub_haerkingen', c.id, ['road']), c.id);
  assert.ok(g.edges.some(e => e.mode === 'cst' && !e.planned));
});

test('geo: real switzerland.json (if present) — lakes with {rings}, population, statuses', { skip: !fs.existsSync(here('../data/geo/switzerland.json')) }, () => {
  const g = normalize(JSON.parse(fs.readFileSync(here('../data/geo/switzerland.json'), 'utf8')));
  assert.ok(g.lakes.length > 5, 'lakes parsed from {name, rings}');
  assert.ok(g.cities.every(c => c.pop > 0), 'pop derived from population');
  assert.ok(g.edges.some(e => e.mode === 'cst' && e.planned), 'planned_network edges are planned');
  assert.ok(g.edges.some(e => e.mode === 'cst' && !e.planned), 'first section is not planned-dashed');
  assert.ok(shortestPath(g, 'hub_haerkingen', 'zurich', ['road']));
  assert.equal(resolveId(g, 'geneva', 'geneve'), 'geneve');
});

test('geo: GeoJSON FeatureCollection input is classified', () => {
  const fc = { type: 'FeatureCollection', features: [
    { type: 'Feature', properties: { kind: 'country' }, geometry: { type: 'Polygon', coordinates: [[[6, 46], [10, 46], [10, 48], [6, 48], [6, 46]]] } },
    { type: 'Feature', properties: { kind: 'lake' }, geometry: { type: 'Polygon', coordinates: [[[8.5, 47.2], [8.6, 47.2], [8.6, 47.3], [8.5, 47.2]]] } },
    { type: 'Feature', properties: { kind: 'city', name: 'Zürich', id: 'zurich' }, geometry: { type: 'Point', coordinates: [8.54, 47.38] } },
    { type: 'Feature', properties: { mode: 'motorway', from: 'a', to: 'b', name: 'A1' }, geometry: { type: 'LineString', coordinates: [[7.8, 47.3], [8.5, 47.4]] } },
  ] };
  const g = normalize(fc);
  assert.equal(g.outline.length, 1); assert.equal(g.lakes.length, 1); assert.equal(g.cities.length, 1);
  assert.equal(g.edges[0].mode, 'road'); assert.equal(g.edges[0].label, 'A1');
});

test('geo: projection fits the bbox and polyline walking works', () => {
  const P = projection([6, 46, 10, 48], 800, 400, 10);
  const [x0, y0] = P([6, 48]), [x1, y1] = P([10, 46]);
  assert.ok(x0 >= 9.9 && y0 >= 9.9 && x1 <= 790.1 && y1 <= 390.1);
  const pl = polyline([[0, 0], [10, 0], [10, 10]]);
  assert.equal(pl.length, 20);
  const p = along(pl, 15); assert.equal(p.x, 10); assert.equal(p.y, 5);
  assert.deepEqual(bboxOf([[1, 2], [3, -1]]), [1, -1, 3, 2]);
});

test('state: URL encoding round-trips', () => {
  const req = { overrides: { 'demand.eup_per_day': 120, 'road.price_factor': 1.2 }, choices: { lastmile_vehicle: 'cargobike_bev' }, scenario: 'a1_works' };
  assert.deepEqual(decodeState(encodeState(req)), req);
  assert.equal(encodeState({ overrides: {}, choices: {}, scenario: 'base' }), '');
  assert.deepEqual(decodeState('not-base64!!'), { overrides: {}, choices: {}, scenario: 'base' });
});

test('cost: slider spec uses log scale for wide ranges and quarter hours for clock times', () => {
  assert.equal(sliderSpec({ low: 5, high: 2000, unit: 'EUP/day' }).log, true);
  assert.equal(sliderSpec({ low: 6, high: 10, unit: 'h (clock)' }).step, 0.25);
  const s = sliderSpec({ low: 0, high: 1, unit: '×' });
  assert.equal(s.log, false); assert.ok(s.step > 0 && s.step <= 0.01);
});
