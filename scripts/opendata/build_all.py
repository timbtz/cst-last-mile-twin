"""Run every Open Data Zürich build script in order and write web/data/opendata/*.json.

HOW TO RE-RUN
-------------
From the project root:

    uv run --with pyarrow python scripts/opendata/build_all.py             # re-uses the raw cache
    uv run --with pyarrow python scripts/opendata/build_all.py --refresh   # downloads everything again
    uv run pytest tests/test_opendata.py -q                                # validate the outputs

Raw downloads are cached in data/raw/opendata/ (gitignored, about 170 MB in total, mostly the MIV Parquet
file and the Rosengartenbrücke CSV). Without pyarrow the traffic_counts step is skipped with a warning and
the existing traffic_counts.json is kept.

Outputs (each with a "meta" block: title, publisher, url, licence, retrieved, records, notes):
    population.json      Statistik Stadt Zürich, residents by Kreis and Quartier          (CC0)
    gastro.json          Stadtpolizei, licensed food & drink outlets with coordinates     (CC0)
    employment.json      BFS STATENT via Stadt Zürich, workplaces/employees by NOGA       (CC0)
    traffic_counts.json  Dienstabteilung Verkehr, hourly MIV counts per station           (CC0)
    goods_traffic.json   UGZ, hourly counts by vehicle class at Rosengartenbrücke         (CC0)
    zones.json           pedestrian/meeting/T30 zones, loading spots, delivery rules      (CC0 + cited rules)
    pharmacies.json      Kanton ZH pharmacy counts, OSM comparison, health sites          (opendata.swiss BY, CC0)
    firm_survey.json     Firmenbefragung 2025, goods handling importance and rating       (CC0)
"""

from __future__ import annotations

import importlib.util
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
STEPS = [
    "build_population.py",  # first: pharmacies.json reads population.json
    "build_gastro.py",
    "build_employment.py",
    "build_traffic_counts.py",
    "build_goods_traffic.py",
    "build_zones.py",
    "build_pharmacies.py",
    "build_firm_survey.py",
]


def main():
    refresh = "--refresh" in sys.argv[1:]
    has_pyarrow = importlib.util.find_spec("pyarrow") is not None
    failed = []
    for step in STEPS:
        if step == "build_traffic_counts.py" and not has_pyarrow:
            print(f"== {step}: SKIPPED (pyarrow missing; run with `uv run --with pyarrow ...`)", flush=True)
            continue
        print(f"== {step}", flush=True)
        cmd = [sys.executable, str(HERE / step)] + (["--refresh"] if refresh else [])
        if subprocess.run(cmd, check=False).returncode != 0:
            failed.append(step)
    if failed:
        raise SystemExit(f"failed: {failed}")
    print("all done")


if __name__ == "__main__":
    main()
