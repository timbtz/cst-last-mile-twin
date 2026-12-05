"""Open Data Zürich backing (web/data/opendata/*.json, CC0 unless noted; built by scripts/opendata/).

* gastro.json      - the city's register of licensed food & drink outlets (3,488): restaurant and café customers
* employment.json  - STATENT workplaces/employees by Kreis and NOGA: outlet size -> drop size weights
* traffic_counts.json - hourly motor-traffic counts at 208 stations: hour-of-day congestion index -> city speed
* zones.json       - official pedestrian zones (delivery 05:00-12:00 only), meeting and 30 km/h zones, loading spots
* pharmacies.json  - official pharmacy count (104) vs OSM (101)
"""
from __future__ import annotations

import hashlib
import json
from functools import lru_cache
from pathlib import Path

DIR = Path(__file__).resolve().parent.parent / "web" / "data" / "opendata"
FILES = ["gastro", "employment", "population", "traffic_counts", "goods_traffic", "zones", "pharmacies", "firm_survey"]
FREE_FLOW_KMH = 34.0          # TomTom Zurich 2025, 04-06 (calibration point)
PEAK_KMH = 17.0               # TomTom Zurich 2025, 17:00 (calibration point at index 1)


@lru_cache(maxsize=None)
def load(name: str) -> dict | None:
    p = DIR / f"{name}.json"
    return json.loads(p.read_text(encoding="utf-8")) if p.exists() else None


def available() -> bool:
    return load("gastro") is not None


def file_hashes() -> list[tuple[str, str]]:
    out = []
    for n in FILES:
        p = DIR / f"{n}.json"
        if p.exists():
            out.append((f"web/data/opendata/{n}.json", hashlib.sha256(p.read_bytes()).hexdigest()))
    return out


def sources() -> list[tuple]:
    """(id, title, publisher, date, url, note) for the source table."""
    out = []
    for n in FILES:
        d = load(n)
        if not d:
            continue
        m = d.get("meta", {})
        out.append((f"ozh_{n}", m.get("title", n), m.get("publisher", "Stadt Zürich"), m.get("retrieved"),
                    m.get("url"), f"Licence: {m.get('licence', 'see url')}"))
    return out


# ------------------------------------------------------------------ customers

def gastro_outlets(kind: str) -> list[dict]:
    """Licensed outlets of one derived type ('restaurant', 'cafe', 'bar', ...) as customer POIs."""
    d = load("gastro")
    if not d:
        return []
    return [{"id": f"ozh:{x['id']}", "kind": kind, "name": x["name"], "lat": x["lat"], "lon": x["lon"],
             "district": x.get("district"), "source": "Stadt Zürich Gastwirtschaftsbetriebe (CC0)"}
            for x in d["items"] if x.get("type") == kind and x.get("lat") and x.get("lon")]


def food_service_size_weight(district: str | None) -> float:
    """Employees per workplace in accommodation & food service (NOGA I) in the district vs the city: bigger outlets,
    bigger drops. Clamped to 0.6-1.6; 1.0 if unknown."""
    d = load("employment")
    if not d or not district:
        return 1.0
    city = d["citywide"].get("I")
    dist = d["districts"].get(district, {}).get("I")
    if not city or not dist or not city[0] or not dist[0] or dist[1] is None:
        return 1.0
    w = (dist[1] / dist[0]) / (city[1] / city[0])
    return max(0.6, min(1.6, w))


# ------------------------------------------------------------------ access zones

def _in_ring(lon: float, lat: float, ring) -> bool:
    inside, j = False, len(ring) - 1
    for i in range(len(ring)):
        xi, yi = ring[i][0], ring[i][1]
        xj, yj = ring[j][0], ring[j][1]
        if (yi > lat) != (yj > lat) and lon < (xj - xi) * (lat - yi) / ((yj - yi) or 1e-12) + xi:
            inside = not inside
        j = i
    return inside


@lru_cache(maxsize=None)
def _pedestrian_polygons() -> tuple:
    d = load("zones")
    if not d:
        return ()
    polys = []
    for z in d["zones"]:
        if z.get("kind") == "pedestrian":
            for poly in z.get("polygons", []):
                polys.append(tuple(tuple(map(tuple, ring)) for ring in poly))
    return tuple(polys)


def in_pedestrian_zone(lat: float, lon: float) -> bool | None:
    """True/False from the official polygons; None when the zones file is missing."""
    polys = _pedestrian_polygons()
    if not polys:
        return None
    for poly in polys:
        if poly and _in_ring(lon, lat, poly[0]) and not any(_in_ring(lon, lat, h) for h in poly[1:]):
            return True
    return False


# ------------------------------------------------------------------ traffic

def hourly_kmh() -> list[float] | None:
    """City speed by hour from the measured weekday traffic index (peak hour = 1), BPR-style:
    v(h) = v_free / (1 + a * idx(h)^2) with a set so the peak index gives TomTom's 17 km/h."""
    d = load("traffic_counts")
    if not d:
        return None
    idx = d["city_profile"]["weekday_index_peak"]
    a = FREE_FLOW_KMH / PEAK_KMH - 1
    return [FREE_FLOW_KMH / (1 + a * max(0.0, i) ** 2) for i in idx]
