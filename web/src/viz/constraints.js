/**
 * 04 · Constraints catalogue (GET /api/constraints): every rule of the case, grouped by category,
 * with its value, source and how the model handles it (hard / slider / counting rule / not yet).
 */
import { $, html, clear } from '../lib/dom.js';
import { get } from '../lib/api.js';

const BADGE = {
  hard: { cls: 'tag--live', text: 'enforced' },
  parameter: { cls: 'tag--derived', text: 'slider' },
  accounting: { cls: 'tag--plain', text: 'counting rule' },
  not_yet: { cls: 'tag--assumption', text: 'not modelled yet' },
};

export async function initConstraints(root) {
  const host = $('[data-constraints]', root), count = $('[data-constraints-count]', root);
  if (!host) return;
  let data;
  try { data = await get('/api/constraints'); }
  catch (e) { count.textContent = 'unavailable'; html('div', { class: 'empty', text: 'The constraints endpoint is not available.' }, host); return; }

  const n = data.constraints.length;
  count.textContent = `${n} constraints`;
  const legend = html('div', { class: 'constraints__legend' }, host);
  for (const [k, b] of Object.entries(BADGE)) {
    const it = html('span', { class: 'constraints__legend-item' }, legend);
    html('span', { class: `tag ${b.cls}`, text: b.text }, it);
    html('span', { class: 'small muted', text: ` ${data.counts[k] || 0} · ${data.legend[k]}` }, it);
  }

  const chips = html('div', { class: 'tabs tabs--sm', role: 'tablist', 'aria-label': 'Constraint categories' }, host);
  const list = html('div', { class: 'constraints__list' }, host);
  const cats = ['all', ...Object.keys(data.categories)];
  let active = 'all';
  const buttons = cats.map(c => {
    const b = html('button', { type: 'button', role: 'tab', 'aria-selected': String(c === active),
      text: c === 'all' ? `All (${n})` : `${data.categories[c]} (${data.constraints.filter(x => x.category === c).length})` }, chips);
    b.addEventListener('click', () => { active = c; buttons.forEach((x, i) => x.setAttribute('aria-selected', String(cats[i] === c))); render(); });
    return b;
  });

  function render() {
    clear(list);
    for (const [cat, label] of Object.entries(data.categories)) {
      if (active !== 'all' && active !== cat) continue;
      const items = data.constraints.filter(c => c.category === cat);
      if (!items.length) continue;
      html('h4', { class: 'constraints__cat', text: label }, list);
      for (const c of items) {
        const row = html('div', { class: `constraint constraint--${c.modelled}` }, list);
        const head = html('div', { class: 'constraint__head' }, row);
        html('span', { class: 'constraint__title', text: c.title }, head);
        if (c.value) html('span', { class: 'constraint__value', text: c.value }, head);
        const b = BADGE[c.modelled] || BADGE.accounting;
        html('span', { class: `tag ${b.cls}`, text: b.text }, head);
        html('p', { class: 'constraint__statement', text: c.statement }, row);
        html('p', { class: 'constraint__how', html: `<b>In the model:</b> ${escapeHtml(c.how)}` }, row);
        const meta = html('div', { class: 'constraint__meta' }, row);
        if (c.source) html('span', { class: 'small muted', text: `Source: ${c.source}` }, meta);
        for (const r of c.refs || []) html('code', { class: 'constraint__ref', text: r }, meta);
      }
    }
  }
  render();
}

// ------------- vehicle × constraint matrix (GET /api/vehicles/constraints?kg_per_eup=)
const STATUS = { applies: '●', exempt: '○', conditional: '◐', 'n/a': '—' };
const WEIGHTS = [['Pharma totes', 180], ['Bakery', 250], ['Retail', 300], ['Fruit & veg', 550]];

export async function initVehicleMatrix(root) {
  const host = $('[data-vm-table]', root), wbar = $('[data-vm-weights]', root), tag = $('[data-vm-tag]', root);
  if (!host) return;
  let kg = 250;
  const btns = WEIGHTS.map(([label, w]) => {
    const b = html('button', { type: 'button', role: 'tab', 'aria-selected': String(w === kg), text: `${label} · ${w} kg/EUP` }, wbar);
    b.addEventListener('click', () => { kg = w; btns.forEach((x, i) => x.setAttribute('aria-selected', String(WEIGHTS[i][1] === kg))); load(); });
    return b;
  });
  async function load() {
    let m;
    try { m = await get(`/api/vehicles/constraints?kg_per_eup=${kg}`); }
    catch (e) { tag.textContent = 'unavailable'; clear(host); html('div', { class: 'empty', text: 'Vehicle constraints endpoint not available.' }, host); return; }
    clear(host);
    const t = html('table', { class: 'tbl vm' }, host);
    const hr = html('tr', {}, html('thead', {}, t));
    html('th', { text: 'Rule' }, hr);
    for (const v of m.vehicles) html('th', { class: 'vm__veh', text: v.label }, hr);
    const tb = html('tbody', {}, t);
    for (const rule of m.rules) {
      const tr = html('tr', {}, tb);
      html('td', { class: 'lbl', text: rule.label }, tr);
      for (const v of m.vehicles) {
        const c = v.cells[rule.id];
        const b = BADGE[c.modelled] || BADGE.accounting;
        const td = html('td', { class: `vm__cell vm--${c.status.replace('/', '')}`, title: `${c.status} · ${b.text}` }, tr);
        html('span', { class: 'vm__mark', text: STATUS[c.status] || '' }, td);
        html('span', { class: 'vm__text', text: ` ${c.text}` }, td);
        if (c.modelled === 'not_yet' && c.status !== 'exempt') html('span', { class: 'vm__flag', text: ' not modelled yet' }, td);
      }
    }
    html('p', { class: 'note', text: '● applies · ○ exempt · ◐ conditional (e.g. dedicated loads of qualifying fresh food may travel at night; chilled goods need a refrigerated body).' }, host);
    tag.textContent = `${kg} kg/EUP`;
  }
  load();
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
}
