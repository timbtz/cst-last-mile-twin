"""Build web/data/opendata/goods_traffic.json: hourly delivery-van and truck profile (Rosengartenbrücke).

HOW TO RE-RUN
-------------
From the project root:

    uv run python scripts/opendata/build_goods_traffic.py               # cached CSV (about 70 MB per year)
    uv run python scripts/opendata/build_goods_traffic.py --refresh     # download again
    uv run python scripts/opendata/build_goods_traffic.py --year 2024
    uv run pytest tests/test_opendata.py -q

SOURCE (Stadt Zürich, Umwelt- und Gesundheitsschutz, CC0)
- Verkehrszähldaten an der Rosengartenstrasse nach Fahrzeugtypen, seit 2020:
  https://data.stadt-zuerich.ch/dataset/ugz_verkehrsdaten_stundenwerte_rosengartenbruecke
  2D-LiDAR (SICK TIC501), 7 lanes, vehicle classes after SWISS10-like classes, hourly counts.
  Timestamps are in fixed UTC+1 (no daylight saving); converted here to Europe/Zurich local time.

It is the only open count in the city that separates delivery vans (Lieferwagen) and trucks from cars,
so it backs the time-of-day profile of goods vehicles. One cross-section on the Westtangente (a major
through road): it is a profile, not a citywide volume.
"""

from __future__ import annotations

import csv
import datetime as dt
import sys
from collections import Counter, defaultdict
from pathlib import Path
from zoneinfo import ZoneInfo

sys.path.insert(0, str(Path(__file__).resolve().parent))

from odutil import (  # noqa: E402
    ND, PUBLISHER_STZH, RAW, Districts, ckan_package, cli, dataset_url, day_type, fetch, licence_of, meta, norm,
    retrieved, write_json, zurich_holidays,
)

PKG = "ugz_verkehrsdaten_stundenwerte_rosengartenbruecke"
URL = "https://data.stadt-zuerich.ch/dataset/" + PKG + "/download/ugz_ogd_traffic_rosengartenbruecke_h1_{year}.csv"
SITE = {"name": "Rosengartenbrücke (Rosengartenstrasse 18)", "lon": 8.5253, "lat": 47.3943}
GROUPS = {
    0: "unknown", 1: "bus", 11: "bus", 2: "two_wheeler", 3: "car", 4: "car",
    5: "van", 6: "van", 7: "van", 8: "truck", 9: "truck", 10: "truck",
}
GROUP_LABELS = {
    "car": "Personenwagen (+ trailer)",
    "van": "Lieferwagen <= 3.5 t (+ trailer / semi-trailer)",
    "truck": "Lastwagen, Lastenzug, Sattelzug (> 3.5 t)",
    "bus": "Bus and trolleybus",
    "two_wheeler": "Motorrad / Moped / Fahrrad (detected on the carriageway)",
    "unknown": "detected but not classifiable",
}
UTC1 = dt.timezone(dt.timedelta(hours=1))
ZRH = ZoneInfo("Europe/Zurich")


def main():
    ap = cli(__doc__)
    ap.add_argument("--year", type=int, default=dt.date.today().year - 1)
    args = ap.parse_args()
    year = args.year
    pkg = ckan_package(PKG, refresh=args.refresh)
    raw = fetch(URL.format(year=year), RAW / f"rosengarten_{year}.csv", refresh=args.refresh)
    hol = zurich_holidays(year)

    sums = defaultdict(float)  # (daytype, group, hour) -> vehicles
    days = defaultdict(set)    # daytype -> local dates with data
    status = Counter()
    hours_seen = defaultdict(set)
    with open(raw, newline="", encoding="utf-8-sig") as fh:
        rd = csv.DictReader(fh)
        need = {"Datum", "Klasse.ID", "Anzahl", "Status"}
        if not need <= set(rd.fieldnames or []):
            raise SystemExit(f"unexpected schema, need {sorted(need)}")
        cache = {}
        for r in rd:
            stamp = r["Datum"]
            loc = cache.get(stamp)
            if loc is None:
                try:
                    t = dt.datetime.strptime(stamp[:16], "%Y-%m-%dT%H:%M").replace(tzinfo=UTC1).astimezone(ZRH)
                except ValueError:
                    continue
                d = t.date().isoformat()
                loc = cache[stamp] = (d, t.hour, day_type(d, hol))
            d, h, dtyp = loc
            if not d.startswith(str(year)):
                continue
            try:
                n = float(r["Anzahl"])
                g = GROUPS[int(r["Klasse.ID"])]
            except (KeyError, ValueError):
                continue
            if n < 0:
                continue
            status[r["Status"]] += 1
            sums[(dtyp, g, h)] += n
            days[dtyp].add(d)
            hours_seen[(d, h)].add(1)

    if not days.get("weekday"):
        raise SystemExit("no weekday data parsed")
    groups = [g for g in ("car", "van", "truck", "bus", "two_wheeler", "unknown")]
    profiles = {}
    for dtyp in ("weekday", "saturday", "sunday"):
        nd = len(days[dtyp]) or 1
        per = {g: [round(sums[(dtyp, g, h)] / nd, 1) for h in range(24)] for g in groups}
        total = [sum(per[g][h] for g in groups) for h in range(24)]
        goods = [per["van"][h] + per["truck"][h] for h in range(24)]
        profiles[dtyp] = {
            "days": len(days[dtyp]),
            "veh_h": per,
            "goods_share": [round(goods[h] / total[h], 3) if total[h] else None for h in range(24)],
            "daily": {g: round(sum(per[g])) for g in groups},
        }
    wk = profiles["weekday"]
    van_idx = norm(wk["veh_h"]["van"], "peak")
    truck_idx = norm(wk["veh_h"]["truck"], "peak")
    car_idx = norm(wk["veh_h"]["car"], "peak")
    daily_total = sum(wk["daily"].values())
    summary = {
        "weekday_daily_total": daily_total,
        "weekday_van_share": round(wk["daily"]["van"] / daily_total, 3),
        "weekday_truck_share": round(wk["daily"]["truck"] / daily_total, 3),
        "weekday_van_index_peak": van_idx,
        "weekday_truck_index_peak": truck_idx,
        "weekday_car_index_peak": car_idx,
        "van_peak_hour": max(range(24), key=lambda h: van_idx[h]),
        "truck_peak_hour": max(range(24), key=lambda h: truck_idx[h]),
        "car_peak_hour": max(range(24), key=lambda h: car_idx[h]),
        "goods_share_05_12": round(
            sum(wk["veh_h"]["van"][h] + wk["veh_h"]["truck"][h] for h in range(5, 12))
            / sum(sum(wk["veh_h"][g][h] for g in groups) for h in range(5, 12)), 3),
    }
    k = Districts().kreis_of(SITE["lon"], SITE["lat"])
    doc = {
        "meta": meta(
            title="Traffic counts by vehicle class (vans, trucks), Rosengartenbrücke, City of Zurich",
            publisher=PUBLISHER_STZH + "; Umwelt- und Gesundheitsschutz Zürich (UGZ)",
            url=dataset_url(PKG),
            licence=licence_of(pkg),
            retrieved_date=retrieved(raw),
            records=sum(len(v) for v in days.values()),
            notes=[
                f"Year {year}, both directions and all 7 lanes summed; mean vehicles per hour per day type "
                "(weekday = Mon-Fri without Zurich public holidays; holidays pooled with Sundays).",
                "Source timestamps are fixed UTC+1; converted to Europe/Zurich local time before taking the hour.",
                "Status of all values: " + ", ".join(f"{k} ({v})" for k, v in status.items())
                + ". 'provisorisch' values are unvalidated and can contain outliers.",
                "records = number of days with data. Single cross-section on a major through road (Westtangente): "
                "use the shape of the van/truck profile and the goods share, not the absolute volume.",
                "van = Lieferwagen (<= 3.5 t) incl. trailer/semi-trailer; truck = Lastwagen, Lastenzug, Sattelzug.",
            ],
            year=year,
        ),
        "site": {**SITE, "lon": round(SITE["lon"], ND), "lat": round(SITE["lat"], ND), "district": k},
        "groups": GROUP_LABELS,
        "summary": summary,
        "profiles": profiles,
    }
    write_json("goods_traffic.json", doc)
    print({k_: v for k_, v in summary.items() if not isinstance(v, list)})
    print("van index:", van_idx)


if __name__ == "__main__":
    main()
