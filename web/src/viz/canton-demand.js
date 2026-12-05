import { clusters, sectors, cantonLanes, dispatchWaves } from '../data/canton-demand.js';
import { $, html, svg } from '../lib/dom.js';
import { fmt, clock, chf } from '../lib/format.js';
import { post } from '../lib/api.js';

const total = items => items.reduce((sum,q)=>sum+q,0);

const project = (lon,lat) => [42+(lon-8.375)*1200,35+(47.505-lat)*1850];

function drawClusters(map, geography, hub, amounts, route = null) {
  map.setAttribute('viewBox','0 0 520 300');
  map.replaceChildren();
  for (const {rings,fill,stroke} of geography) {
    for (const ring of rings) {
      const d = 'M'+ring.map(p=>project(...p).map(v=>v.toFixed(1)).join(',')).join('L')+'Z';
      svg('path',{d,fill,stroke,'stroke-width':0.8},map);
    }
  }
  const [hx,hy] = project(hub.lon,hub.lat);
  if (!route) {
    const mainHaul = 'M8,'+(hy+35)+' Q80,'+(hy+35)+' '+hx+','+hy;
    svg('path',{d:mainHaul,fill:'none',stroke:'var(--accent)','stroke-dasharray':'3 5'},map);
    svg('text',{x:12,y:hy+52,fill:'var(--muted)','font-size':10,text:'From Härkingen'},map);
    if (amounts.some(q=>q>0)) {
      const pallet=svg('rect',{x:-2.5,y:-2.5,width:5,height:5,fill:'var(--accent)',class:'freight-motion'},map);
      svg('animateMotion',{path:mainHaul,dur:'5s',repeatCount:'indefinite'},pallet);
    }
  }
  for (const [i,c] of clusters.entries()) {
    const [x,y]=project(c.lon,c.lat);
    svg('line',{x1:hx,y1:hy,x2:x,y2:y,stroke:'var(--line-strong)','stroke-width':1.8},map);
    const circle=svg('circle',{cx:x,cy:y,r:4+Math.sqrt(amounts[i])/15,fill:'var(--lastmile)'},map);
    svg('title',{text:c.districts+' · '+fmt(amounts[i])+' pallets/day'},circle);
    svg('text',{x,y:y-14,'text-anchor':'middle',fill:'var(--text)','font-size':13,text:c.name.split(' · ')[0]},map);
  }
  svg('rect',{x:hx-5,y:hy-5,width:10,height:10,transform:'rotate(45 '+hx+' '+hy+')',fill:'var(--accent)'},map);
  svg('text',{x:hx-7,y:hy+19,'text-anchor':'end',fill:'var(--text)','font-size':12,text:'Zentrum Nord'},map);
  if (route) {
    const points = route.path.map(p => project(...p).join(',')).join(' ');
    const trace = svg('polyline',{points,fill:'none',stroke:'var(--accent)','stroke-width':3,
      'stroke-linejoin':'round',pathLength:1,class:'dispatch-trace'},map);
    svg('title',{text:'Solved truck tour from the warehouse and back'},trace);
  }

}

function table(host, columns, rows) {
  const scroll = html('div',{class:'hscroll'},host);
  const tbl = html('table',{class:'tbl'},scroll);
  const tr = html('tr',{},html('thead',{},tbl));
  for (const name of columns) html('th',{scope:'col',text:name},tr);
  const body = html('tbody',{},tbl);
  for (const row of rows) {
    const line = html('tr',{},body);
    for (const text of row) html('td',{text},line);
  }
}

export function initCanton(root, country, city) {
  const hub = country.nodes.find(n=>n.id === 'hub_zurich_zentrum_nord');
  const geography = [
    {rings:city.boundary, fill:'var(--surface-2)',stroke:'var(--land-line)'},
    {rings:country.lakes.find(l=>l.name === 'Lake Zurich').rings,fill:'var(--lake)',stroke:'var(--lake-line)'},
  ];
  const scenario = $('#canton-scenario',root), sectorSelect = $('#canton-sector',root);
  const trigger = $('#canton-run',root), result = $('#canton-result',root);
  for (const sector of sectors) html('option',{value:sector.id,text:sector.name},sectorSelect);
  let generation=0, jobs=[];
  function reset() {
    generation++;
    jobs=[];
    $('#dispatch-preview',root).hidden=true;
    trigger.disabled=true;
    result.replaceChildren();
  }
  function demand(share) {
    const index=Number(scenario.value);
    const lanes=cantonLanes(index,sectorSelect.value,share,hub);
    const groups = [...new Set(lanes.map(l=>l.sector))];
    const amounts=clusters.map(c=>total(lanes.filter(l=>l.cluster===c).map(l=>l.quantity)));
    $('#canton-total',root).textContent = fmt(total(groups.map(s=>s.scenarios[index])))+' potential pallets/day · '+sectorSelect.selectedOptions[0].text+'.';
    const windows = $('#canton-windows',root);
    windows.replaceChildren();
    for (const s of groups) {
      const row = html('div',{class:'receiving-row'},windows);
      html('span',{text:s.name},row);
      html('small',{text:clock(s.start)+'–'+clock(s.end)+' · '+s.service+' min/stop'},row);
      const track=html('div',{class:'receiving-track'},row);
      html('i',{style:'left:'+100*s.start/24+'%;width:'+100*(s.end-s.start)/24+'%'},track);
    }
    html('small',{class:'note',text:'Assumed weekday windows, midnight to midnight.'},windows);
    for (const map of [$('#canton-map',root), $('#hero-demand-map')]) drawClusters(map,geography,hub,amounts);
    const list=$('#canton-clusters',root);
    list.replaceChildren();
    table(list,['Regional node','Offered pallets/day'],clusters.map((c,i)=>[c.name,fmt(amounts[i],1)]));
    const assumptions=$('#canton-assumptions',root);
    assumptions.replaceChildren();
    table(assumptions,['Sector','Estimated range','Scenario/day','Receiving window','Min/stop','City / West / North / East'],groups.map(s=>[s.name,s.range.map(v=>fmt(v)).join('–'),fmt(s.scenarios[index]),clock(s.start)+'–'+clock(s.end),s.service,s.shares.map(v=>Math.round(100*v)+'%').join(' / ')]));
    for (const s of groups) html('p',{text:s.name+' · '+s.basis},assumptions);
    for (const c of clusters) html('small',{text:c.name+' covers '+c.districts+'. '},assumptions);
    return lanes;
  }
  function prepare(lanes,plan) {
    reset();
    for (const sector of new Set(lanes.map(l=>l.sector))) {
      const quantities=clusters.map(c=>plan.carriedByLane[lanes.findIndex(l=>l.sector===sector && l.cluster===c)]);
      for (const wave of dispatchWaves(quantities)) jobs.push({...wave,sector});
    }
    trigger.disabled=!jobs.length;
    const whole=total(jobs.map(job=>total(job.loads)*job.repeats));
    result.textContent=fmt(whole)+' whole pallets ready to route.';
  }
  trigger.addEventListener('click',async()=>{
    const current=generation, rows=[], batch=jobs;
    let served=0, distance=0, trips=0, cost=0, missed=0, bestStops=0;
    trigger.disabled=true;
    try {
      for (const [i,job] of batch.entries()) {
        result.textContent='Solving dispatch pattern '+(i+1)+' of '+batch.length+'…';
        const {sector,loads,repeats}=job;
        const stops=clusters.flatMap((c,j)=>loads[j] ? [{...c,eup:loads[j],kg:sector.kg,service_min:sector.service,
          window:[sector.start,sector.end-sector.service/60],temp_class:sector.chilled?'chilled_2_8':'ambient'}] : []);
        for (const stop of stops) delete stop.districts;
        const fleet=sector.chilled?'truck18_bev:reefer':'truck18_bev';
        const run=await post('/api/route',{hub,stops,fleet:{[fleet]:4},shift:[5,20],runtime_s:0.18});
        if (generation!==current) return;
        const volume=total(loads)*repeats;
        if (!run.feasible) {missed+=volume;rows.push([sector.name,fmt(repeats),'No feasible pattern',fmt(volume)]);continue;}
        for (const route of run.routes) {
          const distinct = new Set(route.stops).size;
          if (distinct <= bestStops) continue;
          bestStops=distinct;
          $('#dispatch-preview',root).hidden=false;
          drawClusters($('#dispatch-map',root),geography,hub,loads,route);
          const visits=route.schedule.map(stop=>clusters.find(c=>c.id===stop.stop).name.split(' · ')[0]+' '+clock(stop.arrive_h));
          $('#dispatch-caption',root).textContent=sector.name+' · '+fmt(route.eup)+' pallets · '+visits.join(' → ')+' · back at '+clock(route.end_h);
        }
        const sequence=run.routes.map(r=>r.stops.map(id=>clusters.find(c=>c.id===id).name.split(' · ')[0]).join(' → ')).join(' / ');
        served+=volume;
        distance+=run.distance_km*repeats;
        cost+=run.cost_chf*repeats;
        trips+=total(run.routes.map(r=>r.trips))*repeats;
        rows.push([sector.name,fmt(repeats),sequence,fmt(volume)]);
      }
      result.replaceChildren();
      html('p',{text:fmt(served)+' pallets/day on feasible routes · '+fmt(trips)+' estimated truck trips.'},result);
      const detail=html('details',{class:'pitch-inspect'},result);
      html('summary',{text:'Inspect dispatches and volume accounting'},detail);
      html('p',{text:fmt(distance)+' vehicle-km · '+chf(cost,0)+' local transport/day · '+fmt(missed)+' whole pallets without a feasible pattern.'},detail);
      table(detail,['Sector','Repeats','Stops per pattern','Pallets tested/day'],rows);
      html('p',{text:'Each trip starts and ends at Zentrum Nord. One representative order per regional node holds up to six pallets. PyVRP checks truck payload, refrigeration and receiving windows per pattern. Repetitions estimate daily work assuming parallel vehicles. Household drops, shared fleet rosters and synchronised unloading queues require finer routing.'},detail);
    } catch (err) {
      if (generation===current) result.textContent='Route calculation failed. '+err.message;
    } finally {
      if (generation===current) trigger.disabled=false;
    }
  });
  return {demand,prepare,reset};
}
