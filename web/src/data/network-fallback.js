/**
 * Schematic Switzerland + transport graph, used when web/data/geo/switzerland.json
 * is missing. Simplified outline and lakes (hand-digitised, ~5 km accuracy),
 * real city coordinates, motorway / rail links as straight graph edges.
 * Congestion values and the long-term CST network are ILLUSTRATIVE.
 */

export const OUTLINE = [
  [7.59, 47.59], [7.70, 47.54], [7.79, 47.56], [8.06, 47.56], [8.22, 47.60], [8.42, 47.57], [8.52, 47.58], [8.45, 47.65],
  [8.60, 47.81], [8.80, 47.72], [8.86, 47.66], [9.17, 47.66], [9.38, 47.57], [9.49, 47.48], [9.64, 47.45], [9.60, 47.30],
  [9.53, 47.27], [9.48, 47.05], [9.61, 47.06], [9.88, 47.02], [10.15, 46.85], [10.47, 46.87], [10.45, 46.55], [10.30, 46.55],
  [10.05, 46.43], [10.16, 46.23], [9.95, 46.38], [9.68, 46.30], [9.52, 46.33], [9.27, 46.50], [9.05, 46.30], [9.02, 46.05],
  [9.03, 45.83], [8.90, 45.83], [8.79, 45.99], [8.70, 46.10], [8.45, 46.25], [8.44, 46.46], [8.14, 46.20], [7.86, 45.92],
  [7.66, 45.98], [7.04, 45.92], [6.85, 46.10], [6.80, 46.40], [6.52, 46.45], [6.22, 46.31], [6.12, 46.15], [5.96, 46.14],
  [6.10, 46.25], [6.06, 46.42], [6.13, 46.57], [6.38, 46.71], [6.48, 46.90], [6.75, 47.06], [6.95, 47.22], [7.05, 47.33],
  [6.94, 47.43], [6.94, 47.50], [7.08, 47.50], [7.24, 47.44], [7.45, 47.47], [7.53, 47.52], [7.59, 47.59],
];

export const LAKES = [
  // Lake Geneva (Swiss part to the border in the middle of the lake)
  [[6.15, 46.21], [6.24, 46.30], [6.40, 46.38], [6.55, 46.45], [6.70, 46.50], [6.86, 46.44], [6.80, 46.39], [6.62, 46.41], [6.45, 46.40], [6.30, 46.33], [6.18, 46.23]],
  [[8.54, 47.36], [8.60, 47.30], [8.72, 47.24], [8.85, 47.21], [8.83, 47.19], [8.70, 47.21], [8.58, 47.27], [8.53, 47.35]],   // Zurich
  [[9.02, 47.69], [9.20, 47.65], [9.40, 47.58], [9.55, 47.50], [9.68, 47.52], [9.55, 47.57], [9.30, 47.66], [9.10, 47.72]], // Constance
  [[6.64, 46.78], [6.85, 46.90], [7.05, 47.00], [6.99, 47.03], [6.80, 46.93], [6.61, 46.80]],                               // Neuchâtel
  [[8.30, 47.05], [8.45, 46.98], [8.60, 46.95], [8.62, 46.99], [8.45, 47.01], [8.32, 47.07]],                               // Lucerne
  [[7.65, 46.75], [7.85, 46.67], [8.05, 46.73], [7.96, 46.72], [7.80, 46.66], [7.68, 46.73]],                               // Thun–Brienz
  [[8.70, 46.10], [8.80, 46.18], [8.86, 46.16], [8.75, 46.08]],                                                               // Maggiore (CH)
  [[8.90, 46.00], [9.05, 45.98], [9.00, 45.95], [8.88, 45.97]],                                                               // Lugano
];

const C = (id, label, lon, lat, pop) => ({ id, label, kind: 'city', lon, lat, pop });
export const CITIES = [
  C('zurich', 'Zürich', 8.5417, 47.3769, 443), C('geneva', 'Genève', 6.1432, 46.2044, 203), C('basel', 'Basel', 7.5886, 47.5596, 173),
  C('lausanne', 'Lausanne', 6.6323, 46.5197, 140), C('bern', 'Bern', 7.4474, 46.9480, 134), C('winterthur', 'Winterthur', 8.7241, 47.4988, 120),
  C('lucerne', 'Luzern', 8.3093, 47.0502, 82), C('stgallen', 'St. Gallen', 9.3767, 47.4245, 76), C('lugano', 'Lugano', 8.9511, 46.0037, 63),
  C('biel', 'Biel', 7.2467, 47.1368, 56), C('thun', 'Thun', 7.6280, 46.7580, 44), C('chur', 'Chur', 9.5320, 46.8508, 38),
  C('fribourg', 'Fribourg', 7.1620, 46.8065, 38), C('schaffhausen', 'Schaffhausen', 8.6350, 47.6970, 37), C('neuchatel', 'Neuchâtel', 6.9293, 46.9900, 45),
  C('zug', 'Zug', 8.5153, 47.1662, 31), C('sion', 'Sion', 7.3606, 46.2331, 35), C('olten', 'Olten', 7.9035, 47.3499, 19),
  C('aarau', 'Aarau', 8.0444, 47.3925, 22), C('baden', 'Baden', 8.3064, 47.4733, 20), C('bellinzona', 'Bellinzona', 9.0244, 46.1946, 44),
];

export const NODES = [
  { id: 'hub_haerkingen', label: 'Härkingen consolidation hub', kind: 'consolidation_hub', role: 'main', stage: 'first_section', lon: 7.8174, lat: 47.3083 },
  { id: 'hub_zurich_zentrum_nord', label: 'Zürich distribution hub', kind: 'distribution_hub', role: 'city_distribution', stage: 'first_section', lon: 8.5050, lat: 47.3920 },
  ...CITIES,
];

const E = (from, to, mode, label, congestion = 0, extra = {}) => ({ id: `${mode}:${from}-${to}`, from, to, mode, label, congestion, ...extra });

export const EDGES = [
  // motorways (graph edges; congestion is illustrative, 0 = free, 1 = jammed)
  E('geneva', 'lausanne', 'road', 'A1', 0.5), E('lausanne', 'fribourg', 'road', 'A12', 0.2), E('fribourg', 'bern', 'road', 'A12', 0.2),
  E('bern', 'hub_haerkingen', 'road', 'A1', 0.35), E('hub_haerkingen', 'aarau', 'road', 'A1', 0.45), E('aarau', 'baden', 'road', 'A1', 0.55),
  E('baden', 'zurich', 'road', 'A1 · Baregg', 0.85), E('zurich', 'winterthur', 'road', 'A1', 0.6), E('winterthur', 'stgallen', 'road', 'A1', 0.3),
  E('basel', 'olten', 'road', 'A2', 0.45), E('olten', 'hub_haerkingen', 'road', 'A2', 0.3), E('hub_haerkingen', 'lucerne', 'road', 'A2', 0.35),
  E('lucerne', 'bellinzona', 'road', 'A2 · Gotthard', 0.5), E('bellinzona', 'lugano', 'road', 'A2', 0.4), E('basel', 'baden', 'road', 'A3', 0.35),
  E('zurich', 'chur', 'road', 'A3', 0.3), E('zurich', 'zug', 'road', 'A4', 0.45), E('zug', 'lucerne', 'road', 'A14', 0.3),
  E('zurich', 'schaffhausen', 'road', 'A4', 0.25), E('biel', 'hub_haerkingen', 'road', 'A5', 0.25), E('neuchatel', 'biel', 'road', 'A5', 0.15),
  E('bern', 'thun', 'road', 'A6', 0.3), E('lausanne', 'sion', 'road', 'A9', 0.2), E('zurich', 'hub_zurich_zentrum_nord', 'road', 'city', 0.7),
  // rail
  E('geneva', 'lausanne', 'rail', 'SBB'), E('lausanne', 'fribourg', 'rail', 'SBB'), E('fribourg', 'bern', 'rail', 'SBB'),
  E('bern', 'olten', 'rail', 'SBB'), E('olten', 'aarau', 'rail', 'SBB'), E('aarau', 'zurich', 'rail', 'SBB'),
  E('basel', 'olten', 'rail', 'SBB · Hauenstein'), E('olten', 'lucerne', 'rail', 'SBB'), E('lucerne', 'bellinzona', 'rail', 'SBB · Gotthard base'),
  E('bellinzona', 'lugano', 'rail', 'SBB'), E('zurich', 'winterthur', 'rail', 'SBB'), E('winterthur', 'stgallen', 'rail', 'SBB'),
  E('zurich', 'chur', 'rail', 'SBB'), E('zurich', 'zug', 'rail', 'SBB'), E('zug', 'lucerne', 'rail', 'SBB'),
  E('biel', 'olten', 'rail', 'SBB · Jura foot'), E('neuchatel', 'biel', 'rail', 'SBB'), E('lausanne', 'sion', 'rail', 'SBB'),
  E('basel', 'zurich', 'rail', 'SBB · Bözberg'), E('zurich', 'schaffhausen', 'rail', 'SBB'), E('bern', 'thun', 'rail', 'BLS'),
  E('olten', 'hub_haerkingen', 'rail', 'rail siding (trimodal hub)'),
  // CST first section (route follows the A1 corridor) + illustrative long-term network
  E('hub_haerkingen', 'hub_zurich_zentrum_nord', 'cst', 'CST · Härkingen – Zürich', 0, {
    coords: [[7.8174, 47.3083], [7.95, 47.33], [8.06, 47.375], [8.20, 47.405], [8.33, 47.415], [8.42, 47.405], [8.505, 47.392]],
  }),
  E('hub_zurich_zentrum_nord', 'winterthur', 'cst', 'CST network vision', 0, { planned: true }),
  E('winterthur', 'stgallen', 'cst', 'CST network vision', 0, { planned: true }),
  E('hub_haerkingen', 'basel', 'cst', 'CST network vision', 0, { planned: true }),
  E('hub_haerkingen', 'bern', 'cst', 'CST network vision', 0, { planned: true }),
  E('bern', 'lausanne', 'cst', 'CST network vision', 0, { planned: true }),
  E('lausanne', 'geneva', 'cst', 'CST network vision', 0, { planned: true }),
  E('hub_haerkingen', 'lucerne', 'cst', 'CST network vision', 0, { planned: true }),
];

export const FALLBACK = { meta: { name: 'schematic fallback' }, outline: OUTLINE, lakes: LAKES, cities: CITIES, nodes: NODES, edges: EDGES };
