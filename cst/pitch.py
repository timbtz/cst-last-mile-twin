"""The pitch model: one consistent business case for the Zurich agglomeration, written to web/data/pitch.json.

    uv run python -m cst.pitch            # full build (about 6 minutes, uses all cores)
    uv run python -m cst.pitch --quick    # short solver runs, for checking the pipeline

What it does
------------
1. DEMAND   - large B2B receivers and senders in the City of Zurich and its contiguous municipalities
              (web/data/geo/agglo.json, real OSM locations), grouped into customer segments with a delivery
              window, a service time, pallets in per day and pallets back out (returns, empties, own freight).
              Volumes per site are assumptions (RULES below); locations are real.
2. TODAY    - every carrier group runs its own diesel trucks from the consolidation hub (Suhr / Buchs)
              (PyVRP, same windows, night ban for heavy vehicles on non-exempt freight, data-pack rates,
              congestion and fuel surcharges). Outbound freight is collected by trucks that arrive empty.
3. CST      - the same stops served from CST city hubs with electric trucks, vans and cargo bikes; returns and
              outbound freight ride back on the same tours and fill the tunnel's return direction. Hub sets
              are compared (city edge, in the city, two, three) and the cheapest is solved longer.
4. MONEY    - cost per pallet of both chains, the highest main-haul price the chain can carry (X_max), profit
              per day at a given X, and the cost components the page needs for its forecast levers.
"""
from __future__ import annotations

import argparse
import dataclasses
import json
import math
import os
from concurrent.futures import ProcessPoolExecutor
from multiprocessing import get_context
from pathlib import Path

from cst import db, model, retail, routing

ROOT = Path(__file__).resolve().parent.parent
AGGLO = ROOT / "web" / "data" / "geo" / "agglo.json"
ZURICH = ROOT / "web" / "data" / "geo" / "zurich.json"
OUT = ROOT / "web" / "data" / "pitch.json"
HB = (47.3779, 8.5403)
# Where both chains start. The team moved the start of the underground line from Härkingen (62 km) to the
# Suhr / Buchs AG hub next to Schafisheim, so the first tunnel is about half as long. `--origin` overrides it.
CONSOLIDATION = "hub_suhr"
ORIGIN_NAME = {"hub_suhr": "Suhr / Buchs", "hub_schafisheim": "Schafisheim", "hub_haerkingen": "Härkingen"}
TUNNEL_DETOUR = 1.15             # tunnel length over the straight line between two points
HUB_CANDIDATES = ["hub_zurich_zentrum_nord", "hub_zurich_zentrum_sued", "hub_zurich_oerlikon", "hub_zurich_nord",
                  "hub_zurich_ost", "hub_urdorf"]
GASTRO_REGISTER = 3488           # licensed outlets, Stadt Zürich register (web/data/opendata/gastro.json)
OUT_CHUNK_EUP = 12.0             # outbound freight is collected in lots of at most this many pallets

# The customer groups and their volumes come from the team's canton table (pallets a day, Kanton Zürich, 1.6 m people).
# The pitch covers the city and its contiguous municipalities only, so each row is scaled to that area's share:
# about 49% of the canton's population, and 60% for the two rows that concentrate in the city (gastronomy, jobs).
CANTON = {  # id: (low, high, share of the canton inside the agglomeration)
    "food": (8000, 10000, 0.49), "gastro": (1500, 3000, 0.60), "nonfood": (4000, 8000, 0.49),
    "b2b": (5000, 10000, 0.60), "build": (5000, 15000, 0.49),
}
TARGET = {k: (lo + hi) / 2 * share for k, (lo, hi, share) in CANTON.items()}

# id, label, window (h), service min per stop, kg per pallet, temperature, returns as share of delivered pallets,
# today's vehicle, night-ban exempt (fresh food, VRV Art. 91a), order size for the solver, where the sites come from
SEGMENTS = [
    dict(id="food", label="Food and drink retail", windows=[(5.0, 9.0)], service=30, kg=500, temp="ambient", returns=0.25,
         truck="truck18_diesel", exempt=False, order=9.0,
         basis="2.5 kg per person and day at 500 kg a pallet: 8,000 to 10,000 pallets in the canton. Spread over the "
               "321 real supermarkets of the area by chain format. A quarter comes back as empties and recycling."),
    dict(id="gastro", label="Gastro, hospitals, canteens", windows=[(6.0, 11.0)], service=20, kg=400, temp="chilled_2_8", returns=0.20,
         truck="truck18_diesel:reefer", exempt=True, order=4.0,
         basis="1,500 to 3,000 pallets in the canton, city-heavy. Restaurants grouped into 400 m delivery zones, plus "
               "hospitals, campus canteens, the wholesale market, cash-and-carry stores and airport catering."),
    dict(id="nonfood", label="Non-food retail", windows=[(8.0, 16.0)], service=25, kg=350, temp="ambient", returns=0.10,
         truck="truck18_diesel", exempt=False, order=9.0,
         basis="4,000 to 8,000 pallets in the canton: household, textile, electronics, furniture, DIY. Spread over real "
               "stores and malls, weighted by format (Glatt and Sihlcity highest)."),
    dict(id="b2b", label="B2B: industry, office, pharma", windows=[(7.0, 16.0)], service=30, kg=500, temp="ambient", returns=0.0,
         truck="truck18_diesel", exempt=False, order=9.0,
         basis="5,000 to 10,000 pallets in the canton: inputs, packaging, spare parts, office supplies. Locations are "
               "assumed: 20 industrial plots in the city and one cluster per municipality, plus the letter centre, air "
               "cargo and 101 pharmacies. Each cluster ships 40% of its inbound volume back out."),
]
OPTIONAL = dict(id="build", label="Building material on pallets", windows=[(7.0, 15.0)], service=45, kg=1000,
                basis="5,000 to 15,000 pallets in the canton (bricks, bagged cement, insulation, boards). Shown on the map, "
                      "not part of the business case.")
SEG = {s["id"]: s for s in SEGMENTS}
B2B_OUT_SHARE = 0.40
B2B_OUT_WINDOW = (13.0, 18.0)

ELECTRONICS = {"MediaMarkt": 10, "Digitec Galaxus": 8, "Apple Store": 4, "Interdiscount": 2, "Fust": 2}
DEPARTMENT = {"Globus": 18, "Manor": 18, "Coop City": 14, "Otto's": 6}
MALLS = {"Glatt": 70, "Sihlcity": 45, "Letzipark": 30, "Zentrum Regensdorf": 15, "Neumarkt Oerlikon": 12,
         "Dietlikon Center": 12, "Puls 5": 8, "Löwenzentrum": 8}
MALL_SKIP = {None, "Parking 1", "Airport Shopping", 'Markthalle "Im Viadukt"', "Green House", "Qualimarkt"}
DIY = {"Bauhaus": 30, "Jumbo maximo": 22, "JUMBO Maximo Rümlang Riedmatt": 22, "Jumbo": 14, "JUMBO": 14, "JUMBO Regensdorf": 14,
       "Hug Baustoffe": 20, "SFS HandwerkStadt Dietikon": 4, "SFS HandwerkStadt Rümlang": 4, "SFS HandwerkStadt Zürich": 4,
       "Würth": 4, "Würth Handwerker Shop": 4, "Hilti": 4, "Brütsch-Rüegger Werkzeug AG": 4}
FURNITURE = {"IKEA": 40, "Pfister": 10, "Conforama": 10, "LIPO": 8, "Livique": 8, "Mömax": 8, "JYSK": 4}
HOSPITALS = {"Universitätsspital Zürich": 60, "Stadtspital Triemli": 35, "Universitäts-Kinderspital Zürich": 18,
             "Stadtspital Waid": 15, "Spital Limmattal": 14, "Spital Zollikerberg": 12, "Hirslanden Herzzentrum": 10,
             "Privatklinik Bethanien": 6, "Universitätsspital Flughafen": 5}
CAMPUS = {"ETH Zürich, Zentrum": 10, "ETH Zürich, Hönggerberg": 12, "Universität Zürich (UZH), Zentrum": 8,
          "Universität Zürich Irchel": 10}
CASH_CARRY = {"CC Prodega": 35, "Prodega Dietikon": 35, "TopCC": 35, "CC Aligro": 35}
# hand-placed sites (coordinates approximate): name, segment, municipality, lat, lon, weight in, pallets out (fixed)
NAMED = [
    ("Engrosmarkt Zürich", "gastro", "Zürich", 47.39066, 8.50278, 160, None),
    ("Gate Gourmet catering", "gastro", "Kloten", 47.4500, 8.5670, 12, None),
    ("Airport shops", "nonfood", "Kloten", 47.4504, 8.5622, 60, None),
    ("Air cargo terminal", "b2b", "Kloten", 47.4515, 8.5720, 4, None),
    ("Letter centre Zürich-Mülligen", "b2b", "Schlieren", 47.3953, 8.4607, 3, None),
    ("Swissmill (flour, bagged)", "b2b", "Zürich", 47.39027, 8.52594, 0, 100),
    ("ERZ Werdhölzli (baled cardboard)", "b2b", "Zürich", 47.4040, 8.4780, 0, 16),
    ("Soeder factory", "b2b", "Zürich", 47.3878, 8.5010, 0, 8),
    ("TurbinenBräu", "b2b", "Zürich", 47.3837, 8.4947, 0, 4),
]
CHAIN_EUP = {key: eup for key, _, _, eup, _, _ in retail.CHAINS}
CHAIN_LABEL = {key: label for key, label, *_ in retail.CHAINS}
SITES_JSON = ROOT / "web" / "data" / "earth" / "zurich_sites.json"

CST_FLEET = [("truck18_bev", 400, 250), ("truck18_bev:reefer", 80, 20), ("van35_bev", 40, 20), ("van35_bev:reefer", 60, 20),
             ("cargobike_bev", 30, 0)]                      # vehicle, early shift count, late shift count
SHIFTS = {"early": (4.0, 14.0), "late": (10.0, 20.0)}
# tunnel as an investment (docs/research/zurich-context-and-demand.md §1.14, pre-2025 concept for the first section)
# The tunnel as an investment, per km. The pre-2025 concept put the first section at CHF 3.0 to 3.6 bn for about 70 km
# (CHF 47 m per km); the 2025 cable concept is quoted as about one third cheaper, which gives CHF 33 m per km
# (docs/research/zurich-context-and-demand.md §1.14). The team's own guess is CHF 20 to 30 m per mile (12 to 19 m per km).
# The page has a lever from 10 to 60. A second or third hub needs its own tunnel link to the first.
TUNNEL = {"capex_per_km": 33e6, "capex_per_km_refs": {"team guess": 16e6, "cable concept": 33e6, "pre-2025 concept": 47e6},
          "opex_share": 0.015, "interest": 0.04, "life_years": 50,
          "note": "CHF 33 m per km: the pre-2025 concept (CHF 3.0 to 3.6 bn for about 70 km) less the one third the 2025 cable "
                  "concept is said to save. Operating cost 1.5% of the investment a year and a 50-year life at 4% are "
                  "assumptions. Tunnel length is the straight line plus 15%."}


def tunnel_km(origin: tuple, pts: list[tuple]) -> tuple[float, list[int]]:
    """Main line from the origin to the nearest hub, then the shortest chain of links to every further hub."""
    order = [min(range(len(pts)), key=lambda i: km(origin, pts[i]))]
    total = km(origin, pts[order[0]])
    while len(order) < len(pts):
        d, j = min((km(pts[i], pts[j]), j) for i in order for j in range(len(pts)) if j not in order)
        total += d
        order.append(j)
    return total * TUNNEL_DETOUR, order


def km(a, b) -> float:
    R = 6371.0088
    p1, p2 = math.radians(a[0]), math.radians(b[0])
    dp, dl = p2 - p1, math.radians(b[1] - a[1])
    h = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * R * math.asin(math.sqrt(h))


# ------------------------------------------------------------------ demand

def _site(sid, name, seg, muni, lat, lon, weight, *, carrier=None, kind=None, service=None, assumed=False):
    s = SEG.get(seg) or OPTIONAL
    return {"id": sid, "name": name, "seg": seg, "kind": kind or seg, "municipality": muni, "lat": round(lat, 5), "lon": round(lon, 5),
            "eup_in": float(weight), "eup_out": 0.0, "window": list(s["windows"][0]), "service_min": float(service or s["service"]),
            "carrier": carrier or seg, "exempt": bool(s.get("exempt")), "assumed": assumed}


def build_sites() -> tuple[list[dict], list[dict]]:
    """Sites of the four modelled segments, scaled to the segment targets, and the optional building-material layer."""
    agglo = json.loads(AGGLO.read_text())
    pois, munis = agglo["pois"], agglo["meta"]["municipalities"]
    city = json.loads(ZURICH.read_text())["pois"]
    sites: list[dict] = []
    seen: list[tuple] = []

    def fresh(name, lat, lon, radius_km=0.35) -> bool:
        """The same mall or hospital is often mapped twice (building and entrance)."""
        if any(n == name and km((lat, lon), (a, b)) < radius_km for n, a, b in seen):
            return False
        seen.append((name, lat, lon))
        return True

    for p in pois:
        name, kind, m, la, lo = p.get("name"), p["kind"], p["municipality"], p["lat"], p["lon"]
        brand = p.get("brand") or name
        if kind == "supermarket":
            chain = retail.chain_of(p.get("brand"), name)
            sites.append(_site(p["id"], name or CHAIN_LABEL[chain], "food", m, la, lo, CHAIN_EUP[chain],
                               carrier="MIG" if chain == "MIGP" else chain, kind="supermarket"))
        elif kind == "electronics":
            sites.append(_site(p["id"], name or "Electronics store", "nonfood", m, la, lo, ELECTRONICS.get(brand, 1), kind="electronics"))
        elif kind == "department_store" and fresh(name, la, lo):
            sites.append(_site(p["id"], name or "Department store", "nonfood", m, la, lo, DEPARTMENT.get(name, 4), kind="department_store"))
        elif kind == "mall" and name not in MALL_SKIP and fresh(name, la, lo):
            sites.append(_site(p["id"], name, "nonfood", m, la, lo, MALLS.get(name, 6), kind="mall"))
        elif kind == "diy":
            sites.append(_site(p["id"], name or "DIY store", "nonfood", m, la, lo, DIY.get(name, 1), kind="diy"))
        elif kind == "furniture":
            sites.append(_site(p["id"], name or "Furniture store", "nonfood", m, la, lo, FURNITURE.get(brand, 1), kind="furniture"))
        elif kind == "hospital" and name in HOSPITALS and fresh(name, la, lo, 1.0):
            sites.append(_site(p["id"], name, "gastro", m, la, lo, HOSPITALS[name], kind="hospital"))
        elif kind == "campus" and name in CAMPUS and fresh(name, la, lo, 1.0):
            sites.append(_site(p["id"], name, "gastro", m, la, lo, CAMPUS[name], kind="campus"))
        elif kind == "wholesale" and name in CASH_CARRY:
            sites.append(_site(p["id"], name, "gastro", m, la, lo, CASH_CARRY[name], kind="cash_carry"))

    # gastronomy: venues grouped into ~400 m delivery zones, scaled from OSM venues to the city register
    venues = [p for p in city if p["kind"] in ("restaurant", "cafe", "bakery")]
    scale = GASTRO_REGISTER / len(venues)
    cells: dict[tuple, list] = {}
    for p in venues:
        cells.setdefault((round(p["lat"] / 0.0036), round(p["lon"] / 0.0053)), []).append(p)
    for (i, j), ps in sorted(cells.items()):
        la, lo = sum(p["lat"] for p in ps) / len(ps), sum(p["lon"] for p in ps) / len(ps)
        label = (sorted({p.get("district") or "" for p in ps})[0] or "kreis").replace("kreis_", "Kreis ")
        s = _site(f"gastro:{i}:{j}", f"Gastro zone {label} · {round(len(ps) * scale)} venues", "gastro", "Zürich", la, lo,
                  len(ps) * 0.2 * scale, kind="gastro_zone")
        s["venues"] = round(len(ps) * scale)
        sites.append(s)

    # B2B: locations are assumed. 20 large industrial plots in the city (OSM), one cluster per municipality
    # at the centre of its shops, weighted by how many large stores the municipality has.
    plots = sorted((x for x in json.loads(SITES_JSON.read_text())["sites"] if x["kind"] in ("industrial", "logistics", "warehouse")),
                   key=lambda x: -(x.get("bbox_m2") or 0))
    picked: list[dict] = []
    for x in plots:
        if all(km((x["lat"], x["lon"]), (c["lat"], c["lon"])) > 0.9 for c in picked):
            picked.append(x)
        if len(picked) == 20:
            break
    for n, x in enumerate(picked):
        sites.append(_site(f"b2b:city:{n}", f"B2B cluster Zürich {n + 1}", "b2b", "Zürich", x["lat"], x["lon"], 3, kind="b2b_cluster", assumed=True))
    by_muni: dict[str, list] = {}
    for p in pois:
        by_muni.setdefault(p["municipality"], []).append(p)
    for m in munis:
        ps = by_muni.get(m, [])
        if m == "Zürich" or not ps:
            continue
        la, lo = sum(p["lat"] for p in ps) / len(ps), sum(p["lon"] for p in ps) / len(ps)
        sites.append(_site(f"b2b:{m}", f"B2B cluster {m}", "b2b", m, la, lo, max(1.0, len(ps) / 8), kind="b2b_cluster", assumed=True))

    fixed_out = []
    for n, (name, seg, muni, la, lo, weight, out) in enumerate(NAMED):
        s = _site(f"named:{n}", name, seg, muni, la, lo, weight, kind="named", carrier="outbound" if not weight else None)
        if out:
            s["eup_out"], s["window"], s["pays_out"] = float(out), list(B2B_OUT_WINDOW), True
            fixed_out.append(s)
        else:
            sites.append(s)

    for sg in SEGMENTS:                                    # scale each segment to its target
        ss = [s for s in sites if s["seg"] == sg["id"]]
        k = TARGET[sg["id"]] / sum(s["eup_in"] for s in ss)
        for s in ss:
            s["eup_in"] *= k
            s["eup_out"] = s["eup_in"] * sg["returns"]
            if s["kind"] == "gastro_zone":
                s["service_min"] = 10 + 12 * s["eup_in"]          # several short drops inside the zone
    out_sites = []
    for s in sites:                                        # industry also ships: a paying afternoon collection
        if s["seg"] == "b2b":
            out_sites.append({**s, "id": s["id"] + ":out", "name": s["name"] + " (outbound)", "eup_in": 0.0,
                              "eup_out": s["eup_in"] * B2B_OUT_SHARE, "window": list(B2B_OUT_WINDOW), "carrier": "outbound", "pays_out": True})
    for p in city:                                         # pharmacies: real, small, early (not scaled)
        if p["kind"] == "pharmacy":
            s = _site(p["id"], p.get("name") or "Pharmacy", "b2b", "Zürich", p["lat"], p["lon"], 0.125, carrier="pharma", kind="pharmacy", service=5)
            s["window"] = [6.5, 8.0]
            sites.append(s)

    # optional layer: palletised building material to assumed sites (DIY and building merchants, one site per municipality)
    extra = [_site(f"build:{s['id']}", s["name"], "build", s["municipality"], s["lat"] + 0.004, s["lon"] + 0.005, 1.0, assumed=True)
             for s in sites if s["kind"] == "b2b_cluster"]
    k = TARGET["build"] / len(extra)
    for s in extra:
        s["eup_in"] = k
    return sites + out_sites + fixed_out, extra


def to_stops(sites: list[dict]) -> list[routing.Stop]:
    """One solver stop per site; freight that only leaves the city is collected in lots of OUT_CHUNK_EUP."""
    stops = []
    for s in sites:
        seg = SEG[s["seg"]]
        common = dict(name=s["name"], lat=s["lat"], lon=s["lon"], kg=seg["kg"], window=tuple(s["window"]), shipper=s["carrier"],
                      temp_class=seg["temp"], required=True, customer_type=s["seg"], night_exempt=s["exempt"])
        if s["eup_in"] > 0:
            stops.append(routing.Stop(id=s["id"], eup=s["eup_in"], pickup_eup=s["eup_out"], service_min=s["service_min"], **common))
        else:
            lots = math.ceil(s["eup_out"] / OUT_CHUNK_EUP)
            for k in range(lots):
                stops.append(routing.Stop(id=f"{s['id']}#{k}", eup=0.0, pickup_eup=s["eup_out"] / lots,
                                          service_min=s["service_min"], **common))
    return stops


def order_sizes(stops: list[routing.Stop], payload_kg: float) -> dict[str, float]:
    out = {}
    for s in stops:
        cap = SEG[s.customer_type]["order"]
        out[s.id] = max(0.125, min(cap, math.floor(2 * payload_kg / s.kg) / 2))
    return out


# ------------------------------------------------------------------ solver jobs (top level: spawned workers import them)

def _solve(args) -> routing.RoutingResult:
    depots, stops, fleet, runtime_s, seed, orders = args
    return routing.solve(depots if len(depots) > 1 else depots[0], stops, fleet, runtime_s=runtime_s, seed=seed, order_eup=orders)


def run_jobs(jobs: list, workers: int) -> list[routing.RoutingResult]:
    if workers > 1 and len(jobs) > 1:
        with ProcessPoolExecutor(max_workers=min(workers, len(jobs)), mp_context=get_context("spawn")) as ex:
            return list(ex.map(_solve, jobs))
    return [_solve(j) for j in jobs]


def cst_fleet(I) -> list[routing.FleetType]:
    out = []
    for vid, early, late in CST_FLEET:
        for band, n in (("early", early), ("late", late)):
            if n:
                f = routing.fleet_from_inputs(I, {vid: n}, shift=SHIFTS[band], max_shift_h=9.0)[0]
                f.label = f"{f.label} · {band}"
                out.append(f)
    return out


def road_fleet(I, vehicle: str, exempt: bool) -> list[routing.FleetType]:
    """Trucks leave Härkingen when goods are ready (02:00); heavy ones not before 05:00 unless the load is exempt."""
    P = I.params
    heavy = bool(I.vehicles[vehicle.partition(":")[0]]["heavy_vehicle"])
    start = P["demand.ready_h"] if (exempt or not heavy) else max(P["demand.ready_h"], I.ban_end_h)
    return routing.fleet_from_inputs(I, {vehicle: 400}, shift=(start, 23.0), max_shift_h=9.0, highway_kmh=P["road.speed_linehaul_kmh"])


# ------------------------------------------------------------------ route statistics

def route_stats(routes: list[dict], depots: dict[str, tuple], coords: dict[str, tuple], capacity: dict[str, float]) -> dict:
    """Kilometres by load state. A leg is 'empty' when nothing is on board; load factor is pallet-km over capacity-km."""
    tot = empty = pallet_km = cap_km = back_km = back_load_km = 0.0
    for r in routes:
        cap = capacity[r["vehicle_id"]]
        home = depots[r["depot_id"]]
        trips: dict[int, list] = {}
        for row in r["schedule"]:
            trips.setdefault(row["trip"], []).append(row)
        for rows in trips.values():
            load = sum(x["eup"] for x in rows)
            pts = [home] + [coords[x["stop"]] for x in rows] + [home]
            for n in range(len(pts) - 1):
                d = km(pts[n], pts[n + 1]) * 1.3
                tot += d
                pallet_km += load * d
                cap_km += cap * d
                if load < 1e-6:
                    empty += d
                if n == len(pts) - 2:                          # the leg back to the depot
                    back_km += d
                    back_load_km += load * d / cap
                if n < len(rows):
                    load += rows[n].get("pickup", 0.0) - rows[n]["eup"]
    return {"km": tot, "empty_km": empty, "empty_share": empty / tot if tot else 0.0,
            "load_factor": pallet_km / cap_km if cap_km else 0.0, "return_km": back_km,
            "return_fill": back_load_km / back_km if back_km else 0.0}


def concurrent(routes: list[dict]) -> int:
    ev = sorted([(r["start_h"], 1) for r in routes] + [(r["end_h"], -1) for r in routes])
    best = cur = 0
    for _, d in ev:
        cur += d
        best = max(best, cur)
    return best


def slim(routes: list[dict], seg_of: dict[str, str]) -> list[dict]:
    out = []
    for r in routes:
        segs: dict[str, float] = {}
        for x in r["schedule"]:
            sg = seg_of[x["stop"]]
            segs[sg] = segs.get(sg, 0.0) + x["eup"] + x.get("pickup", 0.0)
        out.append({"v": r["vehicle_id"], "depot": r["depot_id"], "path": [[round(a, 5), round(b, 5)] for a, b in r["path"]],
                    "t0": round(r["start_h"], 2), "t1": round(r["end_h"], 2), "eup": round(r["eup"], 1),
                    "back": round(sum(x.get("pickup", 0.0) for x in r["schedule"]), 1), "km": round(r["distance_km"], 1),
                    "trips": r["trips"], "seg": max(segs, key=segs.get) if segs else None,
                    "stops": [[x["stop"].split("#")[0], round(x["arrive_h"], 2)] for x in r["schedule"]]})
    return out


# ------------------------------------------------------------------ the build

def build(quick: bool = False, workers: int | None = None) -> dict:
    con = db.connect()
    I = model.load_inputs(con)
    P = I.params
    workers = workers or max(1, (os.cpu_count() or 2) - 1)
    t_group, t_cfg, t_final = (4, 8, 15) if quick else (40, 90, 300)

    sites, optional = build_sites()
    stops = to_stops(sites)
    seg_of = {s.id: s.customer_type for s in stops}
    coords = {s.id: (s.lat, s.lon) for s in stops}
    q_in = sum(s["eup_in"] for s in sites)
    q_back = sum(s["eup_out"] for s in sites if s["eup_in"] > 0)          # returns and empties
    q_out = sum(s["eup_out"] for s in sites if s["eup_in"] == 0)          # freight that only leaves the city
    paying = q_in + q_out

    level, wi = P["handling.cost_level"], P.get("labour.wage_index", 1.0)
    c_full, c_excl = model.handling_per_step(I, level, True, wi), model.handling_per_step(I, level, False, wi)
    unload = P["handling.cst_container_unload_chf"]
    days = P["demand.operating_days_year"]

    # ---- today: each carrier group with its own trucks from Härkingen
    h = con.execute("SELECT id, label, lat, lon FROM node WHERE id=?", (CONSOLIDATION,)).fetchone()
    consol = routing.Place(h["id"], h["label"], h["lat"], h["lon"])
    groups: dict[str, list[routing.Stop]] = {}
    for s in stops:
        groups.setdefault(s.shipper, []).append(s)
    jobs, meta = [], []
    for g, st in groups.items():
        seg = SEG[st[0].customer_type]
        vehicle = "van35_diesel" if g == "pharma" else seg["truck"]
        fleet = road_fleet(I, vehicle, all(s.night_exempt for s in st))
        jobs.append(([consol], st, fleet, t_group, 1, order_sizes(st, fleet[0].payload_kg)))
        meta.append((g, vehicle))
    print(f"today: {len(jobs)} carrier groups, {len(stops)} stops, {q_in:.0f} pallets in, {q_back + q_out:.0f} out")
    road_res = run_jobs(jobs, workers)
    cong = I.surcharges["congestion"] * P["road.apply_congestion_surcharge"]
    fuel = I.surcharges["fuel_diesel"] * P["road.apply_fuel_surcharge"]
    road_routes, road_groups = [], []
    road_parts = {"km": 0.0, "time": 0.0, "surcharge": 0.0, "handling": 0.0}
    seg_road: dict[str, list[float]] = {s["id"]: [0.0, 0.0] for s in SEGMENTS}     # cost, paying pallets
    out_road = [0.0, 0.0]
    for (g, vehicle), st, res in zip(meta, [j[1] for j in jobs], road_res):
        v = I.vehicles[vehicle.partition(":")[0]]
        f = jobs[[m[0] for m in meta].index(g)][2][0]
        km_cost, time_cost = res.distance_km * f.c_km, res.duration_h * f.c_h
        sur = res.cost_chf * (cong + (fuel if v["powertrain"] == "diesel" else 0.0))
        q_g = sum(s.eup for s in st) + (sum(s.pickup_eup for s in st) if g == "outbound" else 0.0)
        handling = c_full * q_g
        cost = res.cost_chf + sur + handling
        for k, x in (("km", km_cost), ("time", time_cost), ("surcharge", sur), ("handling", handling)):
            road_parts[k] += x
        acc = out_road if g == "outbound" else seg_road[st[0].customer_type]
        acc[0] += cost
        acc[1] += q_g
        road_groups.append({"group": g, "label": CHAIN_LABEL.get(g, SEG.get(g, {}).get("label", g.title())), "vehicle": v["label"],
                            "eup": q_g, "stops": len(st), "routes": len(res.routes), "km": res.distance_km, "cost_chf": cost,
                            "cost_per_eup": cost / q_g, "feasible": res.feasible, "unserved": len(res.unserved),
                            "co2_kg": sum(r["co2_kg"] for r in res.routes)})
        road_routes += res.routes
    road_cost = sum(road_parts.values())
    road_caps = {r["vehicle_id"]: I.vehicles[r["vehicle_id"].partition(":")[0]]["capacity_eup"] for r in road_routes}
    road_stats = route_stats(road_routes, {consol.id: (consol.lat, consol.lon)}, coords, road_caps)
    price_out = out_road[0] / out_road[1] if out_road[1] else 0.0

    # ---- CST: which hubs
    rows = con.execute(f"SELECT id, label, lat, lon FROM node WHERE id IN ({','.join('?' * len(HUB_CANDIDATES))})", HUB_CANDIDATES).fetchall()
    hubs = {r["id"]: {"id": r["id"], "name": r["label"].replace("Hub ", ""), "lat": r["lat"], "lon": r["lon"],
                      "location": "in the city" if km((r["lat"], r["lon"]), HB) <= 4.0 else "city edge"} for r in rows}
    fleet = cst_fleet(I)
    orders = order_sizes(stops, 6800.0)
    truck = I.vehicles["truck18_bev"]
    rate = truck["var_chf_per_km"] + truck["fix_chf_per_h"] / 22.0

    def proxy(cfg) -> float:
        return sum((s.eup + s.pickup_eup) / 12.0 * 2 * 1.3 * rate * min(km((hubs[i]["lat"], hubs[i]["lon"]), (s.lat, s.lon)) for i in cfg)
                   for s in stops)

    origin = (consol.lat, consol.lon)
    annual_per_km = TUNNEL["capex_per_km"] * (model_annuity(TUNNEL["interest"], TUNNEL["life_years"]) + TUNNEL["opex_share"])

    def tunnel_of(cfg) -> float:
        return tunnel_km(origin, [(hubs[i]["lat"], hubs[i]["lon"]) for i in cfg])[0]

    def tunnel_per_eup(cfg) -> float:               # the whole tunnel carried by this area's own pallets
        return tunnel_of(cfg) * annual_per_km / (paying * days)

    # one central hub, a hub on the line at the city edge, central plus east / north, and the three-hub plan
    ZS, ZN, OE, NO, OS, UR = HUB_CANDIDATES
    cfgs = [[ZS], [ZN], [UR], [OE], [ZS, OS], [ZN, OS], [ZS, OE], [ZS, NO], [UR, ZS], [ZS, NO, OS], [UR, ZS, OS]]
    print("hub sets:", cfgs)
    cfg_res = run_jobs([([routing.Place(i, hubs[i]["name"], hubs[i]["lat"], hubs[i]["lon"]) for i in c], stops, fleet, t_cfg, 1, orders)
                        for c in cfgs], workers)

    area = P["hub.m2_per_daily_eup"] * (q_in + q_out)
    a_hub = model_annuity(P["hub.build.interest_rate"], 10)

    def chain_costs(cfg, res) -> dict:
        capex = sum(max(P["design.cst_hub_capex_chf"], 400.0 * area / len(cfg)) for _ in cfg)
        rent_m2 = sum(P["hub.rent_chf_m2_year"] if hubs[i]["location"] == "in the city" else 130.0 for i in cfg) / len(cfg)
        handling_in = q_in * (c_full + unload + c_excl)
        handling_out = q_out * (c_full + unload + c_excl)
        handling_back = q_back * c_excl
        km_cost = sum(r["distance_km"] * next(f.c_km for f in fleet if f.vehicle_id == r["vehicle_id"]) for r in res.routes)
        return {"routing_km": km_cost, "routing_time": res.cost_chf - km_cost, "handling": handling_in + handling_out + handling_back,
                "rent": area * rent_m2 / days, "capital": capex * a_hub / days, "capex_chf": capex, "area_m2": area}

    options = []
    for c, res in zip(cfgs, cfg_res):
        cc = chain_costs(c, res)
        excl = sum(v for k, v in cc.items() if k not in ("capex_chf", "area_m2"))
        options.append({"hubs": c, "label": " + ".join(hubs[i]["name"].replace("Zürich ", "") for i in c),
                        "kind": hubs[c[0]]["location"] if len(c) == 1 else f"{len(c)} hubs",
                        "tunnel_km": tunnel_of(c), "tunnel_per_eup": tunnel_per_eup(c),
                        "upside_per_eup": road_cost / paying - excl / paying - tunnel_per_eup(c),
                        "lastmile_per_eup": res.cost_chf / paying, "chain_excl_per_eup": excl / paying, "km": res.distance_km,
                        "routes": len(res.routes), "feasible": res.feasible, "unserved": len(res.unserved)})
    best_i = min(range(len(cfgs)), key=lambda n: (options[n]["unserved"], -options[n]["upside_per_eup"]))
    best_cfg = cfgs[best_i]
    print("best hub set:", best_cfg, "- final solve")
    res = _solve(([routing.Place(i, hubs[i]["name"], hubs[i]["lat"], hubs[i]["lon"]) for i in best_cfg], stops, fleet, t_final, 2, orders))
    if (len(res.unserved), res.cost_chf) > (len(cfg_res[best_i].unserved), cfg_res[best_i].cost_chf):
        res = cfg_res[best_i]
    cc = chain_costs(best_cfg, res)
    chain_parts = {k: cc[k] for k in ("routing_km", "routing_time", "handling", "rent", "capital")}
    chain_excl = sum(chain_parts.values())
    options[best_i].update(lastmile_per_eup=res.cost_chf / paying, chain_excl_per_eup=chain_excl / paying, km=res.distance_km,
                           routes=len(res.routes), unserved=len(res.unserved), chosen=True,
                           upside_per_eup=road_cost / paying - chain_excl / paying - tunnel_per_eup(best_cfg))
    t_km, t_order = tunnel_km(origin, [(hubs[i]["lat"], hubs[i]["lon"]) for i in best_cfg])
    cst_caps = {f.vehicle_id: f.capacity_eup for f in fleet}
    cst_stats = route_stats(res.routes, {i: (hubs[i]["lat"], hubs[i]["lon"]) for i in best_cfg}, coords, cst_caps)

    # ---- per segment: today's price, the chain's cost, what is left for the main haul
    alloc: dict[str, float] = {s["id"]: 0.0 for s in SEGMENTS}
    arrive: dict[str, float] = {}
    for r in res.routes:
        units = sum(x["eup"] + x.get("pickup", 0.0) for x in r["schedule"]) or 1.0
        for x in r["schedule"]:
            alloc[seg_of[x["stop"]]] += r["cost_chf"] * (x["eup"] + x.get("pickup", 0.0)) / units
            arrive[x["stop"].split("#")[0]] = x["arrive_h"]
    fixed_per_eup = (chain_parts["rent"] + chain_parts["capital"]) / paying
    seg_rows = []
    for sg in SEGMENTS:
        ss = [s for s in sites if s["seg"] == sg["id"]]
        s_in = sum(s["eup_in"] for s in ss)
        s_back = sum(s["eup_out"] for s in ss if s["eup_in"] > 0)
        s_out = sum(s["eup_out"] for s in ss if s["eup_in"] == 0)
        pay = s_in + s_out
        road_c = seg_road[sg["id"]][0] + (price_out * s_out)
        chain_c = alloc[sg["id"]] + pay * (c_full + unload + c_excl) + s_back * c_excl + pay * fixed_per_eup
        hours = [0.0] * 24
        for s in ss:
            for hh in range(24):
                if s["window"][0] < hh + 1 and s["window"][1] > hh:
                    hours[hh] += s["eup_in"] + s["eup_out"]
        seg_rows.append({"id": sg["id"], "label": sg["label"], "sites": len(ss), "eup_in": s_in, "eup_back": s_back, "eup_out": s_out,
                         "windows": sorted({tuple(s["window"]) for s in ss}), "service_min": sg["service"], "kg_per_eup": sg["kg"],
                         "chilled": sg["temp"] != "ambient", "night_exempt": sg["exempt"], "truck_today": I.vehicles[sg["truck"].partition(":")[0]]["label"],
                         "basis": sg["basis"], "road_per_eup": road_c / pay, "chain_excl_per_eup": chain_c / pay,
                         "x_max": (road_c - chain_c) / pay, "open_by_hour": hours,
                         "top": [{"name": s["name"], "eup": s["eup_in"] + s["eup_out"]} for s in sorted(ss, key=lambda s: -(s["eup_in"] + s["eup_out"]))[:3]]})

    # ---- tunnel load by hour: pallets ride in 3 h before delivery, and back 1 h after the tour ends
    tunnel_in, tunnel_out = [0.0] * 24, [0.0] * 24
    for r in res.routes:
        for x in r["schedule"]:
            tunnel_in[int(x["arrive_h"] - 3) % 24] += x["eup"]
        tunnel_out[int(r["end_h"] + 1) % 24] += sum(x.get("pickup", 0.0) for x in r["schedule"])

    by_vehicle: dict[str, list] = {}
    for r in res.routes:
        by_vehicle.setdefault(r["vehicle_id"], []).append(r)
    fleet_rows = [{"vehicle": vid, "label": I.vehicles[vid.partition(":")[0]]["label"] + (" (refrigerated)" if ":reefer" in vid else ""),
                   "shifts": len(rs), "vehicles": concurrent(rs), "eup": sum(r["eup"] for r in rs),
                   "back": sum(x.get("pickup", 0.0) for r in rs for x in r["schedule"]), "km": sum(r["distance_km"] for r in rs),
                   "hours": sum(r["duration_h"] for r in rs)} for vid, rs in sorted(by_vehicle.items(), key=lambda kv: -len(kv[1]))]

    X = P["mainhaul.price_chf_eup"]
    discount = P["design.price_discount"]
    revenue = road_cost * (1 - discount)
    x_max = (road_cost - chain_excl) / paying
    road_co2 = sum(r["co2_kg"] for r in road_routes)
    cst_co2 = sum(r["co2_kg"] for r in res.routes) + paying * t_km * P["funicular.kwh_per_eup_km"] * P["emissions.electricity_kg_kwh"]
    f_min = 60 * t_km / (P["funicular.speed_m_s"] * 3.6) + P["funicular.lift_transfer_min"]

    for s in sites:
        s["arrive_h"] = arrive.get(s["id"])
    out = {
        "meta": {"scope": "City of Zurich and 26 contiguous municipalities", "municipalities": json.loads(AGGLO.read_text())["meta"]["municipalities"],
                 "quick": quick, "solver": "PyVRP, straight-line distance × 1.3",
                 "notes": ["Locations are real (OpenStreetMap, Kanton Zürich). Pallets per site are assumptions; each segment states its rule.",
                           f"Both chains start at the {ORIGIN_NAME.get(CONSOLIDATION, CONSOLIDATION)} hub and serve the same stops in the same windows.",
                           "Heavy vehicles may not drive 22:00 to 05:00; fresh food loads are treated as exempt."]},
        "capacity": {"per_hour_dir": P["funicular.eup_per_h_dir"], "per_day_dir": P["funicular.eup_per_h_dir"] * 24,
                     "system_day": P["funicular.eup_per_day_system"], "transit_min": f_min, "distance_km": t_km,
                     "speed_kmh": P["funicular.speed_m_s"] * 3.6},
        "demand": {"eup_in": q_in, "eup_back": q_back, "eup_out": q_out, "paying": paying, "sites": len(sites), "stops": len(stops)},
        "segments": seg_rows,
        "optional": {**{k: OPTIONAL[k] for k in ("id", "label", "basis", "service")}, "windows": OPTIONAL["windows"],
                     "eup_in": sum(s["eup_in"] for s in optional), "sites": optional},
        "canton": {k: {"low": lo, "high": hi, "share": sh, "target": TARGET[k]} for k, (lo, hi, sh) in CANTON.items()},
        "sites": sites,
        "consolidation": {"id": consol.id, "name": ORIGIN_NAME.get(consol.id, consol.name.replace("Hub ", "")), "lat": consol.lat, "lon": consol.lon},
        "road": {"cost_day": road_cost, "per_eup": road_cost / paying, "parts": road_parts, "km": road_stats["km"], "trucks": len(road_routes),
                 "vehicles": concurrent(road_routes), "hours": sum(r["duration_h"] for r in road_routes), "co2_kg": road_co2,
                 "stats": road_stats, "groups": sorted(road_groups, key=lambda g: -g["eup"]), "price_out_per_eup": price_out,
                 "unserved": sum(g["unserved"] for g in road_groups), "routes": slim(road_routes, seg_of)},
        "hubs": {"candidates": list(hubs.values()), "options": sorted(options, key=lambda o: -o["upside_per_eup"]),
                 "chosen": [best_cfg[i] for i in t_order]},
        "cst": {"per_eup_excl": chain_excl / paying, "parts": chain_parts, "km": cst_stats["km"], "stats": cst_stats, "co2_kg": cst_co2,
                "routes_n": len(res.routes), "vehicles": sum(f["vehicles"] for f in fleet_rows), "hours": res.duration_h,
                "unserved": len(res.unserved), "fleet": fleet_rows, "capex_chf": cc["capex_chf"], "area_m2": cc["area_m2"],
                "tunnel_in_by_hour": tunnel_in, "tunnel_out_by_hour": tunnel_out, "routes": slim(res.routes, seg_of)},
        "economics": {"x_default": X, "x_max": x_max, "tunnel_km": t_km, "tunnel_per_eup": tunnel_per_eup(best_cfg),
                      "upside_per_eup": x_max - tunnel_per_eup(best_cfg), "upside_day": (x_max - tunnel_per_eup(best_cfg)) * paying, "discount": discount, "revenue_day": revenue, "days": days,
                      "handling_per_eup": c_full + unload + c_excl, "handling_steps": [c_full, unload, c_excl],
                      "driver_share": P.get("labour.driver_share_of_fix", 0.6)},
        "tunnel": TUNNEL,
    }
    return out


def model_annuity(i: float, n: float) -> float:
    return i / (1 - (1 + i) ** -n) if i > 0 else 1 / n


def _round(o):
    if isinstance(o, float):
        return round(o, 3)
    if isinstance(o, dict):
        return {k: _round(v) for k, v in o.items()}
    if isinstance(o, (list, tuple)):
        return [_round(v) for v in o]
    return o


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--quick", action="store_true")
    ap.add_argument("--origin", default=CONSOLIDATION, help="node id where both chains start, e.g. hub_schafisheim or hub_haerkingen")
    args = ap.parse_args()
    globals()["CONSOLIDATION"] = args.origin
    out = build(quick=args.quick)
    for s in out["sites"]:                                  # coordinates keep five decimals
        s["lat"], s["lon"] = round(s["lat"], 5), round(s["lon"], 5)
    slim_out = _round({k: v for k, v in out.items() if k != "sites"})
    slim_out["sites"] = [{**_round({k: v for k, v in s.items() if k not in ("lat", "lon")}), "lat": s["lat"], "lon": s["lon"]} for s in out["sites"]]
    for key in ("road", "cst"):                              # route paths keep five decimals too
        slim_out[key]["routes"] = out[key]["routes"]
    OUT.write_text(json.dumps(slim_out, separators=(",", ":"), ensure_ascii=False))
    d, r, c, e = out["demand"], out["road"], out["cst"], out["economics"]
    print(f"{OUT.relative_to(ROOT)}: {OUT.stat().st_size / 1024:.0f} kB")
    print(f"demand  {d['eup_in']:.0f} in, {d['eup_back']:.0f} back, {d['eup_out']:.0f} out, {d['sites']} sites")
    print(f"today   CHF {r['per_eup']:.2f}/pallet, {r['trucks']} truck shifts, {r['km']:.0f} km, empty {r['stats']['empty_share']:.0%}, "
          f"return fill {r['stats']['return_fill']:.0%}, unserved {r['unserved']}")
    print(f"cst     CHF {c['per_eup_excl']:.2f}/pallet before main haul, {c['routes_n']} shifts, {c['km']:.0f} km, empty {c['stats']['empty_share']:.0%}, "
          f"return fill {c['stats']['return_fill']:.0%}, unserved {c['unserved']}, hubs {out['hubs']['chosen']}")
    print(f"X_max   CHF {e['x_max']:.2f}/pallet")
    for s in out["segments"]:
        print(f"  {s['id']:<10} {s['sites']:>4} sites {s['eup_in']:>6.0f} in {s['eup_back'] + s['eup_out']:>5.0f} out  road {s['road_per_eup']:>6.2f}  chain {s['chain_excl_per_eup']:>6.2f}  x_max {s['x_max']:>6.2f}")


if __name__ == "__main__":
    main()
