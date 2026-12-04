"""Build web/data/opendata/traffic_counts.json: hourly motor-traffic profiles per counting station.

HOW TO RE-RUN
-------------
Needs pyarrow (not a project dependency), so run it with uv's --with. From the project root:

    uv run --with pyarrow python scripts/opendata/build_traffic_counts.py               # cached Parquet
    uv run --with pyarrow python scripts/opendata/build_traffic_counts.py --refresh     # download again
    uv run --with pyarrow python scripts/opendata/build_traffic_counts.py --year 2024   # another year
    uv run pytest tests/test_opendata.py -q

SOURCES (Stadt Zürich, Dienstabteilung Verkehr, CC0)
- Verkehrszählung MIV, Stundenwerte seit 2012 (all-years Parquet, about 74 MB):
  https://data.stadt-zuerich.ch/dataset/sid_dav_verkehrszaehlung_miv_od2031
- Standorte der Verkehrszählungen MIV (WFS, used for the site status and coordinates check):
  https://data.stadt-zuerich.ch/dataset/geo_standorte_der_verkehrszaehlungen_miv

METHOD
Measured values only (AnzFahrzeugeStatus = "Gemessen"), one calendar year (default: the latest complete
year). Day types: weekday = Mon-Fri without Zurich public holidays; saturday; sunday (incl. holidays).
Per measuring point (one direction of a counting site) the mean vehicles per hour for each hour 0-23.
A measuring point is kept if every weekday hour has at least 20 measured days.
City profile = sum of the station means per hour, normalised (peak hour = 1, and mean hour = 1).
"""

from __future__ import annotations

import sys
from collections import Counter, defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from odutil import (  # noqa: E402
    KREISE, ND, PUBLISHER_STZH, RAW, Districts, ckan_package, cli, dataset_url, day_type, fetch, licence_of,
    lv95_to_wgs84, meta, norm, retrieved, wfs_geojson, write_json, zurich_holidays,
)

PKG = "sid_dav_verkehrszaehlung_miv_od2031"
PKG_SITES = "geo_standorte_der_verkehrszaehlungen_miv"
URL = f"https://data.stadt-zuerich.ch/dataset/{PKG}/download/{PKG}_alle_jahre.parquet"
COLS = ["MSID", "ZSID", "ZSName", "Achse", "Richtung", "EKoord", "NKoord", "MessungDatZeit", "AnzFahrzeuge",
        "AnzFahrzeugeStatus"]
MIN_DAYS = 20


def main():
    ap = cli(__doc__)
    ap.add_argument("--year", type=int, default=None, help="calendar year (default: latest complete year)")
    args = ap.parse_args()
    try:
        import pyarrow as pa
        import pyarrow.compute as pc
        import pyarrow.parquet as pq
    except ImportError:
        raise SystemExit("pyarrow missing. Run: uv run --with pyarrow python scripts/opendata/build_traffic_counts.py")

    pkg = ckan_package(PKG, refresh=args.refresh)
    ckan_package(PKG_SITES, refresh=args.refresh)
    raw = fetch(URL, RAW / "miv_alle_jahre.parquet", refresh=args.refresh)
    sites = wfs_geojson("Standorte_der_Verkehrszaehlungen_MIV", "tbl_standort_zaehlung_miv_p",
                        RAW / "miv_standorte.geojson", refresh=args.refresh)
    site_status = {str(f["properties"].get("zsid")): f["properties"].get("status") for f in sites["features"]}

    pf = pq.ParquetFile(raw)
    names = set(pf.schema_arrow.names)
    if not set(COLS) <= names:
        raise SystemExit(f"unexpected schema, missing {sorted(set(COLS) - names)}")

    year = args.year
    if year is None:  # latest year with data in December
        last = None
        for batch in pf.iter_batches(batch_size=1_000_000, columns=["MessungDatZeit"]):
            mx = pc.max(batch.column(0)).as_py()
            last = mx if last is None or (mx and mx > last) else last
        y, mo = int(last[:4]), int(last[5:7])
        year = y if (mo == 12 and int(last[8:10]) >= 31) else y - 1
    hol = zurich_holidays(year)
    print(f"year {year}")

    # accumulate sum and count per (MSID, daytype, hour)
    acc = defaultdict(lambda: [0.0, 0])
    info = {}
    offsets = Counter()
    days_seen = defaultdict(set)
    for batch in pf.iter_batches(batch_size=1_000_000, columns=COLS):
        t = pa.Table.from_batches([batch])
        ts = t["MessungDatZeit"]
        keep = pc.and_(pc.starts_with(ts, str(year)), pc.equal(t["AnzFahrzeugeStatus"], "Gemessen"))
        t = t.filter(keep)
        if not t.num_rows:
            continue
        d = t.to_pydict()
        for msid, zsid, zs, ax, rd, e, n, stamp, v in zip(d["MSID"], d["ZSID"], d["ZSName"], d["Achse"],
                                                          d["Richtung"], d["EKoord"], d["NKoord"],
                                                          d["MessungDatZeit"], d["AnzFahrzeuge"]):
            if v is None or v < 0 or v > 20000:
                continue
            day = stamp[:10]
            try:
                h = int(stamp[11:13])
                dtyp = day_type(day, hol)
            except ValueError:
                continue
            offsets[stamp[19:]] += 1
            a = acc[(msid, dtyp, h)]
            a[0] += v
            a[1] += 1
            if dtyp == "weekday":
                days_seen[msid].add(day)
            if msid not in info and e and n:
                info[msid] = (zsid, zs, ax, rd, float(e), float(n))
    print("timestamp offsets:", dict(offsets.most_common(3)))

    districts = Districts()
    stations, dropped = [], Counter()
    sums = {k: [0.0] * 24 for k in ("weekday", "saturday", "sunday")}
    dist_sums = {k: [0.0] * 24 for k in KREISE}
    dist_n = Counter()
    for msid, (zsid, zs, ax, rd, e, n) in sorted(info.items()):
        cnt = [acc[(msid, "weekday", h)][1] for h in range(24)]
        if min(cnt) < MIN_DAYS:
            dropped["fewer than 20 measured weekdays in some hour"] += 1
            continue
        lon, lat = lv95_to_wgs84(e, n)
        if not districts.in_bbox(lon, lat):
            dropped["outside city bbox"] += 1
            continue
        k = districts.kreis_of(lon, lat)
        prof = {}
        for dtyp in ("weekday", "saturday", "sunday"):
            vals = [acc[(msid, dtyp, h)] for h in range(24)]
            prof[dtyp] = [round(s / c) if c else None for s, c in vals]
        wk = prof["weekday"]
        complete_we = all(v is not None for v in prof["saturday"] + prof["sunday"])
        for dtyp in ("weekday", "saturday", "sunday"):
            if dtyp == "weekday" or complete_we:
                sums[dtyp] = [a + b for a, b in zip(sums[dtyp], prof[dtyp])]
        if k:
            dist_sums[k] = [a + b for a, b in zip(dist_sums[k], wk)]
            dist_n[k] += 1
        peak_h = max(range(24), key=lambda h: wk[h])
        stations.append({
            "id": str(msid)[:16],
            "site": str(zsid)[:8],
            "name": str(zs or "")[:80],
            "axis": str(ax or "")[:60],
            "dir": str(rd or "")[:30],
            "lon": round(lon, ND),
            "lat": round(lat, ND),
            "district": k,
            "weekday_veh_h": wk,
            "weekday_daily": sum(wk),
            "peak_hour": peak_h,
            "peak_share": round(wk[peak_h] / (sum(wk) or 1), 3),
            "weekday_days": len(days_seen[msid]),
            "site_status": site_status.get(str(zsid)),
        })
    if not stations:
        raise SystemExit("no station passed the filters")

    city = {
        "hours": list(range(24)),
        "weekday_index_peak": norm(sums["weekday"], "peak"),
        "weekday_index_mean": norm(sums["weekday"], "mean"),
        "saturday_index_peak": norm(sums["saturday"], "peak"),
        "sunday_index_peak": norm(sums["sunday"], "peak"),
        "weekday_vs_saturday_volume": round(sum(sums["weekday"]) / (sum(sums["saturday"]) or 1), 3),
        "weekday_total_veh_all_stations": round(sum(sums["weekday"])),
    }
    wi = city["weekday_index_peak"]
    city["am_peak_hour"] = max(range(5, 12), key=lambda h: wi[h])
    city["pm_peak_hour"] = max(range(12, 21), key=lambda h: wi[h])
    city["delivery_window_05_12_mean_index"] = round(sum(wi[5:12]) / 7, 3)
    by_district = {k: {"stations": dist_n[k], "weekday_index_peak": norm(dist_sums[k], "peak") if dist_n[k] else None}
                   for k in KREISE}

    notes = [
        f"Year {year}; measured hourly values only; weekday = Mon-Fri without Zurich public holidays "
        f"({len(hol)} days: New Year, Berchtoldstag, Good Friday, Easter Monday, 1 May, Ascension, Whit Monday, "
        "1 Aug, 25/26 Dec); holidays are pooled with Sundays.",
        "One station = one measuring point (MSID), i.e. one direction at a counting site (site = ZSID).",
        f"Kept if every weekday hour has >= {MIN_DAYS} measured days; dropped: "
        + (", ".join(f"{v} {k}" for k, v in dropped.items()) or "none") + ".",
        "weekday_veh_h = mean vehicles per hour (all motor vehicles, no vehicle classes) for hours 0..23 local time.",
        "city_profile.*_index_peak: sum over stations, peak hour = 1; weekday_index_mean: mean hour = 1. Use the "
        "index as a congestion proxy (relative traffic load), not as a speed.",
        "Coordinates converted from LV95 (EKoord/NKoord) with the swisstopo approximate formulas (about 1 m).",
    ]
    doc = {
        "meta": meta(
            title="Motor traffic counts (Verkehrszählung MIV), hourly profiles per station, City of Zurich",
            publisher=PUBLISHER_STZH + "; Dienstabteilung Verkehr",
            url=dataset_url(PKG),
            licence=licence_of(pkg),
            retrieved_date=retrieved(raw),
            records=len(stations),
            notes=notes,
            year=year,
            source_last_updated=pkg.get("dateLastUpdated"),
            sites_url=dataset_url(PKG_SITES),
        ),
        "city_profile": city,
        "by_district": by_district,
        "stations": stations,
    }
    write_json("traffic_counts.json", doc)
    print(f"{len(stations)} stations; weekday index:", wi)


if __name__ == "__main__":
    main()
