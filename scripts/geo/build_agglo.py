"""Build web/data/geo/agglo.json: the Zurich agglomeration (city + contiguous municipalities) with the
large B2B freight generators the pitch model uses.

    uv run python scripts/geo/build_agglo.py             # re-uses cached raw downloads
    uv run python scripts/geo/build_agglo.py --refresh   # queries Overpass again

SCOPE
-----
The City of Zurich plus the municipalities that form one continuous built-up area with it (AGGLO below).
Standalone cities (Winterthur, Uster, Baden, Zug) and rural municipalities are left out on purpose.
Spreitenbach (AG) belongs to the same built-up area but is outside the cached canton file; it is not included.

SOURCES
-------
- Kanton Zürich "Gemeindegrenzen mit Seen" (ogd-0095), CC0 - cached by build_zurich.py
- OpenStreetMap via Overpass API (ODbL): supermarkets, electronics, department stores, malls, DIY and
  furniture stores, wholesale, hospitals, universities. Downloaded files are parsed as data only.
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from geoutil import OUT, RAW, bbox_of, overpass, point_in_polygon, simplify, today_iso, write_json  # noqa: E402

RAWZ = RAW / "zurich"
AGGLO = ["Zürich", "Adliswil", "Kilchberg (ZH)", "Rüschlikon", "Thalwil", "Zollikon", "Küsnacht (ZH)", "Zumikon",
         "Fällanden", "Dübendorf", "Wallisellen", "Opfikon", "Kloten", "Rümlang", "Regensdorf", "Oberengstringen",
         "Unterengstringen", "Weiningen (ZH)", "Schlieren", "Urdorf", "Dietikon", "Uitikon", "Dietlikon",
         "Wangen-Brüttisellen", "Bassersdorf", "Birmensdorf (ZH)", "Dällikon"]
SHOPS = "supermarket|electronics|computer|department_store|mall|doityourself|furniture|wholesale|hardware|appliance"


def kind_of(tags: dict) -> str | None:
    shop, amenity = tags.get("shop"), tags.get("amenity")
    if amenity == "hospital":
        return "hospital"
    if amenity in ("university", "college"):
        return "campus"
    if shop == "supermarket":
        return "supermarket"
    if shop in ("electronics", "computer", "appliance"):
        return "electronics"
    if shop == "department_store":
        return "department_store"
    if shop == "mall":
        return "mall"
    if shop in ("doityourself", "hardware"):
        return "diy"
    if shop == "furniture":
        return "furniture"
    if shop == "wholesale":
        return "wholesale"
    return None


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--refresh", action="store_true")
    args = ap.parse_args()

    gem = json.loads((RAWZ / "ktzh_gemeinden_seen.geojson").read_bytes())
    munis = []
    for f in gem["features"]:
        p = f["properties"]
        if p.get("art_text") != "Gemeinde" or p.get("gemeindename") not in AGGLO:
            continue
        g = f["geometry"]
        polys = [g["coordinates"]] if g["type"] == "Polygon" else g["coordinates"]
        munis.append({"name": p["gemeindename"].replace(" (ZH)", ""), "bfs": p["bfs"], "polys": polys})
    missing = set(AGGLO) - {m["name"] for m in munis} - {m["name"] + " (ZH)" for m in munis}
    if missing:
        raise SystemExit(f"municipalities missing from the canton file: {sorted(missing)}")

    w, s, e, n = bbox_of([pt for m in munis for poly in m["polys"] for pt in poly[0]])
    bb = f"{s:.5f},{w:.5f},{n:.5f},{e:.5f}"
    query = f"""[out:json][timeout:180];
(
  nwr["shop"~"^({SHOPS})$"]({bb});
  nwr["amenity"="hospital"]({bb});
  wr["amenity"~"^(university|college)$"]({bb});
);
out center tags;"""
    data, endpoint = overpass(query, RAWZ / "overpass_agglo.json", refresh=args.refresh)

    pois, seen = [], set()
    for el in data["elements"]:
        tags = el.get("tags") or {}
        kind = kind_of(tags)
        lon = el.get("lon", (el.get("center") or {}).get("lon"))
        lat = el.get("lat", (el.get("center") or {}).get("lat"))
        if not kind or lon is None:
            continue
        muni = next((m["name"] for m in munis if any(point_in_polygon((lon, lat), poly) for poly in m["polys"])), None)
        if not muni:
            continue
        name = tags.get("name") or tags.get("brand") or tags.get("operator")
        key = (kind, name, round(lon, 3), round(lat, 3))          # the same shop mapped as node and as building
        if key in seen:
            continue
        seen.add(key)
        row = {"id": f"osm:{el['type']}/{el['id']}", "kind": kind, "name": name, "brand": tags.get("brand"),
               "lon": round(lon, 5), "lat": round(lat, 5), "municipality": muni, "area_way": el["type"] != "node"}
        if tags.get("beds", "").isdigit():
            row["beds"] = int(tags["beds"])
        pois.append(row)

    counts: dict[str, int] = {}
    for p in pois:
        counts[p["kind"]] = counts.get(p["kind"], 0) + 1
    out = {
        "meta": {"generated": today_iso(), "overpass_endpoint": endpoint, "scope": "City of Zurich + contiguous municipalities",
                 "municipalities": [m["name"] for m in munis],
                 "sources": ["Kanton Zürich Gemeindegrenzen (ogd-0095), CC0", "OpenStreetMap contributors (ODbL) via Overpass"]},
        "municipalities": [{"name": m["name"], "bfs": m["bfs"],
                            "rings": [simplify(poly[0], 25.0, closed=True) for poly in m["polys"]]} for m in munis],
        "pois": pois, "counts": counts,
    }
    size = write_json(OUT / "agglo.json", out)
    print(f"agglo.json: {len(munis)} municipalities, {len(pois)} POIs {counts}, {size / 1024:.0f} kB")


if __name__ == "__main__":
    main()
