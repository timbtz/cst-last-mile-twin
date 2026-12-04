"""FastAPI backend: serves the normalized data, the equation registry and the live cost model.

    uv run uvicorn cst.api:app --reload --port 8650      # then open http://127.0.0.1:8650
"""
from __future__ import annotations

import json
import sqlite3
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

import random

from cst import assumptions, db, model, routing
from cst.equations import REGISTRY

WEB = Path(__file__).resolve().parent.parent / "web"

app = FastAPI(title="CST last-mile twin", version="0.1.0")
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
        if vid not in I.vehicles:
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


@app.post("/api/rebuild")
def rebuild():
    """Re-run the CSV -> SQLite ingestion (e.g. after updating assumptions)."""
    global _con, _inputs
    db.build()
    _con, _inputs = None, None
    state()
    return {"ok": True}


if WEB.exists():
    app.mount("/", StaticFiles(directory=WEB, html=True), name="web")
