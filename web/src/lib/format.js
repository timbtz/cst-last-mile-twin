/** Number, money and time formatting (Swiss conventions: 1'234.5). Pure, testable in Node. */

const nf = (d) => new Intl.NumberFormat('de-CH', { minimumFractionDigits: d, maximumFractionDigits: d });

export function fmt(n, digits = 0) {
  if (n == null || Number.isNaN(n)) return '–';
  return nf(digits).format(n);
}

export function chf(n, digits = 2) {
  if (n == null || Number.isNaN(n)) return '–';
  return `CHF ${fmt(n, digits)}`;
}

/** Smart digits: large numbers without decimals, small with more. */
export function auto(n) {
  if (n == null || Number.isNaN(n)) return '–';
  if (Number.isInteger(n)) return fmt(n, 0);
  const a = Math.abs(n);
  if (a >= 1000) return fmt(n, 0);
  if (a >= 100) return fmt(n, 1);
  if (a >= 10) return fmt(n, 2);
  if (a >= 1) return fmt(n, 2);
  if (a === 0) return '0';
  return fmt(n, a < 0.01 ? 4 : 3);
}

/** 6.8744 -> "06:52"; values >= 24 wrap. */
export function clock(h) {
  if (h == null || Number.isNaN(h)) return '–';
  let m = Math.round(h * 60);
  m = ((m % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

/** 125.8 -> "2 h 06 min" ; 45 -> "45 min" */
export function duration(min) {
  if (min == null || Number.isNaN(min)) return '–';
  const m = Math.round(min);
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`;
}

export function pct(x, digits = 1) {
  if (x == null || Number.isNaN(x)) return '–';
  return `${fmt(x * 100, digits)} %`;
}

/** Value with unit, choosing a sensible display for the parameter unit. */
export function withUnit(v, unit) {
  if (v == null) return '–';
  if (unit === 'h (clock)') return clock(v);
  if (unit === 'on/off') return v ? 'on' : 'off';
  if (unit === 'share of gross' || unit === '1/year' || unit === 'share') return pct(v);
  if (unit === '×') return `× ${fmt(v, 2)}`;
  return `${auto(v)} ${unit === '–' ? '' : unit}`.trim();
}
