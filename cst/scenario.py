"""Big Zurich scenario: pharma (P1, V1) + bakery (B1) + fruit & vegetables (F1).

Customers are real OpenStreetMap locations from web/data/geo/zurich.json; volumes, windows and
service times come from docs/research/pharma-vaccine-scenario.md (mostly assumptions, labelled).
`build(con)` writes nodes, shippers and demand rows into SQLite; `routing_instance()` turns the
demand of selected shippers into PyVRP stops (one stop per customer and delivery window).
"""
from __future__ import annotations

import json
import random
import sqlite3
from pathlib import Path

from cst import assumptions, routing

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
RC_PER_EUP = 2


def _pois(path: Path = ZURICH) -> dict[str, list[dict]]:
    data = json.loads(path.read_text())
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
        b2b = rng.sample(pois.get("cafe", []), min(60, len(pois.get("cafe", []))))
        used["b2b"] = b2b
        return [{**b, "role": "branch"} for b in branches] + [{**c, "role": "b2b"} for c in b2b]
    if kinds == "restaurant+cafe":                   # 300 restaurants; ~30 shared with the bakery's B2B cafés
        shared = used.get("b2b", [])[:30]
        pool = [p for p in pois.get("restaurant", []) if p["id"] not in {s["id"] for s in shared}]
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
        rc_total = 0.0
        for c in custs:
            con.execute("INSERT OR IGNORE INTO node (id, kind, label, lat, lon, attrs_json, origin, source_ref) VALUES (?,?,?,?,?,?,?,?)",
                        (c["id"], "customer", c.get("name") or c["kind"], c["lat"], c["lon"],
                         json.dumps({"poi_kind": c["kind"], "district": c.get("district"), "brand": c.get("brand")}),
                         "research", "OpenStreetMap (ODbL) via zurich.json"))
            rc = s["rc_per_drop"]
            if s["id"] == "B1":
                rc = 1.5 if c.get("role") == "branch" else 0.3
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


def routing_instance(con: sqlite3.Connection, shippers: list[str], *, bundle: bool = True) -> tuple[routing.Place, list[routing.Stop]]:
    """Stops for the selected shippers. With bundle=True, drops at the same customer with
    overlapping windows are merged into one stop (the case's step 2: shared addresses)."""
    hub = con.execute("SELECT * FROM node WHERE id=?", (DIST_HUB,)).fetchone()
    depot = routing.Place(hub["id"], hub["label"], hub["lat"], hub["lon"])
    q = f"""SELECT d.*, n.label AS name, n.lat, n.lon, s.temp_class, s.kg_per_rc FROM demand d JOIN node n ON n.id = d.customer_node
            JOIN shipper s ON s.id = d.shipper_id WHERE d.shipper_id IN ({','.join('?' * len(shippers))})
            ORDER BY d.customer_node, d.window_start"""
    # City access rules (old-town zones 05:00, Kreis 4 05:30) apply to the routed vans as they do to the
    # baseline trucks; applied to all vehicles here (conservative for cargo bikes, which are exempt).
    access = con.execute("SELECT value FROM parameter WHERE key='city.motor_access_h'").fetchone()[0]
    stops: list[routing.Stop] = []
    for r in con.execute(q, shippers):
        w = (max(_h(r["window_start"]), access), _h(r["window_end"]))
        eup = r["eup_per_day"]
        kg = r["kg_per_rc"] * RC_PER_EUP
        if bundle and stops and stops[-1].id.split("@")[0] == r["customer_node"] and stops[-1].window[0] < w[1] and w[0] < stops[-1].window[1]:
            prev = stops[-1]
            tot = prev.eup + eup
            prev.kg = (prev.kg * prev.eup + kg * eup) / tot
            prev.eup = tot
            prev.window = (max(prev.window[0], w[0]), min(prev.window[1], w[1]))
            prev.service_min = max(prev.service_min, r["service_min"]) + 2
            prev.shipper = f"{prev.shipper}+{r['shipper_id']}"
            continue
        stops.append(routing.Stop(f"{r['customer_node']}@{r['window_start']}", r["name"], r["lat"], r["lon"], eup=eup, kg=kg,
                                  service_min=r["service_min"], window=w, shipper=r["shipper_id"], temp_class=r["temp_class"]))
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
                    "service_min": r["service_min"], "night_ban": r["night_ban"], "vehicle": r["baseline_vehicle"]})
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
