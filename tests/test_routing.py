import random

import pytest
from fastapi.testclient import TestClient

from cst import db, model, routing
from cst.api import app


@pytest.fixture(scope="module")
def I():
    return model.load_inputs(db.connect())


def _instance(n=8, eup=2.0):
    rng = random.Random(3)
    hub = routing.Place("hub", "hub", 47.385, 8.517)
    stops = [routing.Stop(f"s{i}", f"s{i}", 47.377 + rng.uniform(-0.01, 0.01), 8.54 + rng.uniform(-0.015, 0.015),
                          eup=eup, kg=250, window=(4.0, 7.0)) for i in range(n)]
    return hub, stops


def test_all_pallets_delivered_before_deadline(I):
    hub, stops = _instance()
    r = routing.solve(hub, stops, routing.fleet_from_inputs(I, {"van35_bev": 4}), runtime_s=0.5)
    assert r.feasible and not r.unserved
    assert sum(rt["eup"] for rt in r.routes) == pytest.approx(sum(s.eup for s in stops))
    assert all(rt["last_delivery_h"] <= 7.0 + 1e-6 for rt in r.routes)


def test_cargo_bikes_split_multi_pallet_stops(I):
    hub, stops = _instance(n=4, eup=2.0)
    r = routing.solve(hub, stops, routing.fleet_from_inputs(I, {"cargobike_bev": 8}), runtime_s=1.0)
    assert r.feasible and not r.unserved
    assert all(rt["trips"] >= 1 for rt in r.routes)
    # 250 kg pallets exceed a CH-legal cargo bike's ~165 kg payload: one roll container (½ EUP) per trip
    assert routing.auto_order_eup(stops, routing.fleet_from_inputs(I, {"cargobike_bev": 1})) == 0.5
    assert sum(rt["trips"] for rt in r.routes) >= 16


def test_route_cost_uses_data_pack_rates(I):
    hub, stops = _instance(n=3)
    r = routing.solve(hub, stops, routing.fleet_from_inputs(I, {"van35_bev": 2}), runtime_s=0.3)
    v = I.vehicles["van35_bev"]
    for rt in r.routes:
        assert rt["cost_chf"] == pytest.approx(rt["distance_km"] * v["var_chf_per_km"] + rt["duration_h"] * v["fix_chf_per_h"])


def test_route_endpoint_demo():
    res = TestClient(app).post("/api/route", json={"demo_stops": 6, "runtime_s": 0.3}).json()
    assert res["data_label"] == "illustrative" and res["feasible"]
    assert len(res["stops"]) == 6 and res["routes"]


def test_small_chilled_delivery_requires_refrigerated_space(I):
    hub, stops = _instance(n=1, eup=0.1)
    stops[0].temp_class = "chilled_2_8"
    stops[0].required = False
    stops[0].prize_chf = 1_000
    for vehicle, delivered in [("van35_bev", 0), ("van35_bev:reefer", 0.1)]:
        plan = routing.solve(hub, stops, routing.fleet_from_inputs(I, {vehicle: 1}), runtime_s=0.2)
        assert plan.feasible
        assert sum(route["eup"] for route in plan.routes) == pytest.approx(delivered)



@pytest.mark.parametrize("vehicle,exempt,expected", [
    ("truck18_bev", False, False), ("truck18_diesel", False, False),
    ("truck18_bev", True, True), ("van35_bev", False, True),
])
def test_pre_five_departure_requires_light_vehicle_or_qualifying_load(I, vehicle, exempt, expected):
    hub, stops = _instance(n=1, eup=0.5)
    stops[0].night_exempt = exempt
    stops[0].window = (4, 4.9)
    fleet = routing.fleet_from_inputs(I, {vehicle: 1}, shift=(4, 7))
    result = routing.solve(hub, stops, fleet, runtime_s=0.2)
    assert result.feasible is expected
    if expected:
        assert result.routes[0]["start_h"] < 5
