from fastapi.testclient import TestClient

from cst.api import app

client = TestClient(app)


def test_meta_lists_parameters_equations_scenarios():
    m = client.get("/api/meta").json()
    keys = {p["key"] for p in m["parameters"]}
    assert {"demand.eup_per_day", "funicular.cycle_s", "road.price_factor"} <= keys
    assert any(e["key"] == "mainhaul.max_cost_per_eup" for e in m["equations"])
    assert {s["id"] for s in m["scenarios"]} >= {"base", "a1_works", "road_pricing_20"}


def test_evaluate_with_override_and_scenario():
    base = client.post("/api/evaluate", json={}).json()["results"]
    more = client.post("/api/evaluate", json={"overrides": {"road.price_factor": 1.2}}).json()["results"]
    scen = client.post("/api/evaluate", json={"scenario": "road_pricing_20"}).json()["results"]
    assert more["mainhaul_max_per_eup"] > base["mainhaul_max_per_eup"]
    assert scen["mainhaul_max_per_eup"] == more["mainhaul_max_per_eup"]


def test_rejects_unknown_parameter_and_choice():
    assert client.post("/api/evaluate", json={"overrides": {"nope": 1}}).status_code == 422
    assert client.post("/api/evaluate", json={"choices": {"road_vehicle": "rocket"}}).status_code == 422


def test_schema_and_data_endpoints():
    tables = {t["table"]: t for t in client.get("/api/schema").json()}
    assert tables["vehicle_type"]["rows"] == 7
    rows = client.get("/api/data/surcharge").json()
    assert len(rows) == 16
    assert client.get("/api/data/sqlite_master").status_code == 404


def test_concurrent_requests_do_not_share_a_connection():
    from concurrent.futures import ThreadPoolExecutor
    paths = ["/api/cases", "/api/constraints", "/api/schema", "/api/data/vehicle_type"] * 6
    with ThreadPoolExecutor(max_workers=12) as ex:
        codes = list(ex.map(lambda p: client.get(p).status_code, paths))
    assert codes == [200] * len(paths)
