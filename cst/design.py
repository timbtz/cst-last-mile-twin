"""Network design for the Zurich last mile: which depots to open, which customers to serve, which tours.

Location-routing with optional customers ("prize-collecting"):
  * nodes   - suppliers (origins), the consolidation hub, CST city hubs, candidate warehouses / micro-hubs
              (OSM warehouses, logistics, industrial plots, multi-storey parking), customers by segment
  * edges   - road distance (straight line x circuity) and drive time per vehicle profile
  * revenue - each customer pays a price per pallet anchored on what its delivery costs today by direct
              truck (= willingness to pay), minus a discount to win it
  * costs   - routing (km x c_km + h x c_h, data-pack rates incl. driver), feeder e-trucks CST hub ->
              micro-hubs, handling per pallet (3 steps, +1 at a micro-hub), depot rent, depot capital
              (capex x annuity), main haul X per pallet
  * search  - greedy: best single CST city hub, then add the depot (CST hub or warehouse) that raises daily
              profit most, within the capex budget, until nothing improves. Every configuration is one
              multi-depot PyVRP solve with optional customers (PyVRP drops customers whose revenue does not
              cover the cost of serving them).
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


def segment_prices(I, con: sqlite3.Connection, shippers: list[str]) -> dict[str, float]:
    """Today's direct-road cost per pallet for each shipper (analytic model per delivery window) = what it pays now."""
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
                share = 1.0 if "+" not in sg["shipper"] else None
                if share is None:     # P1+V1 wave: split by each shipper's own volume in that window
                    acc[0] += r["results"]["road_cost_per_eup"] * sg["eup"] / 2
                    acc[1] += sg["eup"] / 2
                else:
                    acc[0] += r["results"]["road_cost_per_eup"] * sg["eup"]
                    acc[1] += sg["eup"]
    return {k: (v[0] / v[1] if v[1] else 0.0) for k, v in out.items()}


def candidate_sites(con: sqlite3.Connection, P: dict, k: int = 10) -> list[dict]:
    """Micro-hub candidates from OSM: largest logistics/warehouse/industrial sites and parking garages, spread out."""
    if not SITES.exists():
        return []
    sites = json.loads(SITES.read_text())["sites"]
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
        price = sum(prices.get(p, 0.0) for p in parts) / max(1, len(parts))
        s.prize_chf = s.eup * price * (1 - discount)
        s.required = False
    return stops, prices


# ------------------------------------------------------------------ evaluation of one depot configuration

def _solve_job(args):
    depots, stops, fleet_by, runtime_s, seed = args
    import warnings
    warnings.filterwarnings("ignore")
    return routing.solve(depots, stops, [], fleet_by_depot=fleet_by, runtime_s=runtime_s, seed=seed, order_mode="per_stop")


def evaluate_config(I, P: dict, cfg: list[dict], stops: list[routing.Stop], res: routing.RoutingResult, horizon: float) -> dict:
    served = {sid for r in res.routes for sid in r["stops"]}
    by_id = {s.id: s for s in stops}
    revenue = sum(by_id[s].prize_chf or 0 for s in served)
    per = routing.per_depot(res)
    eup_served = sum(by_id[s].eup for s in served)
    level, wi = P["handling.cost_level"], P.get("labour.wage_index", 1.0)
    c_full, c_excl = model.handling_per_step(I, level, True, wi), model.handling_per_step(I, level, False, wi)
    days = P["demand.operating_days_year"]
    a = annuity(P["hub.build.interest_rate"], horizon)
    handling = feeder = rent = capital = 0.0
    truck = I.vehicles["truck18_bev"]
    hubs = [d for d in cfg if d["role"] == "cst_hub"]
    depots_out = []
    for d in cfg:
        e = per.get(d["id"], {}).get("eup", 0.0)
        handling += e * (c_full + P["handling.cst_container_unload_chf"] + c_excl + (c_excl if d["role"] == "micro_hub" else 0.0))
        rent += d["rent_chf_year"] / days
        capital += d["capex_chf"] * a / days
        f = 0.0
        if d["role"] == "micro_hub" and e > 0 and hubs:
            src = min(hubs, key=lambda h: _km((h["lat"], h["lon"]), (d["lat"], d["lon"])))
            trips = math.ceil(e / (truck["capacity_eup"] * 0.9))
            km = 2 * _km((src["lat"], src["lon"]), (d["lat"], d["lon"])) * 1.3 * trips
            f = km * truck["var_chf_per_km"] + (km / 30.0 + trips * P["route.load_min_per_tour"] * 2 / 60) * truck["fix_chf_per_h"]
            feeder += f
        depots_out.append({**{k: d[k] for k in ("id", "name", "kind", "lat", "lon", "capex_chf", "location", "area_m2")},
                           "rent_chf_day": d["rent_chf_year"] / days, "eup": e, "stops": per.get(d["id"], {}).get("stops", 0),
                           "over_capacity": e > d["capacity_eup_day"], "feeder_chf_day": f})
    mainhaul = P["mainhaul.price_chf_eup"] * eup_served
    costs = {"routing": res.cost_chf, "feeder": feeder, "handling": handling, "depot_rent": rent,
             "depot_capital": capital, "mainhaul": mainhaul}
    profit_day = revenue - sum(costs.values())
    capex = sum(d["capex_chf"] for d in cfg)
    operating_year = (profit_day + capital) * days               # before the capital charge
    payback = capex / operating_year if operating_year > 0 else None
    npv = -capex + operating_year * (1 - (1 + P["hub.build.interest_rate"]) ** -horizon) / P["hub.build.interest_rate"]
    over = sum(1 for d in depots_out if d["over_capacity"])
    return {"depots": depots_out, "served": len(served), "unserved": [s.id for s in stops if s.id not in served],
            "eup_per_day": eup_served, "revenue_day": revenue, "costs_day": costs, "profit_day": profit_day - 1e4 * over,
            "profit_year": profit_day * days, "capex_chf": capex, "payback_years": payback, "npv_chf": npv,
            "routes": res.routes, "assignment": {sid: r["depot_id"] for r in res.routes for sid in r["stops"]},
            "feasible": res.feasible and not over, "distance_km": res.distance_km,
            "co2_kg": sum(r["co2_kg"] for r in res.routes)}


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


def ranking(I, P, best: dict, stops: list[routing.Stop], con: sqlite3.Connection) -> dict:
    """Profit contribution per shipper, customer type and carrier. A route's cost is split over its stops
    (half by pallets, half per stop); handling, main haul and depot costs are allocated per pallet."""
    by_id = {s.id: s for s in stops}
    q = best["eup_per_day"] or 1
    c = best["costs_day"]
    per_eup = (c["handling"] + c["mainhaul"] + c["depot_rent"] + c["depot_capital"] + c["feeder"]) / q
    contrib: dict[str, dict] = {}
    carriers: dict[str, dict] = {}
    for r in best["routes"]:
        eups = {x["stop"]: x["eup"] for x in r["schedule"]}
        tot = sum(eups.values()) or 1
        n = len(eups) or 1
        cid = r["vehicle_id"].split("|")[0] if "|" in r["vehicle_id"] else "fleet"
        k = carriers.setdefault(cid, {"routes": 0, "eup": 0.0, "cost_chf": 0.0, "km": 0.0, "co2_kg": 0.0, "vehicles": set()})
        k["routes"] += 1; k["eup"] += tot; k["cost_chf"] += r["cost_chf"]; k["km"] += r["distance_km"]; k["co2_kg"] += r["co2_kg"]
        k["vehicles"].add(r["vehicle_id"].split("|")[-1])
        for sid, e in eups.items():
            contrib[sid] = {"route_cost": r["cost_chf"] * (0.5 * e / tot + 0.5 / n), "eup": e}
    served = set(contrib)
    names = {r["id"]: r["label"] for r in con.execute("SELECT id, label FROM shipper")}

    def group(key_fn, label_fn):
        """key_fn returns {group key: share of the stop} (a stop shared by shippers is split by their pallets)."""
        g: dict[str, dict] = {}
        for s in stops:
            for key, share in key_fn(s).items():
                x = g.setdefault(key, {"id": key, "label": label_fn(key), "customers_total": 0, "customers_served": 0,
                                       "eup": 0.0, "revenue": 0.0, "cost": 0.0})
                x["customers_total"] += 1
                if s.id in served:
                    x["customers_served"] += 1
                    x["eup"] += s.eup * share
                    x["revenue"] += (s.prize_chf or 0) * share
                    x["cost"] += (contrib[s.id]["route_cost"] + per_eup * s.eup) * share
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

    return {"shippers": group(shipper_shares, lambda k: names.get(k, k)),
            "customer_types": group(lambda s: {s.customer_type or "store": 1.0}, lambda k: scenario.TYPE_LABELS.get(k, k.title())),
            "carriers": car_rows,
            "method": "Route cost split over its stops (½ by pallets, ½ per stop); handling, main haul, feeder and depot costs per pallet."}


def design(I, con: sqlite3.Connection, *, shippers: list[str] | None = None, vehicles: dict[str, int] | None = None,
           candidate_ids: list[str] | None = None, max_depots: int = 4, budget_chf: float = 3_000_000,
           horizon_years: float = 10, price_discount: float = 0.10, runtime_s: float = 3.0,
           segment_overrides: dict | None = None, seed: int = 1, workers: int | None = None,
           carriers: list[str] | None = None, customer_types: list[str] | None = None,
           include_customers: list[str] | None = None, exclude_customers: list[str] | None = None,
           require_customers: list[str] | None = None, districts: list[str] | None = None) -> dict:
    P = I.params
    shippers = shippers or default_shippers(con)
    stops, prices = build_stops(I, con, shippers, price_discount, segment_overrides)
    if customer_types:
        stops = [s for s in stops if (s.customer_type or "store") in customer_types]
    stops = select_customers(stops, include=include_customers, exclude=exclude_customers, districts=districts,
                             require=require_customers)
    if vehicles and not carriers:
        fleet = routing.fleet_from_inputs(I, vehicles, shift=(4.0, 16.0), max_shift_h=9.0)
    else:
        carriers = carriers or [c["id"] for c in assumptions.CARRIERS]
        fleet = carrier_fleet(I, carriers)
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
    if candidate_ids:
        pool = [d for d in pool if d["id"] in candidate_ids or d["role"] == "cst_hub"]
    place = {d["id"]: routing.Place(d["id"], d["name"], d["lat"], d["lon"]) for d in pool}
    # PyVRP weighs a customer's prize against routing cost only; costs paid per pallet outside the tours
    # (3 handling steps + main haul X) are taken off the prize so the solver skips customers that do not pay.
    wi = P.get("labour.wage_index", 1.0)
    per_eup_out = (model.handling_per_step(I, P["handling.cost_level"], True, wi) + P["handling.cst_container_unload_chf"]
                   + model.handling_per_step(I, P["handling.cost_level"], False, wi) + P["mainhaul.price_chf_eup"])
    solve_stops = [dataclasses.replace(s, prize_chf=max(0.0, (s.prize_chf or 0) - per_eup_out * s.eup)) for s in stops]
    if not stops:
        raise ValueError("no customers selected")
    by_id = {d["id"]: d for d in pool}
    workers = workers or max(1, min(8, (os.cpu_count() or 2) - 1))

    def run(cfgs: list[list[str]], seconds: float | None = None) -> list[dict]:
        jobs = [([place[i] for i in c], solve_stops, {i: fleet for i in c}, seconds or runtime_s, seed) for c in cfgs]
        results = None
        if workers > 1 and len(jobs) > 1:
            try:
                with ProcessPoolExecutor(max_workers=min(workers, len(jobs)), mp_context=get_context("spawn")) as ex:
                    results = list(ex.map(_solve_job, jobs))
            except BrokenProcessPool:          # e.g. __main__ not importable by spawned workers: solve in-process
                results = None
        if results is None:
            results = [_solve_job(j) for j in jobs]
        return [evaluate_config(I, P, [by_id[i] for i in c], stops, r, horizon_years) for c, r in zip(cfgs, results)]

    iterations = []
    first = [d["id"] for d in hubs if d.get("stage") == "first_section"] or [d["id"] for d in hubs]
    tried = run([[h] for h in first])
    best_i = max(range(len(tried)), key=lambda j: tried[j]["profit_day"])
    current, current_eval = [first[best_i]], tried[best_i]
    baseline = current_eval
    iterations.append({"step": 1, "tried": [{"depots": [first[j]], "profit_day": t["profit_day"], "feasible": t["feasible"]}
                                            for j, t in enumerate(tried)], "chosen": list(current), "profit_day": current_eval["profit_day"]})
    while len(current) < max_depots:
        options = [d["id"] for d in pool if d["id"] not in current
                   and sum(by_id[i]["capex_chf"] for i in current) + d["capex_chf"] <= budget_chf]
        if not options:
            break
        cfgs = [current + [o] for o in options]
        tried = run(cfgs)
        j = max(range(len(tried)), key=lambda k: tried[k]["profit_day"])
        iterations.append({"step": len(iterations) + 1,
                           "tried": [{"depots": c, "profit_day": t["profit_day"], "feasible": t["feasible"]} for c, t in zip(cfgs, tried)],
                           "chosen": cfgs[j] if tried[j]["profit_day"] > current_eval["profit_day"] else list(current),
                           "profit_day": max(tried[j]["profit_day"], current_eval["profit_day"])})
        if tried[j]["profit_day"] <= current_eval["profit_day"]:
            break
        current, current_eval = cfgs[j], tried[j]

    # final polish of the chosen configuration with more solver time
    final = run([current], seconds=max(8.0, runtime_s * 4))
    best = final[0] if final[0]["profit_day"] >= current_eval["profit_day"] else current_eval
    return {"shippers": shippers, "segments": _segments_summary(con, shippers, stops, prices, price_discount),
            "iterations": iterations, "best": best, "baseline": {**baseline, "label": f"{by_id[iterations[0]['chosen'][0]]['name']} only"},
            "deliverables": deliverables(I, P, con, shippers, best, baseline, stops),
            "ranking": ranking(I, P, best, stops, con),
            "carriers": [{**c, "selected": c["id"] in (carriers or [])} for c in assumptions.CARRIERS],
            "params": {"max_depots": max_depots, "budget_chf": budget_chf, "horizon_years": horizon_years,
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
                    "eup_per_day": con.execute("SELECT SUM(eup_per_day) FROM demand WHERE shipper_id=?", (sid,)).fetchone()[0] or 0.0,
                    "today_cost_per_eup": prices.get(sid, 0.0),
                    "price_per_eup": prices.get(sid, 0.0) * (1 - discount)})
    return out


# ------------------------------------------------------------------ handbook deliverables

def deliverables(I, P, con, shippers, best, baseline, stops) -> dict:
    q = best["eup_per_day"] or 1
    costs = best["costs_day"]
    chain_excl = sum(v for k, v in costs.items() if k != "mainhaul")
    by_id = {s.id: s for s in stops}
    served = [by_id[s] for s in by_id if s not in set(best["unserved"])]
    today = sum((s.prize_chf or 0) for s in served) / (1 - P.get("design.price_discount", 0.10) or 1)
    # 1. cost comparison (TCO per pallet) + max main haul + lead time
    ev = model.evaluate(I)
    tco = {"road_today_per_eup": today / q, "hub_chain_excl_mainhaul_per_eup": chain_excl / q,
           "mainhaul_max_per_eup": (today - chain_excl) / q,
           "lead_time_road_min": ev["results"]["road_transit_min"], "lead_time_hub_min": ev["results"]["hub_transit_min"],
           "parts_per_eup": {k: v / q for k, v in costs.items()}}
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
    rev = {"revenue_day": best["revenue_day"], "price_basis": "today's direct-road cost per pallet minus the discount",
           "extra_sources": ["returns and empties on the way back (pickups modelled, not priced)", "load-carrier (pallet) management",
                             "renting spare hub space (complementary use 23–45 % in the CST reference builds)",
                             "services for the city (night deliveries, waste, construction logistics)"]}
    # 4. pilot: the depot with the best profit contribution per capex
    dep = sorted(best["depots"], key=lambda d: -(d["eup"] / max(d["capex_chf"], 1)))
    pilot_depot = dep[0] if dep else None
    pilot_customers = [sid for sid, did in best["assignment"].items() if pilot_depot and did == pilot_depot["id"]]
    pilot = {"depot": pilot_depot, "customers": len(pilot_customers), "duration_weeks": 12,
             "cost_chf": (pilot_depot["capex_chf"] if pilot_depot else 0) + 12 * 5 * (chain_excl / q) * (pilot_depot["eup"] if pilot_depot else 0),
             "kpis": ["cost per pallet vs today", "on-time rate in the delivery windows", "pallets per stop", "km and CO₂e per pallet",
                      "trucks avoided in the district per day"],
             "partners": ["shippers in the case (wholesalers, retail chains)", "a last-mile carrier with e-vans / cargo bikes",
                          "City of Zurich (access permits, kerb space)", "Cargo sous terrain"]}
    return {"tco": tco, "operations": ops, "revenue": rev, "pilot": pilot}
