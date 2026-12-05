"""Network design for the Zurich last mile: which depots to open, which customers to serve, which tours.

Location-routing with optional customers ("prize-collecting"):
  * nodes   - suppliers (origins), the consolidation hub, CST city hubs, candidate warehouses / micro-hubs
              (OSM warehouses, logistics, industrial plots, multi-storey parking), customers by segment
  * edges   - road distance (straight line x circuity) and drive time per vehicle profile
  * revenue - each customer pays a price per pallet anchored on what its delivery costs today by direct
              truck, minus a discount, plus any assumed shipper premium
  * costs   - routing (km x c_km + h x c_h, data-pack rates incl. driver), feeder e-trucks CST hub ->
              micro-hubs, handling per pallet (3 steps, +1 at a micro-hub), depot rent, depot capital
              (capex x annuity), main haul X per pallet
  * search  - greedy: best single CST city hub, then add the depot (CST hub or warehouse) that raises daily
              profit most, within the capex budget, until nothing improves. Every configuration is one
              routing search with optional customers and hard depot throughput limits.
Outputs the handbook deliverables: TCO per pallet vs road and X_max, operating concept, revenue, pilot.
"""
from __future__ import annotations

import dataclasses
import json
import math
import os
import sqlite3
from concurrent.futures import ProcessPoolExecutor
from concurrent.futures.process import BrokenProcessPool
from multiprocessing import get_context
from pathlib import Path

from cst import assumptions, model, routing, scenario

SITES = Path(__file__).resolve().parent.parent / "web" / "data" / "earth" / "zurich_sites.json"
HB = (47.3779, 8.5403)                     # Zurich main station: centre for rent class
CITY_CENTRE_KM = 2.5
RENTED_M2 = {"logistics": 1500, "warehouse": 1500, "industrial": 1000, "parking": 400}
KIND_RANK = {"logistics": 0, "warehouse": 1, "industrial": 2, "parking": 3}

DEFAULT_SHIPPERS_CASES = ("zurich", "retail_zurich")
DEFAULT_FLEET = {"van35_bev": 40, "van35_bev:reefer": 30, "cargobike_bev": 30, "truck18_bev": 40}
CAPACITY_TOL = 1e-8
VOLUME_PRIZE_CHF_PER_EUP = 1000.0   # objective 'volume': makes every pallet worth a detour; P&L is still the real one
# the user's example: supermarkets only 04:00-07:00, 30 min per delivery
SEGMENT_DEFAULTS = {"retail": {"window": (4.0, 7.0), "service_min": 30.0}}


def _km(a, b) -> float:
    R = 6371.0088
    p1, p2 = math.radians(a[0]), math.radians(b[0])
    dp, dl = p2 - p1, math.radians(b[1] - a[1])
    h = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * R * math.asin(math.sqrt(h))


def annuity(i: float, n: float) -> float:
    return i / (1 - (1 + i) ** -n) if i > 0 else 1 / n


# ------------------------------------------------------------------ graph

def default_shippers(con: sqlite3.Connection) -> list[str]:
    q = f"SELECT id FROM shipper WHERE case_id IN ({','.join('?' * len(DEFAULT_SHIPPERS_CASES))}) ORDER BY case_id, id"
    return [r[0] for r in con.execute(q, DEFAULT_SHIPPERS_CASES)]


def segment_prices(I, con: sqlite3.Connection, shippers: list[str], road_uplift=0.0, carbon_chf_t=0.0) -> dict[str, float]:
    """Modeled direct-road cost per pallet for each shipper, used as the reference offer."""
    out = {}
    cases = {r["case_id"] for r in con.execute(f"SELECT case_id FROM shipper WHERE id IN ({','.join('?' * len(shippers))})", shippers)}
    for case_id in cases:
        for sg in scenario.segments(con, case_id):
            if sg["shipper"] not in shippers and not any(p in shippers for p in sg["shipper"].split("+")):
                continue
            o = {"demand.eup_per_day": sg["eup"], "demand.stops_per_day": sg["drops"], "demand.kg_per_eup": sg["kg_per_eup"],
                 "demand.deadline_h": sg["window"][1], "route.service_min_per_stop": sg["service_min"],
                 "road.night_ban_applies": sg["night_ban"]}
            r = model.evaluate(I, o, {"road_vehicle": sg["vehicle"]})
            for sid in sg["shipper"].split("+"):
                acc = out.setdefault(sid, [0.0, 0.0])
                qty = sg["eup"]
                if "+" in sg["shipper"]:
                    # Vaccines share the first pharmacy wave. Weight this road rate by
                    # each shipper's own pallets in that wave.
                    qty = con.execute(
                        "SELECT SUM(eup_per_day) FROM demand WHERE shipper_id=? AND window_start="
                        "(SELECT MIN(window_start) FROM demand WHERE shipper_id=?)", (sid, sid)
                    ).fetchone()[0]
                rate = r["results"]["road_cost_per_eup"] * (1 + road_uplift)
                rate += r["results"]["road_co2_kg_per_eup"] * carbon_chf_t / 1000
                acc[0] += rate * qty
                acc[1] += qty
    return {k: (v[0] / v[1] if v[1] else 0.0) for k, v in out.items()}


def candidate_sites(con: sqlite3.Connection, P: dict, k: int = 10) -> list[dict]:
    """Micro-hub candidates from OSM: largest logistics/warehouse/industrial sites and parking garages, spread out."""
    if not SITES.exists():
        return []
    sites = json.loads(SITES.read_text(encoding="utf-8"))["sites"]
    ranked = sorted(sites, key=lambda s: (KIND_RANK.get(s["kind"], 9), -(s.get("bbox_m2") or 0)))[:60]
    chosen: list[dict] = []
    for s in ranked:                                   # farthest-point thinning: at least 1.2 km apart
        if all(_km((s["lat"], s["lon"]), (c["lat"], c["lon"])) > 1.2 for c in chosen):
            chosen.append(s)
        if len(chosen) >= k:
            break
    out = []
    for s in chosen:
        area = min(s.get("bbox_m2") or 300, RENTED_M2.get(s["kind"], 500))
        centre = _km((s["lat"], s["lon"]), HB) <= CITY_CENTRE_KM
        rent_m2 = P["hub.rent_chf_m2_year"] if centre else 130.0
        out.append({"id": s["id"], "name": s.get("name") or s["kind"].title(), "kind": s["kind"], "lat": s["lat"], "lon": s["lon"],
                    "area_m2": area, "rent_m2_year": rent_m2, "capex_chf": P["design.microhub_capex_chf"],
                    "rent_chf_year": area * rent_m2, "capacity_eup_day": area / P["hub.m2_per_daily_eup"],
                    "role": "micro_hub", "location": "city centre" if centre else "city edge"})
    return out


def cst_hubs(con: sqlite3.Connection, P: dict) -> list[dict]:
    rows = con.execute("SELECT id, label, lat, lon, attrs_json FROM node WHERE kind='distribution_hub' ORDER BY id").fetchall()
    out = []
    for r in rows:
        a = json.loads(r["attrs_json"] or "{}")
        area = 2500.0
        out.append({"id": r["id"], "name": r["label"], "kind": "cst_hub", "lat": r["lat"], "lon": r["lon"], "stage": a.get("stage"),
                    "area_m2": area, "rent_m2_year": P["hub.rent_chf_m2_year"], "capex_chf": P["design.cst_hub_capex_chf"],
                    "rent_chf_year": area * P["hub.rent_chf_m2_year"], "capacity_eup_day": area / P["hub.m2_per_daily_eup"],
                    "role": "cst_hub", "location": "city centre" if _km((r["lat"], r["lon"]), HB) <= CITY_CENTRE_KM else "city edge"})
    return out


def build_stops(I, con: sqlite3.Connection, shippers: list[str], discount: float,
                overrides: dict[str, dict] | None = None) -> tuple[list[routing.Stop], dict]:
    """Customer stops with revenue (prize); per-segment window/service overrides (e.g. supermarkets 04-07, 30 min)."""
    prices = segment_prices(I, con, shippers)
    _, stops = scenario.routing_instance(con, shippers)
    sector = {r["id"]: r["sector"] for r in con.execute(f"SELECT id, sector FROM shipper WHERE id IN ({','.join('?' * len(shippers))})", shippers)}
    for s in stops:
        parts = (s.shipper or "").split("+")
        base_sector = sector.get(parts[0], "")
        o = {**SEGMENT_DEFAULTS.get(base_sector, {}), **((overrides or {}).get(parts[0], {}))}
        if "window" in o:
            w0 = max(o["window"][0], scenario.access_floor(con, s.district, s.lat, s.lon))   # access rules still apply
            s.window = (w0, max(w0 + 0.25, o["window"][1]))
        if "service_min" in o:
            s.service_min = o["service_min"]
        price = sum(prices[p] * qty for p, qty in s.parts.items()) / s.eup if s.eup else 0.0
        s.prize_chf = s.eup * price * (1 - discount)
        s.required = False
    return stops, prices


# ------------------------------------------------------------------ evaluation of one depot configuration

def feeder_sources(cfg: list[dict]) -> dict[str, str]:
    hubs = [d for d in cfg if d["role"] == "cst_hub"]
    return {d["id"]: min(hubs, key=lambda h: _km((h["lat"], h["lon"]), (d["lat"], d["lon"])))["id"]
            for d in cfg if d["role"] == "micro_hub"}


def depot_throughput(per: dict, sources: dict[str, str]) -> dict[str, float]:
    throughput = {depot: volume["eup"] for depot, volume in per.items()}
    for micro, hub in sources.items():
        throughput[hub] = throughput.get(hub, 0.0) + throughput.get(micro, 0.0)
    return throughput


def _solve_job(args):
    cfg, depots, stops, fleet, runtime_s, seed = args
    capacities = {d["id"]: d["capacity_eup_day"] for d in cfg}
    sources = feeder_sources(cfg)
    if not stops:
        return routing.RoutingResult(True, 0, 0, 0, 0)

    # PyVRP has vehicle loads but no shared daily throughput constraint. A relaxed
    # route solve can still be used when its throughput fits. Otherwise use its
    # tours to estimate stop contribution and solve with capacity-bounded allocations.
    proposal = routing.solve(depots, stops, [], fleet_by_depot={d.id: fleet for d in depots},
                             runtime_s=runtime_s, seed=seed, order_mode="per_stop")
    throughput = depot_throughput(routing.per_depot(proposal), sources)
    if proposal.feasible and all(throughput.get(d, 0.0) <= cap + CAPACITY_TOL for d, cap in capacities.items()):
        return proposal

    route_rates: dict[tuple[str, str], tuple[float, float]] = {}
    for route in proposal.routes:
        cost_per_eup = route["cost_chf"] / (route["eup"] or 1.0)
        for row in route["schedule"]:
            key = row["stop"], route["depot_id"]
            qty, cost = route_rates.get(key, (0.0, 0.0))
            route_rates[key] = qty + row["eup"], cost + row["eup"] * cost_per_eup

    def contribution(s, depot):
        qty, cost = route_rates.get((s.id, depot.id), (0.0, 0.0))
        # Approximate the last-mile cost of stops without a route at this depot.
        if not qty:
            km = routing.haversine_km(s, depot) * 1.3
            cost = min((f.c_h * (s.service_min / 60 + km / f.speed_kmh) + f.c_km * km for f in fleet
                        if s.temp_class not in routing.CHILLED or f.reefer), default=math.inf)
        return (s.prize_chf or 0.0) - (cost * s.eup / qty if qty else cost)

    # Mandatory stops reserve their full volume before optional orders compete.
    # An allocation to a microhub also reserves space at its supplying CST hub.
    options = {s.id: sorted(((contribution(s, d), d.id) for d in depots), reverse=True) for s in stops}
    ordered = sorted(stops, key=lambda s: (not s.required, -s.eup if s.required else -options[s.id][0][0] / s.eup))
    assigned: dict[str, list[routing.Stop]] = {d.id: [] for d in depots}
    remaining = capacities.copy()
    for s in ordered:
        unallocated = s.eup
        reserved = remaining.copy()
        for score, depot in options[s.id]:
            if not s.required and score == -math.inf:
                break
            chain = (depot, sources[depot]) if depot in sources else (depot,)
            qty = min(unallocated, *(reserved[d] for d in chain))
            if qty <= CAPACITY_TOL and s.eup > 0:
                continue
            share = qty / s.eup if s.eup else 1.0
            assigned[depot].append(dataclasses.replace(s, eup=qty, service_min=s.service_min * share,
                                                       prize_chf=(s.prize_chf or 0.0) * share,
                                                       pickup_eup=s.pickup_eup * share))
            for d in chain:
                reserved[d] -= qty
            unallocated -= qty
            if unallocated <= CAPACITY_TOL:
                break
        if s.required and unallocated > CAPACITY_TOL:
            for group in assigned.values():
                if group and group[-1].id == s.id:
                    group.pop()
        else:
            remaining = reserved
    active = [(d, assigned[d.id]) for d in depots if assigned[d.id]]
    results = [routing.solve(d, group, fleet, runtime_s=runtime_s / len(active), seed=seed, order_mode="per_stop")
               for d, group in active]
    routes = [r for res in results for r in res.routes]
    return routing.RoutingResult(
        all(res.feasible for res in results), sum(res.cost_chf for res in results),
        sum(res.distance_km for res in results), sum(res.duration_h for res in results),
        sum(r["eup"] for r in routes), routes)


def mainhaul_kg_per_eup(P):
    return P["geo.funicular_distance_km"] * P["funicular.kwh_per_eup_km"] * P["emissions.electricity_kg_kwh"]


def evaluate_config(I, P: dict, cfg: list[dict], stops: list[routing.Stop], res: routing.RoutingResult, horizon: float, carbon_chf_t: float = 0.0) -> dict:
    by_id = {s.id: s for s in stops}
    delivered: dict[str, float] = {}
    assignment: dict[str, str] = {}
    for route in res.routes:
        for row in route["schedule"]:
            sid = row["stop"]
            delivered[sid] = delivered.get(sid, 0.0) + row["eup"]
            assignment[sid] = route["depot_id"]
    revenue = sum((by_id[sid].prize_chf or 0.0) * qty / by_id[sid].eup for sid, qty in delivered.items() if qty)
    per = routing.per_depot(res)
    eup_served = sum(delivered.values())
    level, wi = P["handling.cost_level"], P.get("labour.wage_index", 1.0)
    c_full, c_excl = model.handling_per_step(I, level, True, wi), model.handling_per_step(I, level, False, wi)
    days = P["demand.operating_days_year"]
    a = annuity(P["hub.build.interest_rate"], horizon)
    handling = feeder = rent = capital = feeder_kg = 0.0
    truck = I.vehicles["truck18_bev"]
    sites = {d["id"]: d for d in cfg}
    sources = feeder_sources(cfg)
    throughput = depot_throughput(per, sources)
    depots_out = []
    for d in cfg:
        e = per.get(d["id"], {}).get("eup", 0.0)
        handling += e * (c_full + P["handling.cst_container_unload_chf"] + c_excl + (c_excl if d["role"] == "micro_hub" else 0.0))
        rent += d["rent_chf_year"] / days
        capital += d["capex_chf"] * a / days
        f = 0.0
        if d["id"] in sources and e > 0:
            src = sites[sources[d["id"]]]
            trips = math.ceil(e / (truck["capacity_eup"] * 0.9))
            km = 2 * _km((src["lat"], src["lon"]), (d["lat"], d["lon"])) * 1.3 * trips
            f = km * truck["var_chf_per_km"] + (km / 30.0 + trips * P["route.load_min_per_tour"] * 2 / 60) * truck["fix_chf_per_h"]
            feeder_kg += km * I.emission_factors.get("truck18_bev", 0.0)
            feeder += f
        handled = throughput.get(d["id"], 0.0)
        depots_out.append({**{k: d[k] for k in ("id", "name", "kind", "lat", "lon", "capex_chf", "location", "area_m2", "capacity_eup_day")},
                           "rent_chf_day": d["rent_chf_year"] / days, "eup": e, "stops": per.get(d["id"], {}).get("stops", 0),
                           "throughput_eup": handled, "over_capacity": handled > d["capacity_eup_day"] + CAPACITY_TOL,
                           "feeder_chf_day": f})
    mainhaul = P["mainhaul.price_chf_eup"] * eup_served
    costs = {"routing": res.cost_chf, "feeder": feeder, "handling": handling, "depot_rent": rent,
             "depot_capital": capital, "mainhaul": mainhaul}
    mainhaul_kg = eup_served * mainhaul_kg_per_eup(P)
    route_kg = sum(r["co2_kg"] for r in res.routes)
    carbon_kg = route_kg + feeder_kg + mainhaul_kg
    # The route solver already priced last-mile emissions in its kilometre rate.
    costs["routing"] -= route_kg * carbon_chf_t / 1000
    costs["carbon"] = carbon_kg * carbon_chf_t / 1000
    profit_day = revenue - sum(costs.values())
    capex = sum(d["capex_chf"] for d in cfg)
    operating_year = (profit_day + capital) * days               # before the capital charge
    payback = capex / operating_year if operating_year > 0 else None
    npv = -capex + operating_year * (1 - (1 + P["hub.build.interest_rate"]) ** -horizon) / P["hub.build.interest_rate"]
    shortfall = sum(max(0.0, s.eup - delivered.get(s.id, 0.0)) for s in stops if s.required)
    return {"depots": depots_out, "served": len(delivered), "unserved": [s.id for s in stops if s.id not in delivered],
            "delivered_eup_by_stop": delivered,
            "eup_per_day": eup_served, "revenue_day": revenue, "costs_day": costs, "profit_day": profit_day,
            "profit_year": profit_day * days, "capex_chf": capex, "payback_years": payback, "npv_chf": npv,
            # the case question for this plan: the highest main-haul price at which it still breaks even
            "mainhaul_breakeven_per_eup": (P["mainhaul.price_chf_eup"] + profit_day / eup_served) if eup_served else None,
            "routes": res.routes, "assignment": assignment, "required_eup_shortfall": shortfall,
            "feasible": res.feasible and shortfall <= CAPACITY_TOL and not any(d["over_capacity"] for d in depots_out),
            "distance_km": res.distance_km,
            "co2_kg": route_kg, "chain_co2_kg": carbon_kg}


# ------------------------------------------------------------------ greedy location search

def _matches(stop: routing.Stop, ids: set[str]) -> bool:
    """A selection id may be the stop id ('osm:node/1@06:30') or the customer node id ('osm:node/1')."""
    return stop.id in ids or stop.id.split("@")[0] in ids


def select_customers(stops: list[routing.Stop], *, include: list[str] | None = None, exclude: list[str] | None = None,
                     districts: list[str] | None = None, require: list[str] | None = None) -> list[routing.Stop]:
    """Customer selection from the configurator: include-only, exclude, district filter, must-serve."""
    out = stops
    if include:
        inc = set(include)
        out = [s for s in out if _matches(s, inc)]
    if exclude:
        exc = set(exclude)
        out = [s for s in out if not _matches(s, exc)]
    if districts:
        out = [s for s in out if s.district in set(districts)]
    if require:
        req = set(require)
        out = [dataclasses.replace(s, required=True) if _matches(s, req) else s for s in out]
    return out


def carrier_fleet(I, carrier_ids: list[str]) -> list[routing.FleetType]:
    """Fleet of the selected carriers: data-pack full-cost rates plus each carrier's markup, tagged 'carrier|vehicle'."""
    out = []
    for c in assumptions.CARRIERS:
        if c["id"] not in carrier_ids:
            continue
        for vid, n in c["fleet"].items():
            for f in routing.fleet_from_inputs(I, {vid: n}, shift=(4.0, 16.0), max_shift_h=9.0):
                f.vehicle_id = f"{c['id']}|{vid}"
                f.label = f"{c['label']} · {f.label}"
                f.c_km *= 1 + c["markup"]
                f.c_h *= 1 + c["markup"]
                out.append(f)
    return out


def ranking(I, P, best: dict, stops: list[routing.Stop], con: sqlite3.Connection, shipper_prices: dict) -> dict:
    """Profit contribution per shipper, customer type and carrier. A route's cost is split over its stops
    (half by pallets, half per stop); handling, main haul and depot costs are allocated per pallet."""
    by_id = {s.id: s for s in stops}
    q = best["eup_per_day"] or 1
    c = best["costs_day"]
    per_eup = (sum(c.values()) - sum(r["cost_chf"] for r in best["routes"])) / q
    contrib: dict[str, dict] = {}
    carriers: dict[str, dict] = {}
    for r in best["routes"]:
        eups: dict[str, float] = {}
        for row in r["schedule"]:
            sid = row["stop"]
            eups[sid] = eups.get(sid, 0.0) + row["eup"]
        tot = sum(eups.values()) or 1
        route_revenue = sum(by_id[sid].prize_chf * qty / by_id[sid].eup for sid, qty in eups.items())
        shared_fixed = c["depot_rent"] + c["depot_capital"]
        r["attributable_cost"] = r["cost_chf"] + (per_eup - shared_fixed / q) * tot
        r["contribution"] = route_revenue - r["attributable_cost"]
        r["revenue"] = route_revenue
        n = len(eups) or 1
        cid = r["vehicle_id"].split("|")[0] if "|" in r["vehicle_id"] else "fleet"
        k = carriers.setdefault(cid, {"routes": 0, "eup": 0.0, "cost_chf": 0.0, "km": 0.0, "co2_kg": 0.0, "vehicles": set()})
        k["routes"] += 1; k["eup"] += tot; k["cost_chf"] += r["cost_chf"]; k["km"] += r["distance_km"]; k["co2_kg"] += r["co2_kg"]
        k["vehicles"].add(r["vehicle_id"].split("|")[-1])
        for sid, e in eups.items():
            stop = contrib.setdefault(sid, {"route_cost": 0.0, "eup": 0.0})
            stop["route_cost"] += r["cost_chf"] * (0.5 * e / tot + 0.5 / n)
            stop["eup"] += e
    served = set(contrib)
    names = {r["id"]: r["label"] for r in con.execute("SELECT id, label FROM shipper")}

    def group(key_fn, label_fn, prices=None):
        """key_fn returns {group key: share of the stop} (a stop shared by shippers is split by their pallets)."""
        g: dict[str, dict] = {}
        for s in stops:
            for key, share in key_fn(s).items():
                x = g.setdefault(key, {"id": key, "label": label_fn(key), "customers_total": 0, "customers_served": 0,
                                       "eup": 0.0, "revenue": 0.0, "cost": 0.0})
                x["customers_total"] += 1
                if s.id in served:
                    x["customers_served"] += 1
                    volume = contrib[s.id]["eup"]
                    x["eup"] += volume * share
                    price = prices[key] if prices is not None else (s.prize_chf or 0) / s.eup
                    x["revenue"] += price * volume * share
                    x["cost"] += (contrib[s.id]["route_cost"] + per_eup * volume) * share
        rows = []
        for x in g.values():
            x["contribution"] = x["revenue"] - x["cost"]
            x["margin_pct"] = 100 * x["contribution"] / x["revenue"] if x["revenue"] else None
            x["contribution_per_eup"] = x["contribution"] / x["eup"] if x["eup"] else None
            rows.append(x)
        rows.sort(key=lambda x: -x["contribution"])
        for i, x in enumerate(rows, 1):
            x["rank"] = i
        return rows

    labels = {c_["id"]: c_ for c_ in assumptions.CARRIERS}
    car_rows = []
    for cid, k in carriers.items():
        meta = labels.get(cid, {"label": cid, "kind": ""})
        car_rows.append({"id": cid, "label": meta["label"], "kind": meta.get("kind"), "routes": k["routes"], "eup": k["eup"],
                         "cost_chf": k["cost_chf"], "cost_per_eup": k["cost_chf"] / k["eup"] if k["eup"] else None,
                         "km": k["km"], "co2_kg": k["co2_kg"], "co2_per_eup": k["co2_kg"] / k["eup"] if k["eup"] else None,
                         "vehicle_types": sorted(k["vehicles"])})
    car_rows.sort(key=lambda x: -x["eup"])
    for i, x in enumerate(car_rows, 1):
        x["rank"] = i
    def shipper_shares(s):
        parts = s.parts or {(s.shipper or "").split("+")[0]: s.eup}
        tot = sum(parts.values()) or 1.0
        return {k: v / tot for k, v in parts.items()}

    by_stop = {}
    for sid, item in contrib.items():
        s = by_id[sid]
        revenue = s.prize_chf * item["eup"] / s.eup
        cost = item["route_cost"] + per_eup * item["eup"]
        by_stop[sid] = {"revenue": revenue, "cost": cost, "contribution": revenue - cost}
    return {"served_stops": by_stop, "shippers": group(shipper_shares, lambda k: names.get(k, k), shipper_prices),
            "customer_types": group(lambda s: {s.customer_type or "store": 1.0}, lambda k: scenario.TYPE_LABELS.get(k, k.title())),
            "carriers": car_rows,
            "method": "Route cost split over its stops (½ by pallets, ½ per stop); handling, main haul, feeder and depot costs per pallet."}


def design(I, con: sqlite3.Connection, *, shippers: list[str] | None = None, vehicles: dict[str, int] | None = None,
           candidate_ids: list[str] | None = None, max_depots: int = 4, budget_chf: float = 3_000_000,
           exact_depots: int | None = None,
           horizon_years: float = 10, price_discount: float = 0.10, runtime_s: float = 3.0,
           segment_overrides: dict | None = None, seed: int = 1, workers: int | None = None,
           carriers: list[str] | None = None, customer_types: list[str] | None = None,
           include_customers: list[str] | None = None, exclude_customers: list[str] | None = None,
           require_customers: list[str] | None = None, districts: list[str] | None = None,
           road_uplift: float = 0, carbon_chf_t: float = 0, reprice: bool = False,
           objective: str = "profit", shipper_premiums: dict[str, float] | None = None) -> dict:
    """objective 'profit': the operator's view (serve only what pays). objective 'volume': CST's view - deliver as many
    pallets as depot capacity, fleet and time windows allow, and report the true P&L (which may be a loss)."""
    P = I.params
    shippers = shippers or default_shippers(con)
    stops, prices = build_stops(I, con, shippers, price_discount, segment_overrides)
    premiums = shipper_premiums or {}
    if set(premiums) - set(shippers) or any(not math.isfinite(v) or v < 0 for v in premiums.values()):
        raise ValueError("premiums must be non-negative finite CHF per pallet for selected shippers")
    if reprice:
        prices = segment_prices(I, con, shippers, road_uplift, carbon_chf_t)
    quotes = {k: v * (1 - price_discount) + premiums.get(k, 0) for k, v in prices.items()}
    if premiums or reprice:
        for s in stops:
            s.prize_chf = sum(qty * quotes[k] for k, qty in s.parts.items())
    if customer_types:
        stops = [s for s in stops if (s.customer_type or "store") in customer_types]
    stops = select_customers(stops, include=include_customers, exclude=exclude_customers, districts=districts,
                             require=require_customers)
    if vehicles and not carriers:
        fleet = routing.fleet_from_inputs(I, vehicles, shift=(4.0, 16.0), max_shift_h=9.0)
    else:
        carriers = carriers or [c["id"] for c in assumptions.CARRIERS]
        fleet = carrier_fleet(I, carriers)
    fleet = [dataclasses.replace(f, c_km=f.c_km + f.co2_kg_per_km * carbon_chf_t / 1000) for f in fleet]
    hubs = cst_hubs(con, P)
    micro = candidate_sites(con, P)
    pool = hubs + micro
    custom = [c for c in (candidate_ids or []) if c.startswith("custom:")]
    for c in custom:
        lat, lon = (float(x) for x in c.split(":", 1)[1].split(","))
        centre = _km((lat, lon), HB) <= CITY_CENTRE_KM
        rent_m2 = P["hub.rent_chf_m2_year"] if centre else 130.0
        micro.append({"id": c, "name": f"Your site ({lat:.4f}, {lon:.4f})", "kind": "custom", "lat": lat, "lon": lon,
                      "area_m2": 500, "rent_m2_year": rent_m2, "capex_chf": P["design.microhub_capex_chf"],
                      "rent_chf_year": 500 * rent_m2, "capacity_eup_day": 500 / P["hub.m2_per_daily_eup"],
                      "role": "micro_hub", "location": "city centre" if centre else "city edge"})
    pool = hubs + micro
    if candidate_ids is not None:
        # Legacy API calls can nominate only satellite sites and leave the anchor implicit.
        implicit_anchor = bool(candidate_ids) and exact_depots is None and not any(h["id"] in candidate_ids for h in hubs)
        pool = [d for d in pool if d["id"] in candidate_ids or (implicit_anchor and d["role"] == "cst_hub")]
    place = {d["id"]: routing.Place(d["id"], d["name"], d["lat"], d["lon"]) for d in pool}
    # PyVRP weighs a customer's prize against routing cost only; costs paid per pallet outside the tours
    # (3 handling steps + main haul X) are taken off the prize so the solver skips customers that do not pay.
    wi = P.get("labour.wage_index", 1.0)
    per_eup_out = (model.handling_per_step(I, P["handling.cost_level"], True, wi) + P["handling.cst_container_unload_chf"]
                   + model.handling_per_step(I, P["handling.cost_level"], False, wi) + P["mainhaul.price_chf_eup"])
    per_eup_out += mainhaul_kg_per_eup(P) * carbon_chf_t / 1000
    solve_stops = []
    for s in stops:
        contribution = (s.prize_chf or 0.0) - per_eup_out * s.eup
        if objective == "volume":                      # every pallet is worth serving: large prize per pallet
            solve_stops.append(dataclasses.replace(s, prize_chf=VOLUME_PRIZE_CHF_PER_EUP * s.eup + max(0.0, contribution)))
        elif s.required or contribution > 0:
            solve_stops.append(dataclasses.replace(s, prize_chf=max(0.0, contribution)))
    if not stops:
        raise ValueError("no customers selected")
    by_id = {d["id"]: d for d in pool}
    workers = workers or max(1, min(8, (os.cpu_count() or 2) - 1))

    def run(cfgs: list[list[str]], seconds: float | None = None) -> list[dict]:
        jobs = [([by_id[i] for i in c], [place[i] for i in c], solve_stops, fleet, seconds or runtime_s, seed) for c in cfgs]
        results = None
        if workers > 1 and len(jobs) > 1:
            try:
                with ProcessPoolExecutor(max_workers=min(workers, len(jobs)), mp_context=get_context("spawn")) as ex:
                    results = list(ex.map(_solve_job, jobs))
            except BrokenProcessPool:          # e.g. __main__ not importable by spawned workers: solve in-process
                results = None
        if results is None:
            results = [_solve_job(j) for j in jobs]
        return [evaluate_config(I, P, [by_id[i] for i in c], stops, r, horizon_years, carbon_chf_t) for c, r in zip(cfgs, results)]

    def score(plan):
        if objective == "volume":
            return plan["feasible"], round(plan["eup_per_day"], 3), plan["profit_day"]
        return plan["feasible"], -plan["required_eup_shortfall"] if not plan["feasible"] else 0.0, plan["profit_day"]

    def fits_budget(ids):
        cost = sum(by_id[i]["capex_chf"] for i in ids)
        if exact_depots is None:
            return cost <= budget_chf
        remaining = exact_depots - len(ids)
        other_costs = sorted(d["capex_chf"] for d in pool if d["id"] not in ids)
        return len(other_costs) >= remaining and cost + sum(other_costs[:remaining]) <= budget_chf

    def candidate_row(ids, plan):
        q = plan["eup_per_day"]
        cost = sum(plan["costs_day"].values())
        minutes = sum(row["eup"] * (row["arrive_h"] - P["demand.ready_h"]) * 60
                      for route in plan["routes"] for row in route["schedule"])
        return {"depots": ids, "profit_day": plan["profit_day"], "eup_per_day": q, "feasible": plan["feasible"],
                "locations": sorted({d["location"] for d in plan["depots"]}),
                "rent_day": plan["costs_day"]["depot_rent"], "shifts": len(plan["routes"]),
                "km": plan["distance_km"], "cost_per_eup": cost / q if q else None,
                "minutes": minutes / q if q else None}

    iterations = []
    first = [d["id"] for d in hubs if d.get("stage") == "first_section"] or [d["id"] for d in hubs]
    first = [i for i in first if i in by_id and fits_budget([i])]
    if not first:
        if exact_depots is not None:
            raise ValueError(f"opening exactly {exact_depots} depots requires an eligible first-section CST hub and enough selected sites within the budget")
        raise ValueError("select a first-section CST hub within the investment budget")
    tried = run([[h] for h in first])
    best_i = max(range(len(tried)), key=lambda j: score(tried[j]))
    current, current_eval = [first[best_i]], tried[best_i]
    baseline = current_eval
    iterations.append({"step": 1, "tried": [candidate_row([first[j]], t)
                                            for j, t in enumerate(tried)], "chosen": list(current), "profit_day": current_eval["profit_day"]})
    while len(current) < (exact_depots if exact_depots is not None else max_depots):
        cfgs = [current + [d["id"]] for d in pool if d["id"] not in current and fits_budget(current + [d["id"]])]
        if not cfgs:
            break
        tried = run(cfgs)
        j = max(range(len(tried)), key=lambda k: score(tried[k]))
        improve = exact_depots is not None or score(tried[j]) > score(current_eval) or not current_eval["feasible"]
        iterations.append({"step": len(iterations) + 1,
                           "tried": [candidate_row(c, t) for c, t in zip(cfgs, tried)],
                           "chosen": cfgs[j] if improve else list(current),
                           "profit_day": tried[j]["profit_day"] if improve else current_eval["profit_day"]})
        if not improve:
            break
        current, current_eval = cfgs[j], tried[j]

    # final polish of the chosen configuration with more solver time
    if exact_depots is not None and len(current) != exact_depots:
        raise ValueError(f"no configuration found with exactly {exact_depots} depots within the budget")
    final = run([current], seconds=max(8.0, runtime_s * 4))
    best = max((final[0], current_eval), key=score)
    if not best["feasible"]:
        raise ValueError("no feasible routing plan found within the depot capacities and required deliveries")
    offered = sum(s.eup for s in stops)
    eligible = sum(s.eup for s in solve_stops)
    ranked = ranking(I, P, best, stops, con, quotes)
    premium_day = sum(row["eup"] * premiums.get(row["id"], 0) for row in ranked["shippers"])
    segments = _segments_summary(con, shippers, stops, prices, price_discount)
    eligible_ids = {s.id for s in solve_stops}
    screened_by_shipper = dict.fromkeys(shippers, 0.0)
    for stop in stops:
        if stop.id not in eligible_ids:
            for shipper, qty in stop.parts.items():
                screened_by_shipper[shipper] += qty
    served_by_shipper = {row["id"]: row["eup"] for row in ranked["shippers"]}
    for seg in segments:
        sid = seg["id"]
        seg["screened_eup"] = screened_by_shipper[sid]
        seg["unrouted_eup"] = max(0.0, seg["eup_per_day"] - screened_by_shipper[sid] - served_by_shipper[sid])
        if served_by_shipper[sid] == 0 and not screened_by_shipper[sid]:
            # Compare intact drops against on-site service alone. This diagnostic
            # is independent of the routing search and does not price split loads.
            own_stops = [s for s in stops if sid in s.parts]
            service_cost = 0.0
            for s in own_stops:
                rates = [f.c_h for f in fleet if f.count > 0 and f.capacity_eup >= s.eup
                         and f.payload_kg >= s.eup * s.kg and (s.temp_class not in routing.CHILLED or f.reefer)]
                if not rates or len(s.parts) != 1:
                    break
                service_cost += min(rates) * s.service_min / 60
            else:
                seg["intact_service_chf_day"] = service_cost
        seg["premium_per_eup"] = premiums.get(seg["id"], 0)
        seg["price_per_eup"] = quotes[seg["id"]]
    return {"demand": {"offered_eup": offered, "screened_eup": offered - eligible,
                       "eligible_unrouted_eup": max(0.0, eligible - best["eup_per_day"]),
                       "handling_and_mainhaul_per_eup": per_eup_out},
            "shippers": shippers, "segments": segments,
            "iterations": iterations, "best": best,
            "baseline": {**baseline, "label": f"{by_id[iterations[0]['chosen'][0]]['name']} only"} if baseline["feasible"] else None,
            "deliverables": deliverables(I, P, best, stops, con, road_uplift, carbon_chf_t, premium_day),
            "ranking": ranked,
            "carriers": [{**c, "selected": c["id"] in (carriers or [])} for c in assumptions.CARRIERS],
            "params": {"road_uplift": road_uplift, "carbon_chf_t": carbon_chf_t, "reprice": reprice, "shipper_premiums": premiums, "objective": objective, "max_depots": max_depots, "exact_depots": exact_depots, "budget_chf": budget_chf, "horizon_years": horizon_years,
                       "price_discount": price_discount, "runtime_s": runtime_s, "vehicles": vehicles,
                       "carriers": carriers, "customer_types": customer_types,
                       "include_customers": len(include_customers or []), "exclude_customers": len(exclude_customers or []),
                       "require_customers": len(require_customers or []), "districts": districts, "stops_in_scope": len(stops),
                       "candidates": len(pool), "mainhaul_price_chf_eup": P["mainhaul.price_chf_eup"]},
            "candidates": [{k: d[k] for k in ("id", "name", "kind", "lat", "lon", "capex_chf", "rent_chf_year", "capacity_eup_day", "role", "location", "area_m2")}
                           for d in pool]}


def _segments_summary(con, shippers, stops, prices, discount) -> list[dict]:
    rows = {r["id"]: dict(r) for r in con.execute(f"SELECT id, label, case_id, sector, temp_class FROM shipper WHERE id IN ({','.join('?' * len(shippers))})", shippers)}
    out = []
    for sid in shippers:
        ss = [s for s in stops if sid in (s.shipper or "").split("+")]
        if not ss:
            continue
        out.append({"id": sid, "label": rows[sid]["label"], "case_id": rows[sid]["case_id"], "temp_class": rows[sid]["temp_class"],
                    "window": [min(s.window[0] for s in ss), max(s.window[1] for s in ss)],
                    "service_min": sum(s.service_min for s in ss) / len(ss), "customers": len({s.id.split('@')[0] for s in ss}),
                    # each shipper's own volume (merged stops at shared addresses carry several shippers' pallets)
                    "eup_per_day": sum(s.parts.get(sid, 0.0) for s in ss),
                    "today_cost_per_eup": prices.get(sid, 0.0),
                    "price_per_eup": prices.get(sid, 0.0) * (1 - discount)})
    return out


# ------------------------------------------------------------------ handbook deliverables

def matched_road(I, con, stops, plan):
    """Analytic truck tours for the delivered drops, grouped by shipper and access window."""
    groups = {}
    shippers = {r["id"]: r["baseline_vehicle"] for r in con.execute("SELECT id, baseline_vehicle FROM shipper")}
    for stop in stops:
        qty = plan["delivered_eup_by_stop"].get(stop.id, 0)
        if qty <= 0:
            continue
        # Vaccine boxes on a pharmacy drop share the pharmacy truck.
        shares = dict(stop.parts)
        if "P1" in shares and "V1" in shares:
            shares["P1"] += shares.pop("V1")
        for sid, pallets in shares.items():
            key = (sid, stop.window, stop.night_exempt)
            groups.setdefault(key, []).append((qty * pallets / stop.eup, stop))
    cost = kg = elapsed = 0.0
    on_time = True
    for (sid, window, exempt), drops in groups.items():
        qty = sum(q for q, _ in drops)
        params = {"demand.eup_per_day": qty, "demand.stops_per_day": len(drops),
                  "demand.kg_per_eup": sum(q * s.kg for q, s in drops) / qty,
                  "route.service_min_per_stop": sum(s.service_min for _, s in drops) / len(drops),
                  "city.motor_access_h": window[0], "demand.deadline_h": window[1],
                  "road.night_ban_applies": int(not exempt)}
        ev = model.evaluate(I, params, {"road_vehicle": shippers[sid]})
        r, road = ev["results"], ev["routes"]["road"]
        cost += qty * r["road_cost_per_eup"]
        kg += qty * r["road_co2_kg_per_eup"]
        elapsed += qty * ((road["start_h"] - I.params["demand.ready_h"]) * 60 + road["avg_in_tour_min"])
        on_time = on_time and r["road_on_time"]
    return cost, kg, elapsed, on_time


def deliverables(I, P, best, stops, con, road_uplift, carbon_chf_t, premium_day):
    q = best["eup_per_day"]
    costs = best["costs_day"]
    chain_excl = sum(v for k, v in costs.items() if k != "mainhaul")
    road, road_kg, road_minutes, on_time = matched_road(I, con, stops, best)
    today = road * (1 + road_uplift) + road_kg * carbon_chf_t / 1000
    hub_minutes = sum((row["arrive_h"] - P["demand.ready_h"]) * 60 * row["eup"]
                      for route in best["routes"] for row in route["schedule"])
    def per_pallet(value):
        return value / q if q else None

    tco = {"road_today_per_eup": per_pallet(today), "hub_chain_excl_mainhaul_per_eup": per_pallet(chain_excl),
           "mainhaul_max_per_eup": per_pallet(today - chain_excl), "road_base_per_eup": per_pallet(road),
           "road_co2_per_eup": per_pallet(road_kg), "hub_co2_per_eup": per_pallet(best["chain_co2_kg"]),
           "road_on_time": on_time if q else None, "lead_time_road_min": per_pallet(road_minutes),
           "lead_time_hub_min": per_pallet(hub_minutes), "parts_per_eup": {k: per_pallet(v) for k, v in costs.items()}}
    # 2. operating concept
    routes = best["routes"]
    vehicles = {}
    for r in routes:
        v = vehicles.setdefault(r["label"], {"vehicles": 0, "trips": 0, "km": 0.0, "hours": 0.0})
        v["vehicles"] += 1; v["trips"] += r["trips"]; v["km"] += r["distance_km"]; v["hours"] += r["end_h"] - r["start_h"]
    starts = sorted(r["start_h"] for r in routes)
    hub_staff_h = q * 3 * P["handling.time_per_step_min"] / 60
    ops = {"vehicles": vehicles, "drivers": len(routes), "first_departure_h": starts[0] if starts else None,
           "last_return_h": max((r["end_h"] for r in routes), default=None),
           "hub_staff_hours": hub_staff_h, "hub_staff_fte_shifts": math.ceil(hub_staff_h / 8),
           "shifts": "one route = one driver shift (≤ 9 h); deliveries in the customers' windows from 04:00"}
    # 3. revenue
    rev = {"revenue_day": best["revenue_day"], "premium_day": premium_day, "price_basis": "modeled road cost less the discount, plus the assumed payer premium per delivered pallet",
           "extra_sources": ["returns and empties on the way back (pickups modelled, not priced)", "load-carrier (pallet) management",
                             "renting spare hub space (complementary use 23–45 % in the CST reference builds)",
                             "services for the city (night deliveries, waste, construction logistics)"]}
    # 4. pilot: the depot with the best profit contribution per capex
    dep = sorted(best["depots"], key=lambda d: -(d["eup"] / max(d["capex_chf"], 1)))
    pilot_depot = dep[0] if dep else None
    pilot_customers = [sid for sid, did in best["assignment"].items() if pilot_depot and did == pilot_depot["id"]]
    pilot = {"depot": pilot_depot, "customers": len(pilot_customers), "duration_weeks": 12,
             "cost_chf": (pilot_depot["capex_chf"] if pilot_depot else 0) + 48 * (chain_excl / q if q else 0) * (pilot_depot["eup"] if pilot_depot else 0),
             "kpis": ["cost per pallet vs today", "on-time rate in the delivery windows", "pallets per stop", "km and CO₂e per pallet",
                      "trucks avoided in the district per day"],
             "partners": ["shippers in the case (wholesalers, retail chains)", "a last-mile carrier with e-vans / cargo bikes",
                          "City of Zurich (access permits, kerb space)", "Cargo sous terrain"]}
    return {"tco": tco, "operations": ops, "revenue": rev, "pilot": pilot}
