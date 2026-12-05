"""Build web/data/geo/bundle_streets.json: the streets today's trucks drive to the stops of the pitch's bundled tour.

    uv run python scripts/geo/build_bundle_streets.py [--refresh]

The pitch's "08 · Bundling" chapter picks the last-mile tour that serves the most shippers (same rule as
web/src/pitch/main.js: most carriers, then customer groups, then stops) and compares it with today's truck
tours that call at the same stops. Those tours are stored with one point per stop; this script routes each
(origin, stops in order, back) on OpenStreetMap with the public OSRM demo server, one request at a time,
cached in data/raw/geo/osrm/bundle_streets_cache.json. Run it after `python -m cst.pitch`; the page falls
back to straight lines when the file does not match the current plan.
"""
from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from build_street_routes import ask, decode, encode  # noqa: E402
from geoutil import OUT, RAW, ROOT, simplify, today_iso, write_json  # noqa: E402

CACHE = RAW / "osrm" / "bundle_streets_cache.json"
TOLERANCE_M = 10.0


def best_tour(pitch: dict) -> int:
    """Index of the tour with the most shippers, then customer groups, then stops (first one wins a tie)."""
    sites = {s["id"]: s for s in pitch["sites"]}
    best, best_score = -1, None
    for i, r in enumerate(pitch["cst"]["routes"]):
        ids = list(dict.fromkeys(sid for sid, _ in r["stops"] if sid in sites))
        ss = [sites[sid] for sid in ids]
        score = (len({s["carrier"] for s in ss}), len({s["seg"] for s in ss}), len(ss))
        if best_score is None or score > best_score:
            best, best_score = i, score
    return best


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--refresh", action="store_true")
    args = ap.parse_args()
    pitch = json.loads((ROOT / "web" / "data" / "pitch.json").read_text(encoding="utf-8"))
    tour = best_tour(pitch)
    ids = {sid for sid, _ in pitch["cst"]["routes"][tour]["stops"]}
    cache = {} if args.refresh or not CACHE.exists() else json.loads(CACHE.read_text(encoding="utf-8"))
    out = []
    for i, r in enumerate(pitch["road"]["routes"]):
        if not any(sid in ids for sid, _ in r["stops"]):
            continue
        pts = [p for j, p in enumerate(r["path"]) if j == 0 or p != r["path"][j - 1]]
        key = ";".join(f"{x:.5f},{y:.5f}" for x, y in pts)
        if key not in cache:
            cache[key] = ask(key)
            time.sleep(0.7)
        line = simplify(decode(cache[key]["g"]), TOLERANCE_M)
        out.append({"i": i, "n": len(r["path"]), "g": encode(line), "km": round(cache[key]["m"] / 1000, 1)})
        print(f"road tour {i}: {out[-1]['km']} km on streets, {r['km']} km in the model", flush=True)
    CACHE.parent.mkdir(parents=True, exist_ok=True)
    CACHE.write_text(json.dumps(cache), encoding="utf-8")
    size = write_json(OUT / "bundle_streets.json", {
        "meta": {"generated": today_iso(), "source": "OSRM demo server on OpenStreetMap data (ODbL), driving profile",
                 "note": "Drawn geometry only; the comparison keeps the model's distances (straight line × 1.3). "
                         "Car routing: truck restrictions are not checked."},
        "tour": tour, "routes": out})
    print(f"tour {tour}: {len(out)} road tours on streets, {size / 1e3:.0f} kB")


if __name__ == "__main__":
    main()
