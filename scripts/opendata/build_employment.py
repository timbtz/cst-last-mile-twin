"""Build web/data/opendata/employment.json: workplaces, employees and FTE by Kreis and Quartier (STATENT).

HOW TO RE-RUN
-------------
From the project root:

    uv run python scripts/opendata/build_employment.py             # re-uses data/raw/opendata/ cache
    uv run python scripts/opendata/build_employment.py --refresh   # downloads again
    uv run pytest tests/test_opendata.py -q

SOURCE
- Stadt Zürich, "Arbeitsstätten, Beschäftigte und Vollzeitäquivalente nach Sektor und Wirtschaftszweig"
  (BFS STATENT, aggregated by Statistik Stadt Zürich), CC0, 2011-2024:
  https://data.stadt-zuerich.ch/dataset/bfs_wir_statent_ast_beschaeftigte_vza_sektor_jahr_od2551
  One row per year x area (city, 12 Kreise, 34 Quartiere) x NOGA 2008 code (sector, section, division, group).

WHAT IT PRODUCES
- sectors: the NOGA codes we keep, with label and level
- citywide / districts / quarters: {code: [workplaces, employees, fte]} for the latest year
  (null where Statistik Stadt Zürich suppresses small numbers, marked "K" in the source)
- trend_citywide: employees per year 2011-latest for the freight-relevant codes
"""

from __future__ import annotations

import csv
import io
import sys
from collections import defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from odutil import (  # noqa: E402
    KREISE, PUBLISHER_STZH, RAW, ckan_package, cli, dataset_url, fetch, kreis_id, licence_of, meta,
    retrieved, write_json,
)

PKG = "bfs_wir_statent_ast_beschaeftigte_vza_sektor_jahr_od2551"
URL = f"https://data.stadt-zuerich.ch/dataset/{PKG}/download/WIR255OD2551.csv"

# NOGA 2008 codes kept (BrancheCd in the source). Sections A-S are always kept as well.
FOCUS = {
    "0": ("total", "All sectors"),
    "46": ("wholesale", "Wholesale trade"),
    "463": ("wholesale_food", "Wholesale of food, beverages and tobacco"),
    "47": ("retail", "Retail trade"),
    "471": ("retail_general", "Retail in non-specialised stores (supermarkets, department stores)"),
    "472": ("retail_food", "Retail of food, beverages, tobacco in specialised stores (bakeries, butchers ...)"),
    "477": ("retail_other", "Retail of other goods in specialised stores (incl. pharmacies 47.73, not split out)"),
    "55": ("accommodation", "Accommodation (hotels)"),
    "56": ("food_service", "Food and beverage service activities"),
    "561": ("restaurants", "Restaurants, cafes, snack bars, ice cream parlours"),
    "562": ("catering", "Event catering and other food services (canteens)"),
    "563": ("bars", "Beverage serving activities (bars)"),
    "86": ("health", "Human health activities"),
    "861": ("hospitals", "Hospital activities"),
    "862": ("medical_practices", "Medical and dental practice activities"),
    "869": ("health_other", "Other human health activities"),
    "87": ("care_homes", "Residential care activities"),
    "10": ("food_manufacturing", "Manufacture of food products"),
    "107": ("bakery_production", "Manufacture of bakery and farinaceous products"),
    "49": ("land_transport", "Land transport"),
    "494": ("road_freight", "Freight transport by road and removal services"),
    "52": ("warehousing", "Warehousing and support activities for transportation"),
    "53": ("postal_courier", "Postal and courier activities"),
}
TREND_CODES = ["0", "47", "471", "472", "56", "561", "86", "862", "46", "53"]


def num(v):
    v = (v or "").strip()
    if v in ("", "K", "k", "-"):
        return None
    try:
        return int(float(v))
    except ValueError:
        return None


def main():
    args = cli(__doc__).parse_args()
    raw = RAW / "WIR255OD2551.csv"
    pkg = ckan_package(PKG, refresh=args.refresh)
    fetch(URL, raw, refresh=args.refresh)
    rows = list(csv.DictReader(io.StringIO(raw.read_bytes().decode("utf-8-sig"))))
    need = {"Jahr", "RaumSort", "RaumLang", "BrancheCd", "BrancheLang", "Arbeitsstaetten", "AnzBesch", "AnzVZA"}
    if not rows or not need <= set(rows[0]):
        raise SystemExit(f"unexpected schema, need {sorted(need)}")
    year = max(int(r["Jahr"]) for r in rows)

    labels = {}
    for r in rows:
        cd = r["BrancheCd"]
        if int(r["Jahr"]) == year and (cd in FOCUS or (len(cd) == 1 and cd.isalpha())):
            labels[cd] = r["BrancheLang"].strip()
    sectors = {}
    for cd in sorted(labels, key=lambda c: (0 if c == "0" else 1 if c.isalpha() else 2, c)):
        if cd in FOCUS:
            key, en = FOCUS[cd]
            level = "all" if cd == "0" else {2: "division", 3: "group"}.get(len(cd), "section")
        else:
            key, en, level = f"section_{cd}", labels[cd].capitalize(), "section"
        sectors[cd] = {"key": key, "label_en": en, "label_de": labels[cd], "level": level}

    cells = defaultdict(dict)  # area -> code -> [workplaces, employees, fte]
    areas = {}
    trend = defaultdict(dict)
    suppressed = 0
    for r in rows:
        cd = r["BrancheCd"]
        y = int(r["Jahr"])
        area = int(r["RaumSort"])
        if area == 1 and cd in TREND_CODES:
            trend[cd][str(y)] = num(r["AnzBesch"])
        if y != year or cd not in sectors:
            continue
        vals = [num(r["Arbeitsstaetten"]), num(r["AnzBesch"]), num(r["AnzVZA"])]
        suppressed += sum(v is None for v in vals)
        cells[area][cd] = vals
        areas[area] = r["RaumLang"].strip()

    def pack(area):
        return {cd: cells[area].get(cd) for cd in sectors if cd in cells[area]}

    districts = {}
    quarters = []
    for area, name in sorted(areas.items()):
        if area == 1 or area >= 990:
            continue
        if area % 10 == 0 and kreis_id(area // 10) and name.startswith("Kreis"):
            districts[kreis_id(area // 10)] = pack(area)
        else:
            k = kreis_id(area // 10)
            if k:
                quarters.append({"id": area, "name": name, "district": k, "values": pack(area)})
    missing = [k for k in KREISE if k not in districts]
    if missing:
        raise SystemExit(f"Kreise missing in the source: {missing}")
    unknown = {areas[a]: pack(a).get("0") for a in areas if a >= 990}

    tot = districts
    shares = {k: {
        "employees": tot[k]["0"][1],
        "retail_employees": (tot[k].get("47") or [None, None])[1],
        "food_service_employees": (tot[k].get("56") or [None, None])[1],
        "health_employees": (tot[k].get("86") or [None, None])[1],
    } for k in KREISE}

    notes = [
        f"Latest year {year}. Values are [workplaces (Arbeitsstätten), employees (Beschäftigte), full-time "
        "equivalents (VZA)]. STATENT counts every workplace with >= 20 h/week of AHV-liable activity.",
        f"null = suppressed by Statistik Stadt Zürich for data protection ('K' in the source); {suppressed} "
        "values in the kept codes are suppressed. Sums of districts can therefore be lower than the city total.",
        "Pharmacies (NOGA 47.73) are not published separately: they sit inside 477 'retail of other goods'.",
        "Area 'Kreis/Quartier Unbekannt' (workplaces without a geocode) is reported in 'unlocated' only.",
        "Codes: '0' all sectors; A-S NOGA sections; 2 digits = division; 3 digits = group.",
    ]
    doc = {
        "meta": meta(
            title="STATENT workplaces, employees and FTE by Kreis, Quartier and NOGA 2008",
            publisher=PUBLISHER_STZH + "; Bundesamt für Statistik (STATENT)",
            url=dataset_url(PKG),
            licence=licence_of(pkg),
            retrieved_date=retrieved(raw),
            records=len(districts) + len(quarters),
            notes=notes,
            year=year,
            source_last_updated=pkg.get("dateLastUpdated"),
            value_order=["workplaces", "employees", "fte"],
        ),
        "year": year,
        "sectors": sectors,
        "citywide": pack(1),
        "districts": districts,
        "quarters": quarters,
        "unlocated": unknown,
        "district_summary": shares,
        "trend_citywide_employees": {cd: dict(sorted(trend[cd].items())) for cd in TREND_CODES},
    }
    write_json("employment.json", doc)
    c = doc["citywide"]
    print(f"{year}: city employees {c['0'][1]}, retail {c['47'][1]}, food service {c['56'][1]}, health {c['86'][1]}")
    print("districts:", {k: v["employees"] for k, v in shares.items()})


if __name__ == "__main__":
    main()
