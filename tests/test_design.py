"""Network design: prize-collecting multi-depot routing inside a greedy depot search."""
import pytest

from cst import db, design, model


@pytest.fixture(scope="module")
def ctx():
    con = db.connect()
    return model.load_inputs(con), con


def test_design_accounting_and_deliverables(ctx):
    I, con = ctx
    r = design.design(I, con, shippers=["B1", "V1"], max_depots=2, runtime_s=1.0, workers=1)
    b = r["best"]
    assert b["profit_day"] == pytest.approx(b["revenue_day"] - sum(b["costs_day"].values()))
    assert b["served"] + len(b["unserved"]) > 0 and b["depots"]
    assert set(r["deliverables"]) == {"tco", "operations", "revenue", "pilot"}
    assert r["iterations"][0]["step"] == 1 and len(r["iterations"][0]["tried"]) >= 1


def test_custom_site_becomes_a_candidate(ctx):
    I, con = ctx
    r = design.design(I, con, shippers=["V1"], candidate_ids=["custom:47.3700,8.5300"], max_depots=2, runtime_s=1.0, workers=1)
    assert any(c["id"] == "custom:47.3700,8.5300" for c in r["candidates"])


def test_supermarket_defaults_and_access_floor(ctx):
    I, con = ctx
    stops, _ = design.build_stops(I, con, design.default_shippers(con), 0.1)
    sm = [s for s in stops if (s.shipper or "").startswith("retail_zurich:")]
    assert sm and all(s.service_min == 30 for s in sm)
    from cst import opendata
    in_zone = [s for s in sm if opendata.in_pedestrian_zone(s.lat, s.lon)]
    assert all(s.window[0] >= 5.0 for s in in_zone)                     # official pedestrian zones: 05:00
    assert all(s.window[0] >= 5.5 for s in sm if s.district == "kreis_4")   # Kreis 4 night-driving ban
    assert any(s.window[0] == 4.0 for s in sm if s.district not in ("kreis_1", "kreis_4"))


def test_ranking_splits_shared_stops_by_shipper(ctx):
    I, con = ctx
    r = design.design(I, con, shippers=["P1", "V1"], max_depots=1, runtime_s=1.0, workers=1)
    ids = {x["id"] for x in r["ranking"]["shippers"]}
    assert {"P1", "V1"} <= ids
    tot = sum(x["revenue"] for x in r["ranking"]["shippers"])
    assert tot == pytest.approx(r["best"]["revenue_day"], rel=1e-6)


def test_customer_selection(ctx):
    I, con = ctx
    stops, _ = design.build_stops(I, con, ["B1", "F1"], 0.1)
    some = [s.id.split("@")[0] for s in stops[:5]]
    inc = design.select_customers(stops, include=some)
    assert {s.id.split("@")[0] for s in inc} == set(some)
    exc = design.select_customers(stops, exclude=some)
    assert len(exc) == len(stops) - len(inc)
    k1 = design.select_customers(stops, districts=["kreis_1"])
    assert k1 and all(s.district == "kreis_1" for s in k1)
    req = design.select_customers(stops, require=[stops[0].id])
    assert req[0].required and not req[1].required


def test_design_api_rejects_empty_selection():
    from fastapi.testclient import TestClient
    from cst.api import app
    r = TestClient(app).post("/api/design", json={"shippers": ["B1"], "include_customers": ["nope"], "runtime_s": 1})
    assert r.status_code == 422
