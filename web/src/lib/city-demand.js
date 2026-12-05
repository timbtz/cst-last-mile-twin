// Maximum throughput under simultaneous direction, system and station limits.
// After directional clipping, share the binding common resource pro rata.
export function allocateFreight(inward, outward, hours, handling, capacity) {
  const directional = hours * capacity.hourly;
  const available = Math.min(2 * directional, capacity.daily);
  const inbound = Math.min(inward, directional), outbound = Math.min(outward, directional);
  const factor = inbound + outbound ? Math.min(1, available / (inbound + outbound), handling / (inbound + outbound)) : 0;
  const forward = inbound * factor, reverse = outbound * factor;
  const volume = forward + reverse;
  return { forward, reverse, volume, available, directional, idle: available - volume, unserved: inward + outward - volume };
}

// Compare alternative train arrival sites by estimated daily vehicle-km on dedicated round trips.
// Regular full-load consignments can be consolidated across days. Small restaurant drops are individual calls.
export function rankArrivals(hubs, lanes) {
  return hubs.map(hub => {
    let km = 0;
    for (const lane of lanes) {
      for (const point of lane.points) {
        const distance = Math.hypot(75.3 * (point.lon - hub.lon), 111.2 * (point.lat - hub.lat));
        km += 2 * distance * 1.3 * lane.pallets / (lane.load * lane.points.length);
      }
    }
    return { ...hub, km };
  }).sort((a, b) => a.km - b.km);
}

// A repeating weekday, in 15-minute buckets. Each request has an earliest and a latest
// train slot at the city warehouse. Earliest-deadline-first maximises movable volume
// for divisible pallet-equivalent flows with one constant-rate resource per direction.
export function scheduleFreight(lanes, hours, handling, capacity, bufferHours = 2, dockRate = Infinity) {
  const slots = 96, byDirection = { in: [], out: [] };
  const requested = { in: 0, out: 0 };
  const local = Array(slots).fill(0);
  const carriedByLane = lanes.map(() => 0);
  for (const [index,lane] of lanes.entries()) {
    const { start, end, service, travel, direction, quantity } = lane;
    requested[direction] += quantity;
    if (quantity <= 0) continue;
    const first = Math.ceil(start * 4), last = Math.floor((end - service / 60) * 4);
    if (first > last) continue;
    const q = quantity / (last - first + 1);
    for (let t = first; t <= last; t++) {
      // 15 minutes for transfer at the city warehouse.
      const cityTime = direction === 'in' ? t / 4 - travel / 60 - 0.25 : t / 4 + (service + travel) / 60 + 0.25;
      const earliest = direction === 'in' ? cityTime - bufferHours : cityTime;
      const latest = direction === 'in' ? cityTime : cityTime + bufferHours;
      const release = Math.max(0, Math.ceil(earliest * 4));
      const deadline = Math.min(slots - 1, Math.floor(latest * 4) - 1);
      const dock = Math.max(0, Math.min(slots - 1, Math.floor(cityTime * 4)));
      local[dock] += q;
      if (release <= deadline) byDirection[direction].push({ release, deadline, q, dock, index, carried: 0 });
    }
  }
  const profiles = {};
  for (const [direction, jobs] of Object.entries(byDirection)) {
    for (const job of jobs) job.q *= Math.min(1, dockRate / (4 * local[job.dock]));
    jobs.sort((a, b) => a.deadline - b.deadline);
    profiles[direction] = Array.from({length: slots}, (_, slot) => {
      const limit = capacity.hourly * Math.max(0, Math.min(0.25, hours - slot / 4));
      let space = limit;
      for (const job of jobs) {
        if (job.q <= 0 || slot < job.release || slot > job.deadline) continue;
        const used = Math.min(space, job.q);
        job.q -= used;
        job.carried += used;
        space -= used;
        if (space <= 0) break;
      }
      return limit - space;
    });
  }
  const sum = values => values.reduce((a,b) => a + b, 0);
  const train = allocateFreight(sum(profiles.in), sum(profiles.out), hours, handling, capacity);
  const servedDocks = Array(slots).fill(0);
  for (const [direction, total] of [['in', train.forward], ['out', train.reverse]]) {
    const scheduled = sum(profiles[direction]);
    const fraction = scheduled ? total / scheduled : 0;
    profiles[direction] = profiles[direction].map(q => q * fraction);
    for (const job of byDirection[direction]) {
      const volume = job.carried * fraction;
      servedDocks[job.dock] += volume;
      carriedByLane[job.index] += volume;
    }
  }
  return { ...train, profiles, requested, carriedByLane, unserved: requested.in + requested.out - train.volume,
    peakHandling: Math.max(...local) * 4, servedPeakHandling: Math.max(...servedDocks) * 4 };
}
