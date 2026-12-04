/** 01 · The problem: four cards, each with one hard number from the data or the live model. */
import { $, html, clear, originTag, ORIGIN_HELP } from '../lib/dom.js';
import { api } from '../lib/api.js';
import { state, subscribe, traced } from '../lib/state.js';
import { fmt, clock, chf } from '../lib/format.js';

export async function initProblem(root) {
  const [surcharges, regs, comps] = await Promise.all([api.table('surcharge'), api.table('regulation'), api.table('handling_cost_component')]);
  const cong = surcharges.find(s => s.id === 'congestion');
  const ban = regs.find(r => r.id === 'night_ban_heavy');
  const lo = comps.reduce((s, c) => s + c.low_chf_eup, 0), hi = comps.reduce((s, c) => s + c.high_chf_eup, 0);

  const host = $('#problem-cards', root);
  const card = (n, big, unit, title, text, origin, ref) => {
    const c = html('article', { class: 'card problem-card reveal is-in' }, host);
    html('span', { class: 'card__num', text: n }, c);
    const b = html('div', { class: 'big num', html: `${big}${unit ? `<small>${unit}</small>` : ''}` }, c);
    html('h3', { text: title }, c);
    html('p', { html: text }, c);
    const t = originTag(origin, ref ? `${origin === 'cst' ? 'CST' : origin} · ${ref}` : undefined);
    c.appendChild(t);
    return b;
  };

  card('01', `+${fmt(cong.value * 100, 2)}`, '%', 'Congestion costs the truck',
    'The average carrier congestion surcharge in 2025. Traffic jams are a lever that will make the road more expensive.', 'cst', cong.source_ref);
  card('02', `${ban.start_time}–${ban.end_time}`, '', 'Night ban for trucks over 3.5 t',
    'Heavy goods vehicles may not drive at night or on Sundays. The freight funicular runs around the clock.', 'cst', ban.source_ref);
  const win = card('03', '…', 'min', 'Two hours to deliver before 07:00',
    'A truck that leaves at 05:00 loses its line haul to the window. What is left decides how many shops one truck can serve.', 'live');
  card('04', `${fmt(lo, 2)}–${fmt(hi, 2)}`, 'CHF', 'per pallet for each extra handling',
    'Full cost of one transshipment. The hub chain adds two: unloading the CST container and cross-docking onto the last-mile vehicle.', 'cst', '4_Umschlag!A5');

  subscribe(st => {
    const w = traced('road.window_min', null, st.result);
    if (w) win.innerHTML = `${fmt(w.value, 0)}<small>min left</small>`;
  });

  // honesty-label legend
  const leg = $('#origin-legend', root);
  clear(leg);
  html('b', { text: 'How to read the labels:' }, leg);
  for (const o of ['cst', 'derived', 'research', 'assumption', 'live', 'illustrative']) {
    const s = html('span', {}, leg);
    s.appendChild(originTag(o));
    html('span', { class: 'small', text: ` ${ORIGIN_HELP[o]}` }, s);
  }
}
