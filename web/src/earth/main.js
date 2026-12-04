/**
 * Real-map second view (earth.html): MapLibre GL JS basemap + deck.gl overlay.
 * Two scenes share one map: Switzerland (network graph) and Zürich (last mile on streets).
 * Libraries come from the CDN as globals (maplibregl, deck); everything else is plain ES modules.
 */
import { initTheme, tokens, onThemeChange } from '../lib/theme.js';
import { createBasemaps, BASEMAPS } from './basemap.js';
import { h, segmented } from './util.js';

const $ = sel => document.querySelector(sel);

function fatal(message) {
  $('#earth-map').append(h('div.error-box.earth-fatal', { html: `${message}<br><a href="index.html">Back to the stylised map</a>` }));
}

async function boot() {
  initTheme($('#theme-toggle'));
  if (!window.maplibregl || !window.deck) {
    fatal('The map libraries (MapLibre GL JS, deck.gl) could not be loaded from the CDN. This view needs an internet connection.');
    return;
  }
  const isDark = () => getComputedStyle(document.documentElement).colorScheme.includes('dark');
  let themeKey = 0;

  const map = new maplibregl.Map({
    container: 'earth-map',
    style: { version: 8, sources: {}, layers: [{ id: 'background', type: 'background', paint: { 'background-color': tokens().bg || '#f4f5f1' } }] },
    center: [8.22, 46.86], zoom: 7.2, pitch: 0, maxPitch: 75,
    attributionControl: false, hash: false,
  });
  map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'top-right');
  map.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-right');
  const overlay = new deck.MapboxOverlay({ interleaved: false, layers: [] });
  map.addControl(overlay);

  // tooltip shared by MapLibre and deck.gl hovers
  const tipEl = $('#earth-tooltip');
  const tooltip = {
    show(html, x, y) {
      tipEl.innerHTML = html;
      tipEl.hidden = false;
      const box = $('#earth-map').getBoundingClientRect();
      const w = tipEl.offsetWidth, hgt = tipEl.offsetHeight;
      tipEl.style.left = `${Math.max(8, Math.min(box.width - w - 8, x + 14))}px`;
      tipEl.style.top = `${Math.max(8, Math.min(box.height - hgt - 8, y + 14))}px`;
    },
    hide() { tipEl.hidden = true; },
  };

  // tile problems must never break the page: note them once in the status chip
  let tileErrors = 0;
  map.on('error', e => {
    tileErrors++;
    if (tileErrors <= 3) console.warn('[earth] map resource failed:', e?.error?.message || e);
    $('#earth-note').textContent = 'some map tiles failed to load';
    $('#earth-note').hidden = false;
  });

  let scene = null;
  const scenes = {};
  const renderAttribution = () => {
    $('#earth-attribution').innerHTML = basemaps.attributionHtml(scene?.attribution || []);
  };
  const basemaps = createBasemaps(map, {
    tokens,
    onStatus: state => {
      baseSeg.set(state.key);
      const note = $('#earth-note');
      note.textContent = state.note; note.hidden = !state.note;
      renderAttribution();
    },
  });
  const baseSeg = segmented(
    ['swisstopo', 'aerial', 'streets', 'dark'].map(k => ({ value: k, label: BASEMAPS[k].label, title: BASEMAPS[k].title })),
    null, key => basemaps.use(key), 'Basemap');
  $('#earth-basemaps').append(baseSeg.el);

  const ctx = { map, basemaps, tokens, tooltip, themeKey: () => themeKey };

  await new Promise(resolve => (map.loaded() ? resolve() : map.once('load', resolve)));
  await basemaps.use(isDark() ? 'dark' : 'swisstopo');

  // ── scenes ──
  const loaders = {
    switzerland: () => import('./swiss.js').then(m => m.createSwissScene(ctx)),
    zurich: () => import('./zurich.js').then(m => m.createZurichScene(ctx)),
  };
  let switching = 0;
  async function show(id) {
    const my = ++switching;
    for (const b of document.querySelectorAll('[data-scene]')) b.setAttribute('aria-pressed', String(b.dataset.scene === id));
    const panel = $('#earth-panel-body');
    if (!scenes[id]) {
      panel.replaceChildren(h('p.small.muted', { text: id === 'zurich' ? 'Loading street graph and solver tours…' : 'Loading network…' }));
      try { scenes[id] = await loaders[id](); } catch (err) {
        console.error('[earth] scene failed', err);
        panel.replaceChildren(h('div.error-box', { text: `Could not load this scene: ${err.message || err}` }));
        return;
      }
    }
    if (my !== switching) return;
    scene?.leave();
    scene = scenes[id];
    panel.replaceChildren(scene.panel);
    $('#earth-legend').innerHTML = scene.legend;
    renderAttribution();
    try { history.replaceState(null, '', `#${id}`); } catch { /* file:// */ }
    await scene.enter();
    renderAttribution();
  }
  for (const b of document.querySelectorAll('[data-scene]')) b.addEventListener('click', () => show(b.dataset.scene));

  window.addEventListener('hashchange', () => {
    const id = location.hash.slice(1);
    if (loaders[id] && scene?.id !== id) show(id);
  });

  // panel collapse (small screens)
  $('#earth-panel-toggle').addEventListener('click', () => {
    const open = $('#earth-panel').classList.toggle('is-collapsed') === false;
    $('#earth-panel-toggle').setAttribute('aria-expanded', String(open));
    $('#earth-panel-toggle').textContent = open ? 'Hide' : 'Controls';
  });

  // animation on/off (off by default with prefers-reduced-motion)
  let animate = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const animBtn = $('#earth-animate');
  const syncAnim = () => { animBtn.setAttribute('aria-pressed', String(animate)); animBtn.textContent = animate ? 'Animation on' : 'Animation off'; };
  animBtn.addEventListener('click', () => { animate = !animate; syncAnim(); });
  syncAnim();

  onThemeChange(() => {
    themeKey++;
    for (const s of Object.values(scenes)) { try { s.restyle(); } catch (err) { console.warn(err); } }
  });

  let last = performance.now();
  function tick(now) {
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (scene && !document.hidden) {
      try { overlay.setProps({ layers: scene.frame(animate ? dt : 0) }); } catch (err) {
        if (!tick.warned) { tick.warned = true; console.error('[earth] frame failed', err); }
      }
    }
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);

  await show(location.hash === '#zurich' ? 'zurich' : 'switzerland');
  window.__earth = { map, basemaps, scenes, show };     // handy for demos and debugging in the console
}

boot().catch(err => { console.error('[earth] boot failed', err); fatal(`The real-map view could not start: ${err.message || err}`); });
