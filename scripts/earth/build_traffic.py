#!/usr/bin/env python3
"""Hour-of-day traffic profile per counting station in the City of Zurich.

Source: Stadt Zürich open data "Verkehrszählung MIV, Stundenwerte" (CC0),
https://data.stadt-zuerich.ch/dataset/sid_dav_verkehrszaehlung_miv_od2031

The yearly CSVs are about 500 MB each and the CKAN datastore only holds the first 35,000 rows,
so this script downloads the single all-years Parquet file once (about 74 MB, cached) and
aggregates it locally: mean vehicles per hour and direction, Tuesday-Thursday, measured values only.

Needs pyarrow, which is not a project dependency. Run it in a throw-away environment:

    uv run --with pyarrow python scripts/earth/build_traffic.py [--refresh] [--year 2025]

Output: web/data/earth/zurich_traffic.json
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CACHE = Path(__file__).resolve().parent / ".cache"
OUT = ROOT / "web" / "data" / "earth" / "zurich_traffic.json"
URL = ("https://data.stadt-zuerich.ch/dataset/sid_dav_verkehrszaehlung_miv_od2031/download/"
       "sid_dav_verkehrszaehlung_miv_od2031_alle_jahre.parquet")
USER_AGENT = "cst-hackathon-earth/0.1"
MAX_BYTES = 250 * 1024 * 1024
COLS = ["MSID", "ZSName", "Achse", "Richtung", "EKoord", "NKoord", "MessungDatZeit", "AnzFahrzeuge", "AnzFahrzeugeStatus"]


def lv95_to_wgs84(e, n):
    """swisstopo approximate formulas (about 1 m accuracy)."""
    y = (e - 2600000) / 1e6
    x = (n - 1200000) / 1e6
    lon = 2.6779094 + 4.728982 * y + 0.791484 * y * x + 0.1306 * y * x * x - 0.0436 * y ** 3
    lat = 16.9023892 + 3.238272 * x - 0.270978 * y * y - 0.002528 * x * x - 0.0447 * y * y * x - 0.0140 * x ** 3
    return round(lon * 100 / 36, 5), round(lat * 100 / 36, 5)


def download(refresh):
    CACHE.mkdir(parents=True, exist_ok=True)
    f = CACHE / "verkehrszaehlung_miv_alle_jahre.parquet"
    if f.exists() and not refresh:
        return f
    print("downloading the all-years Parquet file (one request, about 74 MB) ...")
    req = urllib.request.Request(URL, headers={"User-Agent": USER_AGENT})
    tmp = f.with_suffix(".part")
    with urllib.request.urlopen(req, timeout=120) as res, open(tmp, "wb") as fh:
        size = 0
        while chunk := res.read(1 << 20):
            size += len(chunk)
            if size > MAX_BYTES:
                raise SystemExit("download larger than the hard cap")
            fh.write(chunk)
    tmp.rename(f)
    return f


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--refresh", action="store_true")
    ap.add_argument("--year", default="2025")
    args = ap.parse_args()
    try:
        import pyarrow as pa
        import pyarrow.compute as pc
        import pyarrow.parquet as pq
    except ImportError:
        raise SystemExit("pyarrow missing. Run: uv run --with pyarrow python scripts/earth/build_traffic.py")

    pf = pq.ParquetFile(download(args.refresh))
    names = set(pf.schema_arrow.names)
    missing = [c for c in COLS if c not in names]
    if missing:
        raise SystemExit(f"unexpected schema, missing columns {missing}; have {sorted(names)}")
    weekday = {}
    stations = {}
    rows = 0
    for batch in pf.iter_batches(batch_size=500_000, columns=COLS):
        t = pa.Table.from_batches([batch])
        ts = pc.cast(t["MessungDatZeit"], pa.string())
        keep = pc.and_(pc.starts_with(ts, args.year), pc.equal(t["AnzFahrzeugeStatus"], "Gemessen"))
        t = t.append_column("ts", ts).filter(keep)
        if not t.num_rows:
            continue
        d = t.to_pydict()
        for msid, zs, axis, direction, e, n, stamp, v in zip(d["MSID"], d["ZSName"], d["Achse"], d["Richtung"], d["EKoord"],
                                                             d["NKoord"], d["ts"], d["AnzFahrzeuge"]):
            day = stamp[:10]
            wd = weekday.get(day)
            if wd is None:
                wd = weekday[day] = dt.date.fromisoformat(day).isoweekday()
            if wd not in (2, 3, 4) or v is None or e is None or n is None:
                continue
            try:
                h, v, e, n = int(stamp[11:13]), float(v), float(e), float(n)
            except ValueError:
                continue
            if not (0 <= h < 24 and 0 <= v < 20000 and 2.67e6 < e < 2.70e6 and 1.23e6 < n < 1.26e6):
                continue
            s = stations.get(msid)
            if s is None:
                s = stations[msid] = {"name": str(zs or "")[:80], "axis": str(axis or "")[:60], "dir": str(direction or "")[:30],
                                      "e": e, "n": n, "sum": [0.0] * 24, "cnt": [0] * 24}
            s["sum"][h] += v
            s["cnt"][h] += 1
            rows += 1
    print(f"{rows} hourly values from {len(stations)} measuring points in {args.year}")

    out = []
    total = [0.0] * 24
    for sid, s in sorted(stations.items()):
        if min(s["cnt"]) < 20:
            continue
        prof = [round(a / c) for a, c in zip(s["sum"], s["cnt"])]
        lon, lat = lv95_to_wgs84(s["e"], s["n"])
        out.append({"id": str(sid)[:16], "name": s["name"], "axis": s["axis"], "dir": s["dir"], "lon": lon, "lat": lat, "veh_h": prof})
        total = [t + p for t, p in zip(total, prof)]
    peak = max(total) or 1
    doc = {
        "meta": {
            "generated": dt.date.today().isoformat(),
            "source": f"Stadt Zürich, Dienstabteilung Verkehr: Verkehrszählung MIV, Stundenwerte ({args.year})",
            "url": "https://data.stadt-zuerich.ch/dataset/sid_dav_verkehrszaehlung_miv_od2031",
            "licence": "CC0 1.0",
            "method": "mean vehicles per hour and direction, Tuesday-Thursday, measured values only, whole year",
            "stations": len(out), "hourly_values": rows,
        },
        "city_profile": [round(t / peak, 3) for t in total],      # relative counted volume by hour, 1 = busiest hour
        "stations": out,
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(doc, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"wrote {OUT} ({OUT.stat().st_size / 1e3:.0f} kB), {len(out)} measuring points")
    print("city profile:", doc["city_profile"])


if __name__ == "__main__":
    main()
