#!/usr/bin/env python3
"""Build a compact freight street graph for the City of Zurich from OpenStreetMap.

One polite Overpass request (cached on disk, retried with backoff), then pure
standard-library processing:

  raw OSM ways  ->  drive graph (delivery vans) + cycle graph (cargo bikes)
                ->  split at intersections, clipped to the city, spurs pruned
                ->  web/data/earth/zurich_graph.json  (columnar, polyline5 geometry)

Usage (from the repo root):
    python3 scripts/earth/build_graph.py            # uses the cache if present
    python3 scripts/earth/build_graph.py --refresh  # re-download from Overpass

Data: (c) OpenStreetMap contributors, ODbL 1.0. The Overpass response is treated
as untrusted data: only whitelisted tags are read and every number is validated.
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
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CACHE = Path(__file__).resolve().parent / ".cache"
OUT = ROOT / "web" / "data" / "earth" / "zurich_graph.json"
ZURICH = ROOT / "web" / "data" / "geo" / "zurich.json"
SWITZERLAND = ROOT / "web" / "data" / "geo" / "switzerland.json"

OVERPASS = "https://overpass-api.de/api/interpreter"
USER_AGENT = "cst-hackathon-earth/0.1"
MAX_REQUESTS = 4          # hard cap per run, retries included
MAX_BYTES = 150 * 1024 * 1024

CLASSES = ["motorway", "trunk", "primary", "secondary", "tertiary", "unclassified", "residential",
           "living_street", "service", "pedestrian", "cycleway", "path", "track"]
CLS = {c: i for i, c in enumerate(CLASSES)}
ALIAS = {"motorway_link": "motorway", "trunk_link": "trunk", "primary_link": "primary",
         "secondary_link": "secondary", "tertiary_link": "tertiary", "footway": "path"}

# flag bits (mirrored in web/src/earth/graph.js)
F_DRIVE_FWD, F_DRIVE_BACK, F_BIKE_FWD, F_BIKE_BACK = 1, 2, 4, 8
F_PEDESTRIAN, F_LIVING, F_LIMITED, F_CYCLE_INFRA, F_LIMIT = 16, 32, 64, 128, 256

DRIVE_CLASSES = {"motorway", "trunk", "primary", "secondary", "tertiary", "unclassified", "residential",
                 "living_street", "service", "pedestrian"}
NO = {"no", "private"}
SOFT = {"destination", "delivery", "permit", "customers", "agricultural", "forestry"}


def bbox_of(rings, pad=0.004):
    xs = [p[0] for r in rings for p in r]
    ys = [p[1] for r in rings for p in r]
    return min(ys) - pad, min(xs) - pad, max(ys) + pad, max(xs) + pad   # s, w, n, e


def overpass_query(bbox):
    s, w, n, e = (round(v, 4) for v in bbox)
    main = "|".join(["motorway", "trunk", "primary", "secondary", "tertiary", "unclassified", "residential",
                     "living_street", "service", "pedestrian", "cycleway", "track",
                     "motorway_link", "trunk_link", "primary_link", "secondary_link", "tertiary_link"])
    return (f"[out:json][timeout:170][maxsize:536870912];\n(\n"
            f'  way["highway"~"^({main})$"]({s},{w},{n},{e});\n'
            f'  way["highway"~"^(path|footway)$"]["bicycle"~"^(yes|designated|permissive)$"]({s},{w},{n},{e});\n'
            f");\nout body;\n>;\nout skel qt;\n")


def fetch_overpass(query, refresh=False):
    CACHE.mkdir(parents=True, exist_ok=True)
    raw = CACHE / "overpass_zurich_highways.json"
    if raw.exists() and not refresh:
        print(f"cache hit: {raw} ({raw.stat().st_size / 1e6:.1f} MB)")
        return json.loads(raw.read_text(encoding="utf-8"))
    body = urllib.parse.urlencode({"data": query}).encode()
    delay = 5.0
    for attempt in range(1, MAX_REQUESTS + 1):
        req = urllib.request.Request(OVERPASS, data=body, headers={"User-Agent": USER_AGENT, "Accept": "application/json"})
        try:
            print(f"Overpass request {attempt}/{MAX_REQUESTS} ...")
            with urllib.request.urlopen(req, timeout=240) as res:
                data = res.read(MAX_BYTES + 1)
            if len(data) > MAX_BYTES:
                raise RuntimeError("response larger than the hard cap")
            parsed = json.loads(data)
            if not isinstance(parsed.get("elements"), list) or not parsed["elements"]:
                raise RuntimeError(f"no elements (remark: {str(parsed.get('remark'))[:200]})")
            raw.write_bytes(data)
            print(f"saved {raw} ({len(data) / 1e6:.1f} MB)")
            return parsed
        except (urllib.error.URLError, TimeoutError, RuntimeError, json.JSONDecodeError) as err:
            print(f"  failed: {err}", file=sys.stderr)
            if attempt == MAX_REQUESTS:
                raise SystemExit("Overpass unavailable; keeping the existing graph file (if any).")
            time.sleep(delay)
            delay *= 2.5


# ───────────────────────── geometry helpers ─────────────────────────
def metres(a, b):
    k = math.cos(math.radians((a[1] + b[1]) / 2))
    return math.hypot((a[0] - b[0]) * 111320 * k, (a[1] - b[1]) * 110540)


def simplify(pts, tol_m):
    """Douglas-Peucker in a local metric frame."""
    if len(pts) < 3:
        return pts
    k = math.cos(math.radians(pts[0][1])) * 111320
    xy = [(p[0] * k, p[1] * 110540) for p in pts]
    keep = [False] * len(pts)
    keep[0] = keep[-1] = True
    stack = [(0, len(pts) - 1)]
    while stack:
        i, j = stack.pop()
        ax, ay = xy[i]
        bx, by = xy[j]
        dx, dy = bx - ax, by - ay
        den = dx * dx + dy * dy
        worst, at = 0.0, -1
        for m in range(i + 1, j):
            px, py = xy[m]
            if den == 0:
                d = math.hypot(px - ax, py - ay)
            else:
                t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / den))
                d = math.hypot(px - ax - t * dx, py - ay - t * dy)
            if d > worst:
                worst, at = d, m
        if worst > tol_m:
            keep[at] = True
            stack += [(i, at), (at, j)]
    return [p for p, k_ in zip(pts, keep) if k_]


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


def encode_polyline(pts):
    """Google polyline, precision 5, input [lon, lat]."""
    out = []
    plat = plon = 0
    for lon, lat in pts:
        ilat, ilon = round(lat * 1e5), round(lon * 1e5)
        for v in (ilat - plat, ilon - plon):
            v = ~(v << 1) if v < 0 else v << 1
            while v >= 0x20:
                out.append(chr((0x20 | (v & 0x1F)) + 63))
                v >>= 5
            out.append(chr(v + 63))
        plat, plon = ilat, ilon
    return "".join(out)


def num(text, lo, hi):
    """First number in a tag value, or None; guards against junk."""
    if not isinstance(text, str):
        return None
    buf = ""
    for ch in text.strip():
        if ch.isdigit() or (ch in ".," and buf):
            buf += "." if ch == "," else ch
        elif buf:
            break
    try:
        v = float(buf)
    except ValueError:
        return None
    return v if lo <= v <= hi else None


# ───────────────────────── tag interpretation ─────────────────────────
def classify(tags):
    """Return (class, flags, maxspeed, maxweight, maxheight) or None to drop the way."""
    hw = tags.get("highway")
    hw = ALIAS.get(hw, hw)
    if hw not in CLS:
        return None
    if tags.get("area") == "yes" and hw != "pedestrian":
        return None
    if hw == "service" and tags.get("service") in {"parking_aisle", "driveway", "drive-through", "emergency_access"}:
        return None
    access = tags.get("access")
    mv = tags.get("motor_vehicle") or tags.get("vehicle")
    bicycle = tags.get("bicycle")
    flags = 0

    # --- delivery vans
    drive = hw in DRIVE_CLASSES
    if drive and hw != "pedestrian":
        if mv in NO or (access in NO and mv is None):
            drive = False
        elif mv in SOFT or access in SOFT:
            flags |= F_LIMITED
    if hw == "pedestrian":
        flags |= F_PEDESTRIAN          # delivery windows assumed (see docs/research/maps-rendering.md)
        if mv in NO and tags.get("delivery") in NO:
            drive = False
    if hw == "living_street":
        flags |= F_LIVING

    # --- cargo bikes
    bike = hw not in {"motorway", "trunk"}
    if bicycle in {"no", "private", "use_sidepath"}:
        bike = False
    if access in NO and bicycle not in {"yes", "designated", "permissive"}:
        bike = False
    if hw == "path" and bicycle not in {"yes", "designated", "permissive"}:
        bike = False
    cyc = [v for k, v in tags.items() if isinstance(v, str) and (k == "cycleway" or k.startswith("cycleway:"))]
    if hw == "cycleway" or bicycle == "designated" or any(v in {"lane", "track", "shared_lane", "opposite_lane",
                                                                 "opposite_track", "share_busway"} for v in cyc):
        flags |= F_CYCLE_INFRA

    ow = tags.get("oneway")
    implied = hw == "motorway" or tags.get("junction") in {"roundabout", "circular"}
    fwd = back = True
    if ow in {"yes", "true", "1"} or (implied and ow != "no"):
        back = False
    elif ow == "-1":
        fwd = False
    if drive:
        flags |= (F_DRIVE_FWD if fwd else 0) | (F_DRIVE_BACK if back else 0)
    if bike:
        contra = tags.get("oneway:bicycle") == "no" or any(str(v).startswith("opposite") for v in cyc)
        flags |= (F_BIKE_FWD if fwd or contra else 0) | (F_BIKE_BACK if back or contra else 0)
    if not flags & 15:
        return None

    ms = num(tags.get("maxspeed"), 5, 130) or 0
    mw = num(tags.get("maxweight") or tags.get("maxweightrating") or tags.get("maxgcweight"), 0.5, 60)
    mh = num(tags.get("maxheight"), 1.5, 8)
    if mw or mh:
        flags |= F_LIMIT
    return hw, flags, int(ms), mw, mh


def build(osm, city_rings):
    coords = {}
    ways = []
    for el in osm["elements"]:
        if not isinstance(el, dict):
            continue
        if el.get("type") == "node":
            lon, lat = el.get("lon"), el.get("lat")
            if isinstance(lon, (int, float)) and isinstance(lat, (int, float)) and 8.2 < lon < 8.9 and 47.2 < lat < 47.6:
                coords[el["id"]] = (round(lon, 5), round(lat, 5))
        elif el.get("type") == "way" and isinstance(el.get("tags"), dict) and isinstance(el.get("nodes"), list):
            ways.append(el)

    kept = []
    use = defaultdict(int)
    for w in ways:
        info = classify(w["tags"])
        nodes = [n for n in w["nodes"] if n in coords]
        if not info or len(nodes) < 2:
            continue
        name = w["tags"].get("name") or w["tags"].get("ref") or ""
        kept.append((nodes, info, str(name)[:60]))
        for i, n in enumerate(nodes):
            use[n] += 2 if i in (0, len(nodes) - 1) else 1
    print(f"ways: {len(ways)} raw, {len(kept)} usable")

    ring = simplify(max(city_rings, key=len), 15)
    in_city = {}

    def node_in_city(n):
        if n not in in_city:
            in_city[n] = inside(coords[n], ring)
        return in_city[n]

    # split at intersections
    edges = []
    for nodes, (hw, flags, ms, mw, mh), name in kept:
        start = 0
        for i in range(1, len(nodes)):
            if use[nodes[i]] > 1 or i == len(nodes) - 1:
                a, b = nodes[start], nodes[i]
                if a != b and (hw in {"motorway", "trunk", "primary"} or node_in_city(a) or node_in_city(b)):
                    pts = [coords[n] for n in nodes[start:i + 1]]
                    length = sum(metres(p, q) for p, q in zip(pts, pts[1:]))
                    edges.append({"a": a, "b": b, "cls": hw, "flags": flags, "ms": ms, "mw": mw, "mh": mh,
                                  "name": name, "len": length, "pts": pts})
                start = i
    print(f"edges after split + city clip: {len(edges)}")

    # prune short dead-end spurs of minor classes (keeps the file small, harmless for routing)
    minor = {"service", "track", "path"}
    for _ in range(4):
        deg = defaultdict(int)
        for e in edges:
            deg[e["a"]] += 1
            deg[e["b"]] += 1
        before = len(edges)
        edges = [e for e in edges if not (e["cls"] in minor and e["len"] < 90 and (deg[e["a"]] == 1 or deg[e["b"]] == 1))]
        if len(edges) == before:
            break
    print(f"edges after spur pruning: {len(edges)}")

    # largest weakly connected component
    parent = {}

    def find(x):
        while parent.setdefault(x, x) != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    for e in edges:
        parent[find(e["a"])] = find(e["b"])
    size = defaultdict(int)
    for e in edges:
        size[find(e["a"])] += 1
    top = max(size, key=size.get)
    edges = [e for e in edges if find(e["a"]) == top]
    print(f"edges in main component: {len(edges)}")
    return edges


def write(edges, hubs, bbox):
    node_ix = {}
    nodes = []
    names, name_ix = [""], {"": 0}
    cols = {k: [] for k in ("a", "b", "cls", "flags", "len", "ms", "name", "geom")}
    limits = {}
    km = defaultdict(float)
    for e in sorted(edges, key=lambda e: (CLS[e["cls"]], e["name"])):
        pts = simplify(e["pts"], 2.0)
        for end in ("a", "b"):
            if e[end] not in node_ix:
                node_ix[e[end]] = len(node_ix)
                p = pts[0] if end == "a" else pts[-1]
                nodes += [round(p[0] * 1e5), round(p[1] * 1e5)]
        if e["name"] not in name_ix:
            name_ix[e["name"]] = len(names)
            names.append(e["name"])
        i = len(cols["a"])
        cols["a"].append(node_ix[e["a"]])
        cols["b"].append(node_ix[e["b"]])
        cols["cls"].append(CLS[e["cls"]])
        cols["flags"].append(e["flags"])
        cols["len"].append(max(1, round(e["len"])))
        cols["ms"].append(e["ms"])
        cols["name"].append(name_ix[e["name"]])
        cols["geom"].append(encode_polyline(pts) if len(pts) > 2 else "")
        if e["mw"] or e["mh"]:
            limits[str(i)] = [e["mw"] or 0, e["mh"] or 0]
        km[e["cls"]] += e["len"] / 1000

    def total(bit):
        return round(sum(l for l, f in zip(cols["len"], cols["flags"]) if f & bit) / 1000, 1)

    meta = {
        "generated": dt.date.today().isoformat(),
        "source": "OpenStreetMap via Overpass API (overpass-api.de)",
        "licence": "ODbL 1.0, (c) OpenStreetMap contributors",
        "bbox_query": [round(v, 4) for v in bbox],
        "nodes": len(node_ix), "edges": len(cols["a"]),
        "km_total": round(sum(cols["len"]) / 1000, 1),
        "km_drive": total(F_DRIVE_FWD | F_DRIVE_BACK), "km_bike": total(F_BIKE_FWD | F_BIKE_BACK),
        "km_pedestrian_zone": total(F_PEDESTRIAN), "km_living_street": total(F_LIVING),
        "km_limited_access": total(F_LIMITED), "km_cycle_infra": total(F_CYCLE_INFRA),
        "edges_weight_or_height_limit": len(limits),
        "km_by_class": {c: round(km[c], 1) for c in CLASSES if km[c]},
        "flags": {"drive_fwd": 1, "drive_back": 2, "bike_fwd": 4, "bike_back": 8, "pedestrian_zone": 16,
                  "living_street": 32, "limited_access": 64, "cycle_infra": 128, "weight_or_height_limit": 256},
        "notes": [
            "Edges are OSM ways split at intersections; geometry is Douglas-Peucker simplified (2 m) and stored as polyline5 "
            "(empty string = straight segment a->b). nodes is a flat [lon*1e5, lat*1e5, ...] array.",
            "Clipped to edges with at least one end inside the City of Zurich; motorway/trunk/primary are kept for the whole query bbox.",
            "Dropped: parking aisles, driveways, access=no/private for the respective mode, dead-end service/track/path spurs under 90 m.",
            "Pedestrian zones (highway=pedestrian) are open to vans at walking speed (delivery-window assumption) and flagged; "
            "limited_access = access/motor_vehicle in destination|delivery|permit|customers.",
            "limits maps edge index -> [maxweight_t, maxheight_m] (0 = not tagged).",
        ],
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    doc = {"meta": meta, "classes": CLASSES, "names": names, "hubs": hubs, "nodes": nodes, "edges": cols, "limits": limits}
    OUT.write_text(json.dumps(doc, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"wrote {OUT} ({OUT.stat().st_size / 1e6:.2f} MB)")
    print(json.dumps({k: v for k, v in meta.items() if k not in ("notes", "flags")}, indent=1))


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--refresh", action="store_true", help="ignore the cache and query Overpass again")
    args = ap.parse_args()

    zurich = json.loads(ZURICH.read_text(encoding="utf-8"))
    rings = zurich["boundary"]
    if rings and isinstance(rings[0][0][0], list):      # multipolygon -> flatten one level
        rings = [r for poly in rings for r in poly]
    bbox = bbox_of(rings)
    swiss = json.loads(SWITZERLAND.read_text(encoding="utf-8"))
    want = ["hub_zurich_zentrum_nord", "hub_zurich_zentrum_sued", "hub_zurich_oerlikon"]
    hubs = [{"id": n["id"], "name": n["name"], "lon": n["lon"], "lat": n["lat"]}
            for n in swiss["nodes"] if n["id"] in want]
    hubs.sort(key=lambda h: want.index(h["id"]))

    osm = fetch_overpass(overpass_query(bbox), refresh=args.refresh)
    write(build(osm, rings), hubs, bbox)


if __name__ == "__main__":
    main()
