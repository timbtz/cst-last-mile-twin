"""Build web/data/opendata/pharmacies.json: official pharmacy counts, OSM comparison and health sites.

HOW TO RE-RUN
-------------
From the project root (run build_population.py first so per-resident rates can be added):

    uv run python scripts/opendata/build_pharmacies.py             # re-uses data/raw/opendata/ cache
    uv run python scripts/opendata/build_pharmacies.py --refresh   # downloads again
    uv run pytest tests/test_opendata.py -q

SOURCES
- Statistisches Amt Kanton Zürich, indicator 546 "Apotheken [Anz.]" per municipality, 1990-latest
  (opendata.swiss "apotheken-anz"; terms: open use, must provide the source):
  https://www.web.statistik.zh.ch/ogd/data/KANTON_ZUERICH_546.csv
- Same, indicator 542 "Aerzte [Anz.]" (doctors in private practice): .../KANTON_ZUERICH_542.csv
- Stadt Zürich "Spital" and "Gesundheitszentrum" POIs (CC0), WFS:
  https://data.stadt-zuerich.ch/dataset/geo_spital, https://data.stadt-zuerich.ch/dataset/geo_gesundheitszentrum
- OSM pharmacies per Kreis from web/data/geo/zurich.json (ODbL) for the comparison.

Neither the city nor the canton publishes pharmacy LOCATIONS as open data (checked data.stadt-zuerich.ch,
opendata.swiss and the canton's catalogue on 2026-12-05). The official numbers are counts for the whole
municipality only, so the per-Kreis split stays OSM-based and is scaled to the official total.
"""

from __future__ import annotations

import csv
import io
import json
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from odutil import (  # noqa: E402
    CC0, GEO_ZURICH, KREISE, ND, OUT, RAW, Districts, ckan_package, cli, dataset_url, fetch, meta, retrieved,
    wfs_geojson, write_json,
)

URL_546 = "https://www.web.statistik.zh.ch/ogd/data/KANTON_ZUERICH_546.csv"
URL_542 = "https://www.web.statistik.zh.ch/ogd/data/KANTON_ZUERICH_542.csv"
OS_546 = "https://opendata.swiss/de/dataset/apotheken-anz"
KTZH_LICENCE = "opendata.swiss terms_by: open use, must provide the source (Statistisches Amt Kanton Zürich)"
BFS_ZURICH = "261"
EXCLUDE_DA: set[str] = set()  # "da" (department) values to skip; non-hospital departments use the POI name


def series(path: Path, bfs: str) -> dict[str, int]:
    rows = list(csv.DictReader(io.StringIO(path.read_bytes().decode("utf-8-sig"))))
    need = {"BFS_NR", "INDIKATOR_JAHR", "INDIKATOR_VALUE"}
    if not rows or not need <= set(rows[0]):
        raise SystemExit(f"unexpected schema in {path.name}")
    out = {}
    for r in rows:
        if r["BFS_NR"].strip() != bfs:
            continue
        try:
            out[r["INDIKATOR_JAHR"].strip()] = int(float(r["INDIKATOR_VALUE"]))
        except ValueError:  # 'null' or empty for years without data
            continue
    return dict(sorted(out.items()))


def health_sites(districts: Districts, refresh: bool):
    hosp = wfs_geojson("Spital", "poi_spital_view", RAW / "spital.geojson", refresh=refresh)
    care = wfs_geojson("Gesundheitszentrum", "poi_gesundheitszentrum_view", RAW / "gesundheitszentrum.geojson",
                       refresh=refresh)
    groups = defaultdict(list)
    for f in hosp["features"]:
        p, g = f.get("properties") or {}, f.get("geometry") or {}
        if g.get("type") != "Point":
            continue
        da = (p.get("da") or "").strip()
        name = re.sub(r"\s+", " ", str(p.get("name") or "")).strip()
        addr = str(p.get("adresse") or "")
        if da in EXCLUDE_DA or not name:
            continue
        if da.startswith("Stadtspital"):
            inst = "Stadtspital Zürich Europaallee" if ("Europaallee" in name or addr.startswith("Gustav-Gull")) else da
        else:
            inst = name
        groups[("hospital", inst)].append((tuple(g["coordinates"][:2]), addr))
    for f in care["features"]:
        p, g = f.get("properties") or {}, f.get("geometry") or {}
        name = re.sub(r"\s+", " ", str(p.get("name") or "")).strip()
        if g.get("type") != "Point":
            continue
        if "Gesundheitszentrum für das Alter" in name:
            kind = "care_centre"
        elif name.startswith("Pflegewohngruppe") and name != "Pflegewohngruppen":
            kind = "care_group"
        else:
            continue
        groups[(kind, name)].append((tuple(g["coordinates"][:2]), str(p.get("adresse") or "")))
    sites, outside = [], []
    for (kind, inst), pts in groups.items():
        (lon, lat), addr = Counter(pts).most_common(1)[0][0]
        k = districts.kreis_of(lon, lat)
        if k is None:  # city-run site outside the city boundary (e.g. a care centre in Zollikon)
            outside.append(inst)
            continue
        sites.append({"id": f"{kind}_{len(sites) + 1}", "kind": kind, "name": inst[:80], "address": addr[:60],
                      "lon": round(lon, ND), "lat": round(lat, ND), "district": k})
    sites.sort(key=lambda s: (s["kind"], s["name"]))
    for i, s in enumerate(sites, 1):
        s["id"] = f"hs_{i}"
    return sites, outside


def main():
    args = cli(__doc__).parse_args()
    raw546 = fetch(URL_546, RAW / "ktzh_546_apotheken.csv", refresh=args.refresh)
    raw542 = fetch(URL_542, RAW / "ktzh_542_aerzte.csv", refresh=args.refresh)
    ckan_package("geo_spital", refresh=args.refresh)
    ckan_package("geo_gesundheitszentrum", refresh=args.refresh)
    city = series(raw546, BFS_ZURICH)
    canton = series(raw546, "0")
    doctors = series(raw542, BFS_ZURICH)
    if not city:
        raise SystemExit("no pharmacy series for the City of Zurich (BFS 261)")
    year = max(city)
    official = city[year]

    zh = json.loads(GEO_ZURICH.read_text(encoding="utf-8"))
    osm_by = zh["counts"]["pharmacy"]["by_district"]
    osm_total = zh["counts"]["pharmacy"]["total"]
    scale = official / osm_total if osm_total else None
    pop = None
    pop_path = OUT / "population.json"
    if pop_path.exists():
        pop = json.loads(pop_path.read_text(encoding="utf-8"))
    by_district = {}
    for k in KREISE:
        n = osm_by.get(k, 0)
        row = {"osm": n, "estimated_official": round(n * scale, 1) if scale else None}
        if pop:
            p = pop["districts"][k]["population"]
            row["residents"] = p
            row["osm_per_10k_residents"] = round(10_000 * n / p, 2) if p else None
        by_district[k] = row

    districts = Districts()
    sites, outside = health_sites(districts, args.refresh)
    kinds = Counter(s["kind"] for s in sites)
    doc = {
        "meta": meta(
            title="Pharmacies in the City of Zurich: official counts, OSM comparison, hospitals and care centres",
            publisher="Statistisches Amt des Kantons Zürich (pharmacy and doctor counts); Stadt Zürich (health sites)",
            url=OS_546,
            licence=KTZH_LICENCE + "; health sites " + CC0 + "; OSM counts ODbL 1.0",
            retrieved_date=retrieved(raw546),
            records=len(sites) + len(city),
            notes=[
                f"Official number of public pharmacies in the municipality of Zurich (BFS 261): {official} in {year} "
                f"(canton: {canton.get(year)}). OSM (web/data/geo/zurich.json) has {osm_total}, i.e. "
                f"{round(100 * osm_total / official)} % coverage.",
                "No official pharmacy locations or per-Kreis counts are published as open data; by_district uses "
                "the OSM points and estimated_official = OSM count x official/OSM total.",
                "Pharmacy employment is not separable in STATENT (NOGA 47.73 sits inside group 477); see "
                "employment.json codes 86/861/862/87 for health-sector employment per Kreis.",
                f"health_sites: {dict(kinds)} from Stadt Zürich POIs 'Spital' ({dataset_url('geo_spital')}) and "
                f"'Gesundheitszentrum' ({dataset_url('geo_gesundheitszentrum')}); department records are merged "
                "into one site per institution. The city list covers the municipal hospitals and a few private "
                "clinics, not every hospital. Dropped as outside the city boundary: " + (", ".join(outside) or "none")
                + ".",
                f"doctors_city: doctors in private practice (indicator 542, {URL_542}), same terms.",
            ],
            year=int(year),
            source_csv=URL_546,
        ),
        "official": {
            "city_total": official,
            "year": int(year),
            "city_by_year": city,
            "canton_by_year": canton,
            "doctors_city_by_year": doctors,
        },
        "osm": {"total": osm_total, "coverage_vs_official": round(osm_total / official, 3)},
        "by_district": by_district,
        "health_sites": sites,
    }
    write_json("pharmacies.json", doc)
    print(f"official {official} ({year}), OSM {osm_total}; health sites {dict(kinds)}")


if __name__ == "__main__":
    main()
