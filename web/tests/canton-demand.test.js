import test from 'node:test';
import assert from 'node:assert/strict';
import { cantonLanes, clusters, dispatchWaves, sectors } from '../src/data/canton-demand.js';
import { scheduleFreight } from '../src/lib/city-demand.js';

const hub={lon:8.50801,lat:47.38961};
const total = xs => xs.reduce((a,b)=>a+b,0);

test('each canton portfolio reconciles to the headline and the subtotal without construction',()=>{
  for (const [scenario,expected] of [25000,35000,45000].entries()) {
    const lanes=cantonLanes(scenario,'all',1,hub);
    assert.equal(new Set(lanes.map(l=>l.cluster.id)).size,4);
    assert.equal(total(lanes.map(l=>l.quantity)),expected);
    assert.equal(total(cantonLanes(scenario,'without-build',1,hub).map(l=>l.quantity)),expected-[5000,10000,15000][scenario]);
    for (const s of sectors) assert.ok(s.scenarios[scenario]>=s.range[0] && s.scenarios[scenario]<=s.range[1]);
  }
  assert.equal(total(cantonLanes(1,'food',.2,hub).map(l=>l.quantity)),2250);
});

test('the scheduled quantities feed whole, capacity-safe orders at four locations',()=>{
  const lanes=cantonLanes(1,'all',1,hub);
  const plan=scheduleFreight(lanes,16,1000,{daily:60000,hourly:1800});
  assert.ok(Math.abs(total(plan.carriedByLane)-1000)<1e-7);
  assert.equal(plan.reverse,0);
  const volumes=[5678.2,58.7,4.9,0];
  const jobs=dispatchWaves(volumes);
  assert.ok(jobs.length<=2*clusters.length);
  for (const [i,q] of volumes.entries()) assert.equal(total(jobs.map(j=>j.loads[i]*j.repeats)),Math.floor(q));
  assert.ok(jobs.every(j=>j.loads.length===4 && j.loads.every(q=>Number.isInteger(q)&&q<=6)));
  assert.deepEqual(dispatchWaves([0,0,0,0]),[]);
});
