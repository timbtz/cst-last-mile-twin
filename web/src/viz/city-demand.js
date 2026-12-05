import { initCanton } from './canton-demand.js';
import { prospects } from '../data/zurich-prospects.js';
import { rankArrivals, scheduleFreight } from '../lib/city-demand.js';
import { get } from '../lib/api.js';
import { $, html, svg } from '../lib/dom.js';
import { fmt, clock } from '../lib/format.js';

export let cityFreight = null;
const inboundColor = '#2888c4', outboundColor = '#cd7139';

// City quantities are illustrative sector allocations of the 58/42 directional split.
// Window, minutes per stop, assumed city driving minutes each way, sector pallets/day.
const profiles = {
  'Produce imports': [5.5, 9, 20, 20, 8500], 'Milled food': [7, 14, 30, 20, 5600],
  'Beverages': [8, 15, 20, 20, 4000], 'Consumer goods exports': [9, 16, 25, 25, 12000],
  'Healthcare supplies': [7, 13, 20, 25, 4000], 'Recycling': [9, 16, 30, 25, 6000],
  'Restaurants': [6, 11, 10, 20, 7500], 'Supermarkets': [4, 7, 30, 25, 20000],
  'Airport catering': [6, 10, 35, 45, 12], 'Hospital catering & buffets': [6, 10, 20, 20, 1400],
  'Construction supplies': [7, 15, 45, 25, 4000], 'Other inbound': [8, 17, 20, 25, 1000], 'Other outbound': [8, 17, 20, 25, 6000],
};

function createLanes(city, gastro) {
  const named = prospects.map(p => ({ ...p, points: [p] }));
  const restaurants = gastro.items.filter(p => p.type === 'restaurant');
  const shops = city.pois.filter(p => p.kind === 'supermarket');
  const lanes = [...named,
    { name: 'Licensed restaurant locations', segment: 'Restaurants', food: true, direction: 'in', points: restaurants,
      pallets: restaurants.length * 0.1, load: 0.5, vehicle: '3.5 t electric van', route: 'Foodservice distributor → warehouse → restaurant kitchens',
      basis: 'Assume one half-pallet of ambient pantry goods every five operating days per restaurant licence. Produce and beer are counted in separate lanes. A site can hold several licences.',
      sources: [['City licence register', gastro.meta.url]] },
    { name: 'Zürich supermarkets', segment: 'Supermarkets', food: true, direction: 'in', points: shops,
      pallets: shops.length * 4, load: 4, vehicle: '18 t electric truck', route: 'Regional grocery depot → warehouse → supermarket receiving bay',
      basis: 'Assume four pallets of packaged grocery goods per mapped store per weekday. The supply estimate is independent of the mixed-case solver. For pre-05:00 access, test only eligible fresh consignments or permitted light vehicles.',
      sources: [['OpenStreetMap locations', 'https://www.openstreetmap.org/copyright']] },
    ...['in', 'out'].map(dir => ({ name: 'Unassigned ' + (dir === 'in' ? 'imports' : 'exports'),
      segment: dir === 'in' ? 'Other inbound' : 'Other outbound', direction: dir, points: [], pallets: 0, load: 8,
      vehicle: '18 t electric truck', route: 'Regional consolidation and city businesses', basis: 'Unmapped general merchandise. Timing and load are scenario assumptions.', sources: [] })),
  ];
  return lanes.map(lane => {
    const [start, end, service, travel, market] = profiles[lane.segment];
    return { ...lane, start, end, service, travel, market };
  });
}

function drawMap(map, city, lanes, hub) {
  map.replaceChildren();
  const xy = (lon, lat) => [36 + (lon - 8.448) * 2260, 15 + (47.455 - lat) * 3250];
  for (const district of city.districts) {
    const d = district.rings.map(r => 'M' + r.map(p => xy(...p).map(v => v.toFixed(1)).join(',')).join('L') + 'Z').join('');
    svg('path', { d, fill: 'var(--panel)', stroke: 'var(--muted)', 'stroke-opacity': .45, 'stroke-width': .7 }, map);
  }
  if (!hub) return;
  const [hx, hy] = xy(hub.lon, hub.lat);
  for (const lane of lanes) {
    const color = lane.direction === 'in' ? inboundColor : outboundColor;
    if (lane.points.length > 1) {
      const d = lane.points.map(p => 'M' + xy(p.lon, p.lat).map(v => v.toFixed(1)).join(',') + 'h.1').join('');
      svg('path', {d, stroke: color, 'stroke-width': 2.8, 'stroke-linecap': 'round', opacity: .55}, map);
    } else if (lane.points.length) {
      const [cx, cy] = xy(lane.lon, lane.lat);
      svg('line', {x1:hx, y1:hy, x2:cx, y2:cy, stroke:color, 'stroke-width':2}, map);
      const point = svg('circle', {cx, cy, r:5, fill:color, stroke:'var(--panel)'}, map);
      svg('title', {text: lane.name}, point);
    }
  }
  svg('rect', { x:hx-5, y:hy-5, width:10, height:10, transform:'rotate(45 '+hx+' '+hy+')', fill:'var(--text)', stroke:'var(--panel)' }, map);
  svg('text', { x:hx+8, y:hy-9, fill:'var(--text)', 'font-size':12, 'paint-order':'stroke', stroke:'var(--panel)', 'stroke-width':3, text:hub.name.replace('Hub Zürich ', '') }, map);
}

function drawWave(host, plan, capacity) {
  host.replaceChildren();
  const chart = svg('svg', { viewBox:'0 0 640 140', width:'100%', role:'img', 'aria-label':'Hourly inbound and outbound train use from midnight to midnight' }, host);
  for (let hour=0; hour<24; hour++) {
    for (const [offset, direction, color] of [[0,'in',inboundColor],[1,'out',outboundColor]]) {
      const q = plan.profiles[direction].slice(hour*4,hour*4+4).reduce((a,b)=>a+b,0);
      const height = 90*q/capacity.hourly;
      const bar = svg('rect', { x:44+24*hour+offset*10, y:108-height, width:9, height, fill:color },chart);
      svg('title',{ text:clock(hour)+' '+direction+' · '+fmt(q)+' pallets' },bar);
    }
    if (hour % 3 === 0) svg('text',{x:44+24*hour,y:128,fill:'var(--text)','font-size':10,text:clock(hour)},chart);
  }
  for (const [y,n] of [[18,capacity.hourly],[108,0]]) {
    svg('line',{x1:42,x2:620,y1:y,y2:y,stroke:'var(--muted)','stroke-width':.6},chart);
    svg('text',{x:37,y:y+3,'text-anchor':'end',fill:'var(--text)','font-size':10,text:fmt(n)},chart);
  }
}

export async function initCityDemand(root, parameters) {
  const [city, country, gastro] = await Promise.all([get('data/geo/zurich.json'),get('data/geo/switzerland.json'),get('data/opendata/gastro.json')]);
  const param = key => parameters.find(p => p.key === key).value;
  const capacity = {hourly:param('funicular.eup_per_h_dir'), daily:param('funicular.eup_per_day_system')};
  const hubs = country.nodes.filter(n => n.role === 'city_distribution' && n.stage === 'first_section');
  const lanes = createLanes(city, gastro);
  const select = $('#city-segment', root), basis = $('#city-basis', root);
  const hours = $('#city-hours', root), area = $('#city-area',root), density = $('#city-density',root);
  const size = $('#city-size',root), share = $('#city-share',root);
  const bayRate = $('#city-bay-rate', root);
  const bayArea = 100; // Assumed working floor per active bay, including staging and manoeuvring.
  const corridorHours = $('#corridor-cost [name=hours]');
  density.value = param('hub.m2_per_daily_eup');
  for (const lane of lanes) html('option',{value:lane.segment,text:lane.segment},select);
  const canton = initCanton(root,country,city);
  function render() {
    const regional = basis.value === 'canton';
    for (const element of root.querySelectorAll('[data-city-only]')) element.hidden = regional;
    for (const id of ['canton-panel','canton-dispatch']) $('#'+id,root).hidden = !regional;
    canton.reset();
    const fixed = size.value === 'fixed', whole = basis.value === 'market';
    area.disabled = !fixed;
    $('#city-area-field',root).hidden = !fixed;
    const scope = regional ? 'Canton Zürich' : whole ? 'Zürich city stress test' : 'Mapped customer prospects';
    $('#hero-demand-title').textContent = scope + ' · daily pallet demand';
    const routeLink = $('#hero-route-link');
    routeLink.href = regional ? '#canton-dispatch' : '#city-load';
    $('[data-dispatch-nav]').href = routeLink.getAttribute('href');
    routeLink.textContent = regional ? 'Route the four clusters' : 'See train utilisation';
    if (!hours.checkValidity() || !density.checkValidity() || !bayRate.checkValidity() || !area.checkValidity()) {
      $('#city-sizing-method').textContent = '';
      $('#city-sizing',root).textContent = 'Enter a valid operating schedule and floor area.';
      for (const id of ['city-wave','city-load']) $('#'+id,root).replaceChildren();
      $('#hero-potential').textContent = '–';
      $('#hero-scheduled').textContent = '–';
      $('#hero-demand-map').replaceChildren();
      $('#hero-demand-caption').textContent = $('#city-sizing',root).textContent;
      cityFreight = null;
      document.dispatchEvent(new Event('city-freight-change'));
      return;
    }
    const active = regional ? canton.demand(Number(share.value)/100) : renderCity(whole);
    const offered = active.reduce((sum,lane)=>sum+lane.quantity,0);
    const fit = fixed ? Number(area.value)/Number(density.value) : Infinity;
    const docks = fixed ? Math.floor(Number(area.value) / bayArea) : Infinity;
    const plan = scheduleFreight(active,Number(hours.value),fit,capacity,2,docks * Number(bayRate.value));
    if (regional) canton.prepare(active,plan);
    const potential = active.reduce((sum,lane)=>sum+lane.potential,0);
    $('#hero-potential').textContent = fmt(potential);
    $('#hero-scheduled').textContent = fmt(plan.volume);
    $('#hero-demand-caption').textContent = 'At '+share.value+'% market capture and '+hours.value+' operating hours per day.';
    cityFreight = {...plan,hours:Number(hours.value)};
    corridorHours.value = hours.value;
    const baysNeeded = Math.ceil(plan.peakHandling / Number(bayRate.value));
    const flowArea = Math.ceil(offered * Number(density.value));
    const autoArea = Math.max(flowArea,baysNeeded * bayArea);
    const servedBays = Math.ceil(plan.servedPeakHandling / Number(bayRate.value));
    const servedArea = Math.max(Math.ceil(plan.volume * Number(density.value)), servedBays * bayArea);
    $('#city-share-value',root).textContent = share.value+'%';
    const sizing = $('#city-sizing',root);
    sizing.replaceChildren();
    html('strong',{text:'One cross-dock warehouse · '+fmt(servedArea)+' m² for the scheduled freight'},sizing);
    html('p',{text:fmt(plan.volume,1)+' scheduled pallets/day need '+fmt(servedBays)+' working bays at peak. To receive every request in its window would require '+fmt(autoArea)+' m² and '+fmt(baysNeeded)+' bays before applying train limits.'},sizing);
    $('#city-sizing-method').textContent = 'All requested freight implies '+fmt(flowArea)+' m² by daily flow and a local peak of '+fmt(plan.peakHandling)+' pallets/hour. Allow '+fmt(Number(bayRate.value))+' pallets/hour and 100 m² including staging per bay. Use the larger of the flow and bay area. '+(fixed?'Your floor limit allows up to '+fmt(fit)+' pallets/day and '+fmt(docks)+' bays.':'Automatic sizing lets the train and delivery windows determine throughput.');
    const result = $('#city-load',root);result.replaceChildren();
    for (const [label,quantity] of [['Into Zürich',plan.forward],['Out of Zürich',plan.reverse]]) {
      html('p',{text:label+' · '+fmt(quantity)+' of '+fmt(plan.directional)+' slots'},result);
      html('progress',{max:plan.directional,value:quantity,'aria-label':label+' utilisation'},result);
    }
    html('strong',{text:fmt(100*plan.idle/plan.available,1)+'% of usable train capacity is idle.'},result);
    html('p',{text:'Blue · inbound. Orange · outbound. '+fmt(plan.unserved)+' requested pallets fall outside available capacity or time windows.'},result);
    drawWave($('#city-wave',root),plan,capacity);
    document.dispatchEvent(new Event('city-freight-change'));
  }
  function renderCity(whole) {
    const eligible = lanes.filter(l => !l.regional || $('#city-airport',root).checked);
    const selected = eligible.filter(l => select.value === 'all' || (select.value === 'food' ? l.food : select.value === l.segment));
    const active = selected.map(l => ({...l, potential:whole ? l.market : l.pallets, quantity:(whole ? l.market : l.pallets) * share.value/100,
      // The mixed grocery consignment uses a heavy truck. Assume departure at or after 05:00.
      start:l.segment === 'Supermarkets' ? Math.max(l.start,5 + l.travel/60) : l.start}));
    const mapped = selected.reduce((s,l)=>s+l.pallets,0);
    const ranked = rankArrivals(hubs,selected.filter(l=>l.points.length));
    const hasSites = mapped > 0;
    for (const map of [$('#city-flow-map',root), $('#hero-demand-map')]) {
      map.setAttribute('viewBox','0 0 500 440');
      drawMap(map,city,selected,hasSites ? ranked[0] : null);
    }
    $('#city-ranking',root).textContent = hasSites ? ranked.map(h=>h.name+' · '+fmt(h.km)+' vehicle-km/day').join(' / ') : 'No city sites mapped in this segment.';
    $('#city-location',root).textContent = hasSites ? 'Shortest estimated local travel for the mapped prospects: '+ranked[0].name+'. One warehouse handles both directions.' : 'Site ranking needs mapped customer addresses.';
    const airport = $('#city-airport',root);
    const airportOption = Array.from(select.options).find(option => option.value === 'Airport catering');
    airportOption.disabled = !airport.checked;
    const heading = select.options[select.selectedIndex].text;
    $('#city-profile-title',root).textContent = heading;
    const profile = $('#city-profile',root); profile.replaceChildren();
    if (selected.length === 1) {
      const l = selected[0];
      html('p',{text:l.name+' · '+l.route},profile);
      html('p',{text:clock(l.start)+'–'+clock(l.end)+' receiving or pickup · '+l.service+' min/stop · '+l.travel+' min local drive each way · '+l.vehicle},profile);
      html('p',{text:fmt(l.pallets,1)+' mapped pallets/day. '+l.basis},profile);
      const offer = active[0], km = Number($('#corridor-cost [name=km]').value);
      const warehouseTime = l.direction === 'in' ? offer.start - l.travel/60 - 0.25 : offer.start + (l.service+l.travel)/60 + 0.25;
      const times = l.direction === 'in'
        ? [['Train leaves consolidation', warehouseTime - km/36], ['Train reaches warehouse', warehouseTime], ['Local vehicle leaves', warehouseTime + 0.25], ['First handover ends', offer.start + l.service/60]]
        : [['Vehicle leaves warehouse', offer.start-l.travel/60], ['Pickup starts', offer.start], ['Back at warehouse', warehouseTime-0.25], ['Train reaches consolidation', warehouseTime+km/36]];
      const strip = html('ol',{class:'city-timeline','aria-label':'Earliest example shipment'},profile);
      for (const [step,time] of times) { const li=html('li',{},strip); html('b',{text:clock(time)},li); li.append(step); }
      html('small',{text:'Earliest illustrative shipment with 15 minutes for transfer, before staging or queueing.'},profile);

    } else {
      html('p',{text:'Select a segment to see its route, pallet load and receiving window.'},profile);
      for (const l of selected.filter(l=>l.points.length)) html('button',{type:'button',class:'btn btn--ghost btn--sm',text:l.segment,onclick:()=>{select.value=l.segment;render();}},profile);
    }
    const marketEstimate = selected.reduce((s,l)=>s+l.market,0);
    $('#city-market-summary',root).textContent = 'City scenario · 80,000 pallets/day. Selected sectors · '+fmt(marketEstimate)+'/day'+(selected.some(l=>l.regional)?' including the 12-pallet Kloten extension':'')+'. Mapped prospects · '+fmt(mapped,1)+'/day. Both estimates use assumed demand.';

    const list = $('#city-lanes',root);list.replaceChildren();
    for (const l of selected) {
      const item=html('details',{},list);
      html('summary',{text:l.name+' · '+fmt(l.pallets,1)+' mapped/day'},item);
      html('p',{text:l.route+'. '+l.basis},item);
      html('p',{text:'Sector scenario '+fmt(l.market)+'/day · '+clock(l.start)+'–'+clock(l.end)+' · '+l.service+' min/stop · '+l.vehicle+' · '+l.load+' pallets per local trip.'},item);
      for(const [label,href] of l.sources) {html('a',{href,text:label},item);item.append(' ');}
    }
    return active;
  }
  root.addEventListener('input', () => {
    if (!$('#city-airport',root).checked && select.value === 'Airport catering') select.value = 'all';
    render();
  });
  $('#corridor-cost [name=km]').addEventListener('input',render);
  corridorHours.addEventListener('input',()=>{hours.value=corridorHours.value;render();});
  $('#city-next',root).addEventListener('click',()=>{do { select.selectedIndex=(select.selectedIndex+1)%select.options.length; } while (select.selectedOptions[0].disabled);render();});
  render();
}
