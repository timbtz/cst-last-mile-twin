"""Additional demand cases from web/data/cases/<case_id>.json (e.g. a real retail chain).

Format (agreed with the research agent): meta, sites (vendor | producer | distribution_centre | cst_hub),
upstream_flows (site -> site), shippers with their own customers (real store coordinates).
Each case becomes shippers + demand rows tagged with case_id, so the same cost model, portfolio
economics and PyVRP routing run on it as on the first (pharma + food) case.
"""
from __future__ import annotations

import json
import sqlite3
from pathlib import Path

CASES_DIR = Path(__file__).resolve().parent.parent / "web" / "data" / "cases"
GENERATED_META: dict[str, dict] = {}        # cases built in code (e.g. cst/retail.py) register their meta here
VEHICLES = {"truck18_diesel", "van35_diesel", "semi40_diesel", "truck18_bev", "van35_bev", "semi40_bev"}


def _hhmm(h: float) -> str:
    return f"{int(h):02d}:{int(round(h % 1 * 60)):02d}"


def load(con: sqlite3.Connection, path: Path) -> dict:
    return load_dict(con, path.stem, json.loads(path.read_text(encoding="utf-8")), default_src=path.name)


def load_dict(con: sqlite3.Connection, case_id: str, d: dict, default_src: str = "") -> dict:
    meta = d.get("meta", {})
    src = "; ".join(s.get("url") or s.get("source", "") for s in meta.get("sources", []))[:500] or default_src
    con.execute("DELETE FROM demand WHERE shipper_id IN (SELECT id FROM shipper WHERE case_id=?)", (case_id,))
    con.execute("DELETE FROM shipper WHERE case_id=?", (case_id,))
    con.execute("DELETE FROM upstream_flow WHERE case_id=?", (case_id,))
    for site in d.get("sites", []):
        if site["kind"] == "cst_hub":                  # CST hubs come from switzerland.json; don't overwrite them
            con.execute("INSERT OR IGNORE INTO node (id, kind, label, lat, lon, attrs_json, origin, source_ref) VALUES (?,?,?,?,?,?,?,?)",
                        (site["id"], "consolidation_hub", site["name"], site["lat"], site["lon"], "{}", "research", site.get("source")))
            continue
        con.execute("INSERT OR REPLACE INTO node (id, kind, label, lat, lon, attrs_json, origin, source_ref) VALUES (?,?,?,?,?,?,?,?)",
                    (site["id"], site["kind"], site["name"], site["lat"], site["lon"],
                     json.dumps({"case_id": case_id, "products": site.get("products"), "feeds": site.get("feeds"),
                                 "confidence": site.get("confidence")}), "research", site.get("source")))
    for f in d.get("upstream_flows", []):
        con.execute("INSERT INTO upstream_flow (case_id, from_node, to_node, product, temp_class, eup_per_day, mode_today, confidence, basis) "
                    "VALUES (?,?,?,?,?,?,?,?,?)", (case_id, f["from"], f["to"], f.get("product"), f.get("temp_class"),
                                                   f.get("eup_per_day"), f.get("mode_today"), f.get("confidence"), f.get("basis")))
    totals = {}
    for s in d["shippers"]:
        sid = f"{case_id}:{s['id']}"
        veh = s.get("baseline_vehicle", "truck18_diesel")
        con.execute("INSERT INTO shipper (id, case_id, label, sector, origin_node, temp_class, kg_per_rc, night_ban, baseline_vehicle, "
                    "origin, source_ref, note) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
                    (sid, case_id, s["label"], s.get("sector", "retail"), s.get("origin_site"), s.get("temp_class", "ambient"),
                     s.get("kg_per_rc", 125), int(s.get("night_ban", 0)), veh if veh in VEHICLES else "truck18_diesel",
                     "assumption", src, s.get("note")))
        rc_total = 0.0
        for c in s["customers"]:
            con.execute("INSERT OR IGNORE INTO node (id, kind, label, lat, lon, attrs_json, origin, source_ref) VALUES (?,?,?,?,?,?,?,?)",
                        (c["id"], "customer", c.get("name") or c["id"], c["lat"], c["lon"],
                         json.dumps({"district": c.get("district"), "case_id": case_id}), "research", src))
            for (w0, w1) in s.get("windows", [[5.0, 10.0]]):
                rc = float(c.get("rc_per_drop", 1.0))
                con.execute("INSERT INTO demand (shipper_id, customer_node, eup_per_day, roll_containers_per_day, window_start, window_end, "
                            "service_min, returns_eup, origin, source_ref) VALUES (?,?,?,?,?,?,?,?,?,?)",
                            (sid, c["id"], rc / 2, rc, _hhmm(w0), _hhmm(w1), s.get("service_min", 10), 0, "assumption", src))
                rc_total += rc
        totals[sid] = {"customers": len(s["customers"]), "rc_per_day": rc_total}
    con.commit()
    return {"case_id": case_id, "title": meta.get("title", case_id), "shippers": totals}


def default_fleet(case_id: str) -> dict[str, int]:
    """Fleet offered to the solver. Supermarket drops (~9.5 EUP) need 18 t e-trucks; small drops suit vans and bikes."""
    if case_id == "zurich":
        return {"van35_bev": 60, "van35_bev:reefer": 30, "cargobike_bev": 40}
    if case_id == "retail_zurich":
        return {"truck18_bev": 80}
    return {"truck18_bev": 40, "truck18_bev:reefer": 30, "van35_bev": 30}


def list_cases(con: sqlite3.Connection) -> list[dict]:
    rows = con.execute("SELECT case_id, COUNT(*) AS shippers FROM shipper GROUP BY case_id ORDER BY case_id").fetchall()
    out = []
    for r in rows:
        meta = {}
        path = CASES_DIR / f"{r['case_id']}.json"
        if path.exists():
            meta = json.loads(path.read_text(encoding="utf-8")).get("meta", {})
        elif r["case_id"] in GENERATED_META:
            meta = GENERATED_META[r["case_id"]]
        out.append({"case_id": r["case_id"], "shippers": r["shippers"], "default_fleet": default_fleet(r["case_id"]),
                    "title": meta.get("title") or ("Pharma + bakery + fresh produce (Zurich)" if r["case_id"] == "zurich" else r["case_id"]),
                    "story": meta.get("story")})
    return out
