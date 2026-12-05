"""Network design: prize-collecting multi-depot routing inside a greedy depot search."""
import pytest

from cst import db, design, model, routing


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
    demand = r["demand"]
    assert demand["offered_eup"] == pytest.approx(sum(s["eup_per_day"] for s in r["segments"]))
    assert demand["offered_eup"] == pytest.approx(demand["screened_eup"] + demand["eligible_unrouted_eup"] + b["eup_per_day"])
    served = {row["id"]: row["eup"] for row in r["ranking"]["shippers"]}
    for seg in r["segments"]:
        assert seg["screened_eup"] + seg["unrouted_eup"] + served[seg["id"]] == pytest.approx(seg["eup_per_day"])
    assert sum(s["screened_eup"] for s in r["segments"]) == pytest.approx(demand["screened_eup"])
    assert set(r["deliverables"]) == {"tco", "operations", "revenue", "pilot"}
    assert r["iterations"][0]["step"] == 1 and len(r["iterations"][0]["tried"]) >= 1


def test_depot_capacity_and_partial_delivery_accounting(ctx):
    I, _ = ctx
    site = {"id": "hub", "name": "Hub", "kind": "cst_hub", "role": "cst_hub",
            "lat": 47.39, "lon": 8.51, "area_m2": 25, "capacity_eup_day": 10,
            "capex_chf": 0, "rent_chf_year": 0, "location": "city centre"}
    depot = routing.Place("hub", "Hub", site["lat"], site["lon"])
    stops = [
        routing.Stop("must", "Required stop", 47.391, 8.51, eup=6, prize_chf=600, required=True),
        routing.Stop("optional", "Optional stop", 47.392, 8.51, eup=8, prize_chf=800, required=False),
    ]
    fleet = [routing.FleetType("truck", "Truck", 3, 10, 5_000, 1, 10, 30)]
    res = design._solve_job(([site], [depot], stops, fleet, 0.4, 1))
    plan = design.evaluate_config(I, I.params, [site], stops, res, 10)
    assert plan["feasible"]
    assert plan["delivered_eup_by_stop"] == pytest.approx({"must": 6, "optional": 4})
    assert plan["depots"][0]["throughput_eup"] == pytest.approx(10)
    assert plan["eup_per_day"] == pytest.approx(sum(r["eup"] for r in plan["routes"]))
    assert plan["revenue_day"] == pytest.approx(1_000)
    assert plan["costs_day"]["mainhaul"] == pytest.approx(10 * I.params["mainhaul.price_chf_eup"])


def test_feeder_volume_uses_city_hub_capacity():
    per = {"city": {"eup": 6}, "micro": {"eup": 4}}
    assert design.depot_throughput(per, {"micro": "city"}) == {"city": 10, "micro": 4}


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
    r = design.design(I, con, shippers=["P1", "V1"], max_depots=1, runtime_s=1.0, workers=1, shipper_premiums={"V1": 5.0})
    ids = {x["id"] for x in r["ranking"]["shippers"]}
    assert {"P1", "V1"} <= ids
    tot = sum(x["revenue"] for x in r["ranking"]["shippers"])
    assert tot == pytest.approx(r["best"]["revenue_day"], rel=1e-6)
    fees = r["deliverables"]["revenue"]["premium_day"]
    vaccines = next(x for x in r["ranking"]["shippers"] if x["id"] == "V1")
    assert fees == pytest.approx(5 * vaccines["eup"])
    prices = {s["id"]: s["today_cost_per_eup"] for s in r["segments"]}
    assert vaccines["revenue"] == pytest.approx(vaccines["eup"] * (0.9 * prices["V1"] + 5))
    stops, _ = design.build_stops(I, con, ["P1", "V1"], 0.1)
    road_day, _, _, _ = design.matched_road(I, con, stops, r["best"])
    tco = r["deliverables"]["tco"]
    assert tco["road_today_per_eup"] == pytest.approx(road_day / r["best"]["eup_per_day"])
    assert tco["mainhaul_max_per_eup"] == pytest.approx(tco["road_today_per_eup"] - tco["hub_chain_excl_mainhaul_per_eup"])
    fixed = sum(r["best"]["costs_day"][k] for k in ("depot_rent", "depot_capital"))
    assert sum(t["contribution"] for t in r["best"]["routes"]) - fixed == pytest.approx(r["best"]["profit_day"])
    assert sum(x["contribution"] for x in r["ranking"]["served_stops"].values()) == pytest.approx(r["best"]["profit_day"])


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


def test_volume_objective_serves_more_and_reports_breakeven(ctx):
    I, con = ctx
    ship = ["B1", "retail_zurich:LIDL"]
    prof = design.design(I, con, shippers=ship, max_depots=1, runtime_s=1.0, workers=1)
    vol = design.design(I, con, shippers=ship, max_depots=1, runtime_s=1.0, workers=1, objective="volume")
    assert vol["best"]["eup_per_day"] >= prof["best"]["eup_per_day"]
    b = vol["best"]
    assert b["mainhaul_breakeven_per_eup"] == pytest.approx(I.params["mainhaul.price_chf_eup"] + b["profit_day"] / b["eup_per_day"])


def test_exact_depots_opens_that_many(ctx):
    I, con = ctx
    r = design.design(I, con, shippers=["V1"], exact_depots=2, max_depots=2, runtime_s=1.0, workers=1)
    assert len(r["best"]["depots"]) == 2


def test_pitch_carbon_accounting_and_fixed_quotes(ctx):
    I, con = ctx
    args = dict(shippers=["P1", "V1"], max_depots=1, runtime_s=1.0, workers=1,
                road_uplift=0.2, carbon_chf_t=100)
    run = design.design(I, con, **args)
    t = run["deliverables"]["tco"]
    b = run["best"]
    assert t["road_today_per_eup"] == pytest.approx(t["road_base_per_eup"] * 1.2 + t["road_co2_per_eup"] * 0.1)
    assert b["costs_day"]["carbon"] == pytest.approx(b["chain_co2_kg"] * 0.1)
    original = design.segment_prices(I, con, args["shippers"])
    repriced = design.segment_prices(I, con, args["shippers"], road_uplift=0.2, carbon_chf_t=100)
    for segment in run["segments"]:
        assert segment["price_per_eup"] == pytest.approx(0.9 * original[segment["id"]])
        assert repriced[segment["id"]] > original[segment["id"]]
    linked = design.design(I, con, reprice=True, **args)
    for segment in linked["segments"]:
        assert segment["price_per_eup"] == pytest.approx(0.9 * repriced[segment["id"]])
    fixed = b["costs_day"]["depot_rent"] + b["costs_day"]["depot_capital"]
    assert sum(r["contribution"] for r in b["routes"]) - fixed == pytest.approx(b["profit_day"])


def test_no_deliveries_has_no_per_pallet_verdict(ctx):
    from dataclasses import replace

    I, con = ctx
    expensive = replace(I, params={**I.params, "mainhaul.price_chf_eup": 10000})
    run = design.design(expensive, con, shippers=["B1"], max_depots=1, workers=1)
    assert run["best"]["eup_per_day"] == 0
    assert run["best"]["profit_day"] < 0
    assert run["deliverables"]["tco"]["mainhaul_max_per_eup"] is None
    assert run["deliverables"]["operations"]["hub_staff_hours"] == 0
