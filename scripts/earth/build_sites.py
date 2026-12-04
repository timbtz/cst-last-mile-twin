#!/usr/bin/env python3
"""Candidate micro-hub sites in the City of Zurich from OpenStreetMap.

Warehouses, industrial plots, multi-storey / underground car parks and existing logistics
sites are the places where a small transhipment point for cargo bikes and e-vans could
realistically go. One polite Overpass request, cached, retried with backoff.

    python3 scripts/earth/build_sites.py [--refresh]

Output: web/data/earth/zurich_sites.json   (c) OpenStreetMap contributors, ODbL 1.0
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import math
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CACHE = Path(__file__).resolve().parent / ".cache"
OUT = ROOT / "web" / "data" / "earth" / "zurich_sites.json"
ZURICH = ROOT / "web" / "data" / "geo" / "zurich.json"
OVERPASS = ["https://overpass-api.de/api/interpreter", "https://overpass.private.coffee/api/interpreter",
            "https://overpass.kumi.systems/api/interpreter"]      # tried in turn
USER_AGENT = "cst-hackathon-earth/0.1"
MAX_REQUESTS = 6
MAX_PER_KIND = {"warehouse": 90, "industrial": 70, "parking": 90, "logistics": 60}


def inside(pt, ring):
    x, y = pt
    hit = False
    j = len(ring) - 1
    for i in range(len(ring)):
        xi, yi = ring[i]
        xj, yj = ring[j]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi) + xi:
            hit = not hit
        j = i
    return hit


def fetch(query, refresh):
    CACHE.mkdir(parents=True, exist_ok=True)
    raw = CACHE / "overpass_zurich_sites.json"
    if raw.exists() and not refresh:
        return json.loads(raw.read_text(encoding="utf-8"))
    delay = 5.0
    for attempt in range(1, MAX_REQUESTS + 1):
        req = urllib.request.Request(OVERPASS[(attempt - 1) % len(OVERPASS)], data=urllib.parse.urlencode({"data": query}).encode(),
                                     headers={"User-Agent": USER_AGENT, "Accept": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=200) as res:
                data = res.read(60 * 1024 * 1024)
            parsed = json.loads(data)
            if not isinstance(parsed.get("elements"), list):
                raise RuntimeError("no elements")
            raw.write_bytes(data)
            return parsed
        except (urllib.error.URLError, TimeoutError, RuntimeError, json.JSONDecodeError) as err:
            print(f"  attempt {attempt} failed: {err}", file=sys.stderr)
            if attempt == MAX_REQUESTS:
                raise SystemExit("Overpass unavailable")
            time.sleep(delay)
            delay *= 2.5


def kind_of(tags):
    if tags.get("amenity") == "parking":
        return "parking"
    if tags.get("building") == "warehouse":
        return "warehouse"
    if (tags.get("amenity") == "post_depot" or tags.get("office") == "logistics" or tags.get("shop") == "wholesale"
            or tags.get("industrial") in {"logistics", "depot", "warehouse", "distributor"}):
        return "logistics"
    if tags.get("landuse") == "industrial":
        return "industrial"
    return None


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--refresh", action="store_true")
    args = ap.parse_args()
    rings = json.loads(ZURICH.read_text(encoding="utf-8"))["boundary"]
    ring = max(rings, key=len)
    xs, ys = [p[0] for p in ring], [p[1] for p in ring]
    box = f"({min(ys):.4f},{min(xs):.4f},{max(ys):.4f},{max(xs):.4f})"
    query = ("[out:json][timeout:120];\n(\n"
             f'  nwr["building"="warehouse"]{box};\n'
             f'  wr["landuse"="industrial"]{box};\n'
             f'  nwr["amenity"="parking"]["parking"~"^(multi-storey|underground)$"]{box};\n'
             f'  nwr["amenity"="post_depot"]{box};\n'
             f'  nwr["office"="logistics"]{box};\n'
             f'  nwr["shop"="wholesale"]{box};\n'
             f'  nwr["industrial"~"^(logistics|depot|warehouse|distributor)$"]{box};\n'
             ");\nout tags center bb;\n")
    osm = fetch(query, args.refresh)

    sites = []
    for el in osm["elements"]:
        tags = el.get("tags") if isinstance(el, dict) else None
        if not isinstance(tags, dict):
            continue
        kind = kind_of(tags)
        b = el.get("bounds") or {}
        c = el.get("center") or el
        lon, lat = c.get("lon"), c.get("lat")
        if lon is None and all(isinstance(b.get(k), (int, float)) for k in ("minlat", "maxlat", "minlon", "maxlon")):
            lon, lat = (b["minlon"] + b["maxlon"]) / 2, (b["minlat"] + b["maxlat"]) / 2      # bbox centre for ways/relations
        if not kind or not isinstance(lon, (int, float)) or not isinstance(lat, (int, float)) or not inside((lon, lat), ring):
            continue
        if tags.get("access") in {"private", "no"} and kind == "parking":
            continue
        area = 0
        if all(isinstance(b.get(k), (int, float)) for k in ("minlat", "maxlat", "minlon", "maxlon")):
            area = ((b["maxlat"] - b["minlat"]) * 110540) * ((b["maxlon"] - b["minlon"]) * 111320 * math.cos(math.radians(lat)))
        cap = tags.get("capacity", "")
        sites.append({
            "id": f"osm:{el.get('type')}/{el.get('id')}", "kind": kind,
            "name": str(tags.get("name") or tags.get("operator") or "")[:70],
            "lon": round(lon, 5), "lat": round(lat, 5),
            "bbox_m2": int(min(area, 5e6)),
            "capacity": int(cap) if isinstance(cap, str) and cap.isdigit() and len(cap) < 6 else None,
        })

    out = []
    for kind, limit in MAX_PER_KIND.items():
        group = [s for s in sites if s["kind"] == kind]
        group.sort(key=lambda s: (-(1 if s["name"] else 0), -(s["capacity"] or 0), -s["bbox_m2"]))
        out += group[:limit]
    counts = {k: sum(1 for s in out if s["kind"] == k) for k in MAX_PER_KIND}
    doc = {"meta": {"generated": dt.date.today().isoformat(), "source": "OpenStreetMap via Overpass API",
                    "licence": "ODbL 1.0, (c) OpenStreetMap contributors", "found": len(sites), "kept": len(out), "by_kind": counts,
                    "note": "Suggestions only: OSM says what is there, not whether space is for rent. bbox_m2 is the bounding-box "
                            "area of the mapped object, an upper bound for its footprint."},
           "sites": out}
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(doc, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"wrote {OUT} ({OUT.stat().st_size / 1e3:.0f} kB): found {len(sites)}, kept {len(out)} {counts}")


if __name__ == "__main__":
    main()
