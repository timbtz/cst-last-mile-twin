"""Big Zurich scenario: pharma (P1, V1) + bakery (B1) + fruit & vegetables (F1).

Customers are real OpenStreetMap locations from web/data/geo/zurich.json; volumes, windows and
service times come from docs/research/pharma-vaccine-scenario.md (mostly assumptions, labelled).
`build(con)` writes nodes, shippers and demand rows into SQLite; `routing_instance()` turns the
demand of selected shippers into PyVRP stops (one stop per customer and delivery window).
"""
from __future__ import annotations

import json
import math
import random
import sqlite3
from pathlib import Path

from cst import assumptions, opendata, routing

ZURICH = Path(__file__).resolve().parent.parent / "web" / "data" / "geo" / "zurich.json"

# Fallbacks only: when web/data/geo/switzerland.json is loaded, its SUG hub nodes (same ids) win.
HUBS = [
    dict(id="hub_haerkingen", kind="consolidation_hub", label="CST consolidation hub Härkingen", lat=47.30405, lon=7.82177,
         origin="research", source_ref="docs/research/pharma-vaccine-scenario.md#3.2"),
    dict(id="hub_zurich_zentrum_nord", kind="distribution_hub", label="CST distribution hub Zürich Zentrum Nord (approx.)",
         lat=47.3905, lon=8.5060, origin="assumption",
         source_ref="docs/research/zurich-context-and-demand.md#3 (Sachplan: 'Zürich Zentrum' north of the rail yard)"),
]
DIST_HUB = "hub_zurich_zentrum_nord"
CASE_ID = "zurich"
# Motor-vehicle access by district (docs/research/zurich-context-and-demand.md §2): old-town pedestrian zones
# in Kreis 1 from 05:00 (parameter city.motor_access_h), Kreis 4 night-driving ban until 05:30.
ACCESS_DISTRICTS = {"kreis_4": 5.5}
RC_PER_EUP = 2


def _pois(path: Path = ZURICH) -> dict[str, list[dict]]:
    data = json.loads(path.read_text(encoding="utf-8"))
    out: dict[str, list[dict]] = {}
    for p in data["pois"]:
        out.setdefault(p["kind"], []).append(p)
    for v in out.values():
        v.sort(key=lambda p: p["id"])                 # deterministic before seeded sampling
    return out


def customers_for(shipper: dict, pois: dict[str, list[dict]], rng: random.Random, used: dict[str, list[dict]]) -> list[dict]:
    kinds = shipper["customers"]
    n = shipper["n_customers"]
    if kinds == "pharmacy":
        if "pharmacy" in used:                       # V1 serves the same pharmacies as P1
            return used["pharmacy"]
        pool = pois.get("pharmacy", [])
        chosen = pool if len(pool) <= n else rng.sample(pool, n)
        used["pharmacy"] = chosen
        return chosen
    if kinds == "bakery+cafe":                       # 40 branches + 60 B2B cafés/hotels
        branches = rng.sample(pois.get("bakery", []), min(40, len(pois.get("bakery", []))))
        cafes = opendata.gastro_outlets("cafe") or pois.get("cafe", [])     # official register first
        b2b = rng.sample(cafes, min(60, len(cafes)))
        used["b2b"] = b2b
        return [{**b, "role": "branch"} for b in branches] + [{**c, "role": "b2b"} for c in b2b]
    if kinds == "restaurant+cafe":                   # 300 restaurants; ~30 shared with the bakery's B2B cafés
        shared = used.get("b2b", [])[:30]
        restaurants = opendata.gastro_outlets("restaurant") or pois.get("restaurant", [])   # official register first
        pool = [p for p in restaurants if p["id"] not in {s["id"] for s in shared}]
        return shared + rng.sample(pool, min(n - len(shared), len(pool)))
    raise ValueError(kinds)


def build(con: sqlite3.Connection, seed: int = 2026, path: Path = ZURICH) -> dict:
    """(Re)write hub/customer nodes, shippers and demand for the Zurich scenario."""
    rng = random.Random(seed)
    pois = _pois(path)
    con.execute("DELETE FROM demand WHERE shipper_id IN (SELECT id FROM shipper WHERE case_id=?)", (CASE_ID,))
    con.execute("DELETE FROM shipper WHERE case_id=?", (CASE_ID,))
    con.execute("DELETE FROM node WHERE kind = 'wholesaler' AND id LIKE 'origin_%'")
    for h in HUBS:                                   # graph hubs (from switzerland.json) take precedence
        con.execute("INSERT OR IGNORE INTO node (id, kind, label, lat, lon, attrs_json, origin, source_ref) VALUES (?,?,?,?,?,?,?,?)",
                    (h["id"], h["kind"], h["label"], h["lat"], h["lon"], "{}", h["origin"], h["source_ref"]))
    used: dict[str, list[dict]] = {}
    totals = {}
    for s in assumptions.SHIPPERS:
        origin_node = None
        if s["origin_lat"] is not None:
            origin_node = f"origin_{s['id']}"
            con.execute("INSERT OR REPLACE INTO node (id, kind, label, lat, lon, attrs_json, origin, source_ref) VALUES (?,?,?,?,?,?,?,?)",
                        (origin_node, "wholesaler", s["origin_name"], s["origin_lat"], s["origin_lon"], "{}", "research", s["source_ref"]))
        con.execute("INSERT INTO shipper (id, case_id, label, sector, origin_node, temp_class, kg_per_rc, night_ban, baseline_vehicle, "
                    "origin, source_ref, note) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
                    (s["id"], CASE_ID, s["label"], s["sector"], origin_node, s["temp_class"], s["kg_per_rc"], s["night_ban"],
                     BASELINE_VEHICLE[s["sector"]], "assumption", s["source_ref"], s.get("note")))
        custs = customers_for(s, pois, rng, used)
        # keep the shipper's researched total volume when drop sizes are weighted by outlet size
        weights = [opendata.food_service_size_weight(c.get("district")) for c in custs] if s["id"] == "F1" else []
        size_norm = len(weights) / sum(weights) if weights and sum(weights) else 1.0
        rc_total = 0.0
        for c in custs:
            official = str(c["id"]).startswith("ozh:")
            con.execute("INSERT OR IGNORE INTO node (id, kind, label, lat, lon, attrs_json, origin, source_ref) VALUES (?,?,?,?,?,?,?,?)",
                        (c["id"], "customer", c.get("name") or c["kind"], c["lat"], c["lon"],
                         json.dumps({"poi_kind": c["kind"], "district": c.get("district"), "brand": c.get("brand"),
                                     "official": official}),
                         "research", "Stadt Zürich Gastwirtschaftsbetriebe (CC0)" if official else "OpenStreetMap (ODbL) via zurich.json"))
            rc = s["rc_per_drop"]
            if s["id"] == "B1":
                rc = 1.5 if c.get("role") == "branch" else 0.3
            if s["id"] == "F1":                      # outlet size from STATENT (food-service employees per workplace)
                rc *= size_norm * opendata.food_service_size_weight(c.get("district"))
            for (w0, w1) in s["windows"]:                 # one drop per delivery window
                con.execute("INSERT INTO demand (shipper_id, customer_node, eup_per_day, roll_containers_per_day, window_start, window_end, "
                            "service_min, returns_eup, origin, source_ref) VALUES (?,?,?,?,?,?,?,?,?,?)",
                            (s["id"], c["id"], rc / RC_PER_EUP, rc, f"{int(w0):02d}:{int(round(w0 % 1 * 60)):02d}",
                             f"{int(w1):02d}:{int(round(w1 % 1 * 60)):02d}", s["service_min"], 0, "assumption", s["source_ref"]))
                rc_total += rc
        totals[s["id"]] = {"customers": len(custs), "rc_per_day": rc_total, "eup_per_day": rc_total / RC_PER_EUP}
    con.commit()
    return totals


def summary(con: sqlite3.Connection, case_id: str = "zurich") -> dict:
    rows = con.execute("""SELECT d.shipper_id, s.label, s.temp_class, COUNT(*) AS drops, COUNT(DISTINCT d.customer_node) AS customers,
                          SUM(d.roll_containers_per_day) AS rc, MIN(d.window_start) AS w0, MAX(d.window_end) AS w1
                          FROM demand d JOIN shipper s ON s.id = d.shipper_id WHERE s.case_id = ?
                          GROUP BY d.shipper_id ORDER BY d.shipper_id""", (case_id,)).fetchall()
    per = [dict(r) | {"eup": r["rc"] / RC_PER_EUP, "containers": r["rc"] / RC_PER_EUP} for r in rows]
    return {"shippers": per, "total_rc": sum(r["rc"] for r in per), "total_containers": sum(r["containers"] for r in per),
            "total_drops": sum(r["drops"] for r in per)}


def _h(hhmm: str) -> float:
    h, m = hhmm.split(":")
    return int(h) + int(m) / 60


def food_exemption(row) -> bool:
    """Assumed qualifying loads in the named fresh bread and produce cases.
    A generic retail assortment has no manifest establishing an exemption."""
    return not row["night_ban"] and row["sector"] in ("bakery", "produce")


def routing_instance(con: sqlite3.Connection, shippers: list[str], *, bundle: bool = True) -> tuple[routing.Place, list[routing.Stop]]:
    """Stops for the selected shippers. With bundle=True, drops at the same customer with
    overlapping windows are merged into one stop (the case's step 2: shared addresses)."""
    hub = con.execute("SELECT * FROM node WHERE id=?", (DIST_HUB,)).fetchone()
    depot = routing.Place(hub["id"], hub["label"], hub["lat"], hub["lon"])
    q = f"""SELECT d.*, n.label AS name, n.lat, n.lon, n.attrs_json, s.temp_class, s.kg_per_rc, s.sector, s.night_ban FROM demand d JOIN node n ON n.id = d.customer_node
            JOIN shipper s ON s.id = d.shipper_id WHERE d.shipper_id IN ({','.join('?' * len(shippers))})
            ORDER BY d.customer_node, d.window_start"""
    # City access rules (old-town zones 05:00, Kreis 4 05:30) apply to the routed vans as they do to the
    # baseline trucks; applied to all stops here as a conservative morning access proxy.
    stops: list[routing.Stop] = []
    for r in con.execute(q, shippers):
        district = json.loads(r["attrs_json"] or "{}").get("district") if "attrs_json" in r.keys() else None
        w0 = max(_h(r["window_start"]), access_floor(con, district, r["lat"], r["lon"]))
        w = (min(w0, _h(r["window_end"]) - 0.25), _h(r["window_end"]))
        eup = r["eup_per_day"]
        kg = r["kg_per_rc"] * RC_PER_EUP
        if bundle and stops and stops[-1].id.split("@")[0] == r["customer_node"] and stops[-1].window[0] < w[1] and w[0] < stops[-1].window[1]:
            prev = stops[-1]
            tot = prev.eup + eup
            prev.kg = (prev.kg * prev.eup + kg * eup) / tot
            if r["temp_class"] in routing.CHILLED:
                prev.temp_class = r["temp_class"]
            prev.night_exempt = prev.night_exempt and food_exemption(r)
            prev.eup = tot
            prev.window = (max(prev.window[0], w[0]), min(prev.window[1], w[1]))
            prev.service_min = max(prev.service_min, r["service_min"]) + 2
            prev.shipper = f"{prev.shipper}+{r['shipper_id']}"
            prev.parts = {**(prev.parts or {}), r["shipper_id"]: (prev.parts or {}).get(r["shipper_id"], 0.0) + eup}
            continue
        stops.append(routing.Stop(f"{r['customer_node']}@{r['window_start']}", r["name"], r["lat"], r["lon"], eup=eup, kg=kg,
                                  service_min=r["service_min"], window=w, shipper=r["shipper_id"], temp_class=r["temp_class"],
                                  district=district, customer_type=customer_type(r), night_exempt=food_exemption(r), parts={r["shipper_id"]: eup}))
    return depot, stops


# ------------------------------------------------------------------ portfolio economics

BASELINE_VEHICLE = {"pharma": "van35_diesel", "bakery": "truck18_diesel", "produce": "truck18_diesel"}


def segments(con: sqlite3.Connection, case_id: str = "zurich") -> list[dict]:
    """One segment per shipper and delivery window: the unit a shipper plans its own direct trucks for today."""
    rows = con.execute("""SELECT d.shipper_id, s.sector, s.kg_per_rc, s.night_ban, s.baseline_vehicle, d.window_start, d.window_end,
                          COUNT(*) AS drops, SUM(d.eup_per_day) AS eup, AVG(d.service_min) AS service_min
                          FROM demand d JOIN shipper s ON s.id = d.shipper_id WHERE s.case_id = ?
                          GROUP BY d.shipper_id, d.window_start, d.window_end ORDER BY d.shipper_id, d.window_start""", (case_id,)).fetchall()
    out = []
    for r in rows:
        out.append({"shipper": r["shipper_id"], "sector": r["sector"], "window": (_h(r["window_start"]), _h(r["window_end"])),
                    "drops": r["drops"], "eup": r["eup"], "kg_per_eup": r["kg_per_rc"] * RC_PER_EUP,
                    "service_min": r["service_min"], "night_ban": int(not food_exemption(r)), "vehicle": r["baseline_vehicle"]})
    # Fair baseline: wholesalers ship vaccines (in cold boxes) on their regular morning pharmacy tour,
    # so V1 adds volume to P1's first wave instead of running its own vans.
    v1 = [x for x in out if x["shipper"] == "V1"]
    p1 = sorted((x for x in out if x["shipper"] == "P1"), key=lambda x: x["window"])
    if v1 and p1:
        p1[0]["eup"] += sum(x["eup"] for x in v1)
        p1[0]["shipper"] = "P1+V1"
        out = [x for x in out if x["shipper"] != "V1"]
    return out


def portfolio(I, con: sqlite3.Connection, lastmile_cost_chf: float | None = None, overrides: dict | None = None,
              case_id: str = "zurich") -> dict:
    """Road baseline per segment (no bundling) vs one CST chain for everything (shared hub, bundled last mile).

    If `lastmile_cost_chf` (e.g. from a PyVRP run on the bundled instance) is given it replaces the
    analytic last-mile estimate, which is summed per segment otherwise.
    """
    from cst import model
    ov = overrides or {}
    segs = segments(con, case_id)
    road_total = lm_analytic = 0.0
    rows = []
    for sg in segs:
        o = {**ov, "demand.eup_per_day": sg["eup"], "demand.stops_per_day": sg["drops"], "demand.kg_per_eup": sg["kg_per_eup"],
             "demand.deadline_h": sg["window"][1], "route.service_min_per_stop": sg["service_min"],
             "road.night_ban_applies": sg["night_ban"]}
        r = model.evaluate(I, o, {"road_vehicle": sg["vehicle"]})
        road_cost = r["results"]["road_cost_per_eup"] * sg["eup"]
        lm = r["routes"]["lastmile"]
        road_total += road_cost
        lm_analytic += lm["cost_chf"] + lm["night_chf"]
        rows.append({**sg, "road_cost_chf": road_cost, "road_cost_per_eup": r["results"]["road_cost_per_eup"],
                     "road_on_time": r["results"]["road_on_time"], "road_vehicles": r["routes"]["road"]["vehicles"]})
    P = {**I.params, **ov}
    q = sum(s["eup"] for s in segs)
    level = P["handling.cost_level"]
    c_full, c_excl = model.handling_per_step(I, level, True), model.handling_per_step(I, level, False)
    area = max(P["hub.min_area_m2"], P["hub.m2_per_daily_eup"] * q)
    hub_space = area * P["hub.rent_chf_m2_year"] / P["demand.operating_days_year"]
    handling = q * (c_full + P["handling.cst_container_unload_chf"] + c_excl)
    lastmile = lastmile_cost_chf if lastmile_cost_chf is not None else lm_analytic
    chain = handling + hub_space + lastmile
    return {"segments": rows, "eup_per_day": q, "containers_per_day": q,
            "road_cost_chf_day": road_total, "road_cost_per_eup": road_total / q,
            "chain_cost_chf_day": chain, "chain_cost_per_eup": chain / q,
            "chain_parts_chf_day": {"handling": handling, "hub_space": hub_space, "lastmile": lastmile},
            "lastmile_source": "pyvrp" if lastmile_cost_chf is not None else "analytic",
            "mainhaul_max_per_eup": (road_total - chain) / q}


# ------------------------------------------------------------------ where should goods arrive? (hub choice)

def city_hubs(con: sqlite3.Connection) -> list[dict]:
    """CST city-distribution hubs (from the federal sectoral plan via switzerland.json)."""
    rows = con.execute("SELECT id, label, lat, lon, attrs_json FROM node WHERE kind='distribution_hub' ORDER BY id").fetchall()
    return [{"id": r["id"], "name": r["label"], "lat": r["lat"], "lon": r["lon"], **json.loads(r["attrs_json"] or "{}")} for r in rows]


def hub_options(I, con: sqlite3.Connection, case_id: str, fleet_ids: dict[str, int], *, runtime_s: float = 8.0,
                hub_ids: list[str] | None = None, seed: int = 1) -> dict:
    """Last-mile cost from each candidate hub alone, and from hub sets solved as one multi-depot VRP."""
    hubs = [h for h in city_hubs(con) if not hub_ids or h["id"] in hub_ids]
    ship = [r[0] for r in con.execute("SELECT id FROM shipper WHERE case_id=?", (case_id,))]
    _, stops = routing_instance(con, ship)
    fleet = routing.fleet_from_inputs(I, fleet_ids, shift=(4.0, 16.0), max_shift_h=9.0)
    q = sum(s.eup for s in stops)
    places = {h["id"]: routing.Place(h["id"], h["name"], h["lat"], h["lon"]) for h in hubs}

    def summarise(res: routing.RoutingResult, label: str, ids: list[str]) -> dict:
        assign = {sid: r["depot_id"] for r in res.routes for sid in r["stops"]}
        return {"label": label, "hubs": ids, "feasible": res.feasible, "cost_chf": res.cost_chf, "cost_per_eup": res.cost_chf / q,
                "distance_km": res.distance_km, "co2_kg": sum(r["co2_kg"] for r in res.routes), "routes": len(res.routes),
                "unserved": len(res.unserved), "per_hub": routing.per_depot(res), "assignment": assign,
                "route_list": res.routes}

    single = []
    for h in hubs:
        res = routing.solve(places[h["id"]], stops, fleet, runtime_s=runtime_s, seed=seed)
        single.append(summarise(res, h["name"], [h["id"]]))
    single.sort(key=lambda x: (not x["feasible"], x["cost_chf"]))
    combos = []
    first = [h["id"] for h in hubs if h.get("stage") == "first_section"]
    for label, ids in (("First-section hubs together", first), ("All candidate hubs together", [h["id"] for h in hubs])):
        if len(ids) > 1 and (not combos or ids != combos[-1]["hubs"]):
            res = routing.solve([places[i] for i in ids], stops, fleet, runtime_s=runtime_s * 1.5, seed=seed)
            combos.append(summarise(res, label, ids))
    best = min(single + combos, key=lambda x: (not x["feasible"], x["cost_chf"]))
    return {"case_id": case_id, "eup_per_day": q, "stops": len(stops), "hubs": hubs, "single": single, "combined": combos,
            "best": best["label"], "fleet": fleet_ids, "runtime_s": runtime_s,
            "note": "Distances: straight line × 1.3 at urban speeds; each hub has the same fleet available."}



# ------------------------------------------------------------------ micro-hubs (two-echelon city logistics)

FEEDER_VEHICLE = "truck18_bev"


def traffic_speeds(hour: float) -> dict[str, float]:
    """Vehicle-class speeds at a clock hour: motor vehicles follow the TomTom profile, bikes don't."""
    f = assumptions.traffic_kmh(hour) / assumptions.TRAFFIC_ALLDAY_KMH
    return {"van35": 22.0 * f, "truck18": 20.0 * f, "semi40": 18.0 * f, "cargobike": 14.0}


def microhubs(I, con: sqlite3.Connection, case_id: str, cst_hub: str, hubs: list[dict], *,
              direct_fleet: dict[str, int] | None = None, hour: float = 6.0, runtime_s: float = 10.0, seed: int = 1) -> dict:
    """CST city hub -> (e-truck feeder) -> user-placed micro-hubs -> small vehicles -> customers.

    Costs: feeder trips (night, free flow), micro-hub space + one extra handling step per pallet,
    and the small-vehicle routes (PyVRP, multi-depot, per-hub fleets, hour-of-day traffic).
    Compared with serving everything directly from the CST hub with the case's default fleet.
    """
    from cst import cases, model
    hub_row = con.execute("SELECT id, label, lat, lon FROM node WHERE id=?", (cst_hub,)).fetchone()
    if hub_row is None:
        raise ValueError(f"unknown CST hub {cst_hub}")
    P = I.params
    ship = [r[0] for r in con.execute("SELECT id FROM shipper WHERE case_id=?", (case_id,))]
    _, stops = routing_instance(con, ship)
    q = sum(s.eup for s in stops)
    speeds = traffic_speeds(hour)
    shift = (4.0, 16.0)
    cst = routing.Place(hub_row["id"], hub_row["label"], hub_row["lat"], hub_row["lon"])
    mh_places = [routing.Place(h["id"], h.get("name") or h["id"], float(h["lat"]), float(h["lon"])) for h in hubs]
    fleet_by = {p.id: routing.fleet_from_inputs(I, h.get("fleet") or {"cargobike_bev": 10, "van35_bev": 6}, shift=shift,
                                                 max_shift_h=9.0, speed_kmh=speeds)
                for p, h in zip(mh_places, hubs)}
    depots = list(mh_places)
    if direct_fleet:
        depots.append(cst)
        fleet_by[cst.id] = routing.fleet_from_inputs(I, direct_fleet, shift=shift, max_shift_h=9.0, speed_kmh=speeds)
    res = routing.solve(depots, stops, [], fleet_by_depot=fleet_by, runtime_s=runtime_s, seed=seed)
    per = routing.per_depot(res)

    # echelon 1: night feeder trips CST hub -> micro-hub (free flow), e-truck 18 t at 90 % fill
    truck = I.vehicles[FEEDER_VEHICLE]
    cap = truck["capacity_eup"] * 0.9
    load_min = P["route.load_min_per_tour"] * 2                     # load at CST hub + unload at micro-hub
    ech1 = []
    for p in mh_places:
        eup = per.get(p.id, {}).get("eup", 0.0)
        trips = math.ceil(eup / cap) if eup > 0 else 0
        km = 2 * routing.haversine_km(cst, p) * 1.3 * trips
        h = km / 34.0 + trips * load_min / 60
        ech1.append({"microhub": p.id, "name": p.name, "eup": eup, "feeder_trips": trips, "feeder_km": km,
                     "feeder_cost_chf": km * truck["var_chf_per_km"] + h * truck["fix_chf_per_h"],
                     "path": [[cst.lon, cst.lat], [p.lon, p.lat]]})
    # micro-hub space and the extra handling step
    level = P["handling.cost_level"]
    c_step = model.handling_per_step(I, level, False)
    rent = sum(max(100.0, P["hub.m2_per_daily_eup"] * e["eup"]) * P["hub.rent_chf_m2_year"] / P["demand.operating_days_year"]
               for e in ech1 if e["eup"] > 0)
    handling = c_step * sum(e["eup"] for e in ech1)
    total = res.cost_chf + sum(e["feeder_cost_chf"] for e in ech1) + rent + handling

    # baseline: everything straight from the CST hub with the case's default fleet, same traffic
    base_fleet = routing.fleet_from_inputs(I, cases.default_fleet(case_id), shift=shift, max_shift_h=9.0, speed_kmh=speeds)
    base = routing.solve(cst, stops, base_fleet, runtime_s=runtime_s, seed=seed)
    assign = {sid: r["depot_id"] for r in res.routes for sid in r["stops"]}
    return {
        "case_id": case_id, "cst_hub": {"id": cst.id, "name": cst.name, "lat": cst.lat, "lon": cst.lon},
        "hour": hour, "traffic_kmh": assumptions.traffic_kmh(hour), "traffic_factor": speeds["van35"] / 22.0,
        "eup_per_day": q, "stops": len(stops), "feasible": res.feasible, "unserved": res.unserved,
        "echelon1": ech1,
        "echelon2": {"routes": res.routes, "per_hub": per, "cost_chf": res.cost_chf, "distance_km": res.distance_km,
                     "co2_kg": sum(r["co2_kg"] for r in res.routes)},
        "microhub_rent_chf_day": rent, "extra_handling_chf_day": handling,
        "total_cost_chf_day": total, "cost_per_eup": total / q if q else None, "assignment": assign,
        "baseline": {"label": f"{cst.name} only", "cost_chf_day": base.cost_chf, "cost_per_eup": base.cost_chf / q if q else None,
                     "distance_km": base.distance_km, "co2_kg": sum(r["co2_kg"] for r in base.routes), "feasible": base.feasible},
        "note": "Feeder cost uses free-flow speeds. Feeder timing and permits are unverified. Distances straight line × 1.3; speeds from the TomTom Zurich hour profile.",
    }


# ------------------------------------------------------------------ option comparison (road vs CST, all by PyVRP)

CONSOLIDATION_HUB = "hub_haerkingen"
ROAD_DEFAULT_FLEET = {"truck18_diesel": 40, "van35_diesel": 40}


def _road_fleet(I, fleet_ids: dict[str, int], *, night_ban: bool, ready_h: float, speeds: dict, highway_kmh: float):
    """Road vehicles leave the consolidation hub when goods are ready; heavy ones not before 05:00 if the ban applies."""
    out = []
    for vid, n in fleet_ids.items():
        heavy = bool(I.vehicles[vid.partition(":")[0]]["heavy_vehicle"])
        start = max(ready_h, 5.0) if (heavy and night_ban) else ready_h
        out += routing.fleet_from_inputs(I, {vid: n}, shift=(start, 18.0), max_shift_h=9.0, speed_kmh=speeds,
                                         highway_kmh=highway_kmh)
    return out


def _surcharged(I, res: routing.RoutingResult) -> float:
    """Road carrier surcharges from the data pack: congestion on all, fuel on diesel (as in the cost model)."""
    P = I.params
    cong = I.surcharges["congestion"] * P["road.apply_congestion_surcharge"]
    fuel = 0.08 * P["road.apply_fuel_surcharge"]
    tot = 0.0
    for r in res.routes:
        diesel = I.vehicles[r["vehicle_id"].partition(":")[0]]["powertrain"] == "diesel"
        tot += r["cost_chf"] * (1 + cong + (fuel if diesel else 0.0))
    return tot


def compare_options(I, con: sqlite3.Connection, case_id: str, *, shippers: list[str] | None = None,
                    road_fleet: dict[str, int] | None = None, cst_fleet: dict[str, int] | None = None,
                    hubs: list[str] | None = None, runtime_s: float = 6.0, hour: float = 6.0, seed: int = 1) -> dict:
    """Same customers, same constraints, three ways to serve them, all solved with PyVRP:
       A. road, each supplier with its own trucks from the consolidation hub (today),
       B. road, one carrier bundling all selected suppliers,
       C. CST: funicular to the city hub(s), bundled last mile with the chosen vehicles.
    """
    from cst import cases, model
    P = I.params
    all_ids = [r[0] for r in con.execute("SELECT id FROM shipper WHERE case_id=? ORDER BY id", (case_id,))]
    ship = [s for s in (shippers or all_ids) if s in all_ids] or all_ids
    meta = {r["id"]: dict(r) for r in con.execute(f"SELECT * FROM shipper WHERE id IN ({','.join('?' * len(ship))})", ship)}
    road_fleet = dict(road_fleet or ROAD_DEFAULT_FLEET)
    # Chilled freight needs refrigerated bodies on the road too (today's fresh deliveries use reefer trucks,
    # +20 % data-pack surcharge). Without them the road baseline would break the cold chain.
    chilled = any(meta[s]["temp_class"] in routing.CHILLED for s in ship)
    if chilled:
        road_fleet.update({f"{v}:reefer": n for v, n in list(road_fleet.items()) if ":" not in v})
    cst_fleet = cst_fleet or cases.default_fleet(case_id)
    speeds = traffic_speeds(hour)
    hw = P["road.speed_linehaul_kmh"]
    ready = P["demand.ready_h"]
    h = con.execute("SELECT id, label, lat, lon FROM node WHERE id=?", (CONSOLIDATION_HUB,)).fetchone()
    consol = routing.Place(h["id"], h["label"], h["lat"], h["lon"])
    level = P["handling.cost_level"]
    wi = P.get("labour.wage_index", 1.0)
    c_full = model.handling_per_step(I, level, True, wi)
    c_excl = model.handling_per_step(I, level, False, wi)

    def summary(label, res, cost, eup, extra=None):
        return {"option": label, "cost_chf_day": cost, "cost_per_eup": cost / eup if eup else None,
                "distance_km": res.distance_km if res else None, "routes": len(res.routes) if res else 0,
                "co2_kg": sum(r["co2_kg"] for r in res.routes) if res else None,
                "feasible": bool(res and res.feasible), "unserved": len(res.unserved) if res else None, **(extra or {})}

    # A. today: each supplier alone, road from the consolidation hub. Vaccines (V1) ride on the pharma
    # wholesaler's regular tour (P1) today, so when both are selected they form one carrier group.
    groups = [[sid] for sid in ship if not sid.endswith("V1")]
    for sid in ship:
        if sid.endswith("V1"):
            p1 = next((g for g in groups if g[0].endswith("P1")), None)
            (p1.append(sid) if p1 else groups.append([sid]))
    per_supplier, a_cost, a_km, a_co2, a_routes, a_feasible, q_all = [], 0.0, 0.0, 0.0, 0, True, 0.0
    for grp in groups:
        sid = grp[0]
        _, st = routing_instance(con, grp)
        q = sum(s.eup for s in st)
        fleet = _road_fleet(I, road_fleet, night_ban=any(not food_exemption(meta[x]) for x in grp), ready_h=ready, speeds=speeds, highway_kmh=hw)
        res = routing.solve(consol, st, fleet, runtime_s=runtime_s, seed=seed)
        cost = _surcharged(I, res) + c_full * q
        per_supplier.append({"shipper": "+".join(grp), "label": " + ".join(meta[x]["label"] for x in grp), "eup": q, "stops": len(st), "cost_chf_day": cost,
                             "cost_per_eup": cost / q if q else None, "routes": len(res.routes), "distance_km": res.distance_km,
                             "feasible": res.feasible, "unserved": len(res.unserved)})
        a_cost += cost; a_km += res.distance_km; a_co2 += sum(r["co2_kg"] for r in res.routes)
        a_routes += len(res.routes); a_feasible &= res.feasible; q_all += q

    # B. road carrier bundling all suppliers (ban applies if any freight is not exempt)
    _, stops = routing_instance(con, ship)
    q = sum(s.eup for s in stops)
    fleet_b = _road_fleet(I, road_fleet, night_ban=any(not food_exemption(meta[s]) for s in ship), ready_h=ready, speeds=speeds, highway_kmh=hw)
    res_b = routing.solve(consol, stops, fleet_b, runtime_s=runtime_s * 1.5, seed=seed)
    b_cost = _surcharged(I, res_b) + c_full * q

    # C. CST chain: last mile from the city hub(s) + handling (+2 steps) + hub space; main haul = X
    hub_rows = [dict(r) for r in con.execute("SELECT id, label, lat, lon FROM node WHERE kind='distribution_hub'")]
    chosen = [r for r in hub_rows if r["id"] in (hubs or [DIST_HUB])] or [r for r in hub_rows if r["id"] == DIST_HUB]
    depots = [routing.Place(r["id"], r["label"], r["lat"], r["lon"]) for r in chosen]
    fleet_c = routing.fleet_from_inputs(I, cst_fleet, shift=(4.0, 16.0), max_shift_h=9.0, speed_kmh=speeds)
    res_c = routing.solve(depots if len(depots) > 1 else depots[0], stops, fleet_c, runtime_s=runtime_s * 1.5, seed=seed)
    area = max(P["hub.min_area_m2"], P["hub.m2_per_daily_eup"] * q)
    hub_space = area * P["hub.rent_chf_m2_year"] / P["demand.operating_days_year"]
    handling = q * (c_full + P["handling.cst_container_unload_chf"] + c_excl)
    chain_excl = res_c.cost_chf + handling + hub_space
    X = P["mainhaul.price_chf_eup"]

    options = [
        summary("A · Road, each supplier alone (today)", None, a_cost, q_all,
                {"distance_km": a_km, "co2_kg": a_co2, "routes": a_routes, "feasible": a_feasible, "unserved": sum(p["unserved"] for p in per_supplier)}),
        summary("B · Road carrier bundling all suppliers", res_b, b_cost, q),
        summary("C · CST chain (main haul at assumed X)", res_c, chain_excl + X * q, q,
                {"chain_excl_mainhaul_chf_day": chain_excl,
                 "parts_chf_day": {"lastmile": res_c.cost_chf, "handling": handling, "hub_space": hub_space, "mainhaul": X * q}}),
    ]
    best = min(options, key=lambda o: (not o["feasible"], o["cost_chf_day"]))
    return {
        "case_id": case_id, "shippers": ship, "eup_per_day": q, "stops": len(stops), "hour": hour,
        "road_fleet": road_fleet, "cst_fleet": cst_fleet, "hubs": [d.id for d in depots], "mainhaul_price": X,
        "options": options, "best": best["option"], "per_supplier": per_supplier,
        "mainhaul_max_vs_today": (a_cost - chain_excl) / q if q else None,
        "mainhaul_max_vs_bundled_road": (b_cost - chain_excl) / q if q else None,
        "routes": {"road_bundled": res_b.routes, "cst": res_c.routes},
        "consolidation_hub": {"id": consol.id, "name": consol.name, "lat": consol.lat, "lon": consol.lon},
        "note": (("Refrigerated variants of the road vehicles were added for the chilled freight. " if chilled else "") +
                 "All options solved by PyVRP on the same customers and time windows. Road: from Härkingen, motorway at "
                 f"{hw:.0f} km/h beyond {routing.CITY_KM:.0f} km, heavy trucks only from 05:00 where the night ban applies, "
                 "congestion and fuel surcharges. Loading at the consolidation hub is counted in every option."),
    }


# ------------------------------------------------------------------ bundling effect (handbook question 3)

BUNDLING_ORDER = {"zurich": ["B1", "F1", "P1", "V1"]}     # the case narrative: bakery, + produce (step 2), + pharma, + vaccines


def bundling(I, con: sqlite3.Connection, case_id: str, *, fleet_ids: dict[str, int] | None = None,
             runtime_s: float = 5.0, seed: int = 1) -> dict:
    """How does the cost per pallet change when more shippers share the same tours?
    Step k adds one shipper. 'separate' = every shipper in the step runs its own last-mile tours from the
    city hub; 'bundled' = one PyVRP solve for all of them together. Handling and hub space are the same
    per pallet in both, so the difference is the bundling effect on the tours."""
    from cst import cases, model
    from math import isfinite
    P = I.params
    ids = [r[0] for r in con.execute("SELECT id FROM shipper WHERE case_id=?", (case_id,))]
    vol = {sid: con.execute("SELECT SUM(eup_per_day) FROM demand WHERE shipper_id=?", (sid,)).fetchone()[0] or 0 for sid in ids}
    pref = BUNDLING_ORDER.get(case_id)
    order = ([s for s in pref if s in ids] if pref else sorted(ids, key=lambda s: -vol[s]))
    order += [s for s in ids if s not in order]
    labels = {r["id"]: r["label"] for r in con.execute("SELECT id, label FROM shipper WHERE case_id=?", (case_id,))}
    fleet = routing.fleet_from_inputs(I, fleet_ids or cases.default_fleet(case_id), shift=(4.0, 16.0), max_shift_h=9.0)
    hub = con.execute("SELECT id, label, lat, lon FROM node WHERE id=?", (DIST_HUB,)).fetchone()
    depot = routing.Place(hub["id"], hub["label"], hub["lat"], hub["lon"])
    wi = P.get("labour.wage_index", 1.0)
    per_eup_fixed = (model.handling_per_step(I, P["handling.cost_level"], True, wi) + P["handling.cst_container_unload_chf"]
                     + model.handling_per_step(I, P["handling.cost_level"], False, wi))

    alone: dict[str, routing.RoutingResult] = {}
    for sid in order:
        _, st = routing_instance(con, [sid])
        alone[sid] = routing.solve(depot, st, fleet, runtime_s=runtime_s, seed=seed)

    steps = []
    for k in range(1, len(order) + 1):
        grp = order[:k]
        _, st = routing_instance(con, grp)
        q = sum(s.eup for s in st)
        bundled = alone[grp[0]] if k == 1 else routing.solve(depot, st, fleet, runtime_s=runtime_s * 1.5, seed=seed)
        sep_cost = sum(alone[s].cost_chf for s in grp)
        hub_space = max(P["hub.min_area_m2"], P["hub.m2_per_daily_eup"] * q) * P["hub.rent_chf_m2_year"] / P["demand.operating_days_year"]
        chain_sep = (sep_cost + hub_space) / q + per_eup_fixed
        chain_bun = (bundled.cost_chf + hub_space) / q + per_eup_fixed
        steps.append({
            "label": ("" if k == 1 else "+ ") + labels[grp[-1]], "shippers": grp, "eup_per_day": q, "stops": len(st),
            "lastmile_per_eup_separate": sep_cost / q, "lastmile_per_eup_bundled": bundled.cost_chf / q,
            "cost_per_eup_separate": chain_sep, "cost_per_eup_bundled": chain_bun,
            "saving_pct": 100 * (1 - chain_bun / chain_sep) if chain_sep and isfinite(chain_sep) else None,
            "routes_separate": sum(len(alone[s].routes) for s in grp), "routes_bundled": len(bundled.routes),
            "km_separate": sum(alone[s].distance_km for s in grp), "km_bundled": bundled.distance_km,
            "feasible": bundled.feasible and all(alone[s].feasible for s in grp),
        })
    return {"case_id": case_id, "order": order, "steps": steps, "hub": depot.id,
            "note": "Chain cost per pallet excludes the main haul; handling (3 steps) and hub space are identical in both columns, "
                    "so the gap is the effect of sharing tours. All tours solved with PyVRP."}


def access_floor(con: sqlite3.Connection, district: str | None, lat: float | None = None, lon: float | None = None) -> float:
    """Earliest motor-vehicle delivery: inside the official pedestrian zones 05:00 (parameter city.motor_access_h;
    polygons from Open Data Zürich), Kreis 4 night-driving ban until 05:30, else none. Without the zones file the
    whole of Kreis 1 is treated as old town."""
    access = con.execute("SELECT value FROM parameter WHERE key='city.motor_access_h'").fetchone()[0]
    floor = ACCESS_DISTRICTS.get(district, 0.0)
    ped = opendata.in_pedestrian_zone(lat, lon) if lat is not None and lon is not None else None
    if ped is None:
        ped = district == "kreis_1"
    return max(floor, access) if ped else floor


TYPE_LABELS = {"pharmacy": "Pharmacies", "bakery": "Bakery shops", "cafe": "Cafés", "restaurant": "Restaurants",
               "supermarket": "Supermarkets", "hospital": "Hospitals", "store": "Retail stores"}


def customer_type(r) -> str:
    """Customer type from the OSM POI kind (pharmacy, bakery, cafe, restaurant, supermarket), else 'store'."""
    a = json.loads(r["attrs_json"] or "{}") if "attrs_json" in r.keys() else {}
    return a.get("poi_kind") or ("supermarket" if str(r["shipper_id"]).startswith(("retail_zurich:", "coop_zurich:")) else "store")
