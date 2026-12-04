"""FastAPI backend: serves the normalized data, the equation registry and the live cost model.

    uv run uvicorn cst.api:app --reload --port 8650      # then open http://127.0.0.1:8650
"""
from __future__ import annotations

import hashlib
import json
import random
import sqlite3
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from cst import assumptions, db, model, network, routing, scenario
from cst.equations import REGISTRY

WEB = Path(__file__).resolve().parent.parent / "web"

# Telemetry off: we don't export traces, and FastAPI 0.165's OTel hooks broke with opentelemetry-api 1.46
# (also pinned <1.46 in pyproject). Belt and braces for teammates with a different lockfile.
app = FastAPI(title="CST last-mile twin", version="0.1.0",
              telemetry={"tracing": False, "metrics": False, "logs": False})
_con: sqlite3.Connection | None = None
_inputs: model.Inputs | None = None

DATA_TABLES = ["parameter", "vehicle_type", "surcharge", "hub_rent", "hub_reference_build", "handling_cost_component",
               "handling_rate", "emission_factor", "regulation", "source", "equation", "node", "edge", "shipper", "demand",
               "scenario", "scenario_modifier", "ingest_log"]


def state() -> tuple[sqlite3.Connection, model.Inputs]:
    global _con, _inputs
    if _con is None:
        _con = db.connect()
        _inputs = model.load_inputs(_con)
    return _con, _inputs


class EvalRequest(BaseModel):
    overrides: dict[str, float] = Field(default_factory=dict)
    choices: dict[str, str] = Field(default_factory=dict)
    scenario: str | None = None
    metric: str = "mainhaul_max_per_eup"
    volumes: list[float] | None = None


def _resolve(req: EvalRequest) -> tuple[model.Inputs, dict[str, float]]:
    con, I = state()
    unknown = [k for k in req.overrides if k not in I.params]
    if unknown:
        raise HTTPException(422, f"unknown parameter(s): {unknown}")
    for k, v in req.choices.items():
        if k not in assumptions.CHOICES or v not in assumptions.CHOICES[k]["options"]:
            raise HTTPException(422, f"invalid choice {k}={v}")
    scen = model.apply_scenario(con, req.scenario, {})
    return I, {**scen, **req.overrides}


@app.get("/api/meta")
def meta():
    con, I = state()
    rows = lambda sql: [dict(r) for r in con.execute(sql)]
    return {
        "parameters": rows("SELECT * FROM parameter ORDER BY category, key"),
        "choices": assumptions.CHOICES,
        "vehicles": rows("SELECT * FROM vehicle_type"),
        "scenarios": [{**s, "modifiers": rows(f"SELECT target, selector, field, value FROM scenario_modifier WHERE scenario_id='{s['id']}'")}
                      for s in rows("SELECT * FROM scenario")],
        "equations": [{"key": e.key, "title": e.title, "latex": e.latex, "description": e.description, "unit": e.unit,
                       "category": e.category, "inputs": e.inputs, "source_ref": e.source_ref} for e in REGISTRY],
        "sources": rows("SELECT * FROM source"),
    }


@app.get("/api/schema")
def schema():
    con, _ = state()
    out = []
    for t in DATA_TABLES:
        cols = [dict(name=r["name"], type=r["type"], pk=r["pk"]) for r in con.execute(f"PRAGMA table_info({t})")]
        fks = [dict(col=r["from"], ref_table=r["table"], ref_col=r["to"]) for r in con.execute(f"PRAGMA foreign_key_list({t})")]
        n = con.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0]
        out.append({"table": t, "rows": n, "columns": cols, "foreign_keys": fks})
    return out


@app.get("/api/data/{table}")
def data(table: str, limit: int = 500):
    if table not in DATA_TABLES:
        raise HTTPException(404, "unknown table")
    con, _ = state()
    return [dict(r) for r in con.execute(f"SELECT * FROM {table} LIMIT ?", (limit,))]


@app.post("/api/evaluate")
def evaluate(req: EvalRequest):
    I, ov = _resolve(req)
    return model.evaluate(I, ov, req.choices)


@app.post("/api/sensitivity")
def sensitivity(req: EvalRequest):
    I, ov = _resolve(req)
    return model.sensitivity(I, ov, req.choices, req.metric)


@app.post("/api/volume-curve")
def volume_curve(req: EvalRequest):
    I, ov = _resolve(req)
    return model.volume_curve(I, ov, req.choices, req.volumes)


class RouteRequest(BaseModel):
    hub: dict = Field(default_factory=lambda: {"id": "hub", "name": "Zurich distribution hub (assumed)", "lat": 47.3850, "lon": 8.5170})
    stops: list[dict] | None = None          # [{id, name, lat, lon, eup, kg, service_min, window: [h0, h1], pickup_eup}]
    demo_stops: int = 10                     # used when `stops` is None: seeded illustrative customers
    seed: int = 7
    fleet: dict[str, int] = Field(default_factory=lambda: {"van35_bev": 4, "cargobike_bev": 4})
    shift: tuple[float, float] = (4.0, 9.0)
    runtime_s: float = Field(1.0, le=10)


@app.post("/api/route")
def route(req: RouteRequest):
    """Solve the last mile with PyVRP. Without explicit stops it generates labelled demo customers."""
    _, I = state()
    for vid in req.fleet:
        if vid.partition(":")[0] not in I.vehicles:
            raise HTTPException(422, f"unknown vehicle {vid}")
    hub = routing.Place(req.hub["id"], req.hub["name"], req.hub["lat"], req.hub["lon"])
    if req.stops is None:
        rng = random.Random(req.seed)
        stops = [routing.Stop(f"demo{i}", f"Demo customer {i + 1}", 47.3769 + rng.uniform(-0.012, 0.012),
                              8.5417 + rng.uniform(-0.018, 0.018), eup=2, kg=250, window=(req.shift[0], 7.0))
                 for i in range(req.demo_stops)]
        label = "illustrative"
    else:
        stops = [routing.Stop(**{**s, "window": tuple(s.get("window", (req.shift[0], 7.0)))}) for s in req.stops]
        label = "input"
    fleet = routing.fleet_from_inputs(I, req.fleet, shift=req.shift)
    r = routing.solve(hub, stops, fleet, runtime_s=req.runtime_s, seed=req.seed)
    return {"data_label": label, "feasible": r.feasible, "cost_chf": r.cost_chf, "cost_per_eup": r.cost_per_eup,
            "distance_km": r.distance_km, "duration_h": r.duration_h, "eup": r.eup, "routes": r.routes,
            "unserved": r.unserved, "hub": req.hub,
            "stops": [{"id": s.id, "name": s.name, "lat": s.lat, "lon": s.lon, "eup": s.eup} for s in stops]}


_graph: network.Graph | None = None
RUNS = db.ROOT / "data" / "runs"


def graph() -> network.Graph:
    global _graph
    path = db.GEO_DIR / "switzerland.json"
    if not path.exists():
        raise HTTPException(503, "geodata not built yet (web/data/geo/switzerland.json)")
    if _graph is None:
        _graph = network.Graph.load(path)
    return _graph


class NetworkRequest(BaseModel):
    origin: str = "hub_haerkingen"
    scenario: str | None = None
    overrides: dict[str, float] = Field(default_factory=dict)
    modifiers: list[dict] = Field(default_factory=list)
    cst_status: str = Field("first_section", pattern="^(first_section|full|none)$")


@app.post("/api/network")
def network_whatif(req: NetworkRequest):
    """Road vs rail vs CST between the origin and every node, under edge-level what-ifs."""
    con, I = state()
    g = graph()
    if req.origin not in g.nodes:
        raise HTTPException(422, f"unknown origin {req.origin}")
    P = {**I.params, **model.apply_scenario(con, req.scenario, {}), **req.overrides}
    P["funicular.speed_kmh"] = P["funicular.speed_m_s"] * 3.6
    mods = network.modifiers_from_scenario(con, req.scenario) + req.modifiers
    status = {"first_section": {"planned_first_section", "existing"},
              "full": {"planned_first_section", "planned_network", "existing"}, "none": set()}[req.cst_status]
    out = network.compare(g, req.origin, P, I.vehicles, I.emission_factors, modifiers=mods, cst_status=status)
    out["modifiers"] = mods
    out["cst_status"] = req.cst_status
    return out


def _zurich_ready(con) -> None:
    if not con.execute("SELECT COUNT(*) FROM demand").fetchone()[0]:
        raise HTTPException(503, "Zurich scenario not built yet (needs web/data/geo/zurich.json, then POST /api/rebuild)")


@app.get("/api/scenario/zurich")
def scenario_zurich():
    con, _ = state()
    _zurich_ready(con)
    summ = scenario.summary(con)
    custs = {}
    for r in con.execute("""SELECT n.id, n.label, n.lat, n.lon, n.attrs_json, d.shipper_id FROM demand d
                            JOIN node n ON n.id = d.customer_node"""):
        c = custs.setdefault(r["id"], {"id": r["id"], "name": r["label"], "lat": r["lat"], "lon": r["lon"],
                                       "district": json.loads(r["attrs_json"]).get("district"), "shippers": []})
        if r["shipper_id"] not in c["shippers"]:
            c["shippers"].append(r["shipper_id"])
    hub = dict(con.execute("SELECT id, label AS name, lat, lon FROM node WHERE id=?", (scenario.DIST_HUB,)).fetchone())
    for r in summ["shippers"]:                       # numeric hours for the UI ("04:30" -> 4.5)
        r["w0"], r["w1"] = scenario._h(r["w0"]), scenario._h(r["w1"])
    return {**summ, "customers": list(custs.values()), "hub": hub,
            "data_label": "customer locations: OpenStreetMap; volumes, windows: assumptions (docs/research/pharma-vaccine-scenario.md)"}


class ZurichRouteRequest(BaseModel):
    fleet: dict[str, int] = Field(default_factory=lambda: {"van35_bev": 60, "van35_bev:reefer": 30, "cargobike_bev": 40})
    shippers: list[str] = Field(default_factory=lambda: ["P1", "V1", "B1", "F1"])
    runtime_s: float = Field(20.0, ge=1, le=90)
    seed: int = 1
    bundle: bool = True


@app.post("/api/scenario/zurich/route")
def scenario_zurich_route(req: ZurichRouteRequest):
    """Bundled PyVRP last mile for the whole Zurich scenario + portfolio economics. Cached on disk."""
    con, I = state()
    _zurich_ready(con)
    n_demand = con.execute("SELECT COUNT(*) FROM demand").fetchone()[0]
    key = hashlib.sha256(json.dumps([req.model_dump(), n_demand, sorted(I.params.items())], sort_keys=True, default=str)
                         .encode()).hexdigest()[:16]
    cache = RUNS / f"zurich_{key}.json"
    if cache.exists():
        return {**json.loads(cache.read_text()), "cached": True}
    depot, stops = scenario.routing_instance(con, req.shippers, bundle=req.bundle)
    fleet = routing.fleet_from_inputs(I, req.fleet, shift=(4.0, 16.0), max_shift_h=9.0)
    r = routing.solve(depot, stops, fleet, runtime_s=req.runtime_s, seed=req.seed)
    port = scenario.portfolio(I, con, lastmile_cost_chf=r.cost_chf)
    analytic = scenario.portfolio(I, con)
    out = {"data_label": "real OSM locations, assumed volumes", "feasible": r.feasible, "cost_chf": r.cost_chf,
           "cost_per_eup": r.cost_per_eup, "distance_km": r.distance_km, "duration_h": r.duration_h, "eup": r.eup,
           "co2_kg": sum(x["co2_kg"] for x in r.routes), "routes": r.routes, "unserved": r.unserved,
           "n_stops": len(stops), "hub": {"id": depot.id, "name": depot.name, "lat": depot.lat, "lon": depot.lon},
           "fleet_used": {k: sum(1 for x in r.routes if x["vehicle_id"] == k) for k in req.fleet},
           "portfolio": port,
           "calibration": {"analytic_lastmile_chf_day": analytic["chain_parts_chf_day"]["lastmile"],
                           "pyvrp_lastmile_chf_day": r.cost_chf,
                           "ratio_analytic_to_pyvrp": analytic["chain_parts_chf_day"]["lastmile"] / r.cost_chf if r.cost_chf else None},
           "runtime_s": req.runtime_s}
    RUNS.mkdir(parents=True, exist_ok=True)
    cache.write_text(json.dumps(out))
    return {**out, "cached": False}


@app.post("/api/rebuild")
def rebuild():
    """Re-run the CSV -> SQLite ingestion (e.g. after updating assumptions)."""
    global _con, _inputs, _graph
    db.build()
    _con, _inputs, _graph = None, None, None
    state()
    return {"ok": True}


if WEB.exists():
    app.mount("/", StaticFiles(directory=WEB, html=True), name="web")
