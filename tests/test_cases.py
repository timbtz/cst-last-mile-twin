"""A second demand case loads from the agreed JSON format and runs through summary, portfolio and routing."""
import json

import pytest

from cst import cases, db, model, routing, scenario


@pytest.fixture(scope="module")
def con(tmp_path_factory):
    tmp = tmp_path_factory.mktemp("case")
    case = {
        "meta": {"title": "Test retail chain", "story": "Stores in Zurich fed from a DC next to a CST hub.",
                 "sources": [{"what": "test", "source": "fixture", "url": None, "licence": "n/a"}]},
        "sites": [{"id": "dc_test", "kind": "distribution_centre", "name": "Test DC", "lat": 47.37, "lon": 8.13, "feeds": "hub_suhr"},
                  {"id": "vendor_test", "kind": "vendor", "name": "Test vendor", "lat": 47.5, "lon": 7.6}],
        "upstream_flows": [{"from": "vendor_test", "to": "dc_test", "product": "dry goods", "temp_class": "ambient",
                            "eup_per_day": 40, "mode_today": "road", "confidence": "L", "basis": "fixture"}],
        "shippers": [{"id": "R1", "label": "Stores ambient", "sector": "retail", "origin_site": "dc_test", "temp_class": "ambient",
                      "windows": [[5.0, 8.0]], "service_min": 12, "night_ban": 1, "kg_per_rc": 150, "baseline_vehicle": "truck18_diesel",
                      "customers": [{"id": f"store{i}", "name": f"Store {i}", "lat": 47.37 + i * 0.002, "lon": 8.53 + i * 0.002,
                                     "district": "kreis_1", "rc_per_drop": 4} for i in range(6)]}],
    }
    path = tmp / "test_retail.json"
    path.write_text(json.dumps(case))
    dbp = tmp / "cst.db"
    db.build(dbp)
    c = db.connect(dbp)
    scenario_hub = c.execute("SELECT COUNT(*) FROM node WHERE id=?", (scenario.DIST_HUB,)).fetchone()[0]
    if not scenario_hub:                                  # geodata absent in a clean checkout: add the fallback hub
        h = scenario.HUBS[1]
        c.execute("INSERT INTO node (id, kind, label, lat, lon, attrs_json, origin) VALUES (?,?,?,?,?,?,?)",
                  (h["id"], h["kind"], h["label"], h["lat"], h["lon"], "{}", h["origin"]))
    info = cases.load(c, path)
    assert info["case_id"] == "test_retail"
    return c


def test_case_is_separate_and_summarised(con):
    s = scenario.summary(con, "test_retail")
    assert len(s["shippers"]) == 1 and s["total_drops"] == 6 and s["total_rc"] == pytest.approx(24)
    assert any(c["case_id"] == "test_retail" for c in cases.list_cases(con))
    assert con.execute("SELECT COUNT(*) FROM upstream_flow WHERE case_id='test_retail'").fetchone()[0] == 1


def test_case_baseline_uses_its_own_vehicle_and_night_ban(con):
    seg = scenario.segments(con, "test_retail")
    assert seg[0]["vehicle"] == "truck18_diesel" and seg[0]["night_ban"] == 1 and seg[0]["kg_per_eup"] == 300
    p = scenario.portfolio(model.load_inputs(con), con, case_id="test_retail")
    assert p["eup_per_day"] == pytest.approx(12)


def test_case_routes(con):
    I = model.load_inputs(con)
    depot, stops = scenario.routing_instance(con, ["test_retail:R1"])
    r = routing.solve(depot, stops, routing.fleet_from_inputs(I, {"van35_bev": 6}, shift=(4.0, 12.0)), runtime_s=0.5)
    assert r.feasible and not r.unserved
