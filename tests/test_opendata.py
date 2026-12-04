"""Contract tests for the Open Data Zürich files in web/data/opendata/ (built by scripts/opendata/build_*.py).

Re-run:  uv run pytest tests/test_opendata.py -q
Rebuild: uv run --with pyarrow python scripts/opendata/build_all.py [--refresh]
"""

from __future__ import annotations

import datetime as dt
import json
import math
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
OD = ROOT / "web" / "data" / "opendata"
ZH = ROOT / "web" / "data" / "geo" / "zurich.json"
KREISE = {f"kreis_{i}" for i in range(1, 13)}
FILES = ["gastro.json", "employment.json", "population.json", "traffic_counts.json", "goods_traffic.json",
         "zones.json", "pharmacies.json", "firm_survey.json"]
META_KEYS = {"title", "publisher", "url", "licence", "retrieved", "records", "notes"}
MAX_BYTES = 2_000_000


def load(name):
    return json.loads((OD / name).read_text(encoding="utf-8"))


@pytest.fixture(scope="module")
def bbox():
    x0, y0, x1, y1 = json.loads(ZH.read_text(encoding="utf-8"))["meta"]["bbox"]
    eps = 1e-4
    return x0 - eps, y0 - eps, x1 + eps, y1 + eps


def in_bbox(lon, lat, bb):
    return bb[0] <= lon <= bb[2] and bb[1] <= lat <= bb[3]


def five_decimals(v):
    return math.isclose(v * 1e5, round(v * 1e5), abs_tol=1e-6)


def check_point(obj, bb, *, district_required=True):
    assert isinstance(obj["lon"], float) and isinstance(obj["lat"], float)
    assert in_bbox(obj["lon"], obj["lat"], bb), obj
    assert five_decimals(obj["lon"]) and five_decimals(obj["lat"])
    if district_required:
        assert obj["district"] in KREISE, obj
    else:
        assert obj["district"] is None or obj["district"] in KREISE


# --------------------------------------------------------------------------- all files


@pytest.mark.parametrize("name", FILES)
def test_file_exists_small_and_has_meta(name):
    path = OD / name
    assert path.exists(), f"missing {path}; run scripts/opendata/build_all.py"
    assert 0 < path.stat().st_size < MAX_BYTES
    doc = load(name)
    m = doc["meta"]
    assert META_KEYS <= set(m), META_KEYS - set(m)
    assert m["title"] and m["publisher"] and m["licence"]
    assert m["url"].startswith("https://")
    dt.date.fromisoformat(m["retrieved"])
    assert isinstance(m["records"], int) and m["records"] > 0
    assert isinstance(m["notes"], list) and m["notes"]


@pytest.mark.parametrize("name", [f for f in FILES if f != "pharmacies.json"])
def test_open_licence(name):
    assert "CC0" in load(name)["meta"]["licence"]


# --------------------------------------------------------------------------- gastro


def test_gastro(bbox):
    d = load("gastro.json")
    items = d["items"]
    assert len(items) == d["meta"]["records"] == d["counts"]["total"]
    assert 3000 < len(items) < 5000
    assert len({i["id"] for i in items}) == len(items)
    allowed = {"restaurant", "cafe", "bar", "hotel", "canteen", "institution", "takeaway", "bakery", "supermarket",
               "butcher", "wine_shop", "kiosk", "fuel_station", "nightclub", "event_venue", "shop", "other"}
    for i in items:
        assert {"id", "name", "type", "segment", "licence", "lon", "lat", "district"} <= set(i)
        assert i["type"] in allowed and i["segment"] in {"horeca", "retail", "other"}
        assert i["licence"]
        check_point(i, bbox)
    c = d["counts"]
    assert sum(c["by_district"].values()) == len(items)
    assert set(c["by_district"]) == KREISE
    assert c["by_type"]["restaurant"] > 1000
    assert c["horeca_per_km2_by_district"]["kreis_1"] == max(c["horeca_per_km2_by_district"].values())
    assert d["osm_comparison"]["ratio"] > 1  # OSM undercounts licensed outlets
    hist = d["history"]["total_by_year"]
    assert len(hist) >= 10 and all(v > 1500 for v in hist.values())


# --------------------------------------------------------------------------- employment


def test_employment():
    d = load("employment.json")
    sectors = d["sectors"]
    for code in ("0", "47", "471", "56", "561", "86", "G", "I", "Q"):
        assert code in sectors, code
    assert set(d["districts"]) == KREISE
    city = d["citywide"]
    assert 400_000 < city["0"][1] < 700_000
    for area in [city, *d["districts"].values(), *(q["values"] for q in d["quarters"])]:
        for vals in area.values():
            assert len(vals) == 3
            assert all(v is None or (isinstance(v, int) and v >= 0) for v in vals)
    district_sum = sum(v["0"][1] for v in d["districts"].values())
    assert 0.95 * city["0"][1] <= district_sum <= city["0"][1]
    assert len(d["quarters"]) == 34
    assert {q["district"] for q in d["quarters"]} == KREISE
    assert d["districts"]["kreis_1"]["56"][1] > d["districts"]["kreis_12"]["56"][1]
    assert len(d["trend_citywide_employees"]["0"]) >= 10


# --------------------------------------------------------------------------- population


def test_population():
    d = load("population.json")
    assert set(d["districts"]) == KREISE
    total = sum(v["population"] for v in d["districts"].values())
    assert total == d["total"]
    assert 400_000 < total < 550_000
    assert len(d["quarters"]) == 34
    assert sum(q["population"] for q in d["quarters"]) == total
    assert all(q["district"] in KREISE for q in d["quarters"])
    assert all(v["density_per_km2"] > 0 for v in d["districts"].values())
    assert d["year"] >= 2024


# --------------------------------------------------------------------------- traffic


def test_traffic_counts(bbox):
    d = load("traffic_counts.json")
    st = d["stations"]
    assert len(st) > 100 and len(st) == d["meta"]["records"]
    assert len({s["id"] for s in st}) == len(st)
    for s in st:
        check_point(s, bbox, district_required=False)
        prof = s["weekday_veh_h"]
        assert len(prof) == 24 and all(isinstance(v, int) and v >= 0 for v in prof)
        assert s["weekday_daily"] == sum(prof) > 0
        assert 0 <= s["peak_hour"] < 24
    assert sum(s["district"] is not None for s in st) / len(st) > 0.95
    cp = d["city_profile"]
    for key in ("weekday_index_peak", "saturday_index_peak", "sunday_index_peak"):
        v = cp[key]
        assert len(v) == 24 and max(v) == 1.0 and min(v) >= 0
    mean_idx = cp["weekday_index_mean"]
    assert len(mean_idx) == 24 and abs(sum(mean_idx) / 24 - 1) < 0.01
    wi = cp["weekday_index_peak"]
    assert wi[3] < 0.2 and wi[8] > 0.6 and wi[17] > 0.8  # night trough, morning and evening peaks
    assert set(d["by_district"]) == KREISE


def test_goods_traffic(bbox):
    d = load("goods_traffic.json")
    site = d["site"]
    check_point(site, bbox)
    wk = d["profiles"]["weekday"]
    assert wk["days"] > 200
    for g in ("car", "van", "truck"):
        assert len(wk["veh_h"][g]) == 24 and all(v >= 0 for v in wk["veh_h"][g])
    assert all(v is None or 0 <= v <= 1 for v in wk["goods_share"])
    s = d["summary"]
    assert max(s["weekday_van_index_peak"]) == 1.0
    assert 0 < s["weekday_van_share"] < 0.5 and 0 < s["weekday_truck_share"] < 0.2
    assert s["van_peak_hour"] < s["car_peak_hour"]  # vans peak in the morning delivery window


# --------------------------------------------------------------------------- zones


def test_zones(bbox):
    d = load("zones.json")
    zones = d["zones"]
    kinds = {z["kind"] for z in zones}
    assert {"pedestrian", "meeting", "t30"} <= kinds
    assert d["counts"]["zones_by_kind"]["pedestrian"] >= 1
    for z in zones:
        assert z["district"] in KREISE and set(z["districts"]) <= KREISE
        assert z["max_kmh"] in (0, 20, 30)
        assert z["polygons"]
        for poly in z["polygons"]:
            for ring in poly:
                assert len(ring) >= 4 and ring[0] == ring[-1]
                for lon, lat in ring:
                    assert in_bbox(lon, lat, bbox)
                    assert five_decimals(lon) and five_decimals(lat)
    assert d["loading_spots"]
    for p in d["loading_spots"]:
        check_point(p, bbox)
    rules = d["delivery_rules"]
    assert any(r["applies_to"] == "pedestrian" and r["window"] for r in rules)
    assert all(r["source"] and r["retrieved"] for r in rules)
    assert set(d["kerbside_parking_by_district"]) == KREISE


# --------------------------------------------------------------------------- pharmacies


def test_pharmacies(bbox):
    d = load("pharmacies.json")
    off = d["official"]
    assert 80 <= off["city_total"] <= 150
    assert str(off["year"]) in off["city_by_year"]
    zh = json.loads(ZH.read_text(encoding="utf-8"))
    assert d["osm"]["total"] == zh["counts"]["pharmacy"]["total"]
    assert set(d["by_district"]) == KREISE
    est = sum(v["estimated_official"] for v in d["by_district"].values())
    assert abs(est - off["city_total"]) < 1
    sites = d["health_sites"]
    assert sites and {"hospital", "care_centre"} <= {s["kind"] for s in sites}
    for s in sites:
        check_point(s, bbox)


# --------------------------------------------------------------------------- firm survey


def test_firm_survey():
    d = load("firm_survey.json")
    h = d["headline"]
    assert 0 < h["goods_handling_important_share"] < 1
    assert 1 <= h["goods_handling_rating_mean"] <= 6
    q = d["questions"]["goods_handling"]
    assert q["all"]["n"] == d["meta"]["records"] > 1000
    assert set(q["by_district"]) <= KREISE
