/**
 * Hour-of-day traffic model for the Zurich scene, plus optional live traffic tiles.
 *
 * Modelled traffic (no key needed):
 *   - citywide speed by hour from the TomTom Traffic Index 2025 profile (GET /api/traffic/profile,
 *     hard-coded copy as fallback): 34 km/h at night, about 20 km/h 07-09, 17 km/h at 17:00
 *   - congestion c(h) in [0,1] = how far the city is between free flow (34) and its worst hour (17)
 *   - each street loses speed in proportion to its class sensitivity (arterials suffer most, residential
 *     streets little) and to how busy the nearest Stadt Zürich counting station is (measured vehicles/h)
 *
 * Live traffic (optional): the user pastes their own TomTom or HERE key at runtime. The key lives in
 * localStorage of this browser only and is sent to nobody but the tile provider.
 */
import { fetchJson, metres, clamp } from './util.js';

const FALLBACK_KMH = [34, 34, 34, 34, 34, 34, 26, 20, 20, 21, 21.7, 22.3, 23, 22.2, 21.5, 20.8, 20, 17, 19, 23, 27, 29.5, 32, 34];
const FREE_KMH = 34, WORST_KMH = 17;

/** Door-to-door free-flow speed of a delivery van by street group (km/h) and its sensitivity to congestion. */
export const GROUP_KMH = { mw: 68, main: 40, mid: 34, local: 26, minor: 12, cycle: 10 };
const GROUP_SENS = { mw: 0.55, main: 0.6, mid: 0.5, local: 0.3, minor: 0.1, cycle: 0 };
export const GROUP = { motorway: 'mw', trunk: 'mw', primary: 'main', secondary: 'main', tertiary: 'mid', unclassified: 'local', residential: 'local',
  living_street: 'minor', service: 'minor', pedestrian: 'minor', cycleway: 'cycle', path: 'cycle', track: 'cycle' };

export const TRAFFIC_COLOURS = [[0.42, '#7d1128'], [0.55, '#d1433f'], [0.72, '#e8a33a'], [0.86, '#c9cf4a'], [0.97, '#2e9d5b']];

const KEY_STORE = 'cst-earth-live-traffic';
const KEY_RE = /^[A-Za-z0-9_-]{8,80}$/;
export const LIVE_PROVIDERS = {
  tomtom: { label: 'TomTom', attribution: 'Live traffic © TomTom',
    tiles: key => `https://api.tomtom.com/traffic/map/4/tile/flow/relative0/{z}/{x}/{y}.png?tileSize=256&key=${key}` },
  here: { label: 'HERE', attribution: 'Live traffic © HERE',
    tiles: key => `https://traffic.maps.hereapi.com/v3/flow/mc/{z}/{x}/{y}/png?apiKey=${key}` },
};

export async function createTraffic(graph) {
  const [profile, counts] = await Promise.all([
    fetchJson('/api/traffic/profile', {}, 6000).catch(() => null),
    fetchJson('data/earth/zurich_traffic.json', {}, 8000).catch(() => null),
  ]);
  const kmhByHour = FALLBACK_KMH.slice();
  for (const row of profile?.hours || []) if (row.hour >= 0 && row.hour < 24 && Number.isFinite(row.kmh)) kmhByHour[row.hour] = row.kmh;
  const stations = counts?.stations || [];

  /** Citywide average speed at a fractional hour (linear between the hourly values). */
  function cityKmh(hour) {
    const h = ((hour % 24) + 24) % 24, i = Math.floor(h), f = h - i;
    return kmhByHour[i] * (1 - f) + kmhByHour[(i + 1) % 24] * f;
  }
  const congestion = hour => clamp((FREE_KMH - cityKmh(hour)) / (FREE_KMH - WORST_KMH), 0, 1);

  // per edge: sk = class sensitivity × how busy the nearest counting station is (0.75 … 1.3)
  const sk = graph ? new Float32Array(graph.edgeCount) : null;
  const group = graph ? new Array(graph.edgeCount) : null;
  let linked = 0;
  if (graph) {
    const peaks = stations.map(s => Math.max(...s.veh_h)).sort((a, b) => a - b);
    const p90 = peaks.length ? peaks[Math.floor(peaks.length * 0.9)] : 1;
    const CELL = 0.004, grid = new Map();
    stations.forEach((s, i) => {
      const k = `${Math.floor(s.lon / CELL)}:${Math.floor(s.lat / CELL)}`;
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k).push(i);
    });
    for (let e = 0; e < graph.edgeCount; e++) {
      const g = GROUP[graph.classes[graph.E.cls[e]]] || 'local';
      group[e] = g;
      let busy = 1;
      if (stations.length && (g === 'mw' || g === 'main' || g === 'mid')) {
        const geo = graph.geometry(e), mid = geo[geo.length >> 1];
        const cx = Math.floor(mid[0] / CELL), cy = Math.floor(mid[1] / CELL);
        let best = -1, bestD = 350;
        for (let i = cx - 1; i <= cx + 1; i++) for (let j = cy - 1; j <= cy + 1; j++) {
          for (const si of grid.get(`${i}:${j}`) || []) {
            const d = metres(mid, [stations[si].lon, stations[si].lat]);
            if (d < bestD) { bestD = d; best = si; }
          }
        }
        if (best >= 0) { busy = clamp(0.75 + 0.5 * Math.max(...stations[best].veh_h) / p90, 0.75, 1.3); linked++; }
      }
      sk[e] = GROUP_SENS[g] * busy;
    }
  }

  /** Van speed on a graph edge at a given hour, km/h. */
  function edgeKmh(e, hour, on = true) {
    const g = group[e], base = (graph.E.flags[e] & 16) ? 6 : GROUP_KMH[g];
    return on ? base * (1 - Math.min(0.72, sk[e] * congestion(hour))) : base;
  }

  // ── live tiles: key handling ──
  function loadKey() {
    try {
      const v = JSON.parse(localStorage.getItem(KEY_STORE) || 'null');
      return v && LIVE_PROVIDERS[v.provider] && KEY_RE.test(v.key) ? v : null;
    } catch { return null; }
  }
  function saveKey(provider, key) {
    if (!LIVE_PROVIDERS[provider] || !KEY_RE.test(key)) return false;
    try { localStorage.setItem(KEY_STORE, JSON.stringify({ provider, key })); } catch { /* private mode: keep it for this page only */ }
    return true;
  }
  function clearKey() { try { localStorage.removeItem(KEY_STORE); } catch { /* ignore */ } }

  return {
    stations, countsMeta: counts?.meta || null, cityProfile: counts?.city_profile || null, linkedEdges: linked,
    profileSource: profile ? 'model API' : 'built-in copy',
    cityKmh, congestion, edgeKmh, sk, group,
    loadKey, saveKey, clearKey, validKey: k => KEY_RE.test(k),
  };
}
