/**
 * Client for the network-design backend: GET /api/graph (the model's graph) and POST /api/design
 * (PyVRP inside a greedy location search). The default design is pre-computed on the server and
 * shared by every section of the page; other configurations take one to three minutes.
 */
import { get } from './api.js';
import { sharedGraph, snapRoutes } from './tours.js';

export const graphData = () => get('/api/graph');

export async function runDesign(body = {}, signal = undefined) {
  const res = await fetch('/api/design', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ max_depots: 1, ...body }), signal });
  if (!res.ok) {
    let detail = '';
    try { detail = JSON.stringify((await res.json()).detail); } catch { /* not json */ }
    throw new Error(`POST /api/design → ${res.status}${detail ? `: ${detail}` : ''}`);
  }
  return res.json();
}

let defaultPromise = null;
/** The default design (body {}), requested once per page. */
export function defaultDesign() {
  defaultPromise ||= runDesign({}).catch(err => { defaultPromise = null; throw err; });
  return defaultPromise;
}

const snapped = new WeakMap();
/** Tours of a design plan (best or baseline) snapped onto the street graph; cached per plan object. */
export function planTrips(plan) {
  if (!snapped.has(plan)) snapped.set(plan, sharedGraph().then(g => snapRoutes(plan.routes || [], g)));
  return snapped.get(plan);
}

/** Value per day of one objective term (key of GET /api/graph → objective.terms) in a plan. */
export const termValue = (plan, key) => (key === 'revenue' ? plan.revenue_day : plan.costs_day?.[key]);

/** Clock range [h0, h1] that covers every tour of a plan. */
export function planHours(plan) {
  const rs = plan.routes || [];
  if (!rs.length) return [4, 12];
  return [Math.floor(Math.min(...rs.map(r => r.start_h)) * 2) / 2, Math.ceil(Math.max(...rs.map(r => r.end_h)) * 2) / 2];
}
