"""Contract tests for the geodata files in web/data/geo/ (built by scripts/geo/build_*.py).

Re-run:  uv run pytest tests/test_geo.py -q
"""

from __future__ import annotations

import datetime as dt
import json
import math
import re
from collections import defaultdict, deque
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
GEO = ROOT / "web" / "data" / "geo"
CH_PATH = GEO / "switzerland.json"
ZH_PATH = GEO / "zurich.json"

NODE_KINDS = {"city", "consolidation_hub", "distribution_hub", "junction"}
EDGE_MODES = {"road", "rail", "cst"}
EDGE_STATUS = {"existing", "planned_first_section", "planned_network"}
HUB_IDS = {
    "hub_niederbipp", "hub_neuendorf", "hub_haerkingen", "hub_rickenbach", "hub_suhr", "hub_schafisheim",
    "hub_spreitenbach", "hub_urdorf", "hub_zurich_zentrum_nord", "hub_zurich_zentrum_sued", "hub_zurich_oerlikon",
    "hub_zurich_nord", "hub_zurich_ost",
}
CONSOLIDATION = {"hub_niederbipp", "hub_neuendorf", "hub_haerkingen", "hub_rickenbach", "hub_suhr",
                 "hub_schafisheim", "hub_spreitenbach", "hub_urdorf"}
CITY_IDS = {"zurich", "geneve", "basel", "lausanne", "bern", "winterthur", "luzern", "st_gallen", "lugano", "biel",
            "bellinzona", "neuchatel", "thun", "chur", "fribourg", "schaffhausen", "la_chaux_de_fonds", "sion", "zug"}
POI_KINDS = {"pharmacy", "bakery", "cafe", "restaurant", "supermarket", "hospital", "wholesale"}
KREISE = [f"kreis_{i}" for i in range(1, 13)]


def hav_km(a, b):
    lon1, lat1, lon2, lat2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    h = math.sin((lat2 - lat1) / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin((lon2 - lon1) / 2) ** 2
    return 2 * 6371.0088 * math.asin(math.sqrt(h))


def poly_km(coords):
    return sum(hav_km(a, b) for a, b in zip(coords, coords[1:]))


def is_num(x):
    return isinstance(x, (int, float)) and not isinstance(x, bool) and math.isfinite(x)


def check_point(p, ndigits=5):
    assert isinstance(p, list) and len(p) == 2 and all(is_num(v) for v in p), p
    for v in p:
        assert round(v, ndigits) == v, f"coordinate not rounded to {ndigits} decimals: {p}"


def check_ring(ring, bbox=None, pad=0.0):
    assert isinstance(ring, list) and len(ring) >= 4, "ring needs >= 4 points"
    assert ring[0] == ring[-1], "ring must be closed"
    for p in ring:
        check_point(p)
        if bbox:
            assert bbox[0] - pad <= p[0] <= bbox[2] + pad and bbox[1] - pad <= p[1] <= bbox[3] + pad, p


def check_meta(meta):
    assert set(meta) >= {"generated", "crs", "bbox", "sources", "notes"}
    dt.date.fromisoformat(meta["generated"][:10])
    assert meta["crs"] == "WGS84 lon/lat"
    bb = meta["bbox"]
    assert len(bb) == 4 and all(is_num(v) for v in bb) and bb[0] < bb[2] and bb[1] < bb[3]
    assert meta["sources"], "sources must not be empty"
    for s in meta["sources"]:
        assert set(s) >= {"what", "source", "url", "licence"}
        assert all(isinstance(s[k], str) and s[k] for k in ("what", "source", "url", "licence"))
    assert isinstance(meta["notes"], list) and all(isinstance(n, str) for n in meta["notes"])


# --------------------------------------------------------------------------- switzerland.json


@pytest.fixture(scope="module")
def ch():
    assert CH_PATH.exists(), f"{CH_PATH} missing - run scripts/geo/build_switzerland.py"
    return json.loads(CH_PATH.read_text(encoding="utf-8"))


def test_ch_size():
    assert CH_PATH.stat().st_size < 400 * 1024


def test_ch_top_level_and_meta(ch):
    assert set(ch) == {"meta", "outline", "lakes", "cities", "nodes", "edges"}
    check_meta(ch["meta"])
    bb = ch["meta"]["bbox"]
    assert 5.8 < bb[0] < 6.1 and 45.7 < bb[1] < 45.9 and 10.4 < bb[2] < 10.6 and 47.7 < bb[3] < 47.9
    notes = " ".join(ch["meta"]["notes"])
    assert "22.09.2025" in notes, "CST pause must be mentioned"
    assert "schematic" in notes.lower()


def test_ch_outline(ch):
    assert ch["outline"]
    bb = ch["meta"]["bbox"]
    for ring in ch["outline"]:
        check_ring(ring, bb)
    assert max(len(r) for r in ch["outline"]) > 200


def test_ch_lakes(ch):
    lakes = ch["lakes"]
    assert len(lakes) >= 8
    names = [lake["name"] for lake in lakes]
    assert len(set(names)) == len(names)
    for must in ("Lake Geneva", "Lake Constance", "Lake Neuchâtel", "Lake Lucerne", "Lake Zurich", "Lake Maggiore"):
        assert must in names
    for lake in lakes:
        assert set(lake) == {"name", "rings"} and lake["rings"]
        for ring in lake["rings"]:
            check_ring(ring, ch["meta"]["bbox"], pad=0.5)


def test_ch_cities(ch):
    cities = ch["cities"]
    assert 15 <= len(cities) <= 20
    assert {c["id"] for c in cities} == CITY_IDS
    for c in cities:
        assert set(c) == {"id", "name", "lon", "lat", "population", "rank"}
        assert re.fullmatch(r"[a-z_]+", c["id"])
        assert isinstance(c["population"], int) and c["population"] > 20000
    ranks = sorted(c["rank"] for c in cities)
    assert ranks == list(range(1, len(cities) + 1))
    by_rank = sorted(cities, key=lambda c: c["rank"])
    assert by_rank[0]["id"] == "zurich"
    pops = [c["population"] for c in by_rank]
    assert pops == sorted(pops, reverse=True)


def test_ch_nodes(ch):
    nodes = ch["nodes"]
    ids = [n["id"] for n in nodes]
    assert len(ids) == len(set(ids)), "node ids must be unique"
    byid = {n["id"]: n for n in nodes}
    bb = ch["meta"]["bbox"]
    for n in nodes:
        assert {"id", "kind", "name", "lon", "lat", "note"} <= set(n)
        assert n["kind"] in NODE_KINDS
        assert bb[0] <= n["lon"] <= bb[2] and bb[1] <= n["lat"] <= bb[3]
        assert isinstance(n["name"], str) and n["name"]
    cities = {c["id"]: c for c in ch["cities"]}
    assert {i for i, n in byid.items() if n["kind"] == "city"} == set(cities)
    for cid, c in cities.items():
        assert hav_km((c["lon"], c["lat"]), (byid[cid]["lon"], byid[cid]["lat"])) < 0.01
    hubs = {i for i, n in byid.items() if n["kind"] in ("consolidation_hub", "distribution_hub")}
    assert hubs == HUB_IDS
    for h in HUB_IDS:
        n = byid[h]
        assert n["stage"] in {"first_section", "later", "open"}
        assert n["role"] in {"main", "collection_regional", "city_distribution"}
        assert n["kind"] == ("consolidation_hub" if h in CONSOLIDATION else "distribution_hub")
    assert byid["hub_haerkingen"]["role"] == "main"
    assert byid["hub_niederbipp"]["stage"] == "later"
    assert sum(1 for h in HUB_IDS if byid[h]["role"] == "main") == 1
    # Härkingen hub sits in the Härkingen/Egerkingen logistics area
    assert hav_km((byid["hub_haerkingen"]["lon"], byid["hub_haerkingen"]["lat"]), (7.815, 47.312)) < 3


def test_ch_edges(ch):
    edges = ch["edges"]
    byid = {n["id"]: n for n in ch["nodes"]}
    ids = [e["id"] for e in edges]
    assert len(ids) == len(set(ids)), "edge ids must be unique"
    for e in edges:
        assert set(e) == {"id", "mode", "status", "name", "from", "to", "distance_km", "coords"}
        assert e["mode"] in EDGE_MODES and e["status"] in EDGE_STATUS
        assert isinstance(e["name"], str) and e["name"]
        assert e["from"] in byid and e["to"] in byid and e["from"] != e["to"]
        if e["mode"] in ("road", "rail"):
            assert e["status"] == "existing"
        else:
            assert e["status"] in ("planned_first_section", "planned_network") and e["name"] == "CST"
        coords = e["coords"]
        assert len(coords) >= 2
        for p in coords:
            check_point(p)
        a, b = byid[e["from"]], byid[e["to"]]
        assert hav_km(coords[0], (a["lon"], a["lat"])) < 2.0, f"{e['id']} does not start at {a['id']}"
        assert hav_km(coords[-1], (b["lon"], b["lat"])) < 2.0, f"{e['id']} does not end at {b['id']}"
        L = poly_km(coords)
        assert is_num(e["distance_km"]) and e["distance_km"] > 0
        assert abs(e["distance_km"] - L) <= 0.1 + 0.01 * L, f"{e['id']} distance_km {e['distance_km']} vs {L:.1f}"
        crow = hav_km((a["lon"], a["lat"]), (b["lon"], b["lat"]))
        assert e["distance_km"] >= crow * 0.98 - 0.1
        assert e["distance_km"] <= max(3.0, crow * 3.0), f"{e['id']} implausibly long"


def test_ch_edge_counts(ch):
    count = defaultdict(int)
    for e in ch["edges"]:
        count[(e["mode"], e["status"])] += 1
    assert count[("road", "existing")] >= 20
    assert count[("rail", "existing")] >= 15
    assert count[("cst", "planned_first_section")] >= 8
    assert count[("cst", "planned_network")] >= 5


def _connected(edges, start, allowed=lambda e: True):
    adj = defaultdict(set)
    for e in edges:
        if allowed(e):
            adj[e["from"]].add(e["to"])
            adj[e["to"]].add(e["from"])
    seen, q = {start}, deque([start])
    while q:
        u = q.popleft()
        for v in adj[u] - seen:
            seen.add(v)
            q.append(v)
    return seen


def test_ch_graph_connectivity(ch):
    edges = ch["edges"]
    road = _connected(edges, "zurich", lambda e: e["mode"] == "road")
    rail = _connected(edges, "zurich", lambda e: e["mode"] == "rail")
    assert CITY_IDS <= road, f"cities not reachable by road: {CITY_IDS - road}"
    assert CITY_IDS <= rail, f"cities not reachable by rail: {CITY_IDS - rail}"
    cst = _connected(edges, "hub_haerkingen", lambda e: e["mode"] == "cst")
    assert HUB_IDS <= cst
    assert {"geneve", "lausanne", "bern", "basel", "luzern", "thun", "winterthur", "st_gallen"} <= cst
    first = _connected(edges, "hub_haerkingen", lambda e: e["status"] == "planned_first_section")
    assert {"hub_neuendorf", "hub_urdorf", "hub_zurich_zentrum_nord", "hub_zurich_oerlikon"} <= first
    assert "hub_niederbipp" not in first


def test_ch_a1_path_haerkingen_zurich(ch):
    """Backend what-if: a road path Härkingen -> Zürich made of A1 edges (plus the hub access road)."""
    a1 = _connected(ch["edges"], "jct_haerkingen", lambda e: e["mode"] == "road" and e["name"] == "A1")
    assert "zurich" in a1
    via_hub = _connected(ch["edges"], "hub_haerkingen",
                         lambda e: e["mode"] == "road" and (e["name"] == "A1" or e["name"].lower().startswith("access")))
    assert "zurich" in via_hub


# --------------------------------------------------------------------------- zurich.json


@pytest.fixture(scope="module")
def zh():
    assert ZH_PATH.exists(), f"{ZH_PATH} missing - run scripts/geo/build_zurich.py"
    return json.loads(ZH_PATH.read_text(encoding="utf-8"))


def test_zh_size():
    assert ZH_PATH.stat().st_size < 1.5 * 1024 * 1024


def test_zh_top_level_and_meta(zh):
    assert set(zh) == {"meta", "boundary", "districts", "lakes", "pois", "counts"}
    check_meta(zh["meta"])
    bb = zh["meta"]["bbox"]
    assert 8.43 < bb[0] < 8.46 and 47.31 < bb[1] < 47.33 and 8.61 < bb[2] < 8.64 and 47.43 < bb[3] < 47.45


def test_zh_boundary(zh):
    assert zh["boundary"]
    for ring in zh["boundary"]:
        check_ring(ring, zh["meta"]["bbox"])


def test_zh_districts(zh):
    d = zh["districts"]
    assert [x["id"] for x in d] == KREISE
    total = 0.0
    for x in d:
        assert set(x) == {"id", "name", "rings", "area_km2"}
        assert x["name"] == f"Kreis {x['id'].split('_')[1]}"
        assert is_num(x["area_km2"]) and 1.0 < x["area_km2"] < 20.0
        total += x["area_km2"]
        for ring in x["rings"]:
            check_ring(ring, zh["meta"]["bbox"], pad=0.001)
    assert 86 < total < 93


def test_zh_lakes(zh):
    names = [lake["name"] for lake in zh["lakes"]]
    assert "Lake Zurich" in names
    for lake in zh["lakes"]:
        assert set(lake) == {"name", "rings"} and lake["rings"]
        for ring in lake["rings"]:
            check_ring(ring, zh["meta"]["bbox"], pad=0.001)


def test_zh_pois(zh):
    pois = zh["pois"]
    assert len(pois) > 500
    ids = [p["id"] for p in pois]
    assert len(ids) == len(set(ids))
    bb = zh["meta"]["bbox"]
    for p in pois:
        assert set(p) == {"id", "kind", "name", "brand", "lon", "lat", "district"}
        assert re.fullmatch(r"osm:(node|way|relation)/\d+", p["id"])
        assert p["kind"] in POI_KINDS
        assert isinstance(p["name"], str) and p["name"]
        assert p["brand"] is None or (isinstance(p["brand"], str) and p["brand"])
        assert bb[0] <= p["lon"] <= bb[2] and bb[1] <= p["lat"] <= bb[3]
        assert p["district"] is None or p["district"] in KREISE
    kinds = defaultdict(int)
    for p in pois:
        kinds[p["kind"]] += 1
    assert kinds["pharmacy"] >= 30 and kinds["restaurant"] >= 300 and kinds["supermarket"] >= 50
    assert kinds["bakery"] >= 30 and kinds["cafe"] >= 100 and kinds["hospital"] >= 3 and kinds["wholesale"] >= 1


def _pip(pt, ring):
    x, y = pt
    inside = False
    j = len(ring) - 1
    for i in range(len(ring)):
        xi, yi = ring[i]
        xj, yj = ring[j]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi) + xi:
            inside = not inside
        j = i
    return inside


def test_zh_poi_districts_consistent(zh):
    rings = {d["id"]: d["rings"] for d in zh["districts"]}
    mismatch = 0
    for p in zh["pois"]:
        if p["district"] is None:
            continue
        if not any(_pip((p["lon"], p["lat"]), r) for r in rings[p["district"]]):
            mismatch += 1
    assert mismatch <= max(3, 0.01 * len(zh["pois"])), f"{mismatch} POIs outside their district polygon"


def test_zh_counts(zh):
    counts = zh["counts"]
    assert set(counts) == POI_KINDS
    for kind, c in counts.items():
        assert set(c) == {"total", "by_district"}
        assert set(c["by_district"]) == set(KREISE)
        sub = [p for p in zh["pois"] if p["kind"] == kind]
        assert c["total"] == len(sub)
        for k in KREISE:
            assert c["by_district"][k] == sum(1 for p in sub if p["district"] == k)
        assert sum(c["by_district"].values()) <= c["total"]
