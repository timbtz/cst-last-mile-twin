/**
 * Entry point: theme, nav, reveal, shared model state, and lazy start of each
 * section (each isolated: one failing section never breaks the page).
 */
import { $, $$, html, originLegend } from './lib/dom.js';
import { initTheme } from './lib/theme.js';
import { initState, state } from './lib/state.js';
import { initHero } from './viz/hero.js';
import { initBakeryMetrics, initHeroMap } from './viz/hero-map.js';
import { initSystem } from './viz/system.js';
import { initConfigurator } from './viz/configurator.js';
import { initCityDemand } from './viz/city-demand.js';
import { initGivens } from './viz/givens.js';
import { initCase } from './viz/case.js';
import { initDerive } from './viz/derive.js';
import { initQuestions } from './viz/questions.js';
import { initOperations } from './viz/operations.js';
import { initWarehouseEconomics } from './viz/warehouse-economics.js';
import { initPitch, pitchBundling } from './viz/pitch.js';
import { initPilot } from './viz/pilot.js';
import { initClock } from './viz/clock.js';
import { initConstraints, initVehicleMatrix } from './viz/constraints.js';
import { initModel } from './viz/model.js';
import { initCost } from './viz/cost.js';
import { initRouting } from './viz/routing.js';
import { initVerdict } from './viz/verdict.js';

/* ── KaTeX: render every [data-tex]; fall back to raw TeX if the CDN fails ── */
export function renderTex(root = document) {
  for (const el of $$('[data-tex]', root)) {
    if (el.dataset.rendered === el.dataset.tex) continue;
    if (window.katex) {
      el.classList.remove('tex--raw');
      window.katex.render(el.dataset.tex, el, { displayMode: !el.classList.contains('tex--inline'), throwOnError: false });
      el.dataset.rendered = el.dataset.tex;
    } else {
      el.textContent = el.dataset.tex;      // raw fallback; re-rendered once KaTeX arrives
      el.classList.add('tex--raw');
    }
  }
}
window.renderTex = renderTex;

function initReveal() {
  const io = new IntersectionObserver(entries => {
    for (const e of entries) if (e.isIntersecting) { e.target.classList.add('is-in'); io.unobserve(e.target); }
  }, { rootMargin: '0px 0px -8% 0px' });
  $$('.reveal').forEach(el => io.observe(el));
}

function initNav() {
  const bar = $('.nav__progress span');
  const links = $$('.nav__links a');
  const sections = links.map(a => $(a.getAttribute('href')));
  let ticking = false;
  const onScroll = () => {
    ticking = false;
    const h = document.documentElement;
    bar.style.width = `${(h.scrollTop / Math.max(1, h.scrollHeight - h.clientHeight)) * 100}%`;
    const y = window.innerHeight * 0.35;
    let active = -1;
    sections.forEach((s, i) => { if (s && s.getBoundingClientRect().top < y) active = i; });
    links.forEach((a, i) => a.classList.toggle('is-active', i === active));

  };
  window.addEventListener('scroll', () => { if (!ticking) { ticking = true; requestAnimationFrame(onScroll); } }, { passive: true });
  onScroll();
}

function fail(selector, err) {
  console.error(`[${selector}]`, err);
  const host = $(`${selector} .wrap`) || $(selector);
  if (host) html('div', { class: 'error-box', text: `This section could not load: ${err.message}` }, host);
}

/** Start a section once, shortly before it scrolls into view. */
function lazy(selector, fn) {
  const el = $(selector);
  if (!el) return;
  const io = new IntersectionObserver(([e]) => {
    if (!e.isIntersecting) return;
    io.disconnect();
    Promise.resolve().then(() => fn(el)).catch(err => fail(selector, err));
  }, { rootMargin: '600px 0px' });
  io.observe(el);
}

/** Tab rows that switch between sibling views of one section ([data-views] > button[data-view="id"]). */
function initViews() {
  for (const tabs of $$('[data-views]')) {
    const buttons = $$('button[data-view]', tabs);
    const pick = id => buttons.forEach(b => {
      const on = b.dataset.view === id;
      b.setAttribute('aria-selected', String(on));
      const view = document.getElementById(b.dataset.view);
      if (view) view.hidden = !on;
    });
    buttons.forEach(b => b.addEventListener('click', () => pick(b.dataset.view)));
    const fromHash = () => { const b = buttons.find(x => `#${x.dataset.view}` === location.hash); if (b) pick(b.dataset.view); };
    window.addEventListener('hashchange', fromHash);
    fromHash();
  }
}

async function boot() {
  initTheme($('#theme-toggle'));
  initViews();
  renderTex();
  initReveal();
  initNav();
  try {
    await initState();
  } catch (err) {
    fail('#top', new Error(`model API not reachable (${err.message}). Start it with: uv run uvicorn cst.api:app --port 8650`));
  }
  if (!state.meta) return;
  initCityDemand($('#city-demand'), state.meta.parameters).catch(err => fail('#city-demand', err));
  initBakeryMetrics();
  const replay = $('#local-tour-replay');
  const startReplay = () => {
    if (!replay.open) return;
    replay.removeEventListener('toggle', startReplay);
    initHeroMap(replay).catch(err => fail('#local-tour-replay', err));
  };
  replay.addEventListener('toggle', startReplay);
  startReplay();
  originLegend($('#origin-legend'));
  // The Switzerland network (road, rail, funicular) is context: it starts when its <details> is opened.
  const net = $('#network');
  net?.addEventListener('toggle', () => { if (net.open) initHero(net).catch(err => fail('#network', err)); }, { once: true });
  lazy('#system', initSystem);
  lazy('#configurator', initConfigurator);
  if (new URLSearchParams(location.search).has('c') && !location.hash) {
    $('#configurator').scrollIntoView({ behavior: 'instant' });
  }
  lazy('#givens', initGivens);
  lazy('#case', initCase);
  lazy('#constraints', initClock);
  lazy('#constraints', initConstraints);
  lazy('#constraints', initVehicleMatrix);
  lazy('#economics', initDerive);
  lazy('#model', initModel);
  lazy('#cost', initCost);
  lazy('#routing', initRouting);
  lazy('#questions', initQuestions);
  lazy('#operations', initOperations);
  initPitch();
  lazy('#warehouse-economics', initWarehouseEconomics);
  initPilot($('#pilot'));
  lazy('#pitch-bundle', pitchBundling);
  lazy('#verdict', initVerdict);
}

// KaTeX is a classic `defer` script and may finish after this module; boot does not need it immediately.
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
else boot();
window.addEventListener('load', () => renderTex(), { once: true });
