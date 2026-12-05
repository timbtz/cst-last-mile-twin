"""The constraint registry only references parameters and equations that exist."""
from fastapi.testclient import TestClient

from cst import constraints, db, model
from cst.api import app
from cst.equations import BY_KEY


def test_every_reference_exists():
    I = model.load_inputs(db.connect())
    for c in constraints.C:
        assert c["category"] in constraints.CATEGORIES, c["id"]
        for ref in c["refs"]:
            assert ref in I.params or ref in BY_KEY, f"{c['id']}: unknown reference {ref}"


def test_constraints_endpoint_and_table():
    res = TestClient(app).get("/api/constraints").json()
    assert len(res["constraints"]) == len(constraints.C) >= 30
    assert set(res["counts"]) <= {"hard", "parameter", "accounting", "not_yet"}
    rows = TestClient(app).get("/api/data/constraint_rule").json()
    assert {r["id"] for r in rows} == set(constraints.BY_ID)


def test_vehicle_matrix_rules():
    I = model.load_inputs(db.connect())
    m = constraints.vehicle_matrix(I, {"demand.kg_per_eup": 250})
    rows = {r["id"]: r for r in m["vehicles"]}
    assert rows["truck18_diesel"]["cells"]["night_ban"]["status"] == "conditional"
    assert rows["van35_bev"]["cells"]["night_ban"]["status"] == "exempt"
    assert rows["cargobike_bev"]["cells"]["city_access"]["status"] == "conditional"
    assert "0.5 EUP" in rows["cargobike_bev"]["cells"]["capacity"]["text"]
    assert rows["truck18_bev"]["cells"]["lsva"]["status"] == "exempt"
    for r in m["vehicles"]:
        for c in r["cells"].values():
            assert c["constraint"] is None or c["constraint"] in constraints.BY_ID
