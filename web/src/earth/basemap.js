/**
 * Basemap handling for the MapLibre view: key-less styles with a fallback chain,
 * 3D terrain (Terrarium DEM), 3D buildings and the attribution line.
 *
 * No API keys, no accounts: swisstopo (vector tiles + SWISSIMAGE WMTS), OpenFreeMap,
 * Mapterhorn terrain (AWS Terrain Tiles as backup).
 */
import { fetchJson } from './util.js';

const OSM = '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors';
const OFM = `<a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a> © <a href="https://www.openmaptiles.org/" target="_blank" rel="noopener">OpenMapTiles</a>, data ${OSM}`;
const SWISSTOPO = '© <a href="https://www.swisstopo.admin.ch/" target="_blank" rel="noopener">swisstopo</a>';

export const BASEMAPS = {
  swisstopo: {
    label: 'swisstopo light', title: 'swisstopo Light Base Map (vector tiles)',
    url: 'https://vectortiles.geo.admin.ch/styles/ch.swisstopo.lightbasemap.vt/style.json',
    font: ['Frutiger Neue Regular'], attribution: `Basemap ${SWISSTOPO}`,
  },
  aerial: {
    label: 'Aerial', title: 'swisstopo SWISSIMAGE aerial imagery with labels',
    url: 'https://vectortiles.geo.admin.ch/styles/ch.swisstopo.imagerybasemap.vt/style.json',
    font: ['Frutiger Neue Regular'], attribution: `Imagery SWISSIMAGE ${SWISSTOPO}`, dark: true,
  },
  streets: {
    label: 'OSM streets', title: 'OpenFreeMap Liberty (OpenStreetMap data)',
    url: 'https://tiles.openfreemap.org/styles/liberty',
    font: ['Noto Sans Regular'], attribution: `Basemap ${OFM}`,
  },
  dark: {
    label: 'Dark', title: 'OpenFreeMap Dark (OpenStreetMap data)',
    url: 'https://tiles.openfreemap.org/styles/dark',
    font: ['Noto Sans Regular'], attribution: `Basemap ${OFM}`, dark: true,
  },
  offline: {
    label: 'No basemap', title: 'Built-in fallback: only our own geodata',
    font: null, attribution: 'No basemap tiles (offline fallback). Outline and lakes © swisstopo / BAFU',
  },
};

const FALLBACK_ORDER = ['swisstopo', 'streets', 'offline'];

const TERRAIN_SOURCES = [
  { // Mapterhorn: open terrain tiles, swissALTI3D inside Switzerland
    probe: 'https://tiles.mapterhorn.com/8/134/89.webp',
    source: { type: 'raster-dem', tiles: ['https://tiles.mapterhorn.com/{z}/{x}/{y}.webp'], encoding: 'terrarium', tileSize: 512, maxzoom: 12 },
    sample: (z, x, y) => `https://tiles.mapterhorn.com/${z}/${x}/${y}.webp`, sampleSize: 512,
    attribution: 'Terrain © <a href="https://mapterhorn.com/attribution" target="_blank" rel="noopener">Mapterhorn</a> (swissALTI3D © swisstopo and others)',
  },
  { // AWS Open Data "Terrain Tiles" (Mapzen/Tilezen)
    probe: 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/8/134/89.png',
    source: { type: 'raster-dem', tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'], encoding: 'terrarium', tileSize: 256, maxzoom: 14 },
    sample: (z, x, y) => `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`, sampleSize: 256,
    attribution: 'Terrain: <a href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md" target="_blank" rel="noopener">Tilezen Terrain Tiles</a> (AWS Open Data)',
  },
];

function offlineStyle(tokens) {
  return { version: 8, name: 'offline', sources: {}, layers: [{ id: 'background', type: 'background', paint: { 'background-color': tokens.bg || '#f4f5f1' } }] };
}

export function createBasemaps(map, { tokens, onStatus }) {
  const state = { key: null, terrain: false, buildings: false, terrainSrc: null, exaggeration: 1.5, note: '' };
  const styleCache = new Map();
  const listeners = new Set();     // called after every style (re)load so scenes can re-add their layers
  let seq = 0;

  async function fetchStyle(key) {
    if (key === 'offline') return offlineStyle(tokens());
    if (!styleCache.has(key)) styleCache.set(key, await fetchJson(BASEMAPS[key].url, {}, 8000));
    return styleCache.get(key);
  }

  /** Switch basemap; falls back along FALLBACK_ORDER if the style cannot be fetched. */
  async function use(key) {
    const my = ++seq;
    const chain = [key, ...FALLBACK_ORDER.filter(k => k !== key)];
    for (const k of chain) {
      let style;
      try { style = await fetchStyle(k); } catch (err) {
        console.warn(`[earth] basemap "${k}" unavailable, trying next`, err);
        state.note = `“${BASEMAPS[k].label}” unavailable, using a fallback`;
        continue;
      }
      if (my !== seq) return state.key;
      if (k === key) state.note = '';
      state.key = k;
      await new Promise(resolve => {
        map.once('style.load', resolve);
        map.setStyle(JSON.parse(JSON.stringify(style)), { diff: false });
      });
      if (my !== seq) return state.key;
      applyExtras();
      for (const fn of listeners) { try { fn(state); } catch (err) { console.error('[earth] layer setup failed', err); } }
      onStatus?.(state);
      return k;
    }
    return state.key;
  }

  /** Id of the first label layer, so our lines sit below the basemap's place names. */
  function labelLayerId() {
    const layers = map.getStyle()?.layers || [];
    const hit = layers.find(l => l.type === 'symbol' && l.layout && l.layout['text-field']);
    return hit ? hit.id : undefined;
  }

  /** Basemap extras (hillshade, buildings) go below our own scene layers, wherever those already exist. */
  function overlayAnchor() {
    const own = (map.getStyle()?.layers || []).find(l => /^(sw|zh)-/.test(l.id));
    return own ? own.id : labelLayerId();
  }

  const font = () => (state.key && map.getStyle()?.glyphs ? BASEMAPS[state.key].font : null);

  async function pickTerrain() {
    if (state.terrainSrc) return state.terrainSrc;
    for (const cand of TERRAIN_SOURCES) {
      try {
        const ctl = new AbortController();
        const timer = setTimeout(() => ctl.abort(), 6000);
        const res = await fetch(cand.probe, { signal: ctl.signal });
        clearTimeout(timer);
        if (res.ok) { state.terrainSrc = cand; return cand; }
      } catch { /* try the next one */ }
    }
    return null;
  }

  function applyExtras() {
    // terrain
    try {
      if (state.terrain && state.terrainSrc) {
        if (!map.getSource('earth-dem')) map.addSource('earth-dem', state.terrainSrc.source);
        map.setTerrain({ source: 'earth-dem', exaggeration: state.exaggeration });
        if (!map.getLayer('earth-hillshade') && state.key !== 'swisstopo') {
          if (!map.getSource('earth-dem-shade')) map.addSource('earth-dem-shade', state.terrainSrc.source);
          map.addLayer({ id: 'earth-hillshade', type: 'hillshade', source: 'earth-dem-shade',
            paint: BASEMAPS[state.key]?.dark
              ? { 'hillshade-exaggeration': 0.22, 'hillshade-shadow-color': '#000000', 'hillshade-highlight-color': '#5b6f82', 'hillshade-accent-color': '#0a0f15' }
              : { 'hillshade-exaggeration': 0.3, 'hillshade-shadow-color': '#1b2a38' } }, overlayAnchor());
        }
      } else {
        map.setTerrain(null);
        if (map.getLayer('earth-hillshade')) map.removeLayer('earth-hillshade');
      }
    } catch (err) { console.warn('[earth] terrain unavailable', err); }
    try {
      map.setSky?.({ 'sky-color': BASEMAPS[state.key]?.dark ? '#0d1520' : '#a8cbe6', 'horizon-color': BASEMAPS[state.key]?.dark ? '#1c2a38' : '#e6eef2',
        'fog-color': BASEMAPS[state.key]?.dark ? '#101a24' : '#eef1ee', 'sky-horizon-blend': 0.6, 'horizon-fog-blend': 0.6, 'fog-ground-blend': 0.2 });
    } catch { /* older MapLibre */ }
    // 3D buildings (OpenMapTiles schema from OpenFreeMap, works over any basemap)
    try {
      if (state.buildings && state.key !== 'offline') {
        const src = map.getSource('openmaptiles') ? 'openmaptiles' : 'earth-omt';
        if (src === 'earth-omt' && !map.getSource(src)) map.addSource(src, { type: 'vector', url: 'https://tiles.openfreemap.org/planet' });
        if (!map.getLayer('earth-buildings')) {
          const t = tokens();
          map.addLayer({
            id: 'earth-buildings', type: 'fill-extrusion', source: src, 'source-layer': 'building', minzoom: 13,
            paint: {
              'fill-extrusion-color': BASEMAPS[state.key]?.dark ? '#2a3846' : (t['surface-2'] || '#e9ebe6'),
              'fill-extrusion-height': ['coalesce', ['get', 'render_height'], 8],
              'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0],
              'fill-extrusion-opacity': 0.78,
            },
          }, overlayAnchor());
        }
        for (const id of ['building-3d']) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', 'none');
      } else if (map.getLayer('earth-buildings')) {
        map.removeLayer('earth-buildings');
      }
    } catch (err) { console.warn('[earth] 3D buildings unavailable', err); }
  }

  async function setTerrain(on) {
    if (on && !(await pickTerrain())) { state.terrain = false; state.note = 'terrain tiles unavailable'; onStatus?.(state); return false; }
    state.terrain = on;
    applyExtras();
    onStatus?.(state);
    return on;
  }

  function setBuildings(on) { state.buildings = on; applyExtras(); onStatus?.(state); }

  function attributionHtml(extra = []) {
    const parts = [BASEMAPS[state.key]?.attribution];
    if (state.terrain && state.terrainSrc) parts.push(state.terrainSrc.attribution);
    if (state.buildings && state.key !== 'offline' && !['streets', 'dark'].includes(state.key)) parts.push(`3D buildings ${OFM}`);
    return [...parts, ...extra].filter(Boolean).join(' · ');
  }

  return {
    state, use, setTerrain, setBuildings, labelLayerId, font, attributionHtml, pickTerrain,
    onStyle: fn => { listeners.add(fn); return () => listeners.delete(fn); },
  };
}

/**
 * Elevation sampler that decodes a handful of Terrarium tiles itself, so deck.gl paths can be
 * lifted onto the 3D terrain without depending on which tiles MapLibre has loaded.
 */
export async function createElevationSampler(terrainSrc, bbox, z = 8) {
  const n = 2 ** z;
  const tx = lon => (lon + 180) / 360 * n;
  const ty = lat => (1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * n;
  const x0 = Math.floor(tx(bbox[0])), x1 = Math.floor(tx(bbox[2]));
  const y0 = Math.floor(ty(bbox[3])), y1 = Math.floor(ty(bbox[1]));
  const size = terrainSrc.sampleSize;
  const tiles = new Map();
  const jobs = [];
  for (let x = x0; x <= x1; x++) {
    for (let y = y0; y <= y1; y++) {
      jobs.push(new Promise(resolve => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => {
          try {
            const c = document.createElement('canvas');
            c.width = c.height = size;
            const ctx = c.getContext('2d', { willReadFrequently: true });
            ctx.drawImage(img, 0, 0, size, size);
            tiles.set(`${x}:${y}`, ctx.getImageData(0, 0, size, size).data);
          } catch { /* tainted or decode error: leave the tile out */ }
          resolve();
        };
        img.onerror = () => resolve();
        img.src = terrainSrc.sample(z, x, y);
      }));
    }
  }
  await Promise.all(jobs);
  /** Elevation in metres above sea level, 0 where unknown. */
  return function elevation(lon, lat) {
    const fx = tx(lon), fy = ty(lat);
    const data = tiles.get(`${Math.floor(fx)}:${Math.floor(fy)}`);
    if (!data) return 0;
    const px = Math.min(size - 1, Math.floor((fx % 1) * size)), py = Math.min(size - 1, Math.floor((fy % 1) * size));
    const i = (py * size + px) * 4;
    const hgt = data[i] * 256 + data[i + 1] + data[i + 2] / 256 - 32768;
    return hgt > -500 && hgt < 5000 ? hgt : 0;
  };
}
