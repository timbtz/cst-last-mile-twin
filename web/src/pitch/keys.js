/**
 * Presenter keys for the pitch page: move one section at a time, like slides.
 *   next:     →  ↓  Page Down  Space
 *   previous: ←  ↑  Page Up    Shift+Space
 *   first / last: Home / End
 * Every scroll step is one slide; a tall step that runs a clock gets several, so the day advances in jumps; a panel
 * taller than the screen gets one slide per screen. Keys typed into a slider or a field keep their normal meaning.
 */
const SCRUB_SLIDES = 4;                    // stops inside a step that scrubs a clock (the day, the line search, operations)
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Scroll positions of every slide, top to bottom. Measured on each key press, so it follows layout changes. */
function slides() {
  const vh = innerHeight, max = document.documentElement.scrollHeight - vh, ys = [0];
  for (const el of document.querySelectorAll('[data-step], .panel')) {
    if (el.parentElement.closest('[data-step], .panel')) continue;     // a step inside a panel belongs to the panel
    const r = el.getBoundingClientRect(), top = r.top + scrollY;
    if (el.dataset.scrub) {
      // the page maps scroll to the clock by p = (vh/2 - top) / (height - vh/5); land on evenly spaced p
      const span = r.height - vh * 0.2;
      for (let k = 0; k < SCRUB_SLIDES; k++) ys.push(top - vh * 0.5 + span * (k / (SCRUB_SLIDES - 1)) + 2);
    } else if (el.classList.contains('panel')) {
      for (let y = top; y < top + r.height - vh * 0.25; y += vh * 0.9) ys.push(y);
    } else {
      ys.push(top + r.height / 2 - vh / 2);                             // a card step: centred, where it switches on
    }
  }
  const out = [];
  for (const y of ys.map(y => Math.round(Math.max(0, Math.min(max, y)))).sort((a, b) => a - b)) if (!out.length || y - out.at(-1) > 24) out.push(y);
  return out;
}

let target = null, since = 0;
function go(dir) {
  const ys = slides();
  // while a smooth scroll is still running, count from where it is heading, so quick presses add up
  const from = target != null && performance.now() - since < 1200 ? target : scrollY;
  let y;
  if (dir === 'first') y = ys[0];
  else if (dir === 'last') y = ys.at(-1);
  else if (dir > 0) y = ys.find(v => v > from + 8) ?? ys.at(-1);
  else y = [...ys].reverse().find(v => v < from - 8) ?? ys[0];
  target = y; since = performance.now();
  scrollTo({ top: y, behavior: reduced() ? 'auto' : 'smooth' });
}

const NEXT = new Set(['ArrowRight', 'ArrowDown', 'PageDown']), PREV = new Set(['ArrowLeft', 'ArrowUp', 'PageUp']);
addEventListener('keydown', e => {
  if (e.altKey || e.ctrlKey || e.metaKey || e.defaultPrevented) return;
  if (e.target.closest?.('input, textarea, select, [contenteditable=""], [contenteditable="true"]')) return;
  let dir = null;
  if (NEXT.has(e.key) || (e.key === ' ' && !e.shiftKey)) dir = 1;
  else if (PREV.has(e.key) || (e.key === ' ' && e.shiftKey)) dir = -1;
  else if (e.key === 'Home') dir = 'first';
  else if (e.key === 'End') dir = 'last';
  if (dir == null) return;
  e.preventDefault();
  go(dir);
});
