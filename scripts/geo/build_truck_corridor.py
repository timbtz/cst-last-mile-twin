"""Build web/data/geo/truck_corridor.json: the roads a truck drives from the Suhr / Buchs hub into Zurich.

    uv run python scripts/geo/build_truck_corridor.py [--refresh]

Three motorway approaches, routed on OpenStreetMap by the public OSRM demo server (driving profile):
the A1 through the Limmattal to Zürich West, the A1 northern bypass to the airport side, and the A3/A4
western bypass to Zürich South. The pitch page sends every truck tour along the approach nearest to its
first and last stop. Raw responses are cached under data/raw/geo/osrm/ and parsed as data only.
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from geoutil import OUT, RAW, fetch_json, simplify, today_iso, write_json  # noqa: E402

OSRM = "https://router.project-osrm.org/route/v1/driving/"
ORIGIN = (8.08869, 47.38271)                       # Hub Suhr / Buchs AG (cst.pitch.CONSOLIDATION)
GATES = [                                          # id, stream, label, lon, lat, origin of the approach
    ("west", "west", "A1 Limmattal to Zürich West (Hardturm)", 8.4958, 47.3930, ORIGIN),
    ("north", "west", "A1 northern bypass to Zürich Nord (Glattbrugg)", 8.5610, 47.4310, ORIGIN),
    ("south", "west", "A1 and the city crossing to Zürich Süd (Brunau)", 8.5215, 47.3520, ORIGIN),
    # the other three approaches (cst.pitch.STREAMS): Embrach, Winterthur Töss, Knonau
    ("in_north", "north", "A51 from Bülach to Glattbrugg", 8.5640, 47.4290, (8.5890, 47.5135)),
    ("in_northeast", "northeast", "A1 from Winterthur to Schwamendingen", 8.5720, 47.4050, (8.7050, 47.4870)),
    ("in_south", "south", "A4 through the Uetliberg tunnel to Brunau", 8.5200, 47.3510, (8.4620, 47.2240)),
]


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--refresh", action="store_true")
    args = ap.parse_args()
    out = []
    for gid, stream, label, lon, lat, origin in GATES:
        pts = ";".join(f"{x:.5f},{y:.5f}" for x, y in [origin, (lon, lat)])
        d = fetch_json(OSRM + pts, RAW / "osrm" / f"truck_suhr_{gid}.json",
                       params={"overview": "full", "geometries": "geojson"}, refresh=args.refresh, pause=1.0)
        r = d["routes"][0]
        out.append({"id": gid, "stream": stream, "label": label, "lon": lon, "lat": lat, "km": round(r["distance"] / 1000, 1),
                    "minutes_free_flow": round(r["duration"] / 60), "path": simplify(r["geometry"]["coordinates"], 12.0)})
        print(f"{gid}: {out[-1]['km']} km, {out[-1]['minutes_free_flow']} min, {len(out[-1]['path'])} points")
    write_json(OUT / "truck_corridor.json", {
        "meta": {"generated": today_iso(), "source": "OSRM demo server on OpenStreetMap data (ODbL), driving profile",
                 "note": "Car routing: truck restrictions are not checked; all three approaches are motorways."},
        "origin": {"lon": ORIGIN[0], "lat": ORIGIN[1]}, "gates": out})


if __name__ == "__main__":
    main()
