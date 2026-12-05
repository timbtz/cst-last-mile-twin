"""Last-mile routing with PyVRP: heterogeneous fleet, time windows, multi-trip, pickups.

Units inside PyVRP are integers:
  distance  = metres,  duration = seconds,  time of day = seconds after midnight,
  load      = [millionths of a pallet, kg, refrigerated pallet space],
  cost      = micro-CHF (so CHF/km and CHF/h rates keep ~6 significant digits).
The distance/duration matrix defaults to great-circle distance × circuity at a profile speed;
`matrix` can be replaced by an OSRM/OpenRouteService matrix with the same shape.
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Callable

from pyvrp import Model, PenaltyParams, SolveParams
from pyvrp.stop import MaxRuntime

MICRO = 1_000_000
SLOTS_PER_EUP = 1_000_000
CITY_KM = 8.0        # with highway_kmh set, the first/last CITY_KM of a leg run at city speed, the rest at motorway speed


def leg_hours(km: float, city_kmh: float, highway_kmh: float | None) -> float:
    if not highway_kmh or km <= CITY_KM:
        return km / city_kmh
    return CITY_KM / city_kmh + (km - CITY_KM) / highway_kmh
# Temperature classes that need a refrigerated vehicle. Vaccines ('cold_chain_2_8') travel in qualified
# passive cold boxes (34.5 h hold time) and can ride on any vehicle; box cost is accounted separately.
CHILLED = {"chilled_2_8"}


@dataclass
class Place:
    id: str
    name: str
    lat: float
    lon: float


@dataclass
class Stop(Place):
    eup: float = 1.0                 # delivery
    kg: float = 250.0
    pickup_eup: float = 0.0          # returns / empties / backhaul
    service_min: float = 8.0
    window: tuple[float, float] = (0.0, 7.0)   # hours of day
    shipper: str | None = None
    temp_class: str = "ambient"
    prize_chf: float | None = None   # revenue if served; with required=False the solver may skip the stop
    required: bool = True
    district: str | None = None
    customer_type: str | None = None
    parts: dict[str, float] | None = None   # shipper -> pallets when several shippers share this stop
    night_exempt: bool = False       # case assumes this load qualifies under VRV Art. 91a


@dataclass
class FleetType:
    vehicle_id: str
    label: str
    count: int
    capacity_eup: float
    payload_kg: float
    c_km: float                      # CHF per km (variable)
    c_h: float                       # CHF per hour (fixed incl. driver)
    speed_kmh: float
    shift: tuple[float, float] = (4.0, 9.0)
    max_reloads: int = 10
    co2_kg_per_km: float = 0.0
    reefer: bool = False             # refrigerated body: may carry chilled (2–8 °C) stops
    max_shift_h: float | None = None # one route = one driver shift (e.g. 9 h, GAV); None = whole window
    highway_kmh: float | None = None # long legs: the part beyond CITY_KM runs at motorway speed
    heavy_vehicle: bool = False


@dataclass
class RoutingResult:
    feasible: bool
    cost_chf: float
    distance_km: float
    duration_h: float
    eup: float
    routes: list[dict] = field(default_factory=list)
    unserved: list[str] = field(default_factory=list)
    runtime_s: float = 0.0

    @property
    def cost_per_eup(self) -> float:
        return self.cost_chf / self.eup if self.eup else float("nan")


def haversine_km(a: Place, b: Place) -> float:
    R = 6371.0088
    p1, p2 = math.radians(a.lat), math.radians(b.lat)
    dp, dl = p2 - p1, math.radians(b.lon - a.lon)
    h = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * R * math.asin(math.sqrt(h))


def circuity_matrix(places: list[Place], circuity: float = 1.3) -> list[list[float]]:
    """Road distance estimate in km between every pair of places."""
    return [[haversine_km(a, b) * circuity for b in places] for a in places]


def auto_order_eup(stops: list[Stop], fleet: list[FleetType], max_order_eup: float = 6.0) -> float:
    """Largest order size (roll-container steps of ½ EUP) that every vehicle type can carry.

    Small drops (pharmacies, cafés) stay single orders; a 9.5-pallet supermarket drop is split into a few
    vehicle-sized orders instead of ~19 one-pallet clients, which keeps the instance small for PyVRP.
    """
    heaviest = max((s.kg for s in stops), default=250.0)
    caps = [min(f.capacity_eup, math.floor(2 * f.payload_kg / heaviest) / 2) for f in fleet]
    return max(0.5, min(max_order_eup, *caps))


def per_stop_order_eup(stop: Stop, fleet: list[FleetType], max_order_eup: float = 6.0) -> float:
    """Largest order the biggest suitable vehicle can carry for this stop (½-EUP steps, capped)."""
    caps = [min(f.capacity_eup, math.floor(2 * f.payload_kg / max(stop.kg, 1)) / 2) for f in fleet
            if not (stop.temp_class in CHILLED and not f.reefer)]
    return max(0.5, min(max_order_eup, max(caps, default=0.5)))


def _split_orders(stops: list[Stop], order_eup: float | dict[str, float]) -> list[tuple[Stop, float, float]]:
    """Split each customer's demand into orders of at most `order_eup` pallets (same address).

    A 2-pallet bakery can then be served by two cargo-bike trips or one van; service time is
    shared across the orders so a single vehicle serving all of them spends `service_min` in total.
    Returns (stop, eup, service_min) per order.
    """
    out = []
    for s in stops:
        size = order_eup[s.id] if isinstance(order_eup, dict) else order_eup
        k = max(1, math.ceil(s.eup / size - 1e-9))
        for j in range(k):
            eup = min(size, s.eup - j * size)
            out.append((s, eup, s.service_min / k))
    return out


def solve(depot: Place | list[Place], stops: list[Stop], fleet: list[FleetType], *,
          km_matrix: list[list[float]] | None = None, circuity: float = 1.3,
          runtime_s: float = 2.0, seed: int = 1, order_eup: float | None = None,
          fleet_by_depot: dict[str, list[FleetType]] | None = None, order_mode: str = "min") -> RoutingResult:
    """Solve the last mile from one depot, or from several (multi-depot: each fleet type is available at
    every depot with `count` vehicles, or per depot via `fleet_by_depot`; the solver decides which hub
    serves which customer)."""
    depots: list[Place] = depot if isinstance(depot, list) else [depot]
    if fleet_by_depot:
        fleet = [f for p in depots for f in fleet_by_depot.get(p.id, [])]
        fleet_by_depot = {k: v for k, v in fleet_by_depot.items()}
    nd = len(depots)
    places: list[Place] = [*depots, *stops]
    km = km_matrix or circuity_matrix(places, circuity)
    if order_eup is None:
        # 'min': every order fits every vehicle (lets cargo bikes take half-pallets of a bigger drop);
        # 'per_stop': orders sized for the largest suitable vehicle (keeps big supermarket drops few orders)
        order_eup = ({s.id: per_stop_order_eup(s, fleet) for s in stops} if order_mode == "per_stop"
                     else auto_order_eup(stops, fleet))
    orders = _split_orders(stops, order_eup)
    stop_index = {s.id: i + nd for i, s in enumerate(stops)}     # index into places / km

    m = Model()
    depot_locs = [m.add_location(x=p.lon, y=p.lat, name=p.id) for p in depots]
    ds = [m.add_depot(loc, name=p.id) for loc, p in zip(depot_locs, depots)]
    stop_locs = {s.id: m.add_location(x=s.lon, y=s.lat, name=s.id) for s in stops}
    loc_place = [(loc, i) for i, loc in enumerate(depot_locs)] + [(stop_locs[s.id], stop_index[s.id]) for s in stops]

    profiles = {}
    all_fleet = [f for fs in fleet_by_depot.values() for f in fs] if fleet_by_depot else fleet
    pkey = lambda f: (round(f.speed_kmh, 3), f.highway_kmh)
    for f in all_fleet:
        if pkey(f) not in profiles:
            profiles[pkey(f)] = m.add_profile(name=f"{f.speed_kmh:g}/{f.highway_kmh or '-'} km/h")
    vt_meta: list[tuple[FleetType, int]] = []                      # vehicle type index -> (fleet type, depot index)
    # A depot solve may mix its orders on any tour. Claim an exemption only
    # when every order offered to that solve qualifies. Times are within one day.
    exempt_pool = all(s.night_exempt for s in stops)
    for di, d in enumerate(ds):
        for f in (fleet_by_depot.get(depots[di].id, []) if fleet_by_depot else fleet):
            start, end = f.shift
            if f.heavy_vehicle and not exempt_pool:
                start, end = max(start, 5.0), min(end, 22.0)
            if start >= end:
                continue
            slots = int(round(f.capacity_eup * SLOTS_PER_EUP))
            m.add_vehicle_type(
                num_available=f.count, capacity=[slots, int(f.payload_kg), slots if f.reefer else 0],
                start_depot=d, end_depot=d, tw_early=int(start * 3600), tw_late=int(end * 3600),
                **({"shift_duration": int(f.max_shift_h * 3600)} if f.max_shift_h else {}),
                unit_distance_cost=int(round(f.c_km * MICRO / 1000)),          # micro-CHF per metre
                unit_duration_cost=int(round(f.c_h * MICRO / 3600)),           # micro-CHF per second
                profile=profiles[pkey(f)], reload_depots=[d], max_reloads=f.max_reloads,
                name=f"{f.vehicle_id}@{depots[di].id}",
            )
            vt_meta.append((f, di))
    if not vt_meta:
        return RoutingResult(not any(s.required for s in stops), 0, 0, 0, 0, unserved=[s.id for s in stops])
    for s, eup, service in orders:
        slots = math.ceil(eup * SLOTS_PER_EUP - 1e-9)
        chilled = s.temp_class in CHILLED
        prize = int(round((s.prize_chf or 0) * (eup / s.eup if s.eup else 1) * MICRO))
        m.add_client(stop_locs[s.id], delivery=[slots, int(round(s.kg * eup)), slots if chilled else 0],
                     pickup=[int(round(s.pickup_eup * (eup / s.eup if s.eup else 1.0) * SLOTS_PER_EUP)), 0, 0],   # eup == 0: pickup-only stop
                     service_duration=int(round(service * 60)),
                     tw_early=int(s.window[0] * 3600), tw_late=int(s.window[1] * 3600),
                     prize=prize, required=s.required, name=s.id)

    for (speed, hw), prof in profiles.items():
        for a, i in loc_place:
            for b, j in loc_place:
                if a is not b:
                    m.add_edge(a, b, distance=int(round(km[i][j] * 1000)),
                               duration=int(round(leg_hours(km[i][j], speed, hw) * 3600)), profile=prof)

    # Costs are in micro-CHF, so the default penalty cap (1e5) is far below one metre-second of cost
    # and PyVRP cannot push solutions back to feasibility; raise the cap accordingly.
    params = SolveParams(penalty=PenaltyParams(max_penalty=1e10))
    res = m.solve(stop=MaxRuntime(runtime_s), seed=seed, display=False, params=params)
    sol = res.best
    routes, served = [], set()
    tot_cost = tot_km = tot_h = 0.0
    for r in sol.routes():
        f, di = vt_meta[r.vehicle_type()]
        home = depots[di]
        hp = [home.lon, home.lat]
        path, schedule, visited = [hp], [], []
        for act in r.schedule():
            if act.is_client():
                s, eup, _ = orders[act.idx]
                served.add(s.id)
                if not visited or visited[-1] != s.id or schedule[-1]["trip"] != act.trip:
                    visited.append(s.id)
                    path.append([s.lon, s.lat])
                    schedule.append({"stop": s.id, "trip": act.trip, "arrive_h": act.start_time / 3600, "eup": eup,
                                     "pickup": s.pickup_eup * (eup / s.eup if s.eup else 1.0)})
                else:
                    schedule[-1]["eup"] += eup
                    schedule[-1]["pickup"] += s.pickup_eup * (eup / s.eup if s.eup else 1.0)
            elif act.is_depot() and path[-1] != hp:
                path.append(hp)
        if path[-1] != hp:
            path.append(hp)
        dist_km, dur_h = r.distance() / 1000, r.duration() / 3600
        cost = dist_km * f.c_km + dur_h * f.c_h
        tot_cost, tot_km, tot_h = tot_cost + cost, tot_km + dist_km, tot_h + dur_h
        routes.append({
            "vehicle_id": f.vehicle_id, "label": f.label, "depot_id": home.id, "trips": r.num_trips(), "stops": visited,
            "path": path, "eup": sum(x["eup"] for x in schedule), "distance_km": dist_km, "duration_h": dur_h,
            "cost_chf": cost, "start_h": r.start_time() / 3600, "end_h": r.end_time() / 3600,
            "co2_kg": dist_km * f.co2_kg_per_km, "last_delivery_h": max((x["arrive_h"] for x in schedule), default=None),
            "schedule": schedule, "feasible": r.is_feasible(),
        })
    return RoutingResult(feasible=sol.is_feasible(), cost_chf=tot_cost, distance_km=tot_km, duration_h=tot_h,
                         eup=sum(s.eup for s in stops), routes=routes,
                         unserved=[s.id for s in stops if s.id not in served], runtime_s=runtime_s)


def per_depot(result: RoutingResult) -> dict[str, dict]:
    """Totals per depot (hub) of a (multi-depot) solution."""
    out: dict[str, dict] = {}
    for r in result.routes:
        d = out.setdefault(r["depot_id"], {"routes": 0, "stops": set(), "eup": 0.0, "distance_km": 0.0, "cost_chf": 0.0, "co2_kg": 0.0})
        d["routes"] += 1
        d["stops"].update(r["stops"])
        for k in ("eup", "distance_km", "cost_chf", "co2_kg"):
            d[k] += r[k]
    return {k: {**v, "stops": len(v["stops"])} for k, v in out.items()}


def fleet_from_inputs(I, vehicle_ids: dict[str, int], *, speed_kmh: dict[str, float] | None = None,
                      shift: tuple[float, float] = (4.0, 9.0), kg_per_eup: float | None = None,
                      max_shift_h: float | None = None, highway_kmh: float | None = None) -> list[FleetType]:
    """Build PyVRP fleet types from the normalized vehicle table (costs incl. driver).

    A key 'van35_bev:reefer' adds the refrigerated variant: data pack surcharge 'refrigerated'
    (+20 % of the vehicle rate, Citytrans 04/2025) on both the km and the hour rate.
    """
    speeds = {"cargobike": 14.0, "van35": 22.0, "truck18": 20.0, "semi40": 18.0}   # research defaults
    speeds.update(speed_kmh or {})
    out = []
    reefer_factor = 1 + I.surcharges.get("refrigerated", 0.20)
    for key, count in vehicle_ids.items():
        vid, _, variant = key.partition(":")
        v = I.vehicles[vid]
        reefer = variant == "reefer"
        f = reefer_factor if reefer else 1.0
        share, wi = I.params.get("labour.driver_share_of_fix", 0.6), I.params.get("labour.wage_index", 1.0)
        fix = v["fix_chf_per_h"] * (1 - share + share * wi)
        out.append(FleetType(vehicle_id=key, label=v["label"] + (" (refrigerated)" if reefer else ""), count=count,
                             capacity_eup=v["capacity_eup"], payload_kg=v["payload_t"] * 1000,
                             c_km=v["var_chf_per_km"] * f, c_h=fix * f,
                             speed_kmh=speeds[v["vehicle_class"]], heavy_vehicle=bool(v["heavy_vehicle"]), shift=shift, reefer=reefer, max_shift_h=max_shift_h,
                             highway_kmh=None if v["vehicle_class"] == "cargobike" else highway_kmh,
                             co2_kg_per_km=I.emission_factors.get(vid) or 0.0))
    return out
