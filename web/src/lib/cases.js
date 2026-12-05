/**
 * The demand case the story sections talk about (pharma + bakery + produce, all supermarkets, Coop).
 * One selection shared by the who/when/how intro, the business questions and the operating concept.
 */
import { html } from './dom.js';
import { api } from './api.js';

const listeners = new Set();
export const caseSel = { id: 'zurich' };

export function onCase(fn) { listeners.add(fn); fn(caseSel.id); return () => listeners.delete(fn); }
export function setCase(id) {
  if (id === caseSel.id) return;
  caseSel.id = id;
  for (const fn of listeners) { try { fn(id); } catch (e) { console.error(e); } }
}

/** Short names and facts per case. Facts are research (docs/research), volumes are assumptions. */
export const CASE_INFO = {
  zurich: {
    short: 'Pharma + bakery + produce',
    area: 'City of Zürich, 12 districts',
    products: 'Medicines, vaccines (2–8 °C), bread and pastry, fruit and vegetables (chilled)',
    today: [
      ['Pharma wholesaler', 'Diesel vans from the wholesaler\'s regional centre, twice a day to every pharmacy.'],
      ['Bakery chain', 'The case assumes its bread qualifies for the food exemption on dedicated pre-opening truck routes.'],
      ['Fruit & veg wholesaler', 'Refrigerated trucks to restaurants in the early morning.'],
    ],
  },
  retail_zurich: {
    short: 'All supermarkets by chain',
    area: 'City of Zürich, 166 supermarket locations',
    products: 'Full grocery range: dry food, beverages, chilled and fresh',
    today: [
      ['Every chain on its own', 'Each chain sends 18 t trucks from its own distribution centre: same streets, separate trucks.'],
      ['Migros', 'City stores are served from the Herdern operations centre, which already has a rail siding.'],
    ],
  },
  coop_zurich: {
    short: 'Coop Schafisheim → 89 outlets',
    area: 'City of Zürich, 60 supermarkets and 29 convenience shops',
    products: 'Fresh wave (chilled, frozen, bread), ambient wave (dry food, beverages), convenience',
    today: [
      ['Coop rail shuttle', 'Since 26 June 2025 railCare runs three trains a day from Schafisheim to the Zürich Hardfeld transhipment site; trucks only do the last mile. About 58,000 truck journeys a year avoided.'],
      ['Why it matters', 'Coop already operates a hub chain with two extra handling steps. It is the real benchmark for CST, and Coop is a main shareholder of CST.'],
    ],
  },
};

/** Case switch buttons (aria-pressed), kept in sync with the shared selection. */
export async function caseButtons(host, label = 'Demand case') {
  const cases = await api.cases();
  const order = ['zurich', 'retail_zurich', 'coop_zurich'];
  const sorted = [...cases].sort((a, b) => order.indexOf(a.case_id) - order.indexOf(b.case_id));
  const box = html('div', { class: 'controls case-switch', role: 'group', 'aria-label': label }, host);
  const btns = new Map();
  for (const c of sorted) {
    const b = html('button', { class: 'btn btn--ghost btn--sm', type: 'button', 'aria-pressed': 'false', text: CASE_INFO[c.case_id]?.short || c.title, title: c.title }, box);
    b.addEventListener('click', () => setCase(c.case_id));
    btns.set(c.case_id, b);
  }
  onCase(id => { for (const [k, b] of btns) b.setAttribute('aria-pressed', String(k === id)); });
  return sorted;
}
