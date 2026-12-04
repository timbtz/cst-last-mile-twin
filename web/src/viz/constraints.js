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

function escapeHtml(s) {
  return String(s).replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
}
