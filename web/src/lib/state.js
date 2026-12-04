/**
 * Shared model state: the jury's current assumptions (overrides, choices,
 * scenario) and the latest evaluation. Sections subscribe; the cost-model
 * section writes. State round-trips through the URL (?m=…) so a scenario can
 * be shared as a link.
 */
import { api, latest } from './api.js';

const listeners = new Set();
export const state = {
  request: { overrides: {}, choices: {}, scenario: 'base' },
  result: null,
  error: null,
  meta: null,
};

export function encodeState(req) {
  const compact = {};
  if (Object.keys(req.overrides || {}).length) compact.o = req.overrides;
  if (Object.keys(req.choices || {}).length) compact.c = req.choices;
  if (req.scenario && req.scenario !== 'base') compact.s = req.scenario;
  if (!Object.keys(compact).length) return '';
  const json = JSON.stringify(compact);
  const b64 = typeof btoa === 'function' ? btoa(unescape(encodeURIComponent(json))) : Buffer.from(json).toString('base64');
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function decodeState(s) {
  if (!s) return { overrides: {}, choices: {}, scenario: 'base' };
  try {
    const b64 = s.replace(/-/g, '+').replace(/_/g, '/');
    const json = typeof atob === 'function' ? decodeURIComponent(escape(atob(b64))) : Buffer.from(b64, 'base64').toString();
    const c = JSON.parse(json);
    return { overrides: c.o || {}, choices: c.c || {}, scenario: c.s || 'base' };
  } catch {
    return { overrides: {}, choices: {}, scenario: 'base' };
  }
}

export function subscribe(fn) {
  listeners.add(fn);
  if (state.result) fn(state);
  return () => listeners.delete(fn);
}

function emit() { for (const fn of listeners) { try { fn(state); } catch (e) { console.error(e); } } }

function writeUrl() {
  const url = new URL(window.location.href);
  const enc = encodeState(state.request);
  if (enc) url.searchParams.set('m', enc); else url.searchParams.delete('m');
  window.history.replaceState(null, '', url);
}

const run = latest(req => api.evaluate(req), 110);

/** Update the request (partial) and re-evaluate. */
export async function update(patch = {}) {
  state.request = {
    overrides: patch.overrides ?? state.request.overrides,
    choices: patch.choices ?? state.request.choices,
    scenario: patch.scenario ?? state.request.scenario,
  };
  writeUrl();
  try {
    state.result = await run(state.request);
    state.error = null;
  } catch (e) {
    state.error = e;
    console.error(e);
  }
  emit();
  return state.result;
}

export async function initState() {
  state.request = decodeState(new URL(window.location.href).searchParams.get('m'));
  state.meta = await api.meta();
  return update();
}

/** Effective value of a parameter under the current request (override > scenario > base). */
export function effective(key) {
  const meta = state.meta;
  if (!meta) return null;
  if (key in state.request.overrides) return state.request.overrides[key];
  const sc = meta.scenarios.find(s => s.id === state.request.scenario);
  const mod = sc?.modifiers.find(m => m.target === 'parameter' && m.selector === key);
  const p = meta.parameters.find(x => x.key === key);
  if (mod) return mod.field === 'factor' ? p.value * mod.value : mod.value;
  return p?.value ?? null;
}

/** Trace lookup: value of an equation (optionally by scope) from the last evaluation. */
export function traced(key, scope = null, result = state.result) {
  const e = result?.trace.find(t => t.key === key && (scope === null || t.scope === scope));
  return e || null;
}

/** Resolves once the first evaluation is in (for modules that start outside main.js). */
export function whenReady() {
  return new Promise(resolve => {
    if (state.result && state.meta) { resolve(state); return; }
    const off = subscribe(() => { if (state.result && state.meta) { off(); resolve(state); } });
  });
}
