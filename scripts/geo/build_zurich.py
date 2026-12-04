"""Build web/data/geo/zurich.json: City of Zurich districts, lake and customer POIs.

HOW TO RE-RUN
-------------
From the project root:

    uv run python scripts/geo/build_zurich.py             # re-uses cached raw downloads
    uv run python scripts/geo/build_zurich.py --refresh   # downloads everything again
    uv run pytest tests/test_geo.py -q                    # validate the output contract

Raw downloads are cached under data/raw/geo/zurich/ (gitignored). The Overpass query is
sent to overpass-api.de first and falls back to public mirrors if it is overloaded.
Downloaded files are parsed as data only, never executed.

WHAT IT PRODUCES (contract shared with the frontend)
----------------------------------------------------
meta, boundary (city outline = union of the 12 Kreise), districts (kreis_1..kreis_12 with
area_km2), lakes (city part of Lake Zurich), pois (pharmacy, bakery, cafe, restaurant,
supermarket, hospital, wholesale; name/brand only) and counts per kind and district.

SOURCES
-------
- Stadt Zürich open data "Stadtkreise" (WFS adm_stadtkreise_a), CC0
- Kanton Zürich amtliche Vermessung Bodenbedeckung (standing water in BFS 261), CC0, together
  with Kanton Zürich "Gemeindegrenzen mit Seen" (to pick the Lake Zurich pieces), CC0
- OpenStreetMap via Overpass API (ODbL): POIs in the city bounding box, clipped to the boundary
"""

from __future__ import annotations

import argparse
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from geoutil import (  # noqa: E402
    OUT,
    RAW,
    bbox_of,
    fetch_json,
    overpass,
    point_in_polygon,
    polygon_area_km2,
    ring_area_km2,
    signed_area,
    simplify,
    today_iso,
    union_polygons,
    write_json,
)

ND = 5  # ~1 m
TOL_M = 4.0
RAWZ = RAW / "zurich"

KREISE_URL = "https://www.ogd.stadt-zuerich.ch/wfs/geoportal/Stadtkreise"
KTZH_WFS = "https://maps.zh.ch/wfs/OGDZHWFS"
CC0 = "CC0 1.0 (Creative Commons Zero)"
ODBL = "ODbL 1.0, (c) OpenStreetMap contributors"

KINDS = ["pharmacy", "bakery", "cafe", "restaurant", "supermarket", "hospital", "wholesale"]

AV_FILTER = (
    '<fes:Filter xmlns:fes="http://www.opengis.net/fes/2.0"><fes:And>'
    "<fes:PropertyIsEqualTo><fes:ValueReference>bfsnr</fes:ValueReference><fes:Literal>261</fes:Literal></fes:PropertyIsEqualTo>"
    "<fes:Or>"
    "<fes:PropertyIsEqualTo><fes:ValueReference>art</fes:ValueReference><fes:Literal>stehendes Gewässer</fes:Literal></fes:PropertyIsEqualTo>"
    "<fes:PropertyIsEqualTo><fes:ValueReference>art</fes:ValueReference><fes:Literal>fliessendes Gewässer</fes:Literal></fes:PropertyIsEqualTo>"
    "</fes:Or></fes:And></fes:Filter>"
)


def polys_of(geom):
    if geom["type"] == "Polygon":
        return [geom["coordinates"]]
    if geom["type"] == "MultiPolygon":
        return geom["coordinates"]
    return []


def out_rings(poly, min_hole_km2=0.0):
    """Simplified rings of one polygon: exterior CCW, holes CW (holes below min_hole_km2 dropped)."""
    rings = []
    ext = simplify(poly[0], TOL_M, closed=True, ndigits=ND)
    if len(ext) < 4:
        return rings
    rings.append(ext if signed_area(ext[:-1]) > 0 else ext[::-1])
    for h in poly[1:]:
        if ring_area_km2(h) < min_hole_km2:
            continue
        hr = simplify(h, TOL_M, closed=True, ndigits=ND)
        if len(hr) >= 4:
            rings.append(hr if signed_area(hr[:-1]) < 0 else hr[::-1])
    return rings


def classify(tags: dict) -> str | None:
    amenity = tags.get("amenity")
    shop = tags.get("shop")
    name = (tags.get("name") or "").lower()
    if amenity == "pharmacy":
        return "pharmacy"
    if amenity == "hospital":
        return "hospital"
    if shop == "supermarket":
        return "supermarket"
    if shop == "wholesale" or "wholesale" in tags or "engros" in name:
        return "wholesale"
    if shop == "bakery":
        return "bakery"
    if amenity == "restaurant":
        return "restaurant"
    if amenity == "cafe":
        return "cafe"
    return None


def build(refresh: bool):
    sources, notes = [], []

    # ---- districts (Stadtkreise)
    kreise = fetch_json(
        KREISE_URL,
        RAWZ / "stadtkreise_a.geojson",
        params={"SERVICE": "WFS", "VERSION": "1.1.0", "REQUEST": "GetFeature", "TYPENAME": "adm_stadtkreise_a",
                "OUTPUTFORMAT": "application/vnd.geo+json", "SRSNAME": "EPSG:4326"},
        refresh=refresh,
    )
    full_districts = {}  # id -> list of polygons (full resolution)
    for f in kreise["features"]:
        num = int(float(f["properties"]["name"]))
        full_districts.setdefault(f"kreis_{num}", []).extend(polys_of(f["geometry"]))
    if len(full_districts) != 12:
        raise RuntimeError(f"expected 12 Kreise, got {sorted(full_districts)}")
    districts = []
    for did in sorted(full_districts, key=lambda k: int(k.split("_")[1])):
        polys = full_districts[did]
        rings = [r for poly in polys for r in out_rings(poly)]
        districts.append({
            "id": did, "name": f"Kreis {did.split('_')[1]}", "rings": rings,
            "area_km2": round(sum(polygon_area_km2(p) for p in polys), 2),
        })
    sources.append({
        "what": "City districts (12 Stadtkreise) and city boundary (union of the Kreise)",
        "source": "Stadt Zürich Open Data, dataset 'Stadtkreise' (WFS layer adm_stadtkreise_a)",
        "url": "https://data.stadt-zuerich.ch/dataset/geo_stadtkreise", "licence": CC0,
    })

    # ---- boundary = union of all Kreise
    union = union_polygons([p for polys in full_districts.values() for p in polys])
    union.sort(key=polygon_area_km2, reverse=True)
    boundary = [r for poly in union for r in out_rings(poly)]
    city_polys = union

    # ---- Lake Zurich (city part)
    lakes = []
    try:
        seen = fetch_json(
            KTZH_WFS, RAWZ / "ktzh_gemeinden_seen.geojson",
            params={"SERVICE": "WFS", "VERSION": "2.0.0", "REQUEST": "GetFeature",
                    "TYPENAMES": "ms:ogd-0095_arv_basis_up_gemeinden_seen_f",
                    "OUTPUTFORMAT": "application/json; subtype=geojson",
                    "SRSNAME": "urn:ogc:def:crs:EPSG::4326",
                    "BBOX": "47.30,8.43,47.44,8.63,urn:ogc:def:crs:EPSG::4326"},
            refresh=refresh, timeout=300,
        )
        lake_feats = [f for f in seen["features"] if f["properties"].get("art_text") == "See"]
        zsee = max(lake_feats, key=lambda f: sum(polygon_area_km2(p) for p in polys_of(f["geometry"])))
        zsee_polys = polys_of(zsee["geometry"])
        av = fetch_json(
            KTZH_WFS, RAWZ / "av_gewaesser_261.geojson",
            params={"SERVICE": "WFS", "VERSION": "2.0.0", "REQUEST": "GetFeature",
                    "TYPENAMES": "ms:ogd-0401_arv_basis_avzh_bodenbedeckung_f",
                    "OUTPUTFORMAT": "application/json; subtype=geojson",
                    "SRSNAME": "urn:ogc:def:crs:EPSG::4326", "FILTER": AV_FILTER},
            refresh=refresh, timeout=600,
        )
        pieces = []
        for f in av["features"]:
            if f["properties"].get("art") != "stehendes Gewässer":
                continue
            for poly in polys_of(f["geometry"]):
                ext = poly[0]
                probe = ext[:: max(1, len(ext) // 20)]
                if any(point_in_polygon(p, zp) for p in probe for zp in zsee_polys):
                    pieces.append(poly)
        merged = union_polygons(pieces)
        rings = [r for poly in merged if polygon_area_km2(poly) > 0.01 for r in out_rings(poly, min_hole_km2=0.002)]
        lakes.append({"name": "Lake Zurich", "rings": rings})
        notes.append(f"Lake Zurich: city part only ({sum(polygon_area_km2(p) for p in merged):.2f} km2), union of "
                     f"{len(pieces)} cadastral water pieces in the municipality of Zurich (BFS 261). The Limmat is not included.")
        sources.append({
            "what": "Lake Zurich, city part",
            "source": "Kanton Zürich amtliche Vermessung Bodenbedeckung (WFS ogd-0401, standing water, BFS 261), "
                      "selected with Kanton Zürich 'Gemeindegrenzen mit Seen' (WFS ogd-0095)",
            "url": "https://maps.zh.ch/wfs/OGDZHWFS", "licence": CC0,
        })
    except Exception as err:  # noqa: BLE001
        notes.append(f"Lake polygon unavailable ({err}); lakes is empty.")
        print("WARNING: lake failed:", err, file=sys.stderr)

    # ---- POIs (Overpass, bbox of the city, clipped to the boundary)
    minx, miny, maxx, maxy = bbox_of([p for poly in city_polys for p in poly[0]])
    bb = f"{miny - 0.002:.4f},{minx - 0.002:.4f},{maxy + 0.002:.4f},{maxx + 0.002:.4f}"
    query = f"""[out:json][timeout:180];
(
  nwr["amenity"~"^(pharmacy|cafe|restaurant|hospital)$"]({bb});
  nwr["shop"~"^(bakery|supermarket|wholesale)$"]({bb});
  nwr["wholesale"]({bb});
  nwr["name"~"Engros",i]({bb});
);
out tags center qt;"""
    data, endpoint = None, None
    for attempt in range(3):
        try:
            data, endpoint = overpass(query, RAWZ / "overpass_pois.json", refresh=refresh or attempt > 0)
            break
        except RuntimeError as err:
            print(f"Overpass attempt {attempt + 1} failed: {err}", file=sys.stderr)
            time.sleep(30)
    if data is None:
        raise RuntimeError("Overpass unavailable; cannot build POIs")

    def district_of(pt):
        for did, polys in full_districts.items():
            if any(point_in_polygon(pt, poly) for poly in polys):
                return did
        return None

    pois, unnamed, outside = [], 0, 0
    seen_ids = set()
    for el in data["elements"]:
        tags = el.get("tags", {})
        kind = classify(tags)
        if kind is None:
            continue
        if el["type"] == "node":
            lon, lat = el["lon"], el["lat"]
        elif "center" in el:
            lon, lat = el["center"]["lon"], el["center"]["lat"]
        else:
            continue
        if not any(point_in_polygon((lon, lat), poly) for poly in city_polys):
            outside += 1
            continue
        name = tags.get("name")
        if not name:
            unnamed += 1
            continue
        pid = f"osm:{el['type']}/{el['id']}"
        if pid in seen_ids:
            continue
        seen_ids.add(pid)
        pois.append({
            "id": pid, "kind": kind, "name": name, "brand": tags.get("brand") or None,
            "lon": round(lon, ND), "lat": round(lat, ND), "district": district_of((lon, lat)),
        })
    pois.sort(key=lambda p: (KINDS.index(p["kind"]), p["district"] or "", p["name"]))
    counts = {}
    for kind in KINDS:
        sub = [p for p in pois if p["kind"] == kind]
        by = {d["id"]: 0 for d in districts}
        for p in sub:
            if p["district"]:
                by[p["district"]] += 1
        counts[kind] = {"total": len(sub), "by_district": by}
    sources.append({
        "what": "Customer locations (POIs): pharmacies, bakeries, cafes, restaurants, supermarkets, hospitals, wholesale",
        "source": f"OpenStreetMap via Overpass API ({endpoint}), {today_iso()}",
        "url": "https://www.openstreetmap.org/copyright", "licence": ODBL,
    })
    notes += [
        "POIs: OSM nodes/ways/relations (ways and relations at their centre) in the city bounding box, clipped to the "
        f"city boundary; {outside} outside the boundary and {unnamed} without a name were dropped. Only name and brand "
        "are kept. One kind per POI, with priority pharmacy > hospital > supermarket > wholesale > bakery > restaurant > "
        "cafe (for example a bakery with a cafe counts as bakery). Wholesale = shop=wholesale, any wholesale=* tag, or "
        "a name containing 'Engros'.",
        "district = Kreis containing the point (point-in-polygon on the full-resolution Kreise).",
        "area_km2 of the districts includes the lake share of Kreis 1, 2, 7 and 8 (the Kreise extend into Lake Zurich); "
        "the sum is about 91.2 km2.",
        f"Geometry simplified with Douglas-Peucker ({TOL_M:g} m) and rounded to {ND} decimals; neighbouring districts "
        "are simplified independently, so slivers of a few metres are possible. Rings: exterior counter-clockwise, "
        "holes clockwise (fill-rule evenodd).",
        "OSM coverage is good but not complete; the counts are indicative of demand density, not a census.",
    ]

    bbox = [round(v, ND) for v in bbox_of([p for r in boundary for p in r])]
    doc = {
        "meta": {"generated": today_iso(), "crs": "WGS84 lon/lat", "bbox": bbox, "sources": sources, "notes": notes},
        "boundary": boundary,
        "districts": districts,
        "lakes": lakes,
        "pois": pois,
        "counts": counts,
    }
    size = write_json(OUT / "zurich.json", doc)
    print(f"wrote {OUT / 'zurich.json'} ({size / 1024:.1f} KB)")
    print(f"boundary rings {len(boundary)} ({sum(len(r) for r in boundary)} pts), districts {len(districts)}, "
          f"lakes {len(lakes)}, pois {len(pois)} (dropped: {outside} outside, {unnamed} unnamed)")
    for k in KINDS:
        print(f"  {k:12s} {counts[k]['total']}")
    return doc


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--refresh", action="store_true", help="ignore cached raw downloads")
    args = ap.parse_args()
    build(args.refresh)


if __name__ == "__main__":
    main()
