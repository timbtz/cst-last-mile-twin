"""Build web/data/opendata/zones.json: pedestrian, meeting and 30 km/h zones, loading spots, delivery rules.

HOW TO RE-RUN
-------------
From the project root:

    uv run python scripts/opendata/build_zones.py             # re-uses data/raw/opendata/ cache
    uv run python scripts/opendata/build_zones.py --refresh   # downloads again
    uv run pytest tests/test_opendata.py -q

SOURCES
- Verkehrszonen (Fussgängerzonen, Begegnungszonen, T30-Zonen), Stadt Zürich, CC0, updated continuously:
  https://data.stadt-zuerich.ch/dataset/geo_verkehrszonen (WFS layer view_geoserver_zonen_ist)
- Öffentlich zugängliche Strassenparkplätze OGD (status end of 2021, no longer updated), Stadt Zürich, CC0:
  https://data.stadt-zuerich.ch/dataset/geo_oeffentlich_zugaengliche_strassenparkplaetze_ogd (WFS view_pp_ogd)
  -> the only open record of kerbside loading: spots signed "Zeitweise Taxi, zeitweise Güterumschlag",
     plus kerbside parking counts per Kreis by type.
- Delivery-time rules: Stadt Zürich web pages and Swiss federal law (cited per rule in delivery_rules).
  These are not open-data files; the rules are transcribed by hand and dated.

GEOMETRY
Polygons simplified with Douglas-Peucker (2 m for pedestrian/meeting zones, 4 m for T30 zones; 0.3 m retry for tiny zones) and rounded
to 5 decimals. polygons = [[exterior ring, hole, ...], ...] in GeoJSON MultiPolygon order, lon/lat.
"""

from __future__ import annotations

import sys
from collections import Counter
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from odutil import (  # noqa: E402
    KREISE, ND, PUBLISHER_STZH, RAW, Districts, ckan_package, cli, dataset_url, licence_of, meta, retrieved,
    ring_area_m2, simplify_ring, wfs_geojson, write_json,
)

PKG_ZONES = "geo_verkehrszonen"
PKG_PARK = "geo_oeffentlich_zugaengliche_strassenparkplaetze_ogd"
KIND = {"Fussgängerzone": "pedestrian", "Begegnungszone": "meeting", "T30-Zone": "t30"}
SPEED = {"pedestrian": 0, "meeting": 20, "t30": 30}  # km/h; 0 = walking pace, motor traffic only by exception
TOL = {"pedestrian": 2.0, "meeting": 2.0, "t30": 4.0}
RULES_DATE = "2026-12-05"

DELIVERY_RULES = [
    {
        "applies_to": "pedestrian",
        "where": "Fussgängerzonen Altstadt: right bank of the Limmat between Central and Bellevue (Niederdorf); "
                 "left bank from Rudolf-Brun-Brücke over Lindenhof and Münsterhof to Rathausbrücke (Rennweg area)",
        "rule": "Access for deliveries/goods handling only 05:00-12:00, at walking pace, no parking. Goods may be "
                "handled anywhere in the zone if a 3 m wide passage stays free. Outside the window a "
                "Zufahrtsbewilligung (access permit) is required.",
        "window": {"from": "05:00", "to": "12:00", "days": "daily"},
        "quote_de": "Es darf nur zwischen 5 bis 12 Uhr zugefahren werden.",
        "source": "https://www.stadt-zuerich.ch/de/mobilitaet/zu-fuss/projekte-und-massnahmen/fussgaengerzone.html",
        "retrieved": RULES_DATE,
    },
    {
        "applies_to": "pedestrian",
        "where": "Permit zone A1: Zähringer-/Predigerplatz, Mühlegasse, Seilergraben, Hirschengraben, Rämistrasse, "
                 "Limmatquai",
        "rule": "Driving ban in the pedestrian zones 12:00-05:00; access then only with an A1 permit "
                "(CHF 30 per calendar year, does not allow parking). Zähringer-/Häringstrasse (C1): night ban "
                "22:00-05:00. Zone B1 (left bank, bounded by Bahnhofstrasse between Augustinergasse and "
                "Kuttelgasse, Oetenbachgasse, Limmat, Münsterhof, Poststrasse, Zeugwartgasse, St. Peterstrasse) "
                "needs a B1 permit.",
        "window": {"from": "05:00", "to": "12:00", "days": "daily", "permit_outside_window": "A1"},
        "quote_de": "Das Fahrverbot in den Fussgängerzonen besteht von 12 bis 5 Uhr.",
        "source": "https://www.stadt-zuerich.ch/de/mobilitaet/parkieren/zufahrtsbewilligungen.html",
        "retrieved": RULES_DATE,
    },
    {
        "applies_to": "meeting",
        "where": "All Begegnungszonen (signal 2.59.5)",
        "rule": "Max 20 km/h; pedestrians may use the whole carriageway and have priority; parking only at "
                "signed or marked spots. No delivery-time window; stopping to load must not block pedestrians.",
        "window": None,
        "source": "Signalisationsverordnung SSV Art. 22b, https://www.fedlex.admin.ch/eli/cc/1979/1961_1961_1961/de",
        "retrieved": RULES_DATE,
    },
    {
        "applies_to": "t30",
        "where": "All Tempo-30-Zonen (signal 2.59.1)",
        "rule": "Max 30 km/h; no delivery restrictions beyond normal parking/stopping rules.",
        "window": None,
        "source": "Signalisationsverordnung SSV Art. 22a, https://www.fedlex.admin.ch/eli/cc/1979/1961_1961_1961/de",
        "retrieved": RULES_DATE,
    },
    {
        "applies_to": "citywide",
        "where": "All of Switzerland",
        "rule": "Night and Sunday driving ban for heavy goods vehicles (> 3.5 t): no trips 22:00-05:00 and on "
                "Sundays/public holidays without a permit. Vans <= 3.5 t and cargo bikes are not affected.",
        "window": {"from": "05:00", "to": "22:00", "days": "Mon-Sat except public holidays", "vehicles": "> 3.5 t"},
        "source": "Strassenverkehrsgesetz SVG Art. 2 Abs. 2 and Verkehrsregelnverordnung VRV Art. 91-92, "
                  "https://www.fedlex.admin.ch/eli/cc/1959/679_705_685/de",
        "retrieved": RULES_DATE,
    },
]


def main():
    args = cli(__doc__).parse_args()
    raw_z, raw_p = RAW / "verkehrszonen.geojson", RAW / "strassenparkplaetze.geojson"
    pkg_z = ckan_package(PKG_ZONES, refresh=args.refresh)
    pkg_p = ckan_package(PKG_PARK, refresh=args.refresh)
    zones_fc = wfs_geojson("Verkehrszonen", "view_geoserver_zonen_ist", raw_z, refresh=args.refresh)
    park_fc = wfs_geojson("Oeffentlich_zugaengliche_Strassenparkplaetze_OGD", "view_pp_ogd", raw_p,
                          refresh=args.refresh)
    districts = Districts()

    zones, skipped = [], Counter()
    for f in zones_fc["features"]:
        p = f.get("properties") or {}
        g = f.get("geometry") or {}
        kind = KIND.get(p.get("zonentyp"))
        if kind is None or g.get("type") not in ("Polygon", "MultiPolygon"):
            skipped["no polygon or unknown type"] += 1
            continue
        polys = [g["coordinates"]] if g["type"] == "Polygon" else g["coordinates"]
        out_polys, area, verts = [], 0.0, []
        for poly in polys:
            rings = [simplify_ring(r, TOL[kind]) for r in poly]
            if poly and (not rings or not rings[0]):  # small zone collapsed: retry almost unsimplified
                rings = [simplify_ring(r, 0.3) for r in poly]
            if not rings or not rings[0]:
                continue
            rings = [rings[0]] + [r for r in rings[1:] if r]
            part_area = ring_area_m2(rings[0][:-1]) - sum(ring_area_m2(h[:-1]) for h in rings[1:])
            if part_area < 1.0:  # digitising sliver
                continue
            out_polys.append(rings)
            area += part_area
            verts += rings[0][:-1]
        if not out_polys:
            skipped["sliver-only zones"] += 1
            continue
        cx = sum(v[0] for v in verts) / len(verts)
        cy = sum(v[1] for v in verts) / len(verts)
        ks = {districts.kreis_of(x, y) for x, y in verts[:: max(1, len(verts) // 40)]}
        main_k = districts.kreis_of(cx, cy) or next((k for k in sorted(ks, key=str) if k), None)
        ks.discard(None)
        zones.append({
            "id": f"vz_{p.get('objectid')}",
            "kind": kind,
            "name": str(p.get("zonenname") or "")[:60],
            "max_kmh": SPEED[kind],
            "legal_since": (p.get("rechtskraeftig_datum") or "")[:10] or None,
            "implemented": (p.get("umgesetzt_datum") or "")[:10] or None,
            "district": main_k,
            "districts": sorted(ks | ({main_k} if main_k else set()), key=lambda k: int(k.split("_")[1])),
            "area_m2": round(area),
            "centroid": [round(cx, ND), round(cy, ND)],
            "polygons": out_polys,
        })
    zones.sort(key=lambda z: ({"pedestrian": 0, "meeting": 1, "t30": 2}[z["kind"]], z["name"]))

    loading, kerb = [], {k: Counter() for k in KREISE}
    for f in park_fc["features"]:
        p = f.get("properties") or {}
        g = f.get("geometry") or {}
        if g.get("type") != "Point":
            continue
        lon, lat = float(g["coordinates"][0]), float(g["coordinates"][1])
        k = districts.kreis_of(lon, lat)
        art = str(p.get("art") or "unknown")
        if k:
            kerb[k][art] += 1
        if "Güterumschlag" in art and districts.in_bbox(lon, lat):
            loading.append({
                "id": f"pp_{p.get('objectid')}",
                "kind": "taxi_or_loading",
                "label": art,
                "lon": round(lon, ND),
                "lat": round(lat, ND),
                "district": k,
                "max_minutes": int(p["parkdauer"]) if str(p.get("parkdauer") or "").isdigit() else None,
                "paid": p.get("gebuehrenpflichtig") == "gebührenpflichtig",
            })

    by_kind = Counter(z["kind"] for z in zones)
    area_by_kind_k = {k: {kind: 0 for kind in KIND.values()} for k in KREISE}
    for z in zones:
        if z["district"]:
            area_by_kind_k[z["district"]][z["kind"]] += z["area_m2"]
    doc = {
        "meta": meta(
            title="Traffic zones (pedestrian, meeting, 30 km/h), loading spots and delivery rules, City of Zurich",
            publisher=PUBLISHER_STZH + "; Dienstabteilung Verkehr / Tiefbauamt",
            url=dataset_url(PKG_ZONES),
            licence=licence_of(pkg_z),
            retrieved_date=retrieved(raw_z),
            records=len(zones) + len(loading),
            notes=[
                f"zones: {dict(by_kind)} polygons from 'Verkehrszonen' (current zones, CC0). max_kmh 0 = pedestrian "
                "zone (motor vehicles only by exception, walking pace).",
                "Simplified with Douglas-Peucker (2 m pedestrian/meeting, 4 m T30; 0.3 m retry for tiny zones), "
                "rounded to 5 decimals; "
                "polygons are GeoJSON MultiPolygon coordinates. area_m2 after simplification.",
                "district = Kreis of the vertex centroid; districts = all Kreise touched (sampled vertices).",
                "Skipped source features: " + (", ".join(f"{v} {k}" for k, v in skipped.items()) or "none")
                + " (zones whose parts are all digitising slivers < 1 m2 after simplification).",
                f"loading_spots: {len(loading)} kerbside spots signed 'Zeitweise Taxi, zeitweise Güterumschlag' from "
                f"{dataset_url(PKG_PARK)} ({licence_of(pkg_p)}), status end of 2021, no longer updated. The city "
                "publishes no dataset of dedicated loading bays (Güterumschlagplätze/Anlieferzonen).",
                "kerbside_parking_by_district: public street parking spaces per Kreis by type (same 2021 dataset).",
                "delivery_rules: transcribed from the cited city web pages and federal law on " + RULES_DATE
                + "; not machine-published open data.",
            ],
            source_last_updated=pkg_z.get("dateLastUpdated"),
            parking_source=dataset_url(PKG_PARK),
            parking_licence=licence_of(pkg_p),
        ),
        "counts": {
            "zones_by_kind": dict(by_kind),
            "loading_spots": len(loading),
            "zone_area_m2_by_district": area_by_kind_k,
        },
        "delivery_rules": DELIVERY_RULES,
        "zones": zones,
        "loading_spots": loading,
        "kerbside_parking_by_district": {k: dict(kerb[k].most_common()) for k in KREISE},
    }
    write_json("zones.json", doc)
    print(dict(by_kind), "loading spots", len(loading), "skipped", dict(skipped))


if __name__ == "__main__":
    main()
