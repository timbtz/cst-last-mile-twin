"""Build web/data/geo/cst_streets.json: the streets every last-mile tour in web/data/pitch.json drives.

    uv run python scripts/geo/build_street_routes.py [--refresh] [--limit N]

The solver plans tours on straight-line distance × 1.3 and stores one point per stop. For the map, each
tour (hub, stops in order, back to the hub, once per trip) is routed on OpenStreetMap by the public OSRM
demo server and stored as an encoded polyline. One request per tour, one request at a time; answers are
cached in data/raw/geo/osrm/cst_streets_cache.json, so a rerun after a new pitch.json only asks for the
tours that changed. The demo server has a car profile only: cargo bikes are drawn on car streets.

Run it after `python -m cst.pitch`; the page falls back to straight lines when the file does not match.
"""
from __future__ import annotations

import argparse
import json
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from geoutil import OUT, RAW, ROOT, USER_AGENT, simplify, today_iso, write_json  # noqa: E402

OSRM = "https://router.project-osrm.org/route/v1/driving/"
CACHE = RAW / "osrm" / "cst_streets_cache.json"
TOLERANCE_M = 6.0


def decode(s: str) -> list[list[float]]:
    """Google encoded polyline, precision 5, to [[lon, lat], ...]."""
    out, i, lat, lon = [], 0, 0, 0
    while i < len(s):
        for axis in (0, 1):
            shift = acc = 0
            while True:
                b = ord(s[i]) - 63
                i += 1
                acc |= (b & 0x1F) << shift
                shift += 5
                if b < 0x20:
                    break
            d = ~(acc >> 1) if acc & 1 else acc >> 1
            if axis == 0:
                lat += d
            else:
                lon += d
        out.append([lon / 1e5, lat / 1e5])
    return out


def encode(coords: list[list[float]]) -> str:
    out, plat, plon = [], 0, 0
    for lon, lat in coords:
        ilat, ilon = round(lat * 1e5), round(lon * 1e5)
        for d in (ilat - plat, ilon - plon):
            v = ~(d << 1) if d < 0 else d << 1
            while v >= 0x20:
                out.append(chr((0x20 | (v & 0x1F)) + 63))
                v >>= 5
            out.append(chr(v + 63))
        plat, plon = ilat, ilon
    return "".join(out)


def ask(key: str, tries: int = 4) -> dict:
    url = OSRM + key + "?overview=full&geometries=polyline&continue_straight=false"
    for n in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
            with urllib.request.urlopen(req, timeout=40) as res:
                d = json.loads(res.read())
            if d.get("code") != "Ok":
                raise ValueError(d.get("code"))
            r = d["routes"][0]
            return {"g": r["geometry"], "m": round(r["distance"]), "s": round(r["duration"])}
        except (urllib.error.URLError, TimeoutError, ValueError, json.JSONDecodeError) as err:
            if n == tries - 1:
                raise
            print(f"  retry after {err}", flush=True)
            time.sleep(4 * (n + 1))
    raise RuntimeError("unreachable")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--refresh", action="store_true")
    ap.add_argument("--limit", type=int, default=0, help="route only the first N tours (test run)")
    args = ap.parse_args()

    pitch = json.loads((ROOT / "web" / "data" / "pitch.json").read_text())
    routes = pitch["cst"]["routes"][: args.limit or None]
    cache = {} if args.refresh or not CACHE.exists() else json.loads(CACHE.read_text())
    out, asked, failed = [], 0, 0
    for i, r in enumerate(routes):
        pts = [p for j, p in enumerate(r["path"]) if j == 0 or p != r["path"][j - 1]]
        key = ";".join(f"{x:.5f},{y:.5f}" for x, y in pts)
        if key not in cache and len(pts) > 1:
            try:
                cache[key] = ask(key)
            except Exception as err:  # noqa: BLE001 - keep the straight line for this tour
                print(f"tour {i}: {err}", flush=True)
                failed += 1
            asked += 1
            if asked % 25 == 0:
                CACHE.parent.mkdir(parents=True, exist_ok=True)
                CACHE.write_text(json.dumps(cache))
                print(f"{i + 1}/{len(routes)} tours", flush=True)
            time.sleep(0.7)
        hit = cache.get(key)
        if not hit:
            out.append({"n": len(r["path"]), "g": None, "km": None})
            continue
        line = simplify(decode(hit["g"]), TOLERANCE_M)
        out.append({"n": len(r["path"]), "g": encode(line), "km": round(hit["m"] / 1000, 1)})
    CACHE.parent.mkdir(parents=True, exist_ok=True)
    CACHE.write_text(json.dumps(cache))

    done = [(o["km"], r["km"]) for o, r in zip(out, routes) if o["km"] is not None]
    street, model = sum(a for a, _ in done), sum(b for _, b in done)
    size = write_json(OUT / "cst_streets.json", {
        "meta": {"generated": today_iso(), "source": "OSRM demo server on OpenStreetMap data (ODbL), driving profile",
                 "note": "Drawn geometry only; the plan and its cost stay on straight-line distance × 1.3. "
                         "Cargo bikes are drawn on car streets.",
                 "tours": len(out), "missing": failed, "street_km": round(street), "model_km": round(model)},
        "routes": out})
    print(f"{len(done)}/{len(out)} tours on streets, {size / 1e6:.2f} MB; "
          f"street {street:,.0f} km against {model:,.0f} km in the model ({street / model - 1:+.1%})")


if __name__ == "__main__":
    main()
