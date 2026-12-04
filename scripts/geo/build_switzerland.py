"""Build web/data/geo/switzerland.json: stylised Swiss network graph for the CST front page.

HOW TO RE-RUN
-------------
From the project root:

    uv run python scripts/geo/build_switzerland.py             # re-uses cached raw downloads
    uv run python scripts/geo/build_switzerland.py --refresh   # downloads everything again
    uv run pytest tests/test_geo.py -q                         # validate the output contract

Raw downloads are cached under data/raw/geo/ (gitignored); a full refresh takes a few
minutes because the public OSRM demo server is called politely (about 1 request per second).
Downloaded files are parsed as data only, never executed.

WHAT IT PRODUCES (contract shared with the frontend)
----------------------------------------------------
meta, outline (Swiss border rings), lakes (14 largest lakes), cities (19 largest towns),
nodes (cities, motorway/rail junctions, CST hubs) and edges (mode road | rail | cst).

SOURCES
-------
- Swiss outline: swisstopo swissBOUNDARIES3D via api3.geo.admin.ch (fallback: Natural Earth)
- Lakes: BAFU/swisstopo VECTOR25 lakes (ch.bafu.vec25-seen) via api3.geo.admin.ch (fallback: Natural Earth)
- Station coordinates and rail lines: BAV Schienennetz (ch.bav.schienennetz) GeoPackage, shortest
  paths on the standard-gauge network between main stations
- Motorways: OSRM public demo server (OpenStreetMap data) between main stations
- CST hubs and first-section corridors: Sachplan Verkehr, Teil Unterirdischer Guetertransport (SUG),
  in force 25.06.2025, geodata ch.bav.sachplan-unterirdischer-guetertransport_kraft
- CST long-term network: SUG report fig. 5 (source: CST), drawn schematically along motorways
"""

from __future__ import annotations

import argparse
import heapq
import math
import sqlite3
import sys
from collections import defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from geoutil import (  # noqa: E402
    OUT,
    RAW,
    bbox_of,
    fetch,
    fetch_json,
    haversine_km,
    lv95_to_wgs84,
    parse_gpkg_geometry,
    point_in_polygon,
    polyline_km,
    ring_area_km2,
    simplify,
    signed_area,
    today_iso,
    write_json,
)

ND = 4  # coordinate decimals (~10 m)
TOL_EDGE_M = 45
TOL_CST_M = 30
TOL_OUTLINE_M = 120
TOL_LAKE_M = 90

GEO_ADMIN = "https://api3.geo.admin.ch/rest/services/api/MapServer"
OSRM = "https://router.project-osrm.org/route/v1/driving/"
SUG_URL = (
    "https://data.geo.admin.ch/ch.bav.sachplan-unterirdischer-guetertransport_kraft/"
    "unterirdischer-guetertransport_kraft/sachplan-unterirdischer-guetertransport_kraft_2056.gpkg"
)
RAIL_URL = "https://data.geo.admin.ch/ch.bav.schienennetz/schienennetz/schienennetz_2056_de.gpkg"
NE_BASE = "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/"

TERMS_BY = "Open use, source must be cited (opendata.swiss terms_by)"
ODBL = "ODbL 1.0, (c) OpenStreetMap contributors"

# id, display name, BAV Betriebspunkt number of the main station, population 31.12.2025 (BFS),
# fallback station coordinate (lon, lat) used only if the BAV download fails
CITIES = [
    ("zurich", "Zürich", 8503000, 440935, (8.5402, 47.3782)),
    ("geneve", "Genève", 8501008, 211152, (6.1424, 46.2102)),
    ("basel", "Basel", 8500010, 180097, (7.5895, 47.5474)),
    ("lausanne", "Lausanne", 8501120, 145596, (6.6291, 46.5168)),
    ("bern", "Bern", 8507000, 138562, (7.4391, 46.9490)),
    ("winterthur", "Winterthur", 8506000, 120741, (8.7240, 47.5003)),
    ("luzern", "Luzern", 8505000, 86699, (8.3101, 47.0502)),
    ("st_gallen", "St. Gallen", 8506302, 79487, (9.3697, 47.4233)),
    ("lugano", "Lugano", 8505300, 63691, (8.9466, 46.0055)),
    ("biel", "Biel/Bienne", 8504300, 57462, (7.2420, 47.1325)),
    ("bellinzona", "Bellinzona", 8505213, 45828, (9.0290, 46.1955)),
    ("neuchatel", "Neuchâtel", 8504221, 45466, (6.9356, 46.9969)),
    ("thun", "Thun", 8507100, 44163, (7.6297, 46.7547)),
    ("chur", "Chur", 8509000, 39753, (9.5292, 46.8531)),
    ("fribourg", "Fribourg", 8504100, 39599, (7.1509, 46.8033)),
    ("schaffhausen", "Schaffhausen", 8503424, 39228, (8.6330, 47.6980)),
    ("la_chaux_de_fonds", "La Chaux-de-Fonds", 8504314, 37858, (6.8255, 47.0995)),
    ("sion", "Sion", 8501506, 37844, (7.3592, 46.2274)),
    ("zug", "Zug", 8502204, 32160, (8.5154, 47.1735)),
]

# Motorway interchanges: averaged OSM highway=motorway_junction nodes (looked up once via Overpass)
JUNCTIONS = [
    ("jct_haerkingen", "Verzweigung Härkingen (A1/A2)", (7.8053, 47.3129), "A1/A2 motorway interchange next to the Härkingen logistics area"),
    ("jct_wiggertal", "Verzweigung Wiggertal (A1/A2)", (7.9188, 47.3036), "A2 towards Luzern leaves the A1 here"),
    ("jct_birrfeld", "Verzweigung Birrfeld (A1/A3)", (8.2448, 47.4446), "A3 from Basel joins the A1 here"),
]
# Rail-only / border junctions taken from BAV stations
RAIL_JUNCTIONS = [
    ("olten", "Olten", 8500218, (7.9077, 47.3519), "Main SBB rail hub (junction of the Basel, Bern, Zürich and Luzern lines)"),
    ("chiasso", "Chiasso", 8505307, (9.0313, 45.8326), "Border station / A2 border crossing to Italy"),
]

# OSRM routes between main stations. key -> list of node ids or (lon, lat) via points
ROUTES = {
    "geneve-lausanne": ["geneve", "lausanne"],
    "lausanne-avenches-bern": ["lausanne", (7.0250, 46.8822), "bern"],  # A1 via Yverdon/Payerne/Murten (CST only)
    "lausanne-fribourg": ["lausanne", "fribourg"],
    "fribourg-bern": ["fribourg", "bern"],
    "lausanne-neuchatel": ["lausanne", "neuchatel"],
    "neuchatel-biel": ["neuchatel", "biel"],
    "biel-bern": ["biel", "bern"],
    "neuchatel-la_chaux_de_fonds": ["neuchatel", "la_chaux_de_fonds"],
    "bern-thun": ["bern", "thun"],
    "lausanne-sion": ["lausanne", "sion"],
    "bern-zurich": ["bern", "zurich"],
    "basel-luzern": ["basel", "luzern"],
    "basel-zurich": ["basel", "zurich"],
    "zurich-winterthur": ["zurich", "winterthur"],
    "winterthur-st_gallen": ["winterthur", "st_gallen"],
    "winterthur-schaffhausen": ["winterthur", "schaffhausen"],
    "zurich-zug": ["zurich", "zug"],
    "zug-luzern": ["zug", "luzern"],
    "zurich-chur": ["zurich", "chur"],
    "st_gallen-chur": ["st_gallen", "chur"],
    "luzern-bellinzona": ["luzern", "bellinzona"],
    "bellinzona-lugano": ["bellinzona", "lugano"],
    "lugano-chiasso": ["lugano", "chiasso"],
    "chur-bellinzona": ["chur", "bellinzona"],
}

# road edges: from, to, motorway name, route key (edge = slice of the route between from and to)
ROAD_EDGES = [
    ("geneve", "lausanne", "A1", "geneve-lausanne"),
    ("lausanne", "fribourg", "A9/A12", "lausanne-fribourg"),
    ("fribourg", "bern", "A12", "fribourg-bern"),
    ("lausanne", "neuchatel", "A1/A5", "lausanne-neuchatel"),
    ("neuchatel", "biel", "A5", "neuchatel-biel"),
    ("biel", "bern", "A6", "biel-bern"),
    ("neuchatel", "la_chaux_de_fonds", "H20", "neuchatel-la_chaux_de_fonds"),
    ("bern", "thun", "A6", "bern-thun"),
    ("lausanne", "sion", "A9", "lausanne-sion"),
    ("bern", "jct_haerkingen", "A1", "bern-zurich"),
    ("jct_haerkingen", "jct_wiggertal", "A1", "bern-zurich"),
    ("jct_wiggertal", "jct_birrfeld", "A1", "bern-zurich"),
    ("jct_birrfeld", "zurich", "A1", "bern-zurich"),
    ("basel", "jct_haerkingen", "A2", "basel-luzern"),
    ("jct_wiggertal", "luzern", "A2", "basel-luzern"),
    ("basel", "jct_birrfeld", "A3", "basel-zurich"),
    ("zurich", "winterthur", "A1", "zurich-winterthur"),
    ("winterthur", "st_gallen", "A1", "winterthur-st_gallen"),
    ("winterthur", "schaffhausen", "A4", "winterthur-schaffhausen"),
    ("zurich", "zug", "A4", "zurich-zug"),
    ("zug", "luzern", "A4/A14", "zug-luzern"),
    ("zurich", "chur", "A3", "zurich-chur"),
    ("st_gallen", "chur", "A1/A13", "st_gallen-chur"),
    ("luzern", "bellinzona", "A2", "luzern-bellinzona"),
    ("bellinzona", "lugano", "A2", "bellinzona-lugano"),
    ("lugano", "chiasso", "A2", "lugano-chiasso"),
    ("chur", "bellinzona", "A13", "chur-bellinzona"),
]

RAIL_EDGES = [
    ("geneve", "lausanne"),
    ("lausanne", "fribourg"),
    ("fribourg", "bern"),
    ("lausanne", "neuchatel"),
    ("neuchatel", "biel"),
    ("neuchatel", "la_chaux_de_fonds"),
    ("biel", "bern"),
    ("biel", "olten"),
    ("bern", "thun"),
    ("thun", "sion"),
    ("lausanne", "sion"),
    ("bern", "olten"),
    ("basel", "olten"),
    ("olten", "zurich"),
    ("olten", "luzern"),
    ("basel", "zurich"),
    ("zurich", "winterthur"),
    ("winterthur", "st_gallen"),
    ("winterthur", "schaffhausen"),
    ("zurich", "zug"),
    ("zug", "luzern"),
    ("zug", "bellinzona"),
    ("bellinzona", "lugano"),
    ("lugano", "chiasso"),
    ("zurich", "chur"),
    ("st_gallen", "chur"),
]

# SUG hub perimeter centre points -> node ids. (SUG name, id, display name, kind, stage, role, note)
HUBS = [
    ("Niederbipp", "hub_niederbipp", "Hub Niederbipp", "consolidation_hub", "later", "collection_regional",
     "SUG perimeter (Vororientierung); not part of the first section, to be connected in a later stage"),
    ("Neuendorf", "hub_neuendorf", "Hub Neuendorf", "consolidation_hub", "first_section", "collection_regional",
     "SUG: collection and regional distribution, western end of the first section"),
    ("Härkingen", "hub_haerkingen", "Hub Härkingen", "consolidation_hub", "first_section", "main",
     "SUG main hub (Haupt-Hub) of the Gäu logistics region; links the system to western Switzerland in stage 1; "
     "about 0.7 km from the A1/A2 Härkingen interchange"),
    ("Rickenbach", "hub_rickenbach", "Hub Rickenbach", "consolidation_hub", "first_section", "collection_regional",
     "SUG: collection and regional distribution (Rickenbach SO, near Olten)"),
    ("Suhr", "hub_suhr", "Hub Suhr", "consolidation_hub", "first_section", "collection_regional",
     "SUG: collection and regional distribution (Aarau region)"),
    ("Schafisheim", "hub_schafisheim", "Hub Schafisheim", "consolidation_hub", "first_section", "collection_regional",
     "SUG: collection and regional distribution (Lenzburg region)"),
    ("Spreitenbach", "hub_spreitenbach", "Hub Spreitenbach", "consolidation_hub", "first_section", "collection_regional",
     "SUG: collection and regional distribution (Limmattal)"),
    ("Urdorf", "hub_urdorf", "Hub Urdorf", "consolidation_hub", "first_section", "collection_regional",
     "SUG: collection and regional distribution (Limmattal, west of Zürich)"),
    ("Zürich Oerlikon", "hub_zurich_oerlikon", "Hub Zürich Oerlikon", "distribution_hub", "first_section", "city_distribution",
     "SUG: fine distribution in the city (about 11,000 m2)"),
    ("Zürich Nord", "hub_zurich_nord", "Hub Zürich Nord", "distribution_hub", "open", "city_distribution",
     "SUG (Vororientierung): airport supply / fine distribution Opfikon-Glattbrugg-Kloten; need still to be clarified"),
    ("Zürich Ost", "hub_zurich_ost", "Hub Zürich Ost", "distribution_hub", "open", "city_distribution",
     "SUG (Vororientierung): need and link towards eastern Switzerland still to be clarified"),
]
ZENTRUM_SPLIT = [
    ("hub_zurich_zentrum_nord", "Hub Zürich Zentrum Nord", "north"),
    ("hub_zurich_zentrum_sued", "Hub Zürich Zentrum Süd", "south"),
]

# CST first section: (from, to, [SUG corridor codes], [intermediate SUG facility names as axis waypoints])
CST_FIRST = [
    ("hub_neuendorf", "hub_haerkingen", ["226-M-01-0005"], []),
    ("hub_haerkingen", "hub_rickenbach", ["226-M-01-0008"], []),
    ("hub_rickenbach", "hub_suhr", ["226-M-01-0011"], []),
    ("hub_suhr", "hub_schafisheim", ["226-M-01-0014"], []),
    ("hub_schafisheim", "hub_spreitenbach", ["226-M-01-0017", "226-M-01-0013"], ["ZA/US Hendschiken"]),
    ("hub_spreitenbach", "hub_urdorf", ["226-M-01-0009"], []),
    ("hub_urdorf", "hub_zurich_zentrum_sued", ["226-M-01-0016"], []),
    ("hub_zurich_zentrum_sued", "hub_zurich_zentrum_nord", [], []),
    ("hub_zurich_zentrum_nord", "hub_zurich_oerlikon", ["226-M-01-0018"], []),
    ("hub_zurich_oerlikon", "hub_zurich_nord", ["226-M-01-0003"], []),
    ("hub_zurich_oerlikon", "hub_zurich_ost", ["226-M-01-0015", "226-M-01-0002"], []),
]

# CST long-term network (schematic): from, to, route key whose polyline is sliced between the nodes
CST_NETWORK = [
    ("geneve", "lausanne", "geneve-lausanne"),
    ("lausanne", "bern", "lausanne-avenches-bern"),
    ("bern", "thun", "bern-thun"),
    ("bern", "hub_niederbipp", "bern-zurich"),
    ("hub_niederbipp", "hub_neuendorf", "bern-zurich"),
    ("hub_haerkingen", "basel", "basel-luzern"),
    ("hub_haerkingen", "luzern", "basel-luzern"),
    ("hub_zurich_ost", "winterthur", "zurich-winterthur"),
    ("winterthur", "st_gallen", "winterthur-st_gallen"),
]

LAKES = [
    ("Lake Geneva", "Le Léman"),
    ("Lake Constance", "Bodensee"),
    ("Lake Neuchâtel", "Lac de Neuchâtel"),
    ("Lake Maggiore", "Lago Maggiore"),
    ("Lake Lucerne", "Vierwaldstättersee"),
    ("Lake Zurich", "Zürichsee"),
    ("Lake Lugano", "Lago di Lugano"),
    ("Lake Thun", "Thuner See"),
    ("Lake Biel", "Bieler See"),
    ("Lake Zug", "Zuger See"),
    ("Lake Brienz", "Brienzer See"),
    ("Lake Walen", "Walensee"),
    ("Lake Murten", "Lac de Morat"),
    ("Lake Sempach", "Sempacher See"),
]
NE_LAKE_NAMES = {
    "Lake Geneva": "Lake Geneva", "Lake Constance": "Bodensee", "Lake Neuchâtel": "Neuchâtel",
    "Lake Lucerne": "Vierwaldstättersee", "Lake Zurich": "Zürichsee", "Lake Lugano": "Lago di Lugano - Ceresio",
    "Lake Thun": "Thunersee", "Lake Biel": "Bielersee", "Lake Zug": "Zugersee", "Lake Brienz": "Brienzersee",
    "Lake Walen": "Walensee", "Lake Murten": "MURTENSEE",
}


class Log:
    def __init__(self):
        self.notes: list[str] = []
        self.warnings: list[str] = []

    def warn(self, msg: str):
        print("WARNING:", msg, file=sys.stderr)
        self.warnings.append(msg)


# --------------------------------------------------------------------------- polygons helpers


def polygons_of(geom: dict):
    if geom["type"] == "Polygon":
        return [geom["coordinates"]]
    if geom["type"] == "MultiPolygon":
        return geom["coordinates"]
    return []


def rings_for_output(polygons, tol_m, min_hole_km2, min_part_km2=0.0):
    """Flatten polygons to simplified rings: exteriors (CCW) followed by large holes (CW)."""
    out = []
    for poly in polygons:
        ext = poly[0]
        if ring_area_km2(ext) < min_part_km2:
            continue
        r = simplify(ext, tol_m, closed=True, ndigits=ND)
        if len(r) >= 4:
            out.append(r if signed_area(r[:-1]) > 0 else r[::-1])
        for hole in poly[1:]:
            if ring_area_km2(hole) >= min_hole_km2:
                h = simplify(hole, tol_m, closed=True, ndigits=ND)
                if len(h) >= 4:
                    out.append(h if signed_area(h[:-1]) < 0 else h[::-1])
    return out


# --------------------------------------------------------------------------- outline & lakes


def load_outline(refresh, log, sources):
    try:
        d = fetch_json(
            f"{GEO_ADMIN}/identify",
            RAW / "swisstopo" / "swissboundaries3d_land.json",
            params=dict(
                geometry="8.2,46.8", geometryType="esriGeometryPoint", sr="4326",
                layers="all:ch.swisstopo.swissboundaries3d-land-flaeche.fill", tolerance="0",
                returnGeometry="true", geometryFormat="geojson", imageDisplay="500,500,96",
                mapExtent="5.9,45.8,10.5,47.8",
            ),
            refresh=refresh,
        )
        feats = [r for r in d["results"] if str(r.get("id")) == "CH"] or d["results"]
        polys = [p for f in feats for p in polygons_of(f["geometry"])]
        if not polys:
            raise ValueError("no polygon in swissBOUNDARIES3D response")
        sources.append({
            "what": "Swiss national border (outline)",
            "source": "swisstopo swissBOUNDARIES3D (Landesgebiet), via api3.geo.admin.ch",
            "url": "https://api3.geo.admin.ch/rest/services/api/MapServer/ch.swisstopo.swissboundaries3d-land-flaeche.fill",
            "licence": TERMS_BY + ", (c) swisstopo",
        })
    except Exception as err:  # noqa: BLE001
        log.warn(f"swissBOUNDARIES3D failed ({err}); falling back to Natural Earth")
        d = fetch_json(NE_BASE + "ne_10m_admin_0_countries.geojson", RAW / "naturalearth" / "ne_10m_admin_0_countries.geojson", refresh=refresh)
        feat = next(f for f in d["features"] if f["properties"].get("ADM0_A3") == "CHE")
        polys = polygons_of(feat["geometry"])
        sources.append({"what": "Swiss national border (outline) - FALLBACK", "source": "Natural Earth 1:10m admin 0",
                        "url": "https://www.naturalearthdata.com/", "licence": "Public domain"})
    return rings_for_output(polys, TOL_OUTLINE_M, min_hole_km2=1.0, min_part_km2=1.0)


def load_lakes(refresh, log, sources):
    lakes = []
    fallback_used = []
    ne = None
    for en, de in LAKES:
        polys = []
        try:
            d = fetch_json(
                f"{GEO_ADMIN}/find",
                RAW / "swisstopo" / "lakes" / f"{en.replace(' ', '_').lower()}.json",
                params=dict(layer="ch.bafu.vec25-seen", searchText=de, searchField="name", returnGeometry="true",
                            geometryFormat="geojson", sr="4326", contains="false"),
                refresh=refresh,
            )
            for r in d.get("results", []):
                polys.extend(polygons_of(r["geometry"]))
        except Exception as err:  # noqa: BLE001
            log.warn(f"VEC25 lake {de} failed: {err}")
        if not polys:
            if ne is None:
                ne = fetch_json(NE_BASE + "ne_10m_lakes_europe.geojson", RAW / "naturalearth" / "ne_10m_lakes_europe.geojson", refresh=refresh)
            name = NE_LAKE_NAMES.get(en)
            for f in ne["features"]:
                if name and f["properties"].get("name") == name:
                    polys.extend(polygons_of(f["geometry"]))
            if polys:
                fallback_used.append(en)
        if not polys:
            log.warn(f"lake {en} not found in any source; skipped")
            continue
        rings = rings_for_output(polys, TOL_LAKE_M, min_hole_km2=1.0, min_part_km2=0.05)
        if rings:
            lakes.append({"name": en, "rings": rings})
    sources.append({
        "what": "Lakes (14 largest Swiss lakes)",
        "source": "BAFU/swisstopo VECTOR25 lakes (ch.bafu.vec25-seen), via api3.geo.admin.ch",
        "url": "https://api3.geo.admin.ch/rest/services/api/MapServer/ch.bafu.vec25-seen",
        "licence": TERMS_BY + ", (c) swisstopo / BAFU",
    })
    if fallback_used:
        log.notes.append("Lakes from Natural Earth fallback (coarser): " + ", ".join(fallback_used))
        sources.append({"what": "Lakes fallback", "source": "Natural Earth 1:10m lakes Europe",
                        "url": "https://www.naturalearthdata.com/", "licence": "Public domain"})
    return lakes


# --------------------------------------------------------------------------- rail (BAV)


class RailNet:
    def __init__(self, path: Path):
        con = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
        self.knoten = {}  # oid -> (lon, lat)
        self.by_nr = {}  # Betriebspunkt number -> oid
        self.lv95 = {}
        for oid, nr, blob in con.execute("select interlis_oid, Betriebspunkt_Nummer, geom from Netzknoten"):
            if blob is None:
                continue
            t, c = parse_gpkg_geometry(blob)
            p = c[0] if t == "MultiPoint" else c
            self.lv95[oid] = (p[0], p[1])
            self.knoten[oid] = lv95_to_wgs84(p[0], p[1])
            if nr is not None:
                self.by_nr[int(nr)] = oid
        self.adj = defaultdict(list)
        self.segs = []
        q = ("select Infrastrukturbetr_TUAbkuerzung, rAnfangsknoten, rEndknoten, geom from Netzsegment "
             "where Spurweite in ('mm1435', 'mm1000_1435')")
        for tu, a, b, blob in con.execute(q):
            if blob is None or a not in self.knoten or b not in self.knoten:
                continue
            t, c = parse_gpkg_geometry(blob)
            parts = c if t.startswith("Multi") else [c]
            pts = []
            for part in parts:
                pts.extend(part if not pts else part[1:])
            ll = [lv95_to_wgs84(p[0], p[1]) for p in pts]
            if haversine_km(ll[0], self.knoten[a]) > haversine_km(ll[0], self.knoten[b]):
                ll = ll[::-1]
            km = polyline_km(ll)
            factor = 1.0 if tu and tu.startswith("SBB") else 1.15
            idx = len(self.segs)
            self.segs.append((a, b, ll, tu))
            self.adj[a].append((b, km * factor, idx))
            self.adj[b].append((a, km * factor, idx))
        con.close()

    def path(self, src: str, dst: str):
        dist = {src: 0.0}
        prev = {}
        pq = [(0.0, src)]
        while pq:
            d, u = heapq.heappop(pq)
            if u == dst:
                break
            if d > dist.get(u, math.inf):
                continue
            for v, w, idx in self.adj[u]:
                nd = d + w
                if nd < dist.get(v, math.inf):
                    dist[v] = nd
                    prev[v] = (u, idx)
                    heapq.heappush(pq, (nd, v))
        if dst not in prev and src != dst:
            return None, []
        coords, operators = [], []
        node = dst
        chain = []
        while node != src:
            u, idx = prev[node]
            chain.append((u, node, idx))
            node = u
        for u, v, idx in reversed(chain):
            a, b, ll, tu = self.segs[idx]
            seg = ll if a == u else ll[::-1]
            coords.extend(seg if not coords else seg[1:])
            operators.append(tu)
        return coords, operators


# --------------------------------------------------------------------------- OSRM


def osrm_route(key, points, refresh, log):
    pts = ";".join(f"{lon:.5f},{lat:.5f}" for lon, lat in points)
    try:
        d = fetch_json(OSRM + pts, RAW / "osrm" / f"{key}.json",
                       params={"overview": "full", "geometries": "geojson"}, refresh=refresh, pause=1.1, timeout=60)
        if d.get("code") != "Ok" or not d.get("routes"):
            raise ValueError(d.get("code"))
        return remove_spurs([tuple(p) for p in d["routes"][0]["geometry"]["coordinates"]]), True
    except Exception as err:  # noqa: BLE001
        log.warn(f"OSRM route {key} failed ({err}); using a schematic straight line")
        return [tuple(p) for p in points], False


def remove_spurs(coords, gap_km=0.08, min_loop_km=1.0):
    """Cut out-and-back detours (e.g. OSRM U-turns at a via point): whenever the route comes
    back within gap_km of an earlier point after more than min_loop_km, the loop is dropped."""
    n = len(coords)
    cum = [0.0]
    for a, b in zip(coords, coords[1:]):
        cum.append(cum[-1] + haversine_km(a, b))
    cell = 0.002
    grid = defaultdict(list)
    for j, (x, y) in enumerate(coords):
        grid[(int(x / cell), int(y / cell))].append(j)
    out = []
    i = 0
    while i < n:
        out.append(coords[i])
        x, y = coords[i]
        cx, cy = int(x / cell), int(y / cell)
        jump = None
        for gx in (cx - 1, cx, cx + 1):
            for gy in (cy - 1, cy, cy + 1):
                for j in grid.get((gx, gy), ()):
                    if j > i + 1 and cum[j] - cum[i] > min_loop_km and (jump is None or j > jump):
                        if haversine_km(coords[i], coords[j]) < gap_km:
                            jump = j
        i = jump if jump is not None else i + 1
    return out


def nearest_index(coords, pt):
    lat0 = math.radians(pt[1])
    kx = math.cos(lat0)
    best, bi = math.inf, 0
    for i, (x, y) in enumerate(coords):
        d = ((x - pt[0]) * kx) ** 2 + (y - pt[1]) ** 2
        if d < best:
            best, bi = d, i
    return bi, haversine_km(coords[bi], pt)


def slice_between(coords, a, b, log, label):
    ia, da = nearest_index(coords, a)
    ib, db = nearest_index(coords, b)
    for d, which in ((da, "start"), (db, "end")):
        if d > 2.0:
            log.warn(f"{label}: {which} node is {d:.1f} km from the source polyline")
    sub = coords[ia : ib + 1] if ia <= ib else coords[ib : ia + 1][::-1]
    sub = list(sub)
    if sub and haversine_km(sub[0], a) < 0.02:
        sub = sub[1:]
    if sub and haversine_km(sub[-1], b) < 0.02:
        sub = sub[:-1]
    return [tuple(a)] + sub + [tuple(b)]


# --------------------------------------------------------------------------- SUG / CST


def load_sug(path: Path):
    con = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
    facilities = {}
    for name, kind, blob in con.execute(
        "select FAC_NAME_D, FAC_KIND_D, geom from sug_sp_unterirdischer_guetertransport_kraft_facilities_point"
    ):
        _, p = parse_gpkg_geometry(blob)
        facilities.setdefault(name, []).append((kind, (p[0], p[1])))
    measures = {}
    for code, name, typ, coor, blob in con.execute(
        "select PLM_CODE, PLM_NAME_D, PLM_TYPE_D, COOR_LE_D, geom "
        "from sug_sp_unterirdischer_guetertransport_kraft_plmeasures_polygon"
    ):
        t, c = parse_gpkg_geometry(blob)
        polys = c if t == "MultiPolygon" else [c]
        measures[code] = {"name": name, "type": typ, "coordination": coor, "polys": polys}
    con.close()
    return facilities, measures


def facility_point(facilities, name):
    """LV95 point of a SUG facility (first match by name)."""
    cands = facilities.get(name, [])
    if not cands:
        raise KeyError(name)
    return cands[0][1]


def hub_perimeter_point(facilities, measures, name):
    """Centre point of the hub perimeter (facility named like the hub whose point lies in the hub perimeter)."""
    perim = next((m for m in measures.values() if m["name"] == name and m["type"].startswith("Planungsperimeter")), None)
    cands = [p for _k, p in facilities.get(name, [])]
    if perim:
        for p in cands:
            if any(point_in_polygon(p, poly) for poly in perim["polys"]):
                return p, perim
    return (cands[0] if cands else None), perim


def clip_halfplane(ring, a, b, keep_left: bool):
    """Sutherland-Hodgman clip of a ring against the half-plane left/right of line a->b."""

    def side(p):
        return (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])

    def inside(p):
        s = side(p)
        return s >= 0 if keep_left else s <= 0

    pts = ring[:-1] if ring[0] == ring[-1] else ring
    out = []
    for i, cur in enumerate(pts):
        prv = pts[i - 1]
        if inside(cur):
            if not inside(prv):
                out.append(_intersect(prv, cur, side))
            out.append(cur)
        elif inside(prv):
            out.append(_intersect(prv, cur, side))
    return out


def _intersect(p, q, side):
    sp, sq = side(p), side(q)
    t = sp / (sp - sq)
    return (p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1]))


def centroid(ring):
    a = cx = cy = 0.0
    n = len(ring)
    for i in range(n):
        x1, y1 = ring[i]
        x2, y2 = ring[(i + 1) % n]
        cr = x1 * y2 - x2 * y1
        a += cr
        cx += (x1 + x2) * cr
        cy += (y1 + y2) * cr
    a /= 2
    return (cx / (6 * a), cy / (6 * a))


def corridor_centerline(polys, waypoints, step=250.0):
    """Centre line (LV95) of planning corridor polygons along an axis through the waypoints.

    At every `step` metres along each axis segment a perpendicular cross-section is
    intersected with each corridor polygon; overlapping intervals are merged and the midpoint
    of the interval that contains (or is nearest to) the axis is kept.
    """
    out = [tuple(waypoints[0])]
    for A, B in zip(waypoints, waypoints[1:]):
        dx, dy = B[0] - A[0], B[1] - A[1]
        L = math.hypot(dx, dy)
        ux, uy = dx / L, dy / L
        nx, ny = -uy, ux
        n = max(1, int(L / step))
        for k in range(1, n):
            t = k * L / n
            px, py = A[0] + t * ux, A[1] + t * uy
            intervals = []
            for poly in polys:
                ss = []
                for ring in poly:
                    for p, q in zip(ring, ring[1:]):
                        tp = (p[0] - A[0]) * ux + (p[1] - A[1]) * uy - t
                        tq = (q[0] - A[0]) * ux + (q[1] - A[1]) * uy - t
                        if (tp > 0) != (tq > 0):
                            f = tp / (tp - tq)
                            x = p[0] + f * (q[0] - p[0])
                            y = p[1] + f * (q[1] - p[1])
                            ss.append((x - px) * nx + (y - py) * ny)
                ss.sort()
                intervals.extend((ss[i], ss[i + 1]) for i in range(0, len(ss) - 1, 2))
            if not intervals:
                continue
            intervals.sort()
            merged = [list(intervals[0])]
            for lo, hi in intervals[1:]:
                if lo <= merged[-1][1]:
                    merged[-1][1] = max(merged[-1][1], hi)
                else:
                    merged.append([lo, hi])
            best = min(merged, key=lambda iv: 0 if iv[0] <= 0 <= iv[1] else min(abs(iv[0]), abs(iv[1])))
            mid = (best[0] + best[1]) / 2
            if abs(mid) > 3000:
                continue
            out.append((px + mid * nx, py + mid * ny))
        out.append(tuple(B))
    # light smoothing of interior points
    sm = [out[0]]
    for i in range(1, len(out) - 1):
        sm.append(((out[i - 1][0] + 2 * out[i][0] + out[i + 1][0]) / 4, (out[i - 1][1] + 2 * out[i][1] + out[i + 1][1]) / 4))
    sm.append(out[-1])
    return sm


# --------------------------------------------------------------------------- main


def r5(x):
    return round(x, 5)


def build(refresh: bool):
    log = Log()
    sources: list[dict] = []

    outline = load_outline(refresh, log, sources)
    lakes = load_lakes(refresh, log, sources)

    # ---- rail network & station coordinates (BAV)
    rail = None
    try:
        rail_path = RAW / "rail" / "schienennetz_2056_de.gpkg"
        fetch(RAIL_URL, rail_path, refresh=refresh, timeout=600)
        rail = RailNet(rail_path)
        sources.append({
            "what": "Main-station coordinates and rail edges (shortest paths on the standard-gauge network)",
            "source": "BAV Schienennetz (ch.bav.schienennetz), Netzknoten + Netzsegmente",
            "url": "https://data.geo.admin.ch/browser/index.html#/collections/ch.bav.schienennetz",
            "licence": TERMS_BY + ", (c) BAV",
        })
    except Exception as err:  # noqa: BLE001
        log.warn(f"BAV rail network unavailable ({err}); station coordinates hard-coded, rail edges schematic")

    def station(nr, fallback):
        if rail and nr in rail.by_nr:
            return rail.knoten[rail.by_nr[nr]]
        return fallback

    nodes: dict[str, dict] = {}
    cities = []
    for rank, (cid, name, nr, pop, fb) in enumerate(sorted(CITIES, key=lambda c: -c[3]), start=1):
        lon, lat = station(nr, fb)
        cities.append({"id": cid, "name": name, "lon": r5(lon), "lat": r5(lat), "population": pop, "rank": rank})
        nodes[cid] = {"id": cid, "kind": "city", "name": name, "lon": r5(lon), "lat": r5(lat),
                      "note": f"Main railway station (BAV/UIC {nr}); population {pop:,} (31.12.2025)"}
    for jid, name, (lon, lat), note in JUNCTIONS:
        nodes[jid] = {"id": jid, "kind": "junction", "name": name, "lon": lon, "lat": lat, "note": note}
    for jid, name, nr, fb, note in RAIL_JUNCTIONS:
        lon, lat = station(nr, fb)
        nodes[jid] = {"id": jid, "kind": "junction", "name": name, "lon": r5(lon), "lat": r5(lat), "note": note}
    sources.append({
        "what": "City populations (permanent resident population 31.12.2025)",
        "source": "BFS STATPOP, as listed in de.wikipedia 'Liste der Städte in der Schweiz'",
        "url": "https://de.wikipedia.org/wiki/Liste_der_St%C3%A4dte_in_der_Schweiz",
        "licence": "BFS OGD (open use, source must be cited); Wikipedia text CC BY-SA 4.0",
    })
    sources.append({
        "what": "Motorway interchange coordinates (Härkingen, Wiggertal, Birrfeld)",
        "source": "OpenStreetMap highway=motorway_junction nodes via Overpass API (hard-coded averages)",
        "url": "https://www.openstreetmap.org/", "licence": ODBL,
    })

    # ---- SUG hubs
    sug_path = RAW / "sug" / "sug_2056.gpkg"
    fetch(SUG_URL, sug_path, refresh=refresh, timeout=300)
    facilities, measures = load_sug(sug_path)
    hub_lv95 = {}
    for sug_name, hid, name, kind, stage, role, note in HUBS:
        p, perim = hub_perimeter_point(facilities, measures, sug_name)
        if p is None:
            log.warn(f"SUG hub {sug_name} not found")
            continue
        hub_lv95[hid] = p
        lon, lat = lv95_to_wgs84(*p)
        coor = f" Coordination level: {perim['coordination']}." if perim else ""
        nodes[hid] = {"id": hid, "kind": kind, "name": name, "lon": r5(lon), "lat": r5(lat),
                      "note": note + "." + coor, "stage": stage, "role": role}
    # Zürich Zentrum: one SUG perimeter for two hubs north and south of the track field
    zz = next(m for m in measures.values() if m["name"] == "Zürich Zentrum" and m["type"].startswith("Planungsperimeter"))
    ring = max((poly[0] for poly in zz["polys"]), key=lambda r: abs(signed_area(r)))
    if rail and 8503001 in rail.by_nr and 8503020 in rail.by_nr:
        axis_a, axis_b = rail.lv95[rail.by_nr[8503001]], rail.lv95[rail.by_nr[8503020]]  # Altstetten -> Hardbrücke
    else:
        axis_a, axis_b = (2679300.0, 1249500.0), (2681400.0, 1248800.0)
    for hid, name, side in ZENTRUM_SPLIT:
        part = clip_halfplane(ring, axis_a, axis_b, keep_left=(side == "north"))
        c = centroid(part)
        hub_lv95[hid] = c
        lon, lat = lv95_to_wgs84(*c)
        nodes[hid] = {
            "id": hid, "kind": "distribution_hub", "name": name, "lon": r5(lon), "lat": r5(lat),
            "note": (f"SUG 'Zürich Zentrum' perimeter (Vororientierung): two hubs for fine distribution in the city, at least one "
                     f"{'north' if side == 'north' else 'south'} of the track field. Position = area centroid of the perimeter part "
                     f"{side} of the Altstetten-Hardbrücke track axis (approximate)."),
            "stage": "first_section", "role": "city_distribution",
        }
    sources.append({
        "what": "CST hub sites and first-section planning corridors",
        "source": "Sachplan Verkehr, Teil Unterirdischer Gütertransport (SUG), UVEK/BAV/ARE, in force 25.06.2025 "
                  "(geodata ch.bav.sachplan-unterirdischer-guetertransport_kraft)",
        "url": "https://data.geo.admin.ch/browser/index.html#/collections/ch.bav.sachplan-unterirdischer-guetertransport_kraft",
        "licence": TERMS_BY + ", (c) BAV",
    })
    sources.append({
        "what": "CST long-term network (Geneva-St. Gallen axis, branches Basel, Luzern, Thun) and project text",
        "source": "SUG report, chapter 3.1 and fig. 5 'Geplantes Gesamtnetz von CST' (source: CST)",
        "url": "https://www.bav.admin.ch/dam/de/sd-web/QE5cCy-jM91H/sachplan-verkehr-teil-unterirdischer-guetertransport.pdf",
        "licence": "Federal publication, free use with source",
    })
    sources.append({
        "what": "CST project status (paused)",
        "source": "SRF News 22.09.2025; cst.ch 'Stand'",
        "url": "https://www.srf.ch/news/schweiz/unerfuellte-voraussetzungen-schweiz-legt-projekt-cargo-sous-terrain-voruebergehend-auf-eis",
        "licence": "Facts only (no content reproduced)",
    })

    def ll(nid):
        n = nodes[nid]
        return (n["lon"], n["lat"])

    edges = []

    def add_edge(mode, status, name, a, b, coords, tol):
        out = simplify(coords, tol, ndigits=ND)
        # make sure the polyline starts/ends exactly at the (rounded) node positions
        out[0] = [round(nodes[a]["lon"], ND), round(nodes[a]["lat"], ND)]
        out[-1] = [round(nodes[b]["lon"], ND), round(nodes[b]["lat"], ND)]
        eid = f"{mode}_{a}_{b}"
        k = 2
        while any(e["id"] == eid for e in edges):
            eid = f"{mode}_{a}_{b}_{k}"
            k += 1
        edges.append({"id": eid, "mode": mode, "status": status, "name": name, "from": a, "to": b,
                      "distance_km": round(polyline_km(out), 1), "coords": out})

    # ---- road (OSRM)
    routes = {}
    osrm_ok = True
    for key, pts in ROUTES.items():
        points = [ll(p) if isinstance(p, str) else p for p in pts]
        routes[key], ok = osrm_route(key, points, refresh, log)
        osrm_ok &= ok
    for a, b, name, key in ROAD_EDGES:
        add_edge("road", "existing", name, a, b, slice_between(routes[key], ll(a), ll(b), log, f"road {a}-{b}"), TOL_EDGE_M)
    add_edge("road", "existing", "Access road", "jct_haerkingen", "hub_haerkingen", [ll("jct_haerkingen"), ll("hub_haerkingen")], TOL_EDGE_M)
    sources.append({
        "what": "Road edges (national motorways between main stations)",
        "source": "OSRM public demo server (car profile, fastest route) on OpenStreetMap data",
        "url": "https://router.project-osrm.org/", "licence": ODBL,
    })
    if not osrm_ok:
        log.notes.append("Some OSRM requests failed; those road edges are schematic straight lines (see build warnings).")

    # ---- rail (BAV network)
    for a, b in RAIL_EDGES:
        coords, ops = (None, [])
        if rail:
            src = rail.by_nr.get(next((c[2] for c in CITIES if c[0] == a), None) or next((j[2] for j in RAIL_JUNCTIONS if j[0] == a), None))
            dst = rail.by_nr.get(next((c[2] for c in CITIES if c[0] == b), None) or next((j[2] for j in RAIL_JUNCTIONS if j[0] == b), None))
            if src and dst:
                coords, ops = rail.path(src, dst)
        if not coords:
            log.warn(f"rail {a}-{b}: no path on the BAV network; schematic straight line")
            coords = [ll(a), ll(b)]
        name = "SBB main line"
        if ops and any(o and o.startswith("BLS") for o in ops):
            name = "BLS/SBB main line"
        add_edge("rail", "existing", name, a, b, coords, TOL_EDGE_M)

    # ---- CST first section (SUG corridors)
    for a, b, codes, vias in CST_FIRST:
        wps = [hub_lv95[a]] + [facility_point(facilities, v) for v in vias] + [hub_lv95[b]]
        polys = [poly for code in codes for poly in measures[code]["polys"]]
        line = corridor_centerline(polys, wps) if polys else wps
        coords = [lv95_to_wgs84(x, y) for x, y in line]
        add_edge("cst", "planned_first_section", "CST", a, b, coords, TOL_CST_M)

    # ---- CST long-term network (schematic, along motorways)
    for a, b, key in CST_NETWORK:
        add_edge("cst", "planned_network", "CST", a, b, slice_between(routes[key], ll(a), ll(b), log, f"cst {a}-{b}"), TOL_EDGE_M)

    # ---- meta
    all_outline_pts = [p for r in outline for p in r]
    bbox = [round(v, ND) for v in bbox_of(all_outline_pts)]
    notes = [
        "CST PROJECT STATUS: on 22.09.2025 the Confederation (UVEK/BAV), the cantons of Zurich, Aargau and Solothurn and the "
        "City of Zurich suspended further work on the Cargo sous terrain sectoral plan and permits after CST declared the "
        "project not financially viable under current law; cst.ch: 'not abandoned, but currently not realisable'. All CST "
        "hubs and edges are planning states (SUG 25.06.2025), not commitments.",
        "CST corridors are SCHEMATIC. First section (Neuendorf/Härkingen - Zürich, about 75 km, 12 hubs in the SUG): geometry "
        "is the centre line of the SUG planning corridors, which are several hundred metres to about 2 km wide; the "
        "tunnel alignment is not fixed. The long-term network (planned_network) reuses motorway polylines "
        "(A1, A2, A6) and is purely illustrative.",
        "CST hub positions = SUG 'Zentrumspunkt' of each hub planning perimeter. Zürich Zentrum Nord/Süd are approximate area "
        "centroids of the single SUG 'Zürich Zentrum' perimeter, split along the Altstetten-Hardbrücke track axis.",
        "Hub stage: first_section = part of the first stage; later = Niederbipp, to be connected in a later stage; "
        "open = Zürich Nord / Zürich Ost, whose need and connection to eastern Switzerland the SUG leaves open. The "
        "planned_network link to Winterthur is drawn from Hub Zürich Ost (assumption).",
        "Long-term network endpoints (Genève, Lausanne, Bern, Thun, Basel, Luzern, Winterthur, St. Gallen) use the city "
        "nodes (main stations) as stand-ins because no hub sites are published there.",
        "Road edges: OSRM fastest car routes between main stations, so the first and last kilometres run on city streets. "
        "Interchange-to-interchange edges are slices of those routes at the OSM interchange coordinates. A road path "
        "hub_haerkingen -> jct_haerkingen -> jct_wiggertal -> jct_birrfeld -> zurich exists (Access road + A1 edges).",
        "Rail edges: shortest path on the BAV standard-gauge network between main stations, with SBB-operated segments "
        "preferred. Thun-Sion runs through the BLS Lötschberg base tunnel. Edges are named 'SBB main line' "
        "(or 'BLS/SBB main line' where BLS infrastructure is used).",
        "Cities: the 19 largest municipalities, leaving out agglomeration suburbs (Köniz, Vernier, Lancy, Uster, "
        "Dübendorf, Emmen). Rank is the rank within this list. City node coordinates are the main railway stations.",
        "distance_km is measured along the simplified output polyline. Geometry is simplified with Douglas-Peucker "
        f"(edges {TOL_EDGE_M} m, CST first section {TOL_CST_M} m, outline {TOL_OUTLINE_M} m, lakes {TOL_LAKE_M} m) and "
        f"rounded to {ND} decimals.",
        "outline and lake rings: exteriors are counter-clockwise, holes clockwise (Büsingen/Campione enclaves, large "
        "islands). Render them with fill-rule evenodd. bbox is the bbox of the Swiss outline; lakes extend beyond it.",
        "Border lakes come from VECTOR25 and are cut at the edge of the Swiss map coverage, not at the border: Lake "
        "Maggiore covers only its northern part (about 65 of 212 km2) and Lake Constance lacks the Überlinger See. "
        "Clip the lakes to the outline (or let the map frame cut them) for a clean look.",
    ] + log.notes
    if log.warnings:
        notes.append("Build warnings: " + " | ".join(log.warnings))

    doc = {
        "meta": {"generated": today_iso(), "crs": "WGS84 lon/lat", "bbox": bbox, "sources": sources, "notes": notes},
        "outline": outline,
        "lakes": lakes,
        "cities": cities,
        "nodes": list(nodes.values()),
        "edges": edges,
    }
    size = write_json(OUT / "switzerland.json", doc)
    by = defaultdict(int)
    for e in edges:
        by[(e["mode"], e["status"])] += 1
    print(f"wrote {OUT / 'switzerland.json'} ({size / 1024:.1f} KB)")
    print(f"outline rings {len(outline)} ({sum(len(r) for r in outline)} pts), lakes {len(lakes)}, cities {len(cities)}, nodes {len(nodes)}")
    for k, v in sorted(by.items()):
        print("  edges", k, v)
    if log.warnings:
        print(f"{len(log.warnings)} warnings", file=sys.stderr)
    return doc


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--refresh", action="store_true", help="ignore cached raw downloads")
    args = ap.parse_args()
    build(args.refresh)


if __name__ == "__main__":
    main()
