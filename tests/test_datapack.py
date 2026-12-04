"""The normalized DB and our equations must reproduce every number the data pack computes itself."""
import math

import pytest

from cst import db, model
from cst.equations import BY_KEY, REGISTRY
from cst.ingest import datapack


@pytest.fixture(scope="module")
def con(tmp_path_factory):
    path = tmp_path_factory.mktemp("db") / "cst.db"
    db.build(path)
    return db.connect(path)


@pytest.fixture(scope="module")
def I(con):
    return model.load_inputs(con)


@pytest.fixture(scope="module")
def sheets():
    return datapack.load_sheets(db.RAW / "cst_datapack")


def test_vehicle_rates_internally_consistent(con):
    rows = con.execute("SELECT * FROM vehicle_type WHERE origin='cst'").fetchall()
    assert len(rows) == 6
    for v in rows:
        # total per hour = fix + var * km/h ; total per km = var + fix * h/km. The sheet prints var to 2 decimals,
        # so var * (km/h) carries up to 0.005 * 39 km/h ~ 0.2 CHF/h of rounding.
        assert v["total_chf_per_h"] == pytest.approx(v["fix_chf_per_h"] + v["var_chf_per_km"] * v["km_per_year"] / v["hours_per_year"], abs=0.2)
        assert v["total_chf_per_km"] == pytest.approx(v["var_chf_per_km"] + v["fix_chf_per_h"] * v["hours_per_year"] / v["km_per_year"], abs=0.01)


def test_road_sheet_matches_vehicle_sheet(con, sheets):
    sh = sheets["road"]
    _, rows = sh.table("Fahrzeug", min_filled=4)
    for r in rows:
        vid = datapack.VEHICLES[r.get(0)][0]
        v = con.execute("SELECT * FROM vehicle_type WHERE id=?", (vid,)).fetchone()
        assert (v["payload_t"], v["var_chf_per_km"], v["fix_chf_per_h"]) == tuple(datapack.num(r.get(i)) for i in (1, 2, 3))


def test_tour_example_reproduced(I, sheets):
    ex = datapack.tour_example(sheets["vehicles"])
    v = I.vehicles[ex["vehicle_id"]]
    cost = ex["distance_km"] * v["var_chf_per_km"] + ex["duration_h"] * v["fix_chf_per_h"]
    assert cost == pytest.approx(ex["tour_cost_chf"], abs=0.01)
    assert cost / ex["eup"] == pytest.approx(ex["cost_per_eup_chf"], abs=0.01)


def test_handling_sums(I, sheets):
    totals = datapack.handling_totals(sheets["handling"])
    lo = model.handling_per_step(I, 0, True), model.handling_per_step(I, 1, True)
    ex = model.handling_per_step(I, 0, False), model.handling_per_step(I, 1, False)
    assert lo == pytest.approx(totals["full"])
    assert ex == pytest.approx(totals["full_excl_building"])
    direct = [c for c in I.handling_components if c["cost_group"] == "direct"]
    assert sum(c["low_chf_eup"] for c in direct) == pytest.approx(totals["direct"][0])


def _trace(result, key, scope=None):
    vals = [e["value"] for e in result["trace"] if e["key"] == key and (scope is None or e["scope"] == scope)]
    assert vals, key
    return vals[0]


def test_derived_values_match_sheet(I, con):
    r = model.evaluate(I)
    derived = {row["key"]: row["value"] for row in con.execute("SELECT key, value FROM parameter WHERE origin='derived'")}
    assert _trace(r, "staff.hub.cost_chf_h") == pytest.approx(derived["staff.hub.cost_chf_h"], abs=0.01)
    assert _trace(r, "funicular.containers_per_h_dir") == pytest.approx(1800)
    assert _trace(r, "funicular.speed_kmh") == pytest.approx(derived["funicular.speed_kmh"])
    assert 60 / _trace(r, "funicular.speed_kmh") == pytest.approx(derived["funicular.transit_min_per_km"], abs=0.05)
    assert _trace(r, "hub.build.annuity_factor") == pytest.approx(0.0505, abs=0.0001)
    assert _trace(r, "hub.build.capital_cost_m2_year", "land") == pytest.approx(149, abs=0.5)
    assert _trace(r, "hub.build.capital_cost_m2_year", "city") == pytest.approx(156, abs=0.5)
    assert _trace(r, "road.fuel_surcharge") == pytest.approx(0.08)


@pytest.mark.parametrize("price,expected", [(1.64, 0.0), (2.315, 0.08), (2.40, 0.08), (2.41, 0.09), (1.50, 0.0)])
def test_fuel_surcharge_table(I, price, expected):
    r = model.evaluate(I, {"road.diesel_price_chf_l": price})
    assert _trace(r, "road.fuel_surcharge") == pytest.approx(expected)


def test_surcharges_parsed(con):
    s = {r["id"]: r for r in con.execute("SELECT * FROM surcharge")}
    assert len(s) == 16
    assert s["congestion"]["value"] == pytest.approx(0.0728) and s["congestion"]["kind"] == "pct_freight"
    assert s["floor_delivery"]["min_chf"] == 30 and s["dangerous_goods"]["max_chf"] == 55
    assert s["off_hours"]["kind"] == "pct_hourly_rate" and s["fuel_diesel"]["diesel_only"] == 1


def test_every_value_has_provenance(con):
    for table in ("parameter", "vehicle_type", "surcharge", "hub_rent", "handling_cost_component", "handling_rate", "emission_factor"):
        bad = con.execute(f"SELECT COUNT(*) FROM {table} WHERE origin IS NULL "
                          f"OR (origin != 'assumption' AND source_ref IS NULL)").fetchone()[0]
        assert bad == 0, table
    # CST data and own assumptions stay separate
    assert con.execute("SELECT COUNT(*) FROM parameter WHERE origin='assumption' AND source_ref LIKE '%!%'").fetchone()[0] == 0


def test_equation_registry_matches_model(I):
    r = model.evaluate(I)
    traced = {e["key"] for e in r["trace"]}
    assert traced == set(BY_KEY), f"not evaluated: {set(BY_KEY) - traced}"
    assert len(REGISTRY) == len(BY_KEY)


def test_what_if_directions(I):
    base = model.evaluate(I)["results"]
    works = model.evaluate(I, {"road.linehaul_delay_min": 60})["results"]
    pricing = model.evaluate(I, {"road.price_factor": 1.2})["results"]
    assert works["hub_cost_excl_mainhaul_per_eup"] == pytest.approx(base["hub_cost_excl_mainhaul_per_eup"])
    assert works["mainhaul_max_per_eup"] > base["mainhaul_max_per_eup"]
    assert pricing["mainhaul_max_per_eup"] > base["mainhaul_max_per_eup"]
    assert works["road_transit_min"] > base["road_transit_min"]


def test_infeasible_road_is_flagged_not_inflated(I):
    # non-food freight: the truck may only leave at 05:00, and road works add 150 min -> cannot reach 07:00
    r = model.evaluate(I, {"road.night_ban_applies": 1, "road.linehaul_delay_min": 150})
    assert r["results"]["road_on_time"] is False
    assert any("late" in w for w in r["warnings"])
    assert math.isfinite(r["results"]["road_cost_per_eup"]) and r["results"]["road_cost_per_eup"] < 200


def test_sensitivity_and_volume_curve(I):
    s = model.sensitivity(I)
    assert s[0]["metric"] == "mainhaul_max_per_eup" and len(s) > 10
    assert all(row["swing"] >= s[i + 2]["swing"] for i, row in enumerate(s[1:-1]))
    curve = model.volume_curve(I)
    assert [c["eup_per_day"] for c in curve] == sorted(c["eup_per_day"] for c in curve)
