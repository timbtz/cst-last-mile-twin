/** 04 · Rules: a 24-hour dial with the time rules, a scrubber, and who may do what at that time. */
import { $, svg, html, clear, arcPath, reducedMotion } from '../lib/dom.js';
import { api } from '../lib/api.js';
import { state, subscribe, effective } from '../lib/state.js';
import { clock } from '../lib/format.js';

const C = 210, frac = h => (((h % 24) + 24) % 24) / 24;

function lastMile(hh, start, deadline) {
  const label = 'Last mile from the Zürich hub', note = `starts ${clock(start)}`;
  if (hh >= start && hh <= deadline) return ['delivering', 'ok', label, note];
  if (hh >= 18 || hh < start) return ['staging', 'warn', label, 'pallets arrive by funicular overnight'];
  return ['done', '', label, note];
}

function truckNow(hh, deadline, tlh, banned) {
  const label = `Truck leaving Härkingen now reaches Zürich before ${clock(deadline)}`, note = `line haul ${Math.round(tlh * 60)} min`;
  if (banned) return ['banned', 'bad', label, note];
  const morning = hh < 12 ? hh : hh - 24;                     // evening hours count towards the next morning
  return morning + tlh <= deadline ? ['in time', 'ok', label, note] : ['too late', 'bad', label, note];
}
const hhmm = s => { const [h, m] = s.split(':').map(Number); return h + m / 60; };

export async function initClock(root) {
  const regs = await api.table('regulation');
  const ban = regs.find(r => r.id === 'night_ban_heavy'), night = regs.find(r => r.id === 'night_work_time_bonus');
  const s = $('svg.clock', root);
  const slider = $('input.slider', root), timeEl = $('[data-clock-time]', root), list = $('.clock-status', root);
  const play = $('[data-clock-play]', root);
  let t = 5;
  const legend = html('div', { class: 'legend clock-legend' }, s.parentElement);

  function rings() {
    const S = state.result?.schedule || {};
    const deadline = effective('demand.deadline_h') ?? 7;
    const lmStart = S.lastmile_start_h ?? effective('route.lastmile_start_h') ?? 4;
    const access = S.motor_access_h ?? effective('city.motor_access_h');
    return [
      { r: 178, a: hhmm(ban.start_time), b: hhmm(ban.end_time), color: 'var(--bad)', label: `Night ban > 3.5 t ${ban.start_time}–${ban.end_time}${S.truck_banned ? '' : ' · exemption assumed'}` },
      { r: 156, a: S.truck_depart_h ?? 5, b: deadline, color: 'var(--road)', label: `Truck window ${clock(S.truck_depart_h ?? 5)}–${clock(deadline)}` },
      { r: 134, a: lmStart, b: deadline, color: 'var(--lastmile)', label: `Last mile ≤ 3.5 t ${clock(lmStart)}–${clock(deadline)}` },
      { r: 112, a: 0, b: 23.999, color: 'var(--cst)', label: 'Funicular runs 24 h' },
      { r: 90, a: hhmm(night.start_time), b: hhmm(night.end_time), color: 'var(--warn)', label: `Night-work bonus +10 % ${night.start_time}–${night.end_time}` },
      ...(Number.isFinite(access) ? [{ r: 68, a: access, b: 11, color: 'var(--o-derived)', label: `City-centre motor access from ${clock(access)}` }] : []),
    ];
  }

  function draw() {
    clear(s);
    svg('circle', { cx: C, cy: C, r: 196, class: 'ring' }, s);
    for (let h = 0; h < 24; h++) {
      const a = frac(h) * 2 * Math.PI - Math.PI / 2, major = h % 3 === 0;
      svg('line', { x1: C + Math.cos(a) * 190, y1: C + Math.sin(a) * 190, x2: C + Math.cos(a) * (major ? 200 : 195), y2: C + Math.sin(a) * (major ? 200 : 195), stroke: 'var(--line-strong)' }, s);
      if (major) svg('text', { x: C + Math.cos(a) * 208, y: C + Math.sin(a) * 208 + 4, 'text-anchor': 'middle', class: 'hour-major', text: String(h).padStart(2, '0') }, s);
    }
    for (const ring of rings()) {
      svg('circle', { cx: C, cy: C, r: ring.r, class: 'ring', 'stroke-width': 1 }, s);
      const el = svg('path', { d: arcPath(C, C, ring.r, frac(ring.a), frac(ring.b) || 1), class: 'arc', stroke: ring.color, 'stroke-width': 14, opacity: .85 }, s);
      svg('title', { text: ring.label }, el);
    }
    const deadline = effective('demand.deadline_h') ?? 7, da = frac(deadline) * 2 * Math.PI - Math.PI / 2;
    svg('line', { x1: C + Math.cos(da) * 60, y1: C + Math.sin(da) * 60, x2: C + Math.cos(da) * 192, y2: C + Math.sin(da) * 192, stroke: 'var(--bad)', 'stroke-width': 2, 'stroke-dasharray': '4 3' }, s);
    const a = frac(t) * 2 * Math.PI - Math.PI / 2;
    svg('line', { x1: C, y1: C, x2: C + Math.cos(a) * 186, y2: C + Math.sin(a) * 186, class: 'hand' }, s);
    svg('circle', { cx: C, cy: C, r: 5, class: 'hub-dot' }, s);
    svg('text', { x: C, y: C + 30, 'text-anchor': 'middle', text: clock(t), style: 'font-size:22px;fill:var(--text);font-weight:600' }, s);
    clear(legend);
    for (const ring of rings()) html('span', { html: `<i style="background:${ring.color};height:8px"></i>${ring.label}` }, legend);
    status();
  }

  function status() {
    timeEl.textContent = clock(t);
    const S = state.result?.schedule || {};
    const hh = ((t % 24) + 24) % 24;
    const inBan = hh >= hhmm(ban.start_time) || hh < hhmm(ban.end_time);
    const nightBonus = hh >= hhmm(night.start_time) || hh < hhmm(night.end_time);
    const deadline = effective('demand.deadline_h') ?? 7;
    const lmStart = S.lastmile_start_h ?? 4;
    const tlh = (state.result?.trace.find(x => x.key === 'road.linehaul_min')?.value ?? 60) / 60;
    const items = [
      [inBan ? (S.truck_banned ? 'banned' : 'exempt') : 'may drive', inBan ? (S.truck_banned ? 'bad' : 'warn') : 'ok', 'Trucks over 3.5 t', inBan && !S.truck_banned ? 'this cost scenario assumes a qualifying load' : ''],
      ['may drive', 'ok', 'Vans and cargo bikes up to 3.5 t', 'subject to local access rules'],
      ['running', 'ok', 'Freight funicular', '1 container every 2 s per direction'],
      [nightBonus ? '+10 %' : 'none', nightBonus ? 'warn' : '', 'Night-work bonus for drivers', ''],
      lastMile(hh, lmStart, deadline),
      truckNow(hh, deadline, tlh, inBan && S.truck_banned),
    ];
    clear(list);
    for (const [st, cls, label, note] of items) {
      const li = html('li', {}, list);
      html('span', { class: `status ${cls ? `status--${cls}` : ''}`, text: st }, li);
      html('span', { html: `${label}${note ? ` <span class="small muted">· ${note}</span>` : ''}` }, li);
    }
  }

  slider.addEventListener('input', () => { t = +slider.value / 60; draw(); });
  let raf = 0;
  play.addEventListener('click', () => {
    cancelAnimationFrame(raf);
    if (reducedMotion()) { t = 5; slider.value = 300; draw(); return; }
    const t0 = performance.now(), from = -4, to = 9;          // 20:00 → 09:00
    const tick = now => {
      const k = Math.min(1, (now - t0) / 9000);
      t = (from + (to - from) * k + 24) % 24; slider.value = Math.round(t * 60); draw();
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
  });
  subscribe(draw);
  draw();
}
