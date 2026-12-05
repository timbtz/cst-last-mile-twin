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
import hashlib
import itertools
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
# Further places where the line could surface (assumed sites next to rail or motorway land; coordinates approximate).
EXTRA_HUBS = [("hub_x_schlieren", "Schlieren", 47.3990, 8.4480), ("hub_x_regensdorf", "Regensdorf", 47.4320, 8.4700),
              ("hub_x_hb", "Zürich HB", 47.3765, 8.5330), ("hub_x_giesshuebel", "Giesshübel", 47.3640, 8.5200),
              ("hub_x_brunau", "Brunau", 47.3480, 8.5270), ("hub_x_tiefenbrunnen", "Tiefenbrunnen", 47.3500, 8.5620),
              ("hub_x_wallisellen", "Wallisellen", 47.4130, 8.5930), ("hub_x_flughafen", "Flughafen", 47.4500, 8.5720),
              ("hub_x_bruettisellen", "Brüttisellen", 47.4250, 8.6300)]
MIN_TUNNEL_KM = 1.0              # shorter than this is not a line
TRANSIT_SHARE = 0.25             # through freight between two approaches, as a share of the area's own pallets (assumed)
MAX_HUBS = 4                     # hubs on one line; every line of 1 to MAX_HUBS candidates is screened

# Where freight reaches the agglomeration. West is the tunnel's own approach; the other three hand over at the edge:
# today their trucks drive on to every customer, with CST they unload at the nearest hub on the line.
# share: part of the pallets of a segment that arrives on this approach (food retail follows each chain's own
# distribution centre instead, FOOD_STREAM). No origin table by direction is published for Zurich, so the shares are
# an estimate: heavy goods vehicles counted on the approaches in 2024 (ASTRA: A1 Spreitenbach 6,696 a day, A1 Winterthur-
# Kemptthal 5,170, A4 Islisberg plus A3 Richterswil 4,473, A11 Opfikon 2,406, i.e. west 36%, north-east 28%, south 24%,
# north 13%), shifted west for palletised goods because the retail and parcel distribution centres sit in the Mittelland.
STREAMS = [
    dict(id="west", label="West", via="A1 Limmattal", color="#35d399",
         sources="Mittelland distribution centres, Basel and the Rhine ports, Bern, Romandie"),
    dict(id="north", label="North", via="A51 Bülach, A4 Schaffhausen", color="#5ad1ff", name="Embrach", lat=47.5135, lon=8.5890,
         sources="Southern Germany via Schaffhausen, Embraport, air cargo"),
    dict(id="northeast", label="Northeast", via="A1 Winterthur", color="#b394ff", name="Winterthur Töss", lat=47.4870, lon=8.7050,
         sources="Eastern Switzerland, Lake Constance, Austria"),
    dict(id="south", label="South", via="A4 Knonaueramt, A3 lake shore", color="#ffd166", name="Knonau", lat=47.2240, lon=8.4620,
         sources="Central Switzerland, Gotthard and Italy, Graubünden"),
]
STREAM_SHARE = {  # segment or carrier group: share by approach (west, north, northeast, south)
    "gastro": (0.45, 0.15, 0.20, 0.20), "nonfood": (0.55, 0.15, 0.20, 0.10), "b2b": (0.40, 0.13, 0.25, 0.22),
    "outbound": (0.40, 0.13, 0.25, 0.22), "pharma": (1.0, 0.0, 0.0, 0.0),
}
FOOD_STREAM = {"COOP": "west", "MIG": "west", "MIGP": "west", "DEN": "west", "IND": "west", "ALDI": "north", "LIDL": "northeast"}
FEEDER_VEHICLE = "semi40_diesel"  # trucks that bring the non-tunnel streams to their hub on the line
FEEDER_KMH = 45.0                # motorway approach plus the last urban kilometres
FEEDER_TURN_H = 1.0              # loading and unloading per round trip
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
          "opex_share": 0.015, "interest": 0.04, "life_years": 40,
          "note": "CHF 33 m per km: the pre-2025 concept (CHF 3.0 to 3.6 bn for about 70 km) less the one third the 2025 cable "
                  "concept is said to save. Operating cost 1.5% of the investment a year and 40-year financing at 4% are "
                  "assumptions. Tunnel length is the straight line plus 15%."}


def tunnel_km(origin: tuple, pts: list[tuple]) -> tuple[float, list[int]]:
    """One line, no branches: from the origin through every hub in the order that makes the tunnel shortest."""
    best = (float("inf"), [])
    for order in itertools.permutations(range(len(pts))):
        total, at = 0.0, origin
        for i in order:
            total += km(at, pts[i])
            at = pts[i]
            if total >= best[0]:
                break
        else:
            best = (total, list(order))
    return best[0] * TUNNEL_DETOUR, best[1]


def assign_streams(sites: list[dict]) -> None:
    """Give every site the approach its freight arrives on. Food retail follows its chain's distribution centre; the other
    groups are split by STREAM_SHARE: sites in a fixed order, each to the approach that is furthest behind its share."""
    ids = [s["id"] for s in STREAMS]
    groups: dict[str, list[dict]] = {}
    for s in sites:
        if s["carrier"] in FOOD_STREAM:
            s["stream"] = FOOD_STREAM[s["carrier"]]
        else:
            groups.setdefault(s["carrier"], []).append(s)
    for g, ss in groups.items():
        share = STREAM_SHARE[g]
        total = sum(s["eup_in"] + s["eup_out"] for s in ss)
        got = [0.0] * len(ids)
        for s in sorted(ss, key=lambda s: hashlib.md5(s["id"].encode()).hexdigest()):
            k = max(range(len(ids)), key=lambda i: share[i] * total - got[i])
            got[k] += s["eup_in"] + s["eup_out"]
            s["stream"] = ids[k]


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
    agglo = json.loads(AGGLO.read_text(encoding="utf-8"))
    pois, munis = agglo["pois"], agglo["meta"]["municipalities"]
    city = json.loads(ZURICH.read_text(encoding="utf-8"))["pois"]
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
    plots = sorted((x for x in json.loads(SITES_JSON.read_text(encoding="utf-8"))["sites"] if x["kind"] in ("industrial", "logistics", "warehouse")),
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
    assign_streams(sites)
    stops = to_stops(sites)
    stream_of = {s["id"]: s["stream"] for s in sites}
    st_stream = {s.id: stream_of[s.id.split("#")[0]] for s in stops}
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

    # ---- today: each carrier group with its own trucks from the approach its freight arrives on
    h = con.execute("SELECT id, label, lat, lon FROM node WHERE id=?", (CONSOLIDATION,)).fetchone()
    consol = routing.Place(h["id"], h["label"], h["lat"], h["lon"])
    origins = {"west": consol, **{t["id"]: routing.Place(f"origin_{t['id']}", t["name"], t["lat"], t["lon"]) for t in STREAMS[1:]}}
    groups: dict[tuple, list[routing.Stop]] = {}
    for s in stops:
        groups.setdefault((s.shipper, st_stream[s.id]), []).append(s)
    jobs, meta = [], []
    for (g, k), st in groups.items():
        seg = SEG[st[0].customer_type]
        vehicle = "van35_diesel" if g == "pharma" else seg["truck"]
        fleet = road_fleet(I, vehicle, all(s.night_exempt for s in st))
        jobs.append(([origins[k]], st, fleet, t_group, 1, order_sizes(st, fleet[0].payload_kg)))
        meta.append((g, k, vehicle))
    print(f"today: {len(jobs)} carrier groups by approach, {len(stops)} stops, {q_in:.0f} pallets in, {q_back + q_out:.0f} out")
    road_res = run_jobs(jobs, workers)
    cong = I.surcharges["congestion"] * P["road.apply_congestion_surcharge"]
    fuel = I.surcharges["fuel_diesel"] * P["road.apply_fuel_surcharge"]
    road_routes, by_group = [], {}
    road_parts = {"km": 0.0, "time": 0.0, "surcharge": 0.0, "handling": 0.0}
    seg_road: dict[str, list[float]] = {s["id"]: [0.0, 0.0] for s in SEGMENTS}     # cost, paying pallets
    stream_road: dict[str, list[float]] = {t["id"]: [0.0, 0.0, 0.0] for t in STREAMS}  # cost, paying pallets, km
    out_road = [0.0, 0.0]
    for (g, k, vehicle), job, res in zip(meta, jobs, road_res):
        st, f = job[1], job[2][0]
        v = I.vehicles[vehicle.partition(":")[0]]
        km_cost, time_cost = res.distance_km * f.c_km, res.duration_h * f.c_h
        sur = res.cost_chf * (cong + (fuel if v["powertrain"] == "diesel" else 0.0))
        q_g = sum(s.eup for s in st) + (sum(s.pickup_eup for s in st) if g == "outbound" else 0.0)
        handling = c_full * q_g
        cost = res.cost_chf + sur + handling
        for key, x in (("km", km_cost), ("time", time_cost), ("surcharge", sur), ("handling", handling)):
            road_parts[key] += x
        acc = out_road if g == "outbound" else seg_road[st[0].customer_type]
        acc[0] += cost
        acc[1] += q_g
        stream_road[k][0] += cost
        stream_road[k][1] += q_g
        stream_road[k][2] += res.distance_km
        row = by_group.setdefault(g, {"group": g, "label": CHAIN_LABEL.get(g, SEG.get(g, {}).get("label", g.title())), "vehicle": v["label"],
                                      "eup": 0.0, "stops": 0, "routes": 0, "km": 0.0, "cost_chf": 0.0, "feasible": True, "unserved": 0, "co2_kg": 0.0})
        for key, x in (("eup", q_g), ("stops", len(st)), ("routes", len(res.routes)), ("km", res.distance_km), ("cost_chf", cost),
                       ("unserved", len(res.unserved)), ("co2_kg", sum(r["co2_kg"] for r in res.routes))):
            row[key] += x
        row["feasible"] = row["feasible"] and res.feasible
        road_routes += res.routes
    road_groups = [{**g, "cost_per_eup": g["cost_chf"] / g["eup"]} for g in by_group.values()]
    road_cost = sum(road_parts.values())
    road_caps = {r["vehicle_id"]: I.vehicles[r["vehicle_id"].partition(":")[0]]["capacity_eup"] for r in road_routes}
    road_stats = route_stats(road_routes, {o.id: (o.lat, o.lon) for o in origins.values()}, coords, road_caps)
    price_out = out_road[0] / out_road[1] if out_road[1] else 0.0

    # ---- CST: which line. 15 candidate hubs, every line of 1 to MAX_HUBS of them is screened, the best are routed.
    rows = con.execute(f"SELECT id, label, lat, lon FROM node WHERE id IN ({','.join('?' * len(HUB_CANDIDATES))})", HUB_CANDIDATES).fetchall()
    cand = [(r["id"], r["label"].replace("Hub ", "").replace("Zürich ", ""), r["lat"], r["lon"]) for r in rows] + EXTRA_HUBS
    hubs = {i: {"id": i, "name": n, "lat": la, "lon": lo, "location": "in the city" if km((la, lo), HB) <= 4.0 else "city edge",
                "assumed": i.startswith("hub_x_")} for i, n, la, lo in sorted(cand, key=lambda c: c[3])}
    fleet = cst_fleet(I)
    orders = order_sizes(stops, 6800.0)
    origin = (consol.lat, consol.lon)
    annual_per_km = TUNNEL["capex_per_km"] * (model_annuity(TUNNEL["interest"], TUNNEL["life_years"]) + TUNNEL["opex_share"])
    pt = {i: (h["lat"], h["lon"]) for i, h in hubs.items()}

    # Where the line starts. It can be anchored at the edge of any approach (that stream then rides the tunnel from its
    # origin), at two of them (one at each end), or at none: a city-only line that every approach reaches by truck.
    ends = {t["id"]: (origins[t["id"]].lat, origins[t["id"]].lon) for t in STREAMS}
    end_name = {t["id"]: ORIGIN_NAME.get(origins[t["id"]].id, origins[t["id"]].name.replace("Hub ", "")) for t in STREAMS}
    ANCHORS = [()] + [(a,) for a in ends] + list(itertools.combinations(ends, 2))
    P_ALL = {**pt, **{f"@{k}": v for k, v in ends.items()}}
    DD = {(a, b): km(P_ALL[a], P_ALL[b]) for a in P_ALL for b in P_ALL}

    def line_of(cfg, anchor) -> tuple[float, list[str]]:
        head = [f"@{anchor[0]}"] if anchor else []
        tail = [f"@{anchor[1]}"] if len(anchor) == 2 else []
        best = (float("inf"), list(cfg))
        for order in itertools.permutations(cfg):
            seq = head + list(order) + tail
            total = sum(DD[seq[n], seq[n + 1]] for n in range(len(seq) - 1))
            if total < best[0]:
                best = (total, list(order))
        return best[0] * TUNNEL_DETOUR, best[1]

    def tunnel_per_eup(t_km: float, capex_per_km: float = TUNNEL["capex_per_km"]) -> float:   # the whole tunnel on this area's own pallets
        return t_km * annual_per_km * (capex_per_km / TUNNEL["capex_per_km"]) / (paying * days)

    # approaches without a tunnel hand over at the hub nearest to them; a semi-trailer shuttles there and takes freight back
    feeder = routing.fleet_from_inputs(I, {FEEDER_VEHICLE: 1}, shift=(0.0, 24.0), max_shift_h=9.0)[0]
    feeder_sur = 1 + cong + fuel
    s_in = {t["id"]: sum(s["eup_in"] for s in sites if s["stream"] == t["id"]) for t in STREAMS}
    s_out = {t["id"]: sum(s["eup_out"] for s in sites if s["stream"] == t["id"]) for t in STREAMS}

    def feeders(cfg, anchor) -> dict:
        cost = dist = 0.0
        entry, trips = {}, {}
        for k in ends:
            if k in anchor:
                continue
            e = min(cfg, key=lambda i: DD[f"@{k}", i])
            d = DD[f"@{k}", e] * 1.3
            n = math.ceil(max(s_in[k], s_out[k]) / feeder.capacity_eup)
            cost += n * (2 * d * feeder.c_km + (2 * d / FEEDER_KMH + FEEDER_TURN_H) * feeder.c_h) * feeder_sur
            dist += n * 2 * d
            entry[k], trips[k] = e, n
        return {"cost": cost, "km": dist, "entry": entry, "trips": trips}

    # through freight: pallets that cross the area between two approaches can ride a line that is anchored at both.
    # No count by direction exists; TRANSIT_SHARE of the area's own volume is an assumption and is reported separately.
    pair_w = {(a, b): (s_in[a] + s_out[a]) * (s_in[b] + s_out[b]) for a, b in itertools.combinations(ends, 2)}
    transit_q = {ab: TRANSIT_SHARE * paying * w / sum(pair_w.values()) for ab, w in pair_w.items()}

    def transit_margin(anchor) -> float:
        if len(anchor) < 2:
            return 0.0
        d = DD[f"@{anchor[0]}", f"@{anchor[1]}"] * 1.3
        truck = (d * feeder.c_km + d / P["road.speed_linehaul_kmh"] * feeder.c_h) * feeder_sur / feeder.capacity_eup
        return transit_q[anchor] * max(0.0, truck - 2 * unload)

    stop_q = [(s.id, s.lat, s.lon, s.eup + s.pickup_eup) for s in stops]
    d_hub = {i: [km(pt[i], (la, lo)) for _, la, lo, _ in stop_q] for i in hubs}

    def reach(cfg) -> tuple[float, dict]:
        """Pallet-kilometres from the nearest hub, and pallets per approach and nearest hub (screening only)."""
        pk, near = 0.0, {}
        for n, (sid, _, _, q) in enumerate(stop_q):
            i = min(cfg, key=lambda i: d_hub[i][n])
            pk += q * d_hub[i][n]
            near[st_stream[sid], i] = near.get((st_stream[sid], i), 0.0) + q
        return pk, near

    area = P["hub.m2_per_daily_eup"] * (q_in + q_out)
    a_hub = model_annuity(P["hub.build.interest_rate"], 10)

    def fixed_costs(cfg) -> dict:
        capex = sum(max(P["design.cst_hub_capex_chf"], 400.0 * area / len(cfg)) for _ in cfg)
        rent_m2 = sum(P["hub.rent_chf_m2_year"] if hubs[i]["location"] == "in the city" else 130.0 for i in cfg) / len(cfg)
        return {"handling": (q_in + q_out) * (c_full + unload + c_excl) + q_back * c_excl, "rent": area * rent_m2 / days,
                "capital": capex * a_hub / days, "capex_chf": capex, "area_m2": area}

    def chain_costs(cfg, res, anchor) -> dict:
        fe = feeders(cfg, anchor)
        moved = sum(x["eup"] + x.get("pickup", 0.0) for r in res.routes for x in r["schedule"]
                    if st_stream[x["stop"]] not in anchor and fe["entry"][st_stream[x["stop"]]] != r["depot_id"])
        fx = fixed_costs(cfg)
        km_cost = sum(r["distance_km"] * next(f.c_km for f in fleet if f.vehicle_id == r["vehicle_id"]) for r in res.routes)
        return {**fx, "routing_km": km_cost, "routing_time": res.cost_chf - km_cost, "handling": fx["handling"] + moved * unload,
                "feeder": fe["cost"], "feeder_km": fe["km"], "moved": moved}

    NOT_COST = ("capex_chf", "area_m2", "feeder_km", "moved")
    places = lambda c: [routing.Place(i, hubs[i]["name"], *pt[i]) for i in c]      # noqa: E731

    # pass 1: route a spread of hub sets to learn what a pallet-kilometre from the hub costs on the last mile
    ids = list(hubs)
    all_cfgs = [list(c) for n in range(1, MAX_HUBS + 1) for c in itertools.combinations(ids, n)]
    reach_of = {tuple(c): reach(c) for c in all_cfgs}
    ranked = sorted(all_cfgs, key=lambda c: reach_of[tuple(c)][0])
    anchors = [ranked[int(q * (len(ranked) - 1))] for q in (0.0, 0.02, 0.08, 0.2, 0.35, 0.5, 0.65, 0.8, 0.92, 1.0)]
    print(f"line search: {len(all_cfgs)} hub sets from {len(ids)} candidates x {len(ANCHORS)} ways to anchor the line; calibrating on {len(anchors)}")
    solved: dict[tuple, routing.RoutingResult] = dict(zip(map(tuple, anchors), run_jobs(
        [(places(c), stops, fleet, t_cfg, 1, orders) for c in anchors], workers)))
    xs = [reach_of[c][0] for c in solved]
    ys = [r.cost_chf for r in solved.values()]
    mx, my = sum(xs) / len(xs), sum(ys) / len(ys)
    slope = sum((x - mx) * (y - my) for x, y in zip(xs, ys)) / sum((x - mx) ** 2 for x in xs)
    icpt = my - slope * mx
    r2 = 1 - sum((y - icpt - slope * x) ** 2 for x, y in zip(xs, ys)) / sum((y - my) ** 2 for y in ys)
    print(f"  last mile = CHF {icpt:,.0f} + {slope:.2f} per pallet-km from the hub (R² {r2:.2f})")

    def estimate(cfg, anchor) -> float:              # chain cost a day before the tunnel, screening estimate
        pk, near = reach_of[tuple(cfg)]
        fe = feeders(cfg, anchor)
        moved = sum(q for (k, i), q in near.items() if k not in anchor and fe["entry"][k] != i)
        fx = fixed_costs(cfg)
        return icpt + slope * pk + fx["handling"] + moved * unload + fx["rent"] + fx["capital"] + fe["cost"]

    # The metric: what the truck costs for this demand, less what our chain costs, is the margin a line earns before the
    # tunnel. Divided by the line's length it is the tunnel cost per km that line can carry. Highest wins.
    k_annual = model_annuity(TUNNEL["interest"], TUNNEL["life_years"]) + TUNNEL["opex_share"]
    afford = lambda margin_day, t: margin_day * days / (t * k_annual)              # noqa: E731

    screen: dict[tuple, list] = {a: [] for a in ANCHORS}
    for a in ANCHORS:
        for c in all_cfgs:
            t, order = line_of(c, a)
            if t < MIN_TUNNEL_KM:                    # one hub and no approach tunnel is a depot, not a line
                continue
            est = estimate(c, a)
            screen[a].append({"hubs": order, "tunnel_km": t, "est_excl": est / paying, "afford": afford(road_cost - est, t)})
    n_screen = sum(len(v) for v in screen.values())

    # pass 2: for every way to anchor the line, route the hub sets that can pay most per km and the one with the largest
    # margin; plus the best of every size from the west and the lines the team sketched
    ck = lambda c: tuple(sorted(c, key=ids.index))                                 # noqa: E731
    pick: list[tuple] = []
    for a in ANCHORS:
        top = sorted(screen[a], key=lambda o: -o["afford"])
        pick += [ck(o["hubs"]) for o in top[:2]]
        pick.append(ck(min(screen[a], key=lambda o: o["est_excl"])["hubs"]))
    west = sorted(screen[("west",)], key=lambda o: -o["afford"])
    pick += [ck(next(o for o in west if len(o["hubs"]) == n)["hubs"]) for n in range(1, MAX_HUBS + 1)]
    pick += [ck(c) for c in (["hub_urdorf", "hub_zurich_zentrum_nord", "hub_zurich_ost"],
                             ["hub_urdorf", "hub_zurich_zentrum_nord", "hub_x_wallisellen"],
                             ["hub_urdorf", "hub_zurich_zentrum_nord"], ["hub_zurich_zentrum_nord"])]
    todo = [c for c in dict.fromkeys(pick) if c not in solved]
    print(f"  {n_screen} lines screened; routing {len(todo)} more hub sets")
    solved.update(zip(todo, run_jobs([(places(c), stops, fleet, t_cfg, 1, orders) for c in todo], workers)))

    def label_of(order, a) -> str:
        mid = " – ".join(hubs[i]["name"] for i in order)
        return (f"{end_name[a[0]]} → " if a else "City only: ") + mid + (f" → {end_name[a[1]]}" if len(a) == 2 else "")

    def option(c, res, a) -> dict | None:
        t, order = line_of(list(c), a)
        if t < MIN_TUNNEL_KM:
            return None
        cc = chain_costs(list(c), res, a)
        excl = sum(v for k, v in cc.items() if k not in NOT_COST)
        return {"hubs": order, "anchor": list(a), "label": label_of(order, a), "tunnel_km": t, "tunnel_per_eup": tunnel_per_eup(t),
                "upside_per_eup": road_cost / paying - excl / paying - tunnel_per_eup(t),
                "margin_day": road_cost - excl, "afford_per_km": afford(road_cost - excl, t),
                "transit_day": transit_margin(a), "afford_with_transit": afford(road_cost - excl + transit_margin(a), t),
                "lastmile_per_eup": res.cost_chf / paying, "chain_excl_per_eup": excl / paying,
                "est_excl_per_eup": estimate(list(c), a) / paying, "feeder_per_eup": cc["feeder"] / paying, "feeder_km": cc["feeder_km"],
                "moved": cc["moved"], "km": res.distance_km, "routes": len(res.routes), "feasible": res.feasible,
                "unserved": len(res.unserved), "_key": c}

    every = [o for a in ANCHORS for c, res in solved.items() if (o := option(c, res, a))]
    rank = lambda o: (o["unserved"], -o["afford_per_km"])                           # noqa: E731
    by_anchor = [min((o for o in every if tuple(o["anchor"]) == a), key=rank) for a in ANCHORS]
    for o in sorted(by_anchor, key=rank):
        print(f"  {o['label']:<62} {o['tunnel_km']:5.1f} km  margin {o['margin_day']:>9,.0f}/day  pays {o['afford_per_km'] / 1e6:6.1f} m/km"
              f"  (+transit {o['afford_with_transit'] / 1e6:6.1f})")
    # the line we build: the highest tunnel cost per km it can carry, among lines that earn a margin at all
    best = min((o for o in every if o["margin_day"] > 0), key=rank, default=min(every, key=rank))
    best_cfg, best_anchor, best_key = best["hubs"], tuple(best["anchor"]), best["_key"]
    print("best line:", best["label"], "- final solve")
    res = _solve((places(best_cfg), stops, fleet, t_final, 2, orders))
    if (len(res.unserved), res.cost_chf) > (len(solved[best_key].unserved), solved[best_key].cost_chf):
        res = solved[best_key]
    cc = chain_costs(best_cfg, res, best_anchor)
    chain_parts = {k: cc[k] for k in ("routing_km", "routing_time", "handling", "feeder", "rent", "capital")}
    chain_excl = sum(chain_parts.values())
    t_km = best["tunnel_km"]
    best.update(lastmile_per_eup=res.cost_chf / paying, chain_excl_per_eup=chain_excl / paying, km=res.distance_km,
                routes=len(res.routes), unserved=len(res.unserved), chosen=True, moved=cc["moved"],
                margin_day=road_cost - chain_excl, afford_per_km=afford(road_cost - chain_excl, t_km),
                afford_with_transit=afford(road_cost - chain_excl + transit_margin(best_anchor), t_km),
                upside_per_eup=road_cost / paying - chain_excl / paying - tunnel_per_eup(t_km))
    for o in by_anchor:
        o["best_of_anchor"] = True
    same = sorted((o for o in every if tuple(o["anchor"]) == best_anchor), key=rank)[:8]
    options = list({id(o): o for o in [best, *by_anchor, *same]}.values())
    for o in options:
        o.pop("_key", None)
    cst_caps = {f.vehicle_id: f.capacity_eup for f in fleet}
    cst_stats = route_stats(res.routes, {i: pt[i] for i in best_cfg}, coords, cst_caps)

    # ---- the chosen line: which hub serves which site, and what rides between the nodes
    fe = feeders(best_cfg, best_anchor)
    node = lambda k: {"id": origins[k].id, "name": end_name[k], "lat": ends[k][0], "lon": ends[k][1], "end": k}   # noqa: E731
    nodes = ([node(best_anchor[0])] if best_anchor else []) + [hubs[i] for i in best_cfg] + ([node(best_anchor[1])] if len(best_anchor) == 2 else [])
    pos = {n["id"]: i for i, n in enumerate(nodes)}
    enter = {k: pos[origins[k].id] if k in best_anchor else pos[fe["entry"][k]] for k in ends}
    flow = [{"out": 0.0, "back": 0.0} for _ in nodes[1:]]                 # section n runs from node n to node n + 1
    hub_of: dict[str, str] = {}
    hub_load = {i: {"eup": 0.0, "sites": 0} for i in best_cfg}
    for r in res.routes:
        for x in r["schedule"]:
            sid, k = x["stop"].split("#")[0], st_stream[x["stop"]]
            if sid not in hub_of:
                hub_load[r["depot_id"]]["sites"] += 1
            hub_of[sid] = r["depot_id"]
            hub_load[r["depot_id"]]["eup"] += x["eup"] + x.get("pickup", 0.0)
            a, b = enter[k], pos[r["depot_id"]]
            for n in range(min(a, b), max(a, b)):
                flow[n]["out" if a < b else "back"] += x["eup"]
                flow[n]["back" if a < b else "out"] += x.get("pickup", 0.0)
    sections = [{"from": nodes[n]["id"], "to": nodes[n + 1]["id"], "km": km((nodes[n]["lat"], nodes[n]["lon"]), (nodes[n + 1]["lat"], nodes[n + 1]["lon"])) * TUNNEL_DETOUR,
                 "out": f["out"], "back": f["back"]} for n, f in enumerate(flow)]
    stream_rows = []
    for t in STREAMS:
        k = t["id"]
        o = origins[k]
        stream_rows.append({**{key: t[key] for key in ("id", "label", "via", "sources", "color")},
                            "origin": {"id": o.id, "name": end_name[k], "lat": o.lat, "lon": o.lon},
                            "eup_in": s_in[k], "eup_out": s_out[k], "sites": sum(1 for s in sites if s["stream"] == k and s["eup_in"] > 0),
                            "road_per_eup": stream_road[k][0] / stream_road[k][1] if stream_road[k][1] else 0.0, "road_km": stream_road[k][2],
                            "entry": fe["entry"].get(k), "feeder_trips": fe["trips"].get(k, 0)})

    # ---- per segment: today's price, the chain's cost, what is left for the main haul
    alloc: dict[str, float] = {s["id"]: 0.0 for s in SEGMENTS}
    arrive: dict[str, float] = {}
    for r in res.routes:
        units = sum(x["eup"] + x.get("pickup", 0.0) for x in r["schedule"]) or 1.0
        for x in r["schedule"]:
            alloc[seg_of[x["stop"]]] += r["cost_chf"] * (x["eup"] + x.get("pickup", 0.0)) / units
            arrive[x["stop"].split("#")[0]] = x["arrive_h"]
    fixed_per_eup = (chain_parts["rent"] + chain_parts["capital"] + chain_parts["feeder"]) / paying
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
    cst_co2 = sum(r["co2_kg"] for r in res.routes) + cc["feeder_km"] * road_co2 / road_stats["km"] + paying * t_km * P["funicular.kwh_per_eup_km"] * P["emissions.electricity_kg_kwh"]
    f_min = 60 * t_km / (P["funicular.speed_m_s"] * 3.6) + P["funicular.lift_transfer_min"]

    for s in sites:
        s["arrive_h"] = arrive.get(s["id"])
        s["hub"] = hub_of.get(s["id"])
    idx = {i: n for n, i in enumerate(hubs)}
    out = {
        "meta": {"scope": "City of Zurich and 26 contiguous municipalities", "municipalities": json.loads(AGGLO.read_text(encoding="utf-8"))["meta"]["municipalities"],
                 "quick": quick, "solver": "PyVRP, straight-line distance × 1.3",
                 "notes": ["Locations are real (OpenStreetMap, Kanton Zürich). Pallets per site are assumptions; each segment states its rule.",
                           f"Freight arrives on four approaches. West is the tunnel from {ORIGIN_NAME.get(CONSOLIDATION, CONSOLIDATION)}; north, north-east and south hand over at the agglomeration's edge. Both chains serve the same stops in the same windows.",
                           "The tunnel is one line without branches. It can start at the edge of any approach, at two of them, or run inside the city only. Every such line through one to four of the 15 candidate hubs is screened with a cost estimate fitted to routed plans; the best are routed with PyVRP.",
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
        "hubs": {"candidates": list(hubs.values()), "options": sorted(options, key=lambda o: -o["afford_per_km"]),
                 "chosen": best_cfg, "anchor": list(best_anchor),
                 "anchors": [{"ends": list(a), "label": " and ".join(end_name[k] for k in a) if a else "No approach tunnel"} for a in ANCHORS],
                 "screen": {"n": n_screen, "hub_sets": len(all_cfgs), "fit": {"intercept": icpt, "per_pallet_km": slope, "r2": r2, "anchors": len(anchors)},
                            "routed": len(solved), "max_hubs": MAX_HUBS,
                            "lines": [[n, [idx[i] for i in o["hubs"]], round(o["tunnel_km"], 1), round(o["est_excl"], 2)]
                                      for n, a in enumerate(ANCHORS)
                                      for o in sorted(screen[a], key=lambda o: -o["afford"])[:12] + screen[a][7::max(1, len(screen[a]) // 24)]]},
                 "transit": {"share": TRANSIT_SHARE, "pallets": {f"{a}-{b}": q for (a, b), q in transit_q.items()}}},
        "streams": stream_rows,
        "line": {"nodes": nodes, "sections": sections, "moved": cc["moved"], "feeder_km": cc["feeder_km"],
                 "hubs": [{"id": i, "name": hubs[i]["name"], **hub_load[i]} for i in best_cfg],
                 "peak_section_day": max(max(x["out"], x["back"]) for x in sections)},
        "cst": {"per_eup_excl": chain_excl / paying, "parts": chain_parts, "km": cst_stats["km"], "stats": cst_stats, "co2_kg": cst_co2,
                "routes_n": len(res.routes), "vehicles": sum(f["vehicles"] for f in fleet_rows), "hours": res.duration_h,
                "unserved": len(res.unserved), "fleet": fleet_rows, "capex_chf": cc["capex_chf"], "area_m2": cc["area_m2"],
                "tunnel_in_by_hour": tunnel_in, "tunnel_out_by_hour": tunnel_out, "routes": slim(res.routes, seg_of)},
        "economics": {"x_default": X, "x_max": x_max, "tunnel_km": t_km, "tunnel_per_eup": tunnel_per_eup(t_km),
                      "margin_day": road_cost - chain_excl, "afford_per_km": afford(road_cost - chain_excl, t_km), "annual_factor": k_annual,
                      "upside_per_eup": x_max - tunnel_per_eup(t_km), "upside_day": (x_max - tunnel_per_eup(t_km)) * paying, "discount": discount, "revenue_day": revenue, "days": days,
                      "handling_per_eup": c_full + unload + c_excl, "handling_steps": [c_full, unload, c_excl],
                      "driver_share": P.get("labour.driver_share_of_fix", 0.6)},
        "tunnel": TUNNEL,
        "stream_basis": {"counts_2024": {"west": 6696, "northeast": 5170, "south": 4473, "north": 2406},
                         "source": "ASTRA annual traffic count 2024, heavy goods vehicles a day on the approaches",
                         "note": "Shares by approach are an estimate from these counts, shifted west for palletised goods; "
                                 "food retail follows each chain's distribution centre."},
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
    OUT.write_text(json.dumps(slim_out, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")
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
