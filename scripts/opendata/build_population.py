"""Build web/data/opendata/population.json: resident population by Kreis and Quartier, latest year.

HOW TO RE-RUN
-------------
From the project root:

    uv run python scripts/opendata/build_population.py             # re-uses data/raw/opendata/ cache
    uv run python scripts/opendata/build_population.py --refresh   # downloads again
    uv run pytest tests/test_opendata.py -q

SOURCES (Stadt Zürich, Statistik Stadt Zürich, CC0)
- Bevölkerung nach Stadtkreis (1993-latest): https://data.stadt-zuerich.ch/dataset/bev_bestand_jahr_kreis_od3242
- Bevölkerung nach Stadtquartier (1941-latest): https://data.stadt-zuerich.ch/dataset/bev_bestand_jahr_quartier_od3240
Population = "wirtschaftliche Wohnbevölkerung" (economic resident population) at 31 December.

WHAT IT PRODUCES
- districts: {kreis_N: {population, area_km2, density_per_km2, change_10y_pct}}
- quarters: [{id, name, district, population}]
- trend_city: total population per year since 1993
"""

from __future__ import annotations

import csv
import io
import sys
from collections import defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from odutil import (  # noqa: E402
    KREISE, PUBLISHER_STZH, RAW, Districts, ckan_package, cli, dataset_url, fetch, kreis_id, licence_of,
    meta, retrieved, write_json,
)

PKG_K = "bev_bestand_jahr_kreis_od3242"
PKG_Q = "bev_bestand_jahr_quartier_od3240"
URL_K = f"https://data.stadt-zuerich.ch/dataset/{PKG_K}/download/BEV324OD3242.csv"
URL_Q = f"https://data.stadt-zuerich.ch/dataset/{PKG_Q}/download/BEV324OD3240.csv"


def rows_of(path: Path, need: set[str]):
    rows = list(csv.DictReader(io.StringIO(path.read_bytes().decode("utf-8-sig"))))
    if not rows or not need <= set(rows[0]):
        raise SystemExit(f"unexpected schema in {path.name}, need {sorted(need)}")
    return rows


def main():
    args = cli(__doc__).parse_args()
    raw_k, raw_q = RAW / "BEV324OD3242.csv", RAW / "BEV324OD3240.csv"
    pkg_k = ckan_package(PKG_K, refresh=args.refresh)
    ckan_package(PKG_Q, refresh=args.refresh)
    fetch(URL_K, raw_k, refresh=args.refresh)
    fetch(URL_Q, raw_q, refresh=args.refresh)
    rk = rows_of(raw_k, {"StichtagDatJahr", "KreisSort", "AnzBestWir"})
    rq = rows_of(raw_q, {"StichtagDatJahr", "QuarSort", "QuarLang", "AnzBestWir"})

    by_year_kreis = defaultdict(dict)
    for r in rk:
        k = kreis_id(r["KreisSort"])
        if k:
            by_year_kreis[int(r["StichtagDatJahr"])][k] = int(r["AnzBestWir"])
    year = max(by_year_kreis)
    if set(by_year_kreis[year]) != set(KREISE):
        raise SystemExit(f"not all 12 Kreise present for {year}")
    base = year - 10 if (year - 10) in by_year_kreis else min(by_year_kreis)

    area = Districts().area_km2
    districts = {}
    for k in KREISE:
        pop = by_year_kreis[year][k]
        old = by_year_kreis[base].get(k)
        districts[k] = {
            "population": pop,
            "area_km2": area.get(k),
            "density_per_km2": round(pop / area[k]) if area.get(k) else None,
            f"population_{base}": old,
            "change_10y_pct": round(100 * (pop - old) / old, 1) if old else None,
        }

    quarters = []
    for r in rq:
        if int(r["StichtagDatJahr"]) != year:
            continue
        qid = int(r["QuarSort"])
        quarters.append({"id": qid, "name": r["QuarLang"].strip(), "district": kreis_id(qid // 10),
                         "population": int(r["AnzBestWir"])})
    quarters.sort(key=lambda q: q["id"])
    total = sum(d["population"] for d in districts.values())
    qsum = sum(q["population"] for q in quarters)
    if qsum != total:
        print(f"warning: quarter sum {qsum} != Kreis sum {total}")

    doc = {
        "meta": meta(
            title="Resident population by Kreis and Quartier, City of Zurich",
            publisher=PUBLISHER_STZH + "; Statistik Stadt Zürich",
            url=dataset_url(PKG_K),
            licence=licence_of(pkg_k),
            retrieved_date=retrieved(raw_k),
            records=len(districts) + len(quarters),
            notes=[
                f"Economic resident population (wirtschaftliche Wohnbevölkerung) on 31 Dec {year}, from the "
                "population register.",
                f"Quarter figures: {dataset_url(PKG_Q)} (CC0). Quarters 11-123 map to Kreis = id // 10.",
                "area_km2 is the area of the Kreis polygon in web/data/geo/zurich.json, which includes the lake share of "
                "Kreis 1, 2, 7 and 8, so density is slightly understated for lakeside Kreise.",
            ],
            year=year,
            source_last_updated=pkg_k.get("dateLastUpdated"),
        ),
        "year": year,
        "total": total,
        "districts": districts,
        "quarters": quarters,
        "trend_city": {str(y): sum(v.values()) for y, v in sorted(by_year_kreis.items())},
    }
    write_json("population.json", doc)
    print(f"{year}: total {total}; quarters {len(quarters)}")


if __name__ == "__main__":
    main()
