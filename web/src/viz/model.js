/** 06 · Our approach: the graph model (node/edge types), the SQLite schema (ER), and the equation registry. */
import { $, svg, html, clear, originTag } from '../lib/dom.js';
import { api } from '../lib/api.js';
import { state } from '../lib/state.js';
import { fmt, auto } from '../lib/format.js';

const GROUP = {
  parameter: 'core', vehicle_type: 'core', surcharge: 'core', hub_rent: 'core', hub_reference_build: 'core', handling_cost_component: 'core',
  handling_rate: 'core', emission_factor: 'core', regulation: 'core', equation: 'model', scenario: 'model', scenario_modifier: 'model',
  node: 'graph', edge: 'graph', shipper: 'graph', demand: 'graph', source: 'meta', ingest_log: 'meta',
};

export async function initModel(root) {
  graphModel($('svg.graph-model', root));
  await Promise.all([er(root), equations(root)]);
}

function graphModel(s) {
  s.setAttribute('viewBox', '0 0 960 360');
  const N = {
    ship: { x: 16, y: 150, w: 168, t: 'Shipper / production', sub: 'GSK, bakery, wholesaler' },
    con: { x: 300, y: 150, w: 184, t: 'Consolidation hub', sub: 'Härkingen + 7 sites' },
    dis: { x: 620, y: 24, w: 184, t: 'Distribution hub', sub: '5 Zürich sites' },
    cus: { x: 760, y: 252, w: 184, t: 'Customer', sub: 'shop, pharmacy, café' },
  };
  const defs = svg('defs', {}, s);
  const COL = { rail: 'var(--rail)', cst: 'var(--cst)', lm: 'var(--lastmile)', road: 'var(--road)' };
  for (const [k, c] of Object.entries(COL)) {
    const m = svg('marker', { id: `ar-${k}`, viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: 'auto-start-reverse' }, defs);
    svg('path', { d: 'M0 0 L10 5 L0 10 z', fill: c }, m);
  }
  const edge = (d, k, dash) => svg('path', { d, class: 'gm-edge', stroke: COL[k], 'stroke-dasharray': dash || null, 'marker-end': `url(#ar-${k})` }, s);
  const label = (x, y, lines, anchor = 'middle', strong = true) => lines.forEach((t, i) =>
    svg('text', { x, y: y + i * 15, 'text-anchor': anchor, class: `gm-edge-label ${strong && i === 0 ? 'm' : ''}`, text: t }, s));

  edge('M184 176 L298 176', 'rail', '5 4');
  label(241, 160, ['pre-carriage'], 'middle'); label(241, 198, ['outside boundary'], 'middle', false);
  edge('M470 150 Q520 50 618 46', 'cst');
  label(478, 74, ['freight funicular · 36 km/h', '1,800 EUP/h per direction'], 'end');
  edge('M700 76 Q640 160 486 182', 'cst', '2 4');
  label(612, 148, ['returns, empties (backhaul)'], 'start', false);
  edge('M740 76 Q800 160 846 250', 'lm');
  label(806, 148, ['last mile · van / cargo bike', 'time windows'], 'start');
  edge('M392 202 Q470 300 758 282', 'road');
  label(560, 300, ['direct truck on road edges (A1 …)'], 'middle');

  for (const n of Object.values(N)) {
    const g = svg('g', { class: 'gm-node' }, s);
    svg('rect', { x: n.x, y: n.y, width: n.w, height: 52, rx: 10 }, g);
    svg('text', { x: n.x + 12, y: n.y + 22, text: n.t }, g);
    svg('text', { x: n.x + 12, y: n.y + 40, class: 'sub', text: n.sub }, g);
  }
  svg('text', { x: 16, y: 334, class: 'gm-edge-label', text: 'Every edge: mode · distance · time · cost rate · capacity · CO₂e. What-if modifiers: time +Δ, time ×f, cost ×f, closed.' }, s);
  svg('text', { x: 16, y: 352, class: 'gm-edge-label', text: 'e.g. “Road works on the A1”: name:A1 → time +90 min · “Road prices +20 %”: mode:road → cost ×1.2' }, s);
}

async function er(root) {
  const host = $('.er', root), rowsHost = $('.er__rows', root);
  const schema = await api.schema();
  const btns = [];
  for (const t of schema) {
    const b = html('button', { class: 'er__t', type: 'button', 'aria-pressed': 'false', 'data-group': GROUP[t.table] || 'meta' }, host);
    html('h5', { html: `${t.table}<span>${fmt(t.rows)}</span>` }, b);
    const cols = t.columns.map(c => c.pk ? `<u>${c.name}</u>` : c.name);
    html('p', { html: cols.slice(0, 7).join(' · ') + (cols.length > 7 ? ` · +${cols.length - 7}` : '') }, b);
    if (t.foreign_keys.length) html('p', { class: 'fk', html: t.foreign_keys.map(f => `${f.col} → ${f.ref_table}`).join('<br>') }, b);
    b.addEventListener('click', async () => {
      btns.forEach(x => x.setAttribute('aria-pressed', String(x === b)));
      clear(rowsHost); html('div', { class: 'empty', text: 'Loading…' }, rowsHost);
      const rows = await api.table(t.table, 60);
      clear(rowsHost);
      if (!rows.length) { html('div', { class: 'empty', text: `${t.table} is empty so far (filled by the network / scenario pipeline).` }, rowsHost); return; }
      const keys = Object.keys(rows[0]).slice(0, 10);
      const tbl = html('table', { class: 'tbl' }, rowsHost);
      const hr = html('tr', {}, html('thead', {}, tbl));
      for (const k of keys) html('th', { text: k }, hr);
      const tb = html('tbody', {}, tbl);
      for (const r of rows) {
        const tr = html('tr', {}, tb);
        for (const k of keys) {
          const v = r[k];
          const td = html('td', { class: typeof v === 'number' ? 'n' : '' }, tr);
          if (k === 'origin' && v) td.appendChild(originTag(v));
          else td.textContent = v == null ? '–' : typeof v === 'number' ? auto(v) : String(v).length > 60 ? String(v).slice(0, 58) + '…' : v;
        }
      }
    });
    btns.push(b);
  }
  html('p', { class: 'small muted', html: '<span style="color:var(--o-cst)">■</span> data · <span style="color:var(--o-derived)">■</span> model · <span style="color:var(--cst)">■</span> graph and demand · <span style="color:var(--faint)">■</span> provenance' }, host.parentElement).style.marginTop = '10px';
  btns[0]?.click();
}

async function equations(root) {
  const host = $('.equations', root);
  const eqs = state.meta.equations;
  const NAMES = { result: 'The answer', road: 'Direct truck', route: 'Tours (continuous approximation)', vehicle: 'Vehicles', handling: 'Handling', hub: 'Distribution hub', funicular: 'Freight funicular', time: 'Time', emissions: 'Emissions', staff: 'Staff' };
  const order = ['result', 'road', 'route', 'vehicle', 'handling', 'hub', 'funicular', 'time', 'emissions', 'staff'];
  const cats = [...order.filter(c => eqs.some(e => e.category === c)), ...new Set(eqs.map(e => e.category).filter(c => !order.includes(c)))];
  for (const c of cats) {
    const g = html('details', { class: 'eq-group', open: ['result', 'road', 'hub'].includes(c) }, host);
    html('summary', { html: `<h4>${NAMES[c] || c} · ${eqs.filter(e => e.category === c).length}</h4>` }, g);
    const grid = html('div', { class: 'eq-grid' }, g);
    for (const e of eqs.filter(x => x.category === c)) {
      const card = html('div', { class: 'eq' }, grid);
      html('h5', { html: `${e.title}<code>${e.key}</code>` }, card);
      html('div', { class: 'tex', 'data-tex': e.latex }, card);
      if (e.description) html('p', { text: e.description }, card);
      const m = html('div', { class: 'eq__meta' }, card);
      html('span', { class: 'tag tag--plain', text: e.unit }, m);
      if (e.source_ref) m.appendChild(originTag('cst', e.source_ref));
    }
  }
  window.renderTex?.(host);
  const all = host.closest('details');
  if (all) {
    for (const l of document.querySelectorAll('a[href="#eq-all"]')) l.addEventListener('click', () => { all.open = true; });
    if (location.hash === '#eq-all') all.open = true;
  }
}
