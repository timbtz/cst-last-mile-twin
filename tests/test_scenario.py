"""Big Zurich scenario on a synthetic POI fixture: volumes must match docs/research/pharma-vaccine-scenario.md §8.2."""
import json
import math
import random

import pytest

from cst import db, model, routing, scenario


@pytest.fixture(scope="module")
def con(tmp_path_factory):
    tmp = tmp_path_factory.mktemp("zh")
    rng = random.Random(0)
    pois = []
    for kind, n in [("pharmacy", 130), ("bakery", 60), ("cafe", 120), ("restaurant", 500)]:
        for i in range(n):
            pois.append({"id": f"osm:node/{kind}{i}", "kind": kind, "name": f"{kind} {i}", "brand": None,
                         "lon": 8.54 + rng.uniform(-0.03, 0.03), "lat": 47.375 + rng.uniform(-0.02, 0.02), "district": "kreis_1"})
    path = tmp / "zurich.json"
    path.write_text(json.dumps({"meta": {}, "pois": pois}))
    dbp = tmp / "cst.db"
    db.build(dbp)
    c = db.connect(dbp)
    scenario.build(c, path=path)
    return c


def test_volumes_match_research_table(con):
    s = {r["shipper_id"]: r for r in scenario.summary(con)["shippers"]}
    assert s["P1"]["customers"] == 104 and s["P1"]["drops"] == 208 and s["P1"]["rc"] == pytest.approx(26)
    assert s["V1"]["customers"] == 104 and s["V1"]["rc"] == pytest.approx(1.56)
    assert s["B1"]["customers"] == 100 and s["B1"]["rc"] == pytest.approx(78)
    assert s["F1"]["customers"] == 300 and s["F1"]["rc"] == pytest.approx(120)
    total = scenario.summary(con)
    assert total["total_containers"] == pytest.approx(112.78, abs=0.01)     # research: ~112 slots/day
    assert total["total_drops"] == 712


def test_vaccines_go_to_the_same_pharmacies(con):
    p1 = {r[0] for r in con.execute("SELECT customer_node FROM demand WHERE shipper_id='P1'")}
    v1 = {r[0] for r in con.execute("SELECT customer_node FROM demand WHERE shipper_id='V1'")}
    assert p1 == v1


def test_bundling_merges_overlapping_drops(con):
    _, separate = scenario.routing_instance(con, ["P1", "V1", "B1", "F1"], bundle=False)
    depot, bundled = scenario.routing_instance(con, ["P1", "V1", "B1", "F1"], bundle=True)
    assert len(separate) == 712
    assert len(bundled) < len(separate)                       # P1 morning + V1 merge at every pharmacy
    assert sum(s.eup for s in bundled) == pytest.approx(sum(s.eup for s in separate))
    assert all(s.window[0] < s.window[1] for s in bundled)
    assert depot.id == scenario.DIST_HUB


def test_portfolio_is_finite_and_consistent(con):
    I = model.load_inputs(con)
    p = scenario.portfolio(I, con)
    assert p["eup_per_day"] == pytest.approx(112.78, abs=0.01)
    assert math.isfinite(p["mainhaul_max_per_eup"])
    assert p["chain_cost_chf_day"] == pytest.approx(sum(p["chain_parts_chf_day"].values()))


def test_vaccine_layer_routes_on_cargo_bikes(con):
    I = model.load_inputs(con)
    depot, stops = scenario.routing_instance(con, ["V1"])
    r = routing.solve(depot, stops, routing.fleet_from_inputs(I, {"cargobike_bev": 6}, shift=(4.0, 16.0)), runtime_s=1.0)
    assert r.feasible and not r.unserved


def test_microhubs_two_echelon_accounting(con):
    I = model.load_inputs(con)
    hubs = [{"id": "mh_a", "name": "A", "lat": 47.372, "lon": 8.543, "fleet": {"cargobike_bev": 8, "van35_bev": 6}},
            {"id": "mh_b", "name": "B", "lat": 47.385, "lon": 8.525, "fleet": {"cargobike_bev": 8, "van35_bev": 6}}]
    r = scenario.microhubs(I, con, "zurich", scenario.DIST_HUB, hubs, hour=6.0, runtime_s=1.0)
    feeder = sum(e["feeder_cost_chf"] for e in r["echelon1"])
    assert r["total_cost_chf_day"] == pytest.approx(r["echelon2"]["cost_chf"] + feeder + r["microhub_rent_chf_day"] + r["extra_handling_chf_day"])
    assert sum(e["eup"] for e in r["echelon1"]) == pytest.approx(r["eup_per_day"], rel=1e-6)
    assert set(r["assignment"].values()) <= {"mh_a", "mh_b"}


def test_traffic_profile_slows_rush_hour():
    from cst import assumptions
    assert assumptions.traffic_kmh(5) > assumptions.traffic_kmh(8) > assumptions.traffic_kmh(17)
    assert scenario.traffic_speeds(8)["cargobike"] == scenario.traffic_speeds(5)["cargobike"]


def test_compare_options_same_customers_three_ways(con):
    I = model.load_inputs(con)
    r = scenario.compare_options(I, con, "zurich", shippers=["B1", "V1", "P1"], runtime_s=1.0)
    assert [o["option"][0] for o in r["options"]] == ["A", "B", "C"]
    assert any(p["shipper"] == "P1+V1" for p in r["per_supplier"])          # vaccines ride with the pharma tour
    c = r["options"][2]
    assert c["cost_chf_day"] == pytest.approx(sum(c["parts_chf_day"].values()))
    assert r["mainhaul_max_vs_today"] == pytest.approx((r["options"][0]["cost_chf_day"] - c["chain_excl_mainhaul_chf_day"]) / r["eup_per_day"])


def test_bundling_steps(con):
    I = model.load_inputs(con)
    r = scenario.bundling(I, con, "zurich", runtime_s=0.5)
    assert r["order"][:2] == ["B1", "F1"] and len(r["steps"]) == 4
    first = r["steps"][0]
    assert first["cost_per_eup_separate"] == pytest.approx(first["cost_per_eup_bundled"])   # one shipper: nothing to bundle
    assert all(s["eup_per_day"] > 0 for s in r["steps"])


def test_road_baseline_gets_reefers_for_chilled_freight(con):
    I = model.load_inputs(con)
    r = scenario.compare_options(I, con, "zurich", shippers=["F1"], runtime_s=1.0)
    assert any(":reefer" in v for v in r["road_fleet"])
    assert r["options"][0]["feasible"]
