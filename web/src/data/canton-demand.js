// Planning assumptions provided for the pitch. One representative receiving point per region.
export const clusters = [
  {id:'city', name:'Zürich City', districts:'Zürich', lon:8.539, lat:47.376},
  {id:'west', name:'Dietikon · West/South', districts:'Dietikon, Affoltern, Horgen', lon:8.402, lat:47.404},
  {id:'north', name:'Kloten · North', districts:'Bülach, Dielsdorf', lon:8.584, lat:47.451},
  {id:'east', name:'Winterthur · East', districts:'Winterthur, Andelfingen, Pfäffikon, Hinwil, Uster, Meilen', lon:8.724, lat:47.499},
];

// Shares allocate each sector across the same four regions. Low/base/high are
// coherent portfolios inside the individual ranges, rather than simultaneous extrema.
export const sectors = [
  {id:'grocery', name:'Food & drink retail', range:[8000,10000], scenarios:[8000,9000,10000], shares:[.30,.20,.20,.30],
    food:true, chilled:true, kg:500, start:5, end:9, service:30,
    basis:'1.6M people × 2.5 kg/day ÷ 500 kg/pallet gives 8,000 pallets/day. The upper allowance tests heavier beverage and packaging flows.'},
  {id:'catering', name:'Hospitality, hospitals & canteens', range:[1500,3000], scenarios:[1500,2250,3000], shares:[.50,.12,.20,.18],
    food:true, chilled:true, kg:400, start:6, end:11, service:20,
    basis:'Foodservice deliveries booked separately from retail. The higher city share reflects kitchens, hospitals and restaurants.'},
  {id:'nonfood', name:'Non-food retail', range:[4000,8000], scenarios:[4500,6000,7500], shares:[.30,.25,.18,.27],
    kg:350, start:8, end:16, service:25, basis:'Palletised replenishment for household goods, textiles, electronics, furniture and DIY stores. Consumer parcel deliveries are excluded.'},
  {id:'industry', name:'B2B, industry, office & pharma', range:[5000,10000], scenarios:[6000,7750,9500], shares:[.22,.25,.25,.28],
    kg:500, start:7, end:16, service:30, basis:'Palletised production inputs, packaging, parts, office goods and ambient health supplies. Excludes courier parcels and temperature-qualified medicines.'},
  {id:'building', name:'Palletised building supplies', range:[5000,15000], scenarios:[5000,10000,15000], shares:[.22,.25,.20,.33],
    kg:1000, start:7, end:15, service:45, basis:'Bricks, bagged cement, insulation and boards within the carrier envelope. Bulk concrete, gravel, loose reinforcement and oversize items are excluded.'},
];

export function cantonLanes(scenario, selection, share, hub) {
  const selected = sectors.filter(s => selection === 'all' || selection === s.id ||
    (selection === 'food' && s.food) || (selection === 'without-build' && s.id !== 'building'));
  return selected.flatMap(sector => clusters.map((cluster, i) => {
    const roadKm = 1.3 * Math.hypot(75.3*(cluster.lon-hub.lon),111.2*(cluster.lat-hub.lat));
    const travel = roadKm / 20 * 60;
    const potential = sector.scenarios[scenario] * sector.shares[i];
    return {sector,cluster,travel,potential,quantity:potential*share,
      direction:'in', start:Math.max(sector.start,5+travel/60), end:sector.end, service:sector.service};
  }));
}

// Repeated wave templates keep each PyVRP instance at ≤4 clients regardless of canton volume.
// At most six whole pallets per order matches routing.auto_order_eup and the 6.8 t truck payload.
export function dispatchWaves(volumes, maxOrder = 6) {
  const remaining = volumes.map(q => Math.floor(q + 1e-8));
  const waves = [];
  while (remaining.some(q=>q>0)) {
    const loads = remaining.map(q=>Math.min(q,maxOrder));
    const repeats = Math.min(...loads.flatMap((q,i)=>q ? [Math.floor(remaining[i]/q)] : []));
    waves.push({loads,repeats});
    loads.forEach((q,i)=>{remaining[i]-=q*repeats;});
  }
  return waves;
}
