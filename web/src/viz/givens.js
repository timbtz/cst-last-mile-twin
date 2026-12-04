/** 02 · The givens: a tabbed explorer over the normalised database tables, every value labelled by origin. */
import { $, html, clear, originTag } from '../lib/dom.js';
import { api } from '../lib/api.js';
import { fmt, auto, pct, withUnit } from '../lib/format.js';

const n = (d = 2) => v => (v == null ? '–' : fmt(v, d));
const money = v => (v == null ? '–' : fmt(v, 2));

const TABS = [
  {
    id: 'vehicles', label: 'Vehicles', table: 'vehicle_type',
    caption: 'Full-cost rates per vehicle (driver included in the fixed rate). Capacities in pallets are not in the data pack and are our assumption.',
    cols: [
      { k: 'label', h: 'Vehicle', lbl: r => [r.label, r.label_de] },
      { k: 'payload_t', h: 'Payload t', f: n(2) }, { k: 'purchase_chf', h: 'Price CHF', f: n(0) },
      { k: 'var_chf_per_km', h: 'CHF/km', f: money }, { k: 'fix_chf_per_h', h: 'CHF/h', f: money },
      { k: 'capacity_eup', h: 'EUP', f: n(0), origin: r => r.capacity_origin },
      { k: 'heavy_vehicle', h: '> 3.5 t', f: v => (v ? 'yes · night ban' : 'no') },
    ],
  },
  {
    id: 'surcharges', label: 'Surcharges', table: 'surcharge',
    caption: 'Road surcharges and service fees. Percentages apply to the freight cost.',
    cols: [
      { k: 'label', h: 'Surcharge', lbl: r => [r.label, r.label_de] },
      { k: 'value', h: 'Value', f: (v, r) => (r.kind.startsWith('pct') ? pct(v, 2) : `CHF ${fmt(v, 2)}`) },
      { k: 'kind', h: 'Basis', f: v => v.replace(/_/g, ' ') }, { k: 'applies_to', h: 'Applies to' },
    ],
  },
  {
    id: 'hub', label: 'Hub space', table: 'hub_rent', extra: 'hub_reference_build',
    caption: 'Market rents for logistics space by location, plus CST\'s two reference new-build hubs (±25 %).',
    cols: [
      { k: 'label', h: 'Location', lbl: r => [r.label, r.label_de] },
      { k: 'low_chf_m2_year', h: 'Low CHF/m²·a', f: n(0) }, { k: 'high_chf_m2_year', h: 'High CHF/m²·a', f: n(0) }, { k: 'basis', h: 'Basis' },
    ],
    extraCols: [
      { k: 'hub', h: 'Reference hub', f: v => (v === 'land' ? 'Rural ("Land")' : 'City') },
      { k: 'investment_chf', h: 'Investment CHF', f: n(0) }, { k: 'gross_floor_area_m2', h: 'Floor area m²', f: n(0) },
      { k: 'complementary_area_m2', h: 'Rentable to third parties m²', f: n(0) },
    ],
  },
  {
    id: 'handling', label: 'Handling', table: 'handling_cost_component', extra: 'handling_rate',
    caption: 'Full cost of one transshipment per pallet, by cost type, and market rates by handling form.',
    cols: [
      { k: 'label', h: 'Cost type', lbl: r => [r.label, r.label_de] },
      { k: 'low_chf_eup', h: 'Low CHF/EUP', f: money }, { k: 'high_chf_eup', h: 'High CHF/EUP', f: money },
      { k: 'cost_group', h: 'Group' }, { k: 'is_building', h: 'Building', f: v => (v ? 'yes' : '') },
    ],
    extraCols: [
      { k: 'label', h: 'Handling form', lbl: r => [r.label, r.label_de] },
      { k: 'chf_low', h: 'CHF', f: (v, r) => (v == null ? 'our assumption' : r.chf_high !== v ? `${fmt(v, 2)}–${fmt(r.chf_high, 2)}` : `${fmt(v, 2)}${r.chf_extra_item ? ` + ${fmt(r.chf_extra_item, 2)}/item` : ''}`) },
      { k: 'unit', h: 'Unit' }, { k: 'basis', h: 'Basis', f: v => v.replace(/_/g, ' ') },
    ],
  },
  {
    id: 'funicular', label: 'Funicular & staff', table: 'parameter', filter: r => ['funicular', 'staff', 'vehicle_energy'].includes(r.category) || r.key.startsWith('units.'),
    caption: 'System specs of the freight funicular, hub staff cost and e-truck energy values.',
    cols: [
      { k: 'label', h: 'Parameter', lbl: r => [r.label, r.key] },
      { k: 'value', h: 'Value', f: (v, r) => withUnit(v, r.unit), cls: 'n' },
    ],
  },
  {
    id: 'emissions', label: 'Emissions', table: 'emission_factor', filter: r => !r.distance_class || r.distance_class === '<150 km',
    caption: 'Life-cycle emission factors. Data-pack values plus mobitool v3.1 (urban class, <150 km). Per vehicle-km = per tonne-km × default load.',
    cols: [
      { k: 'label', h: 'Vehicle / energy' },
      { k: 'kg_co2e_per_vkm', h: 'kg CO₂e/vkm', f: n(3) }, { k: 'g_co2e_per_tkm', h: 'g CO₂e/tkm', f: n(1) },
      { k: 'kg_co2e_per_kwh', h: 'kg CO₂e/kWh', f: n(3) }, { k: 'default_load_t', h: 'Load t', f: n(2) },
    ],
  },
  {
    id: 'assumptions', label: 'Our assumptions', table: 'parameter', filter: r => r.origin === 'assumption' || r.origin === 'research',
    caption: 'Everything the data pack does not give us. Each has a range; the cost model lets you move it.',
    cols: [
      { k: 'label', h: 'Assumption', lbl: r => [r.label, r.note || r.key] },
      { k: 'value', h: 'Value', f: (v, r) => withUnit(v, r.unit), cls: 'n' },
      { k: 'low', h: 'Range', f: (v, r) => (v == null ? '–' : `${withUnit(v, r.unit)} … ${withUnit(r.high, r.unit)}`), cls: 'n' },
    ],
  },
  {
    id: 'rules', label: 'Rules', table: 'regulation',
    caption: 'Driving and working-time rules from the data pack.',
    cols: [{ k: 'label', h: 'Rule' }, { k: 'start_time', h: 'From' }, { k: 'end_time', h: 'To' }, { k: 'days', h: 'Days' }, { k: 'effect', h: 'Effect' }],
  },
  {
    id: 'log', label: 'Ingest log', table: 'ingest_log',
    caption: 'What was loaded from which file, with a SHA-256 of the source, so the database is reproducible.',
    cols: [{ k: 'file', h: 'File' }, { k: 'table_name', h: 'Table' }, { k: 'rows', h: 'Rows', f: n(0) }, { k: 'sha256', h: 'SHA-256', f: v => (v.length > 12 ? `${v.slice(0, 12)}…` : v), cls: 'ref' }],
    noOrigin: true,
  },
];

function renderTable(host, rows, cols, opts = {}) {
  const t = html('table', { class: 'tbl' }, host);
  const tr = html('tr', {}, html('thead', {}, t));
  for (const c of cols) html('th', { text: c.h }, tr);
  if (!opts.noOrigin) { html('th', { text: 'Origin' }, tr); html('th', { text: 'Source cell' }, tr); }
  const tb = html('tbody', {}, t);
  for (const r of rows) {
    const row = html('tr', {}, tb);
    for (const c of cols) {
      const v = r[c.k];
      const numeric = typeof v === 'number' && !c.lbl;
      const td = html('td', { class: c.cls || (numeric ? 'n' : '') }, row);
      if (c.lbl) {
        const [a, b] = c.lbl(r);
        td.className = 'lbl';
        td.append(a ?? '');
        if (b && b !== a) html('small', { text: b }, td);
      } else {
        td.textContent = c.f ? c.f(v, r) : (v ?? '–');
      }
      if (c.origin && c.origin(r) && c.origin(r) !== r.origin) { td.append(' '); td.appendChild(originTag(c.origin(r))).classList.add('tag--sm'); }
    }
    if (!opts.noOrigin) {
      const o = html('td', {}, row); o.appendChild(originTag(r.origin || 'cst'));
      html('td', { class: 'ref', text: r.source_ref || '–', title: r.source_id || '' }, row);
    }
  }
}

export async function initGivens(root) {
  const panel = $('#givens-panel', root);
  const tabsEl = $('.tabs', panel), cap = $('.givens__caption', panel), body = $('.givens__table', panel), filter = $('.givens__filter', panel);
  let current = TABS[0];

  async function show(tab) {
    current = tab;
    for (const b of tabsEl.children) b.setAttribute('aria-selected', String(b.dataset.id === tab.id));
    cap.textContent = tab.caption;
    clear(body);
    html('div', { class: 'empty', text: 'Loading…' }, body);
    let rows = await api.table(tab.table);
    if (tab.filter) rows = rows.filter(tab.filter);
    const q = filter.value.trim().toLowerCase();
    if (q) rows = rows.filter(r => JSON.stringify(r).toLowerCase().includes(q));
    clear(body);
    if (!rows.length) html('div', { class: 'empty', text: 'No rows match.' }, body);
    else renderTable(body, rows, tab.cols, tab);
    if (tab.extra) {
      let extra = await api.table(tab.extra);
      if (q) extra = extra.filter(r => JSON.stringify(r).toLowerCase().includes(q));
      html('div', { style: 'height:18px' }, body);
      renderTable(body, extra, tab.extraCols, tab);
    }
  }

  for (const tab of TABS) {
    const b = html('button', { type: 'button', role: 'tab', 'data-id': tab.id, 'aria-selected': 'false', text: tab.label }, tabsEl);
    b.addEventListener('click', () => show(tab).catch(console.error));
    b.addEventListener('keydown', e => {
      if (!['ArrowRight', 'ArrowLeft'].includes(e.key)) return;
      const i = TABS.indexOf(tab), j = (i + (e.key === 'ArrowRight' ? 1 : -1) + TABS.length) % TABS.length;
      tabsEl.children[j].focus(); show(TABS[j]).catch(console.error);
    });
  }
  let t;
  filter.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => show(current).catch(console.error), 150); });
  await show(TABS[0]);
}
