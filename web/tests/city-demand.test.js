import test from 'node:test';
import assert from 'node:assert/strict';
import { allocateFreight, scheduleFreight, rankArrivals } from '../src/lib/city-demand.js';

const cap = {hourly:1800, daily:60000};
const flow = {direction:'in',quantity:8000,start:8,end:11,service:15,travel:15};

test('directional and shared daily ceilings, including a return-only lane', () => {
  assert.equal(allocateFreight(46400,33600,16,Infinity,cap).volume,57600);
  assert.equal(allocateFreight(50000,50000,24,Infinity,cap).volume,60000);
  assert.equal(allocateFreight(0,3500,16,1000,cap).reverse,1000);
});
test('timed traffic honours operating hours, dock capacity, and the shared warehouse floor', () => {
  assert.equal(scheduleFreight([flow],2,Infinity,cap).volume,0);
  const both = [flow,{...flow,direction:'out'}];
  const fixed = scheduleFreight(both,16,1000,cap);
  assert.ok(Math.abs(fixed.volume-1000)<1e-8);
  assert.ok(Math.abs(fixed.unserved-15000)<1e-8);
  assert.ok(scheduleFreight(both,16,Infinity,cap,2,40).volume<fixed.volume);
  for(const slots of Object.values(fixed.profiles)) assert.ok(slots.every(q=>q<=450));
  assert.equal(scheduleFreight([{...flow,quantity:0}],16,Infinity,cap).idle,57600);
  assert.equal(scheduleFreight([{...flow,quantity:0}],16,0,cap,2,0).volume,0);
});
test('the search picks exactly one closer site for a mapped load',() => {
  const a={lon:8.5,lat:47.4}, b={lon:8.6,lat:47.4};
  const [best]=rankArrivals([b,a],[{points:[a],load:4,pallets:8}]);
  assert.equal(best.lon,a.lon);
});
