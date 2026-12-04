"""FastAPI backend: serves the normalized data, the equation registry and the live cost model.

    uv run uvicorn cst.api:app --reload --port 8650      # then open http://127.0.0.1:8650
"""
from __future__ import annotations

import hashlib
import json
import random
import sqlite3
import threading
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from cst import assumptions, cases, constraints, db, model, network, retail, routing, scenario
from cst.equations import REGISTRY

WEB = Path(__file__).resolve().parent.parent / "web"

# Telemetry off: we don't export traces, and FastAPI 0.165's OTel hooks broke with opentelemetry-api 1.46
# (also pinned <1.46 in pyproject). Belt and braces for teammates with a different lockfile.
app = FastAPI(title="CST last-mile twin", version="0.1.0",
              telemetry={"tracing": False, "metrics": False, "logs": False})
_con: sqlite3.Connection | None = None
_inputs: model.Inputs | None = None

DATA_TABLES = ["parameter", "vehicle_type", "surcharge", "hub_rent", "hub_reference_build", "handling_cost_component",
               "handling_rate", "emission_factor", "regulation", "constraint_rule", "source", "equation", "node", "edge", "shipper", "demand", "upstream_flow",
               "scenario", "scenario_modifier", "ingest_log"]


_data_version: str = ""


_local = threading.local()
_lock = threading.Lock()


def state() -> tuple[sqlite3.Connection, model.Inputs]:
    """One SQLite connection per worker thread (FastAPI runs sync endpoints in a thread pool; a shared
    connection fails under concurrent requests), shared read-only Inputs."""
    global _con, _inputs, _data_version
    if _con is None:
        with _lock:
            if _con is None:
                _boot()
    if getattr(_local, "con", None) is None or getattr(_local, "gen", None) != _generation:
        _local.con = db.connect()
        _local.gen = _generation
    return _local.con, _inputs


_generation = 0


def _boot() -> None:
    global _con, _inputs, _data_version, _generation
    _con = db.connect()
    _generation += 1
    _inputs = model.load_inputs(_con)
    # fingerprint of every ingested file (data pack, geodata, case files): part of every cache key,
    # so a changed case file or assumption never serves a stale solve
    rows = _con.execute("SELECT file, sha256 FROM ingest_log ORDER BY file, table_name").fetchall()
    _data_version = hashlib.sha256(json.dumps([tuple(r) for r in rows]).encode()).hexdigest()[:12]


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


def _case_shippers(con, case_id: str) -> list[str]:
    ids = [r[0] for r in con.execute("SELECT id FROM shipper WHERE case_id=? ORDER BY id", (case_id,))]
    if not ids:
        raise HTTPException(404 if case_id != "zurich" else 503,
                            f"case {case_id!r} not loaded (needs its data file under web/data/, then POST /api/rebuild)")
    return ids


@app.get("/api/cases")
def list_cases():
    con, _ = state()
    return cases.list_cases(con)


@app.get("/api/scenario/{case_id}")
def scenario_case(case_id: str):
    con, _ = state()
    ids = _case_shippers(con, case_id)
    summ = scenario.summary(con, case_id)
    custs = {}
    q = f"""SELECT n.id, n.label, n.lat, n.lon, n.attrs_json, d.shipper_id FROM demand d JOIN node n ON n.id = d.customer_node
            WHERE d.shipper_id IN ({','.join('?' * len(ids))})"""
    for r in con.execute(q, ids):
        c = custs.setdefault(r["id"], {"id": r["id"], "name": r["label"], "lat": r["lat"], "lon": r["lon"],
                                       "district": json.loads(r["attrs_json"]).get("district"), "shippers": []})
        if r["shipper_id"] not in c["shippers"]:
            c["shippers"].append(r["shipper_id"])
    hub = dict(con.execute("SELECT id, label AS name, lat, lon FROM node WHERE id=?", (scenario.DIST_HUB,)).fetchone())
    for r in summ["shippers"]:                       # numeric hours for the UI ("04:30" -> 4.5)
        r["w0"], r["w1"] = scenario._h(r["w0"]), scenario._h(r["w1"])
    flows = [dict(r) for r in con.execute("""SELECT f.*, a.label AS from_name, a.lat AS from_lat, a.lon AS from_lon,
                                              b.label AS to_name, b.lat AS to_lat, b.lon AS to_lon FROM upstream_flow f
                                              JOIN node a ON a.id = f.from_node JOIN node b ON b.id = f.to_node WHERE f.case_id=?""", (case_id,))]
    return {**summ, "case_id": case_id, "customers": list(custs.values()), "hub": hub, "upstream_flows": flows,
            "data_label": "customer locations: OpenStreetMap / store locators; volumes, windows: assumptions (see docs/research)"}


class ZurichRouteRequest(BaseModel):
    fleet: dict[str, int] | None = None               # None = the case's default fleet (cases.default_fleet)
    shippers: list[str] | None = None                 # None = every shipper of the case
    runtime_s: float = Field(20.0, ge=1, le=90)
    seed: int = 1
    bundle: bool = True


@app.post("/api/scenario/{case_id}/route")
def scenario_case_route(case_id: str, req: ZurichRouteRequest):
    """Bundled PyVRP last mile for a whole case + portfolio economics. Cached on disk."""
    con, I = state()
    all_ids = _case_shippers(con, case_id)
    req = req.model_copy(update={"fleet": req.fleet or cases.default_fleet(case_id)})
    for vid in req.fleet:
        if vid.partition(":")[0] not in I.vehicles:
            raise HTTPException(422, f"unknown vehicle {vid}")
    ship = [s for s in (req.shippers or all_ids) if s in all_ids] or all_ids
    n_demand = con.execute(f"SELECT COUNT(*) FROM demand WHERE shipper_id IN ({','.join('?' * len(ship))})", ship).fetchone()[0]
    key = hashlib.sha256(json.dumps([case_id, req.model_dump(), ship, n_demand, sorted(I.params.items()), _data_version], sort_keys=True,
                                    default=str).encode()).hexdigest()[:16]
    cache = RUNS / f"{case_id.replace('/', '_')}_{key}.json"
    if cache.exists():
        return {**json.loads(cache.read_text()), "cached": True}
    depot, stops = scenario.routing_instance(con, ship, bundle=req.bundle)
    fleet = routing.fleet_from_inputs(I, req.fleet, shift=(4.0, 16.0), max_shift_h=9.0)
    r = routing.solve(depot, stops, fleet, runtime_s=req.runtime_s, seed=req.seed)
    port = scenario.portfolio(I, con, lastmile_cost_chf=r.cost_chf, case_id=case_id)
    analytic = scenario.portfolio(I, con, case_id=case_id)
    out = {"case_id": case_id, "data_label": "real locations, assumed volumes", "feasible": r.feasible, "cost_chf": r.cost_chf,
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


class HubRequest(BaseModel):
    fleet: dict[str, int] | None = None
    hubs: list[str] | None = None
    runtime_s: float = Field(8.0, ge=1, le=30)


@app.post("/api/scenario/{case_id}/hubs")
def scenario_case_hubs(case_id: str, req: HubRequest):
    """Where should goods arrive? Last-mile cost per candidate CST city hub, and hub combinations (multi-depot)."""
    con, I = state()
    _case_shippers(con, case_id)
    fleet = req.fleet or cases.default_fleet(case_id)
    key = hashlib.sha256(json.dumps([case_id, fleet, req.hubs, req.runtime_s, sorted(I.params.items()), _data_version], sort_keys=True,
                                    default=str).encode()).hexdigest()[:16]
    cache = RUNS / f"hubs_{case_id}_{key}.json"
    if cache.exists():
        return {**json.loads(cache.read_text()), "cached": True}
    out = scenario.hub_options(I, con, case_id, fleet, runtime_s=req.runtime_s, hub_ids=req.hubs)
    RUNS.mkdir(parents=True, exist_ok=True)
    cache.write_text(json.dumps(out))
    return {**out, "cached": False}


class MicrohubRequest(BaseModel):
    cst_hub: str = "hub_zurich_zentrum_nord"
    microhubs: list[dict] = Field(default_factory=list)   # [{id, name, lat, lon, fleet: {vehicle: n}}]
    direct_fleet: dict[str, int] | None = None
    hour: float = Field(6.0, ge=0, lt=24)
    runtime_s: float = Field(10.0, ge=1, le=60)


@app.post("/api/scenario/{case_id}/microhubs")
def scenario_case_microhubs(case_id: str, req: MicrohubRequest):
    """Two-echelon what-if: CST hub -> feeder e-trucks -> your micro-hubs -> small vehicles -> customers."""
    con, I = state()
    _case_shippers(con, case_id)
    if not req.microhubs and not req.direct_fleet:
        raise HTTPException(422, "place at least one micro-hub or give a direct fleet")
    for h in req.microhubs:
        if not {"id", "lat", "lon"} <= set(h):
            raise HTTPException(422, "each micro-hub needs id, lat, lon")
        for vid in (h.get("fleet") or {}):
            if vid.partition(":")[0] not in I.vehicles:
                raise HTTPException(422, f"unknown vehicle {vid}")
    key = hashlib.sha256(json.dumps([case_id, req.model_dump(), sorted(I.params.items()), _data_version], sort_keys=True,
                                    default=str).encode()).hexdigest()[:16]
    cache = RUNS / f"micro_{case_id}_{key}.json"
    if cache.exists():
        return {**json.loads(cache.read_text()), "cached": True}
    try:
        out = scenario.microhubs(I, con, case_id, req.cst_hub, req.microhubs, direct_fleet=req.direct_fleet,
                                 hour=req.hour, runtime_s=req.runtime_s)
    except ValueError as e:
        raise HTTPException(422, str(e))
    RUNS.mkdir(parents=True, exist_ok=True)
    cache.write_text(json.dumps(out))
    return {**out, "cached": False}


@app.get("/api/traffic/profile")
def traffic_profile():
    """Hour-of-day urban speeds used for routing (TomTom Traffic Index 2025, Zurich)."""
    return {"source": "TomTom Traffic Index 2025, Zurich city area, weekdays (docs/research/zurich-context-and-demand.md §6)",
            "allday_kmh": assumptions.TRAFFIC_ALLDAY_KMH,
            "hours": [{"hour": h, "kmh": round(assumptions.traffic_kmh(h), 1)} for h in range(24)]}


class BreakevenRequest(EvalRequest):
    target_x: float | None = None


@app.post("/api/breakeven")
def breakeven(req: BreakevenRequest):
    """Handbook question 1: under which conditions is the extra handling recovered?"""
    I, ov = _resolve(req)
    return model.breakeven(I, ov, req.choices, req.target_x)


@app.get("/api/constraints")
def list_constraints():
    """Every constraint of the case, grouped, with its source and how the model uses it."""
    counts = {}
    for c in constraints.C:
        counts[c["modelled"]] = counts.get(c["modelled"], 0) + 1
    return {"categories": constraints.CATEGORIES, "constraints": constraints.C, "counts": counts,
            "legend": {"hard": "enforced in the model or routing", "parameter": "a slider the jury can move",
                       "accounting": "a counting rule we follow", "not_yet": "documented, not modelled yet"}}


@app.get("/api/vehicles/constraints")
def vehicle_constraints(kg_per_eup: float | None = None):
    """Vehicle × constraint matrix (capacity at the given pallet weight, bans, access, licence, limits, rates)."""
    _, I = state()
    return constraints.vehicle_matrix(I, {"demand.kg_per_eup": kg_per_eup} if kg_per_eup else None)


class CompareRequest(BaseModel):
    shippers: list[str] | None = None
    road_fleet: dict[str, int] | None = None
    cst_fleet: dict[str, int] | None = None
    hubs: list[str] | None = None
    runtime_s: float = Field(6.0, ge=1, le=30)
    hour: float = Field(6.0, ge=0, lt=24)


@app.post("/api/compare/{case_id}")
def compare(case_id: str, req: CompareRequest):
    """Choose suppliers, vehicles and hubs; PyVRP solves road-today, road-bundled and the CST chain on the same customers."""
    con, I = state()
    _case_shippers(con, case_id)
    for f in (req.road_fleet or {}, req.cst_fleet or {}):
        for vid in f:
            if vid.partition(":")[0] not in I.vehicles:
                raise HTTPException(422, f"unknown vehicle {vid}")
    key = hashlib.sha256(json.dumps([case_id, req.model_dump(), sorted(I.params.items()), _data_version], sort_keys=True,
                                    default=str).encode()).hexdigest()[:16]
    cache = RUNS / f"compare_{case_id}_{key}.json"
    if cache.exists():
        return {**json.loads(cache.read_text()), "cached": True}
    out = scenario.compare_options(I, con, case_id, shippers=req.shippers, road_fleet=req.road_fleet, cst_fleet=req.cst_fleet,
                                   hubs=req.hubs, runtime_s=req.runtime_s, hour=req.hour)
    RUNS.mkdir(parents=True, exist_ok=True)
    cache.write_text(json.dumps(out))
    return {**out, "cached": False}


class BundlingRequest(BaseModel):
    fleet: dict[str, int] | None = None
    runtime_s: float = Field(5.0, ge=1, le=20)


@app.post("/api/scenario/{case_id}/bundling")
def scenario_case_bundling(case_id: str, req: BundlingRequest):
    """Handbook question 3: cost per pallet as more shippers share the same tours (separate vs bundled)."""
    con, I = state()
    _case_shippers(con, case_id)
    key = hashlib.sha256(json.dumps([case_id, req.model_dump(), sorted(I.params.items()), _data_version], sort_keys=True,
                                    default=str).encode()).hexdigest()[:16]
    cache = RUNS / f"bundling_{case_id}_{key}.json"
    if cache.exists():
        return {**json.loads(cache.read_text()), "cached": True}
    out = scenario.bundling(I, con, case_id, fleet_ids=req.fleet, runtime_s=req.runtime_s)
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
