"""Build the SQLite database from the raw CST data pack + mobitool + team assumptions.

    uv run python -m cst.db            # (re)build data/cst.db
"""
from __future__ import annotations

import datetime as dt
import hashlib
import json
import sqlite3
import sys
from pathlib import Path

from cst import assumptions, cases, constraints, equations, opendata, retail, scenario
from cst.ingest import datapack, mobitool
from cst.sources import SOURCES

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw"
DB_PATH = ROOT / "data" / "cst.db"
GEO_DIR = ROOT / "web" / "data" / "geo"
EDGE_SPEED_KMH = {"road": 75.0, "rail": 40.0, "cst": 36.0}      # base_time only; the models use parameters
SCHEMA = Path(__file__).with_name("schema.sql")

PARAM_COLS = ["key", "label", "label_de", "value", "low", "high", "unit", "category", "origin", "source_id", "source_ref", "note"]


def _insert(con: sqlite3.Connection, table: str, rows: list[dict], cols: list[str] | None = None) -> int:
    if not rows:
        return 0
    cols = cols or list(rows[0].keys())
    sql = f"INSERT INTO {table} ({', '.join(cols)}) VALUES ({', '.join('?' for _ in cols)})"
    con.executemany(sql, [tuple(r.get(c) for c in cols) for r in rows])
    return len(rows)


def build(db_path: Path = DB_PATH, raw: Path = RAW) -> Path:
    db_path.parent.mkdir(parents=True, exist_ok=True)
    tmp = db_path.with_suffix(".tmp.db")
    tmp.unlink(missing_ok=True)
    con = sqlite3.connect(tmp)
    con.executescript(SCHEMA.read_text(encoding="utf-8"))
    now = dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")
    log = []

    _insert(con, "source", [dict(zip(["id", "title", "publisher", "date", "url", "note"], s)) for s in SOURCES + opendata.sources()])

    sheets = datapack.load_sheets(raw / "cst_datapack")
    s = sheets

    def load(table, rows, sheet=None, cols=None):
        n = _insert(con, table, rows, cols)
        if sheet is not None:
            log.append(dict(file=f"cst_datapack/{sheet.name}.csv", sha256=sheet.sha256(), table_name=table, rows=n, loaded_at=now))
        return n

    # vehicles: data pack rates + capacity assumptions
    vehicles = datapack.vehicles(s["vehicles"])
    assumptions.apply_vehicle_assumptions(vehicles)
    load("vehicle_type", vehicles, s["vehicles"])

    load("surcharge", datapack.surcharges(s["road"]), s["road"])
    load("regulation", datapack.regulations(s["road"]), s["road"])
    load("hub_rent", datapack.hub_rents(s["hub"]), s["hub"])
    builds, build_params = datapack.hub_reference_builds(s["hub"])
    load("hub_reference_build", builds, s["hub"])
    load("handling_cost_component", datapack.handling_components(s["handling"]), s["handling"])
    load("handling_rate", datapack.handling_rates(s["handling"]), s["handling"])

    params = (datapack.system_parameters(s["system"]) + datapack.staff_parameters(s["staff"])
              + datapack.fuel_parameters(s["road"]) + datapack.ev_energy_parameters(s["road"])
              + datapack.handling_time_parameters(s["handling"]) + build_params)
    load("parameter", params, None, PARAM_COLS)
    log.append(dict(file="cst_datapack/*.csv", sha256="-", table_name="parameter", rows=len(params), loaded_at=now))

    ef = datapack.emission_factors(s["staff"])
    load("emission_factor", ef, s["staff"])
    mob_path = raw / "mobitool" / "mobitool_goods_factors_tidy.csv"
    mob = mobitool.emission_factors(mob_path)
    _insert(con, "emission_factor", mob)
    log.append(dict(file="mobitool/mobitool_goods_factors_tidy.csv", sha256=hashlib.sha256(mob_path.read_bytes()).hexdigest(),
                    table_name="emission_factor", rows=len(mob), loaded_at=now))

    # team assumptions (clearly flagged), equations, network, demand, scenarios
    _insert(con, "parameter", assumptions.PARAMETERS, PARAM_COLS)
    _insert(con, "equation", [dict(key=e.key, title=e.title, latex=e.latex, description=e.description,
                                   output_unit=e.unit, category=e.category, inputs_json=json.dumps(e.inputs),
                                   source_ref=e.source_ref) for e in equations.REGISTRY])
    _insert(con, "constraint_rule", [{**{k: c[k] for k in ("id", "category", "title", "statement", "value", "source", "modelled", "how")},
                                      "refs_json": json.dumps(c["refs"])} for c in constraints.C])
    _insert(con, "scenario", assumptions.SCENARIOS)
    _insert(con, "scenario_modifier", assumptions.SCENARIO_MODIFIERS)

    # network graph + Zurich scenario (only once the geodata has been built)
    geo_ch, geo_zh = GEO_DIR / "switzerland.json", GEO_DIR / "zurich.json"
    if geo_ch.exists():
        n_nodes, n_edges = load_network(con, geo_ch)
        log.append(dict(file="web/data/geo/switzerland.json", sha256=hashlib.sha256(geo_ch.read_bytes()).hexdigest(),
                        table_name="node+edge", rows=n_nodes + n_edges, loaded_at=now))
    if geo_zh.exists():
        retail.build(con, path=geo_zh)
        totals = scenario.build(con, path=geo_zh)
        log.append(dict(file="web/data/geo/zurich.json", sha256=hashlib.sha256(geo_zh.read_bytes()).hexdigest(),
                        table_name="shipper+demand", rows=sum(int(t["customers"]) for t in totals.values()), loaded_at=now))

    for case_path in sorted(cases.CASES_DIR.glob("*.json")) if cases.CASES_DIR.exists() else []:
        info = cases.load(con, case_path)
        log.append(dict(file=f"web/data/cases/{case_path.name}", sha256=hashlib.sha256(case_path.read_bytes()).hexdigest(),
                        table_name="shipper+demand+upstream_flow", rows=sum(int(t["customers"]) for t in info["shippers"].values()),
                        loaded_at=now))

    for f, sha in opendata.file_hashes():
        log.append(dict(file=f, sha256=sha, table_name="open data (customers, traffic, zones)", rows=0, loaded_at=now))
    _insert(con, "ingest_log", log)
    con.commit()
    con.close()
    tmp.replace(db_path)
    return db_path


def load_network(con: sqlite3.Connection, path: Path) -> tuple[int, int]:
    """Switzerland graph (cities, CST hubs, junctions; road/rail/cst edges) into node/edge."""
    d = json.loads(path.read_text(encoding="utf-8"))
    src = "; ".join(f"{x.get('what')}: {x.get('source')}" for x in d.get("meta", {}).get("sources", []))[:500]
    nodes = {n["id"]: n for n in d["nodes"]}
    for c in d.get("cities", []):
        nodes.setdefault(c["id"], {**c, "kind": "city"})
    for n in nodes.values():
        attrs = {k: n[k] for k in ("note", "stage", "role", "population", "rank") if k in n}
        con.execute("INSERT OR REPLACE INTO node (id, kind, label, lat, lon, attrs_json, origin, source_ref) VALUES (?,?,?,?,?,?,?,?)",
                    (n["id"], n["kind"], n["name"], n["lat"], n["lon"], json.dumps(attrs), "research", src or path.name))
    for e in d["edges"]:
        con.execute("INSERT INTO edge (id, from_node, to_node, mode, label, distance_km, base_time_min, capacity_eup_h, bidirectional, "
                    "attrs_json, origin, source_ref) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
                    (e["id"], e["from"], e["to"], e["mode"], e.get("name"), e["distance_km"],
                     60 * e["distance_km"] / EDGE_SPEED_KMH.get(e["mode"], 50.0), 1800 if e["mode"] == "cst" else None, 1,
                     json.dumps({"status": e.get("status"), "name": e.get("name")}), "research", path.name))
    return len(nodes), len(d["edges"])


def connect(db_path: Path = DB_PATH) -> sqlite3.Connection:
    if not db_path.exists():
        build(db_path)
    con = sqlite3.connect(db_path, check_same_thread=False)
    con.row_factory = sqlite3.Row
    return con


if __name__ == "__main__":
    path = build()
    con = connect(path)
    for (t,) in con.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name"):
        n = con.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0]
        print(f"{t:26} {n:5d}")
    print(f"-> {path}", file=sys.stderr)
