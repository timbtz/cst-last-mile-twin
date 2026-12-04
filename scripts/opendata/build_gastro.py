"""Build web/data/opendata/gastro.json: every licensed food & drink outlet in the City of Zurich.

HOW TO RE-RUN
-------------
From the project root:

    uv run python scripts/opendata/build_gastro.py             # re-uses data/raw/opendata/ cache
    uv run python scripts/opendata/build_gastro.py --refresh   # downloads again
    uv run pytest tests/test_opendata.py -q

SOURCES (both CC0, Stadt Zürich, Stadtpolizei "Bewilligung Gastro")
- Gastwirtschaftsbetriebe (current licences, points): https://data.stadt-zuerich.ch/dataset/geo_gastwirtschaftsbetriebe
  read via WFS layer "gastwirtschaftsbetriebe" as GeoJSON (WGS84)
- Historisierte Bestände der Gastwirtschaftsbetriebe (year-end stock 2012-2025):
  https://data.stadt-zuerich.ch/dataset/sid_wipo_gastwirtschaftsbetriebe_od1111

WHAT IT PRODUCES
- items: [{id, name, type, segment, licence, lon, lat, district, quarter}]
  licence = official "Betriebsart" (e.g. Gastwirtschaft, Kleinverkaufsstelle); type = our derived class
  (restaurant, cafe, bar, hotel, canteen, institution, takeaway, bakery, supermarket, butcher, wine_shop,
  kiosk, fuel_station, nightclub, event_venue, shop, other) from the licence type plus name keywords.
- counts by type / licence / district, densities per km2, OSM comparison, licence history.
The dataset has no seat counts; seats are therefore not in the output.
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
    CC0, GEO_ZURICH, KREISE, ND, PUBLISHER_STZH, RAW, Districts, ckan_package, cli, dataset_url, fetch,
    kreis_id, licence_of, meta, retrieved, wfs_geojson, write_json,
)

PKG = "geo_gastwirtschaftsbetriebe"
PKG_HIST = "sid_wipo_gastwirtschaftsbetriebe_od1111"
HIST_URL = "https://data.stadt-zuerich.ch/dataset/sid_wipo_gastwirtschaftsbetriebe_od1111/download/WIR111OD1110.csv"

HORECA = {"restaurant", "cafe", "bar", "hotel", "canteen", "institution", "takeaway", "nightclub", "event_venue"}
RETAIL = {"bakery", "supermarket", "butcher", "wine_shop", "kiosk", "fuel_station", "shop"}


def rx(p):
    return re.compile(p, re.IGNORECASE)


R = {
    "institution": rx(r"alters|pflege|gesundheitszentrum|seniorenres|spital|klinik|wohnheim|\bheim\b|hospiz|"
                      r"gemeinschaftszentrum|\bgz\b|schulhaus|schulanlage|kantonsschule|hochschule|universit"),
    "canteen": rx(r"kantine|mensa|personal-?(restaurant|cafeteria|kantine)|betriebs(restaurant|kantine|küche)|"
                  r"mitarbeiter|staff|cafeteria|personalrest"),
    "hotel": rx(r"\bhotel|\bgasthof|\bgasthaus|hostel|\bpension\b|guest ?house|\bmotel\b|\bsorell\b|\bmeininger\b"),
    "bakery": rx(r"b[äa]ckerei|\bbeck\b|\bbeck-|bakery|boulangerie|confiserie|conditorei|konditorei|sprüngli|"
                 r"\bhotz\b|\bfleischli\b|\bkleiner\b|brezelkönig|\bbäck|\bjung\b|\bbachmann\b|john baker|\bbrot"),
    "cafe": rx(r"caf[eé]|coffee|kaffee|\bkafi\b|espresso|tea ?room|teehaus|gelateria|glace|gelato|\bbarista|"
               r"starbucks|\btchibo\b|vicafe|kaffeebar|\bcafi\b"),
    "takeaway": rx(r"take ?-?away|imbiss|kebab|kebap|d[öo]ner|falafel|burger|food ?truck|street ?food|"
                   r"\bwok\b|pizza ?kurier|\bmcdonald|burger king|subway|nordsee|\bdürüm|\bgrill\b"),
    "bar": rx(r"\bbar\b|\bpub\b|lounge|\bclub\b|cocktail|weinbar|\bbeiz\b|\btaverne?\b|\bsaloon\b|brauerei|bierhalle"),
    "food_words": rx(r"sushi|ramen|noodle|pizza|pasta|grill|kebab|burger|thai|curry|falafel|tapas|ristorante|"
                     r"restaurant|tacos?|poke|dumpling|kitchen|food"),
    "supermarket": rx(r"\bcoop\b|migros|denner|\blidl\b|\baldi\b|\bspar\b|\bvolg\b|migrolino|\bavec\b|\bmanor\b|"
                      r"globus|jelmoli|alnatura|fresh ?shop|\bvoi\b|\bm-?take|\bm ?take|supermarkt|\bmarkt\b|"
                      r"mini ?market|lebensmittel|\bfood ?market|\bfarmy\b"),
    "butcher": rx(r"metzg|butcher|boucherie|fleisch"),
    "wine_shop": rx(r"\bwein|\bvin|getränke|spirits|bottle|vinothek|\bcave\b|whisky|liquor|\bbier\b|brew"),
    "kiosk": rx(r"kiosk"),
    "fuel_station": rx(r"\bshell\b|\bbp\b|\besso\b|migrol\b|migrol |\bavia\b|socar|tamoil|\beni\b|agrola|"
                       r"tankstelle|\bruedi rüssel\b"),
}


def classify(licence: str, name: str) -> str:
    n = name or ""

    def has(k):
        return bool(R[k].search(n))

    if licence == "Kantine / Mensa":
        return "institution" if has("institution") else "canteen"
    if licence in ("Dancing / Disco", "Cabaret / Nachtclub"):
        return "nightclub"
    if licence == "Veranstaltungsraum":
        return "event_venue"
    if licence == "Tankstelle":
        return "fuel_station"
    if licence == "Kiosk":
        return "kiosk"
    if licence == "Kleinverkaufsstelle":
        for k in ("kiosk", "fuel_station", "supermarket", "bakery", "butcher", "wine_shop"):
            if has(k):
                return k
        return "takeaway" if has("takeaway") else "shop"
    if licence == "Nebenwirtschaft":
        for k in ("kiosk", "fuel_station", "supermarket", "bakery", "cafe", "butcher", "wine_shop", "takeaway"):
            if has(k):
                return k
        if has("canteen"):
            return "canteen"
        if has("food_words") or re.search(r"pizzeria|trattoria|osteria|bistro|deli\b", n, re.IGNORECASE):
            return "restaurant"
        return "other"
    # Gastwirtschaft, Kleinwirtschaft, Ausgabestelle, Take Away, Patentbefreit, Saisonwirtschaft
    if has("canteen"):
        return "canteen"
    if has("institution"):
        return "institution"
    if has("hotel"):
        return "hotel"
    if has("bakery"):
        return "bakery"
    if has("cafe"):
        return "cafe"
    if has("bar") and not has("food_words"):
        return "bar"
    if has("takeaway") or licence in ("Ausgabestelle", "Take Away"):
        return "takeaway"
    if licence == "Patentbefreit":
        return "canteen"
    return "restaurant"


def history(path: Path):
    """Year-end licence stock 2012-2025: totals per year, and per Kreis and licence type for the last year."""
    text = path.read_bytes().decode("utf-8-sig")
    rows = list(csv.DictReader(io.StringIO(text)))
    if not rows or "StichtagDatJahr" not in rows[0]:
        raise SystemExit("unexpected schema in the gastro history CSV")
    by_year = Counter()
    by_year_type = defaultdict(Counter)
    for r in rows:
        n = int(r.get("AnzBetriebe") or 1)
        by_year[int(r["StichtagDatJahr"])] += n
        by_year_type[int(r["StichtagDatJahr"])][r["BetriebsartLang"]] += n
    last = max(by_year)
    by_kreis = Counter()
    for r in rows:
        if int(r["StichtagDatJahr"]) == last:
            k = kreis_id(r.get("KreisSort"))
            if k:
                by_kreis[k] += int(r.get("AnzBetriebe") or 1)
    return {
        "note": ("Year-end stock of licensed outlets from the historical dataset. It does not contain the "
                 "'Kleinverkaufsstelle' and 'Kiosk' licence types, so its totals are lower than the current list."),
        "source": dataset_url(PKG_HIST),
        "licence": CC0,
        "total_by_year": {str(y): by_year[y] for y in sorted(by_year)},
        "gastwirtschaft_by_year": {str(y): by_year_type[y].get("Gastwirtschaft", 0) for y in sorted(by_year)},
        "last_year": last,
        "last_year_by_district": {k: by_kreis.get(k, 0) for k in KREISE},
    }


def main():
    args = cli(__doc__).parse_args()
    raw_geo = RAW / "gastro_wfs.geojson"
    raw_hist = RAW / "gastro_hist.csv"
    pkg = ckan_package(PKG, refresh=args.refresh)
    ckan_package(PKG_HIST, refresh=args.refresh)
    fc = wfs_geojson("Gastwirtschaftsbetriebe", "gastwirtschaftsbetriebe", raw_geo, refresh=args.refresh)
    fetch(HIST_URL, raw_hist, refresh=args.refresh)
    districts = Districts()

    items, dropped, mismatch = [], Counter(), 0
    for f in fc["features"]:
        p = f.get("properties") or {}
        g = f.get("geometry") or {}
        if g.get("type") != "Point":
            dropped["no point geometry"] += 1
            continue
        if (p.get("betriebsstatus") or "Offen") != "Offen":
            dropped["not open"] += 1
            continue
        lon, lat = float(g["coordinates"][0]), float(g["coordinates"][1])
        if not districts.in_bbox(lon, lat):
            dropped["outside city bbox"] += 1
            continue
        official = kreis_id(p.get("kreissort"))
        k = districts.kreis_of(lon, lat)
        if k is None:
            k = official  # on a district border or in the lake polygon gap: trust the official attribute
        elif official and k != official:
            mismatch += 1
        if k is None:
            dropped["no district"] += 1
            continue
        lic = str(p.get("betriebsart") or "").strip()
        name = re.sub(r"\s+", " ", str(p.get("betriebsname") or "")).strip()[:80]
        typ = classify(lic, name)
        items.append({
            "id": f"gw_{p.get('objectid')}",
            "name": name,
            "type": typ,
            "segment": "horeca" if typ in HORECA else "retail" if typ in RETAIL else "other",
            "licence": lic,
            "lon": round(lon, ND),
            "lat": round(lat, ND),
            "district": k,
            "quarter": str(p.get("quarlang") or "")[:40],
        })
    items.sort(key=lambda x: (int(x["district"].split("_")[1]), x["name"]))

    by_type = Counter(i["type"] for i in items)
    by_lic = Counter(i["licence"] for i in items)
    by_seg = Counter(i["segment"] for i in items)
    by_dist = {k: Counter() for k in KREISE}
    for i in items:
        by_dist[i["district"]][i["type"]] += 1
    dist_tot = {k: sum(c.values()) for k, c in by_dist.items()}
    horeca_dist = {k: sum(v for t, v in by_dist[k].items() if t in HORECA) for k in KREISE}
    density = {k: round(horeca_dist[k] / districts.area_km2[k], 1) if districts.area_km2.get(k) else None
               for k in KREISE}

    zh = json.loads(GEO_ZURICH.read_text(encoding="utf-8"))
    osm = zh["counts"]
    osm_cmp = {
        "note": ("OSM restaurants+cafes (web/data/geo/zurich.json, ODbL) vs. official licensed sit-down/food "
                 "outlets here (restaurant, cafe, bar, hotel, takeaway). Ratio > 1 means OSM undercounts."),
        "official_total": sum(by_type[t] for t in ("restaurant", "cafe", "bar", "hotel", "takeaway")),
        "osm_total": osm["restaurant"]["total"] + osm["cafe"]["total"],
        "by_district": {
            k: {
                "official": sum(by_dist[k][t] for t in ("restaurant", "cafe", "bar", "hotel", "takeaway")),
                "osm": osm["restaurant"]["by_district"].get(k, 0) + osm["cafe"]["by_district"].get(k, 0),
            }
            for k in KREISE
        },
    }
    for v in osm_cmp["by_district"].values():
        v["ratio"] = round(v["official"] / v["osm"], 2) if v["osm"] else None
    osm_cmp["ratio"] = round(osm_cmp["official_total"] / osm_cmp["osm_total"], 2)

    notes = [
        "All records have status 'Offen' (currently licensed). One point per licence; a site can hold several licences.",
        "type is derived by us from the official licence type ('licence') plus name keywords; check 'licence' for the "
        "legal category. segment: horeca = on-trade customers, retail = shops licensed to sell food/drink.",
        "Kleinverkaufsstelle = shop licensed to sell food or drink to take away (supermarkets, kiosks, wine shops, "
        "bakeries). Nebenwirtschaft = food & drink as a side business (e.g. bakery cafe in a shop, cinema bar).",
        f"district: point-in-polygon on the 12 Kreise of web/data/geo/zurich.json; {mismatch} points differ from the "
        "official 'kreissort' attribute (border cases), the polygon result is used.",
        "No seat counts are published in this dataset (seats: not available).",
    ]
    if dropped:
        notes.append("dropped: " + ", ".join(f"{v} {k}" for k, v in dropped.items()))
    doc = {
        "meta": meta(
            title="Gastwirtschaftsbetriebe (licensed food & drink outlets), City of Zurich",
            publisher=PUBLISHER_STZH + "; Stadtpolizei Zürich, Fachgruppe Bewilligung Gastro",
            url=dataset_url(PKG),
            licence=licence_of(pkg),
            retrieved_date=retrieved(raw_geo),
            records=len(items),
            notes=notes,
            source_last_updated=pkg.get("dateLastUpdated"),
            access="WFS " + "https://www.ogd.stadt-zuerich.ch/wfs/geoportal/Gastwirtschaftsbetriebe (GeoJSON)",
        ),
        "counts": {
            "total": len(items),
            "by_segment": dict(by_seg.most_common()),
            "by_type": dict(by_type.most_common()),
            "by_licence": dict(by_lic.most_common()),
            "by_district": {k: dist_tot[k] for k in KREISE},
            "horeca_by_district": horeca_dist,
            "horeca_per_km2_by_district": density,
            "by_district_type": {k: dict(by_dist[k].most_common()) for k in KREISE},
        },
        "osm_comparison": osm_cmp,
        "history": history(raw_hist),
        "items": items,
    }
    write_json("gastro.json", doc)
    print("by type:", dict(by_type.most_common()))
    print("by segment:", dict(by_seg), "| OSM ratio", osm_cmp["ratio"], "| district mismatches", mismatch)


if __name__ == "__main__":
    main()
