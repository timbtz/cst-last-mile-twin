/**
 * A MapLibre map of Zürich for the main page, in the style of the real-map view (earth.html):
 * same key-less basemaps with their fallback chain (src/earth/basemap.js), dark or light following
 * the page theme. The caller registers one function that (re)adds its layers after every style load.
 */
import { tokens, onThemeChange } from './theme.js';
import { createBasemaps } from '../earth/basemap.js';

export const CITY_VIEW = { center: [8.532, 47.381], zoom: 11.55, pitch: 0, bearing: 0 };
export const isDark = () => getComputedStyle(document.documentElement).colorScheme.includes('dark');
export const cssVar = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
export const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export async function createCityMap(container, { view = CITY_VIEW, controls = true, attributionEl = null, extraAttribution = [] } = {}) {
  if (!window.maplibregl) throw new Error('the map library (MapLibre GL JS) could not be loaded from the CDN');
  const map = new maplibregl.Map({
    container,
    style: { version: 8, sources: {}, layers: [{ id: 'background', type: 'background', paint: { 'background-color': tokens().bg || '#f4f5f1' } }] },
    ...view, maxPitch: 60, minZoom: 7.5, maxZoom: 17,
    attributionControl: false, cooperativeGestures: true, fadeDuration: 0,
  });
  if (controls) map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
  let tileErrors = 0;
  map.on('error', e => { if (++tileErrors <= 2) console.warn('[map] resource failed:', e?.error?.message || e); });

  const renderAttribution = () => { if (attributionEl) attributionEl.innerHTML = basemaps.attributionHtml(extraAttribution); };
  const basemaps = createBasemaps(map, { tokens, onStatus: renderAttribution });
  const wanted = () => (isDark() ? 'dark' : 'swisstopo');

  await new Promise(resolve => (map.loaded() ? resolve() : map.once('load', resolve)));
  let current = wanted();
  await basemaps.use(current);

  let layerFn = null;
  basemaps.onStyle(() => { try { layerFn?.(); } catch (err) { console.error('[map] layers failed', err); } });
  onThemeChange(() => {
    const next = wanted();
    if (next === current) { try { layerFn?.(true); } catch (err) { console.error('[map] layers failed', err); } return; }
    current = next;
    basemaps.use(next);
  });
  new ResizeObserver(() => map.resize()).observe(container);

  return {
    map, basemaps,
    /** Dark basemap in use (aerial/dark), for label and casing colours. */
    darkMap: () => basemaps.state.key === 'dark' || basemaps.state.key === 'aerial',
    /** Register the layer builder; it runs now and after every basemap or theme change. */
    layers(fn) { layerFn = fn; fn(); },
    /** GeoJSON source that survives being re-registered. */
    source(id, data) {
      const src = map.getSource(id);
      if (src) src.setData(data); else map.addSource(id, { type: 'geojson', data });
    },
    move(view, ms = 1400) {
      if (reduced()) map.jumpTo(view); else map.easeTo({ ...view, duration: ms, essential: true });
    },
    fit(bounds, padding = 40, ms = 1400, extra = {}) {
      map.fitBounds(bounds, { padding, duration: reduced() ? 0 : ms, essential: true, maxZoom: 12.5, pitch: 0, bearing: 0, ...extra });
    },
  };
}

export const fc = features => ({ type: 'FeatureCollection', features });
export const point = (lon, lat, properties = {}) => ({ type: 'Feature', properties, geometry: { type: 'Point', coordinates: [lon, lat] } });
export const line = (coordinates, properties = {}) => ({ type: 'Feature', properties, geometry: { type: 'LineString', coordinates } });

/** Bounding box of points {lon, lat} that ignores the outermost 1.5 % on each side (stray addresses). */
export function robustBox(pts, q = 0.015) {
  const xs = pts.map(p => p.lon).sort((a, b) => a - b), ys = pts.map(p => p.lat).sort((a, b) => a - b);
  const lo = Math.floor(q * (xs.length - 1)), hi = Math.ceil((1 - q) * (xs.length - 1));
  return [[xs[lo], ys[lo]], [xs[hi], ys[hi]]];
}
