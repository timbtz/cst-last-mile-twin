/**
 * Formula panel: an equation from the registry (/api/meta) rendered with KaTeX,
 * followed by each input symbol with its live value and the result, taken from
 * the /api/evaluate trace. Generic, so it never drifts from the backend.
 */
import { html, clear } from './dom.js';
import { auto, withUnit } from './format.js';
import { state, traced } from './state.js';

const tex = (s, inline = true) => {
  if (window.katex) return window.katex.renderToString(s, { displayMode: !inline, throwOnError: false });
  return `<code>${s}</code>`;
};

function lookup(key, scope, result) {
  if (!key || key.includes('*')) return null;
  const P = result.params || {};
  if (key in P) {
    const meta = state.meta?.parameters.find(p => p.key === key);
    return { v: P[key], unit: meta?.unit, origin: meta?.origin };
  }
  const t = traced(key, scope, result) || traced(key, null, result);
  if (t) return { v: t.value, unit: state.meta?.equations.find(e => e.key === key)?.unit, origin: 'derived' };
  const route = result.routes?.[scope === 'lastmile' ? 'lastmile' : 'road'];
  if (key === 'vehicle.var_chf_per_km' && route) return { v: route.c_km, unit: 'CHF/km', origin: 'cst' };
  if (key === 'vehicle.fix_chf_per_h' && route) return { v: route.c_h, unit: 'CHF/h', origin: 'cst' };
  return null;
}

export function formulaPanel(host, eqKey, { scope = null, title = null, extra = null, result = state.result } = {}) {
  clear(host);
  const eq = state.meta?.equations.find(e => e.key === eqKey);
  if (!eq || !result) { html('div', { class: 'empty', text: 'Model not loaded yet.' }, host); return; }
  const entry = traced(eqKey, scope, result) || traced(eqKey, null, result);
  const head = html('div', { class: 'panel__head' }, host);
  html('h4', { text: title || eq.title }, head);
  if (eq.source_ref) html('span', { class: 'tag tag--cst', text: eq.source_ref }, head);
  html('div', { class: 'tex', html: tex(eq.latex, false) }, host);
  const vals = html('div', { class: 'formula-vals' }, host);
  const shown = [];
  for (const [sym, key] of Object.entries(eq.inputs || {})) {
    const l = lookup(key, scope, result);
    if (!l) continue;
    shown.push(l.v);
    html('div', { html: `${tex(sym)} = <b>${withUnit(l.v, l.unit)}</b>`, title: key }, vals);
  }
  if (entry) {
    for (const [k, v] of Object.entries(entry.values || {})) {
      if (typeof v !== 'number' || shown.some(x => Math.abs(x - v) < 1e-9)) continue;
      html('div', { html: `${k.replace(/_/g, ' ')} = <b>${auto(v)}</b>` }, vals);
    }
    html('div', { html: `<span class="accent">result</span> = <b class="accent">${withUnit(entry.value, eq.unit)}</b>` }, vals);
  }
  if (extra) html('p', { class: 'note', html: extra }, host);
  if (eq.description) html('p', { class: 'small muted', text: eq.description }, host);
}
