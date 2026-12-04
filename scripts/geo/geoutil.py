"""Shared helpers for the geodata build scripts in scripts/geo/.

HOW TO RE-RUN
-------------
This module is not run directly. Use the two build scripts from the project root:

    uv run python scripts/geo/build_switzerland.py   # -> web/data/geo/switzerland.json
    uv run python scripts/geo/build_zurich.py        # -> web/data/geo/zurich.json
    uv run pytest tests/test_geo.py -q               # validate both outputs

Raw downloads are cached in data/raw/geo/ (gitignored). Pass --refresh to a build
script to ignore the cache and download everything again.

What is in here (pure standard library, no GIS dependencies):
- fetch(): polite HTTP GET/POST with a generic User-Agent and an on-disk cache
- overpass(): Overpass API query with endpoint fallback
- simplify(): Douglas-Peucker in a local metric projection, plus coordinate rounding
- lv95_to_wgs84(): swisstopo approximate formulas (about 1 m accuracy)
- parse_gpkg_geometry(): GeoPackage binary header plus WKB (Point/LineString/Polygon/Multi*)
- union_polygons(): union of polygons that share identical boundary vertices (edge cancellation)
- point_in_polygon(), ring_area_km2(), haversine_km(), polyline_km()

Downloaded files are treated as data only: they are parsed (JSON, SQLite via the
read-only sqlite3 URI mode, WKB) and never executed.
"""

from __future__ import annotations

import json
import math
import struct
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
RAW = ROOT / "data" / "raw" / "geo"
OUT = ROOT / "web" / "data" / "geo"

USER_AGENT = "cst-hackathon-geo/0.1"

OVERPASS_ENDPOINTS = [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
    "https://overpass.private.coffee/api/interpreter",
    "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
]


# --------------------------------------------------------------------------- HTTP


def fetch(
    url: str,
    dest: Path,
    *,
    params: dict | None = None,
    data: dict | None = None,
    refresh: bool = False,
    timeout: float = 120,
    retries: int = 2,
    pause: float = 0.0,
) -> bytes:
    """Download url (GET, or POST form if data is given) into dest and return the bytes.

    If dest already exists and refresh is False the cached file is returned without any
    network access. pause is slept after a real network call (politeness for demo servers).
    """
    dest = Path(dest)
    if dest.exists() and dest.stat().st_size > 0 and not refresh:
        return dest.read_bytes()
    if params:
        url = url + ("&" if "?" in url else "?") + urllib.parse.urlencode(params)
    body = urllib.parse.urlencode(data).encode() if data is not None else None
    last_err: Exception | None = None
    for attempt in range(retries + 1):
        req = urllib.request.Request(url, data=body, headers={"User-Agent": USER_AGENT})
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                payload = resp.read()
            dest.parent.mkdir(parents=True, exist_ok=True)
            tmp = dest.with_suffix(dest.suffix + ".part")
            tmp.write_bytes(payload)
            tmp.replace(dest)
            if pause:
                time.sleep(pause)
            return payload
        except (urllib.error.URLError, TimeoutError, ConnectionError) as err:  # pragma: no cover
            last_err = err
            time.sleep(2 + 3 * attempt)
    raise RuntimeError(f"download failed: {url}: {last_err}")


def fetch_json(url: str, dest: Path, **kw):
    return json.loads(fetch(url, dest, **kw))


def overpass(query: str, dest: Path, *, refresh: bool = False, timeout: float = 240):
    """Run an Overpass QL query, trying the endpoints in order. Returns (json, endpoint)."""
    dest = Path(dest)
    meta_path = dest.with_suffix(".endpoint.txt")
    if dest.exists() and dest.stat().st_size > 0 and not refresh:
        endpoint = meta_path.read_text().strip() if meta_path.exists() else "cache"
        return json.loads(dest.read_bytes()), endpoint
    errors = []
    for endpoint in OVERPASS_ENDPOINTS:
        try:
            raw = fetch(endpoint, dest, data={"data": query}, refresh=True, timeout=timeout, retries=0)
            parsed = json.loads(raw)
            if "elements" not in parsed:
                raise ValueError("no elements in Overpass response")
            if parsed.get("remark") and "error" in parsed["remark"].lower():
                raise ValueError(parsed["remark"])
            meta_path.write_text(endpoint)
            return parsed, endpoint
        except Exception as err:  # noqa: BLE001 - try the next mirror
            errors.append(f"{endpoint}: {err}")
            if dest.exists():
                dest.unlink()
            time.sleep(2)
    raise RuntimeError("all Overpass endpoints failed:\n" + "\n".join(errors))


# --------------------------------------------------------------------------- distances


R_EARTH_KM = 6371.0088


def haversine_km(a, b) -> float:
    lon1, lat1, lon2, lat2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    h = math.sin((lat2 - lat1) / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin((lon2 - lon1) / 2) ** 2
    return 2 * R_EARTH_KM * math.asin(min(1.0, math.sqrt(h)))


def polyline_km(coords) -> float:
    return sum(haversine_km(a, b) for a, b in zip(coords, coords[1:]))


def _local_xy(lat0: float):
    kx = 111_320.0 * math.cos(math.radians(lat0))
    ky = 110_574.0
    return kx, ky


def ring_area_km2(ring) -> float:
    """Unsigned area of a lon/lat ring in km2 (local equirectangular, fine at city/country scale)."""
    if len(ring) < 3:
        return 0.0
    lat0 = sum(p[1] for p in ring) / len(ring)
    kx, ky = _local_xy(lat0)
    s = 0.0
    for (x1, y1), (x2, y2) in zip(ring, ring[1:] + ring[:1]):
        s += (x1 * kx) * (y2 * ky) - (x2 * kx) * (y1 * ky)
    return abs(s) / 2e6


def signed_area(ring) -> float:
    s = 0.0
    for (x1, y1), (x2, y2) in zip(ring, ring[1:] + ring[:1]):
        s += x1 * y2 - x2 * y1
    return s / 2


def polygon_area_km2(rings) -> float:
    """rings[0] exterior, rest holes."""
    if not rings:
        return 0.0
    return ring_area_km2(rings[0]) - sum(ring_area_km2(r) for r in rings[1:])


# --------------------------------------------------------------------------- simplification


def _dp_mask(xy, tol):
    n = len(xy)
    keep = [False] * n
    keep[0] = keep[-1] = True
    stack = [(0, n - 1)]
    tol2 = tol * tol
    while stack:
        i, j = stack.pop()
        if j <= i + 1:
            continue
        ax, ay = xy[i]
        bx, by = xy[j]
        dx, dy = bx - ax, by - ay
        L2 = dx * dx + dy * dy
        best, idx = -1.0, -1
        for k in range(i + 1, j):
            px, py = xy[k]
            if L2 == 0:
                d2 = (px - ax) ** 2 + (py - ay) ** 2
            else:
                t = ((px - ax) * dx + (py - ay) * dy) / L2
                t = 0.0 if t < 0 else 1.0 if t > 1 else t
                qx, qy = ax + t * dx, ay + t * dy
                d2 = (px - qx) ** 2 + (py - qy) ** 2
            if d2 > best:
                best, idx = d2, k
        if best > tol2:
            keep[idx] = True
            stack.append((i, idx))
            stack.append((idx, j))
    return keep


def simplify(coords, tol_m: float, *, closed: bool = False, ndigits: int = 5):
    """Douglas-Peucker with tolerance in metres, then round to ndigits.

    For closed rings the ring is split at the vertex farthest from the first vertex so
    that both halves are simplified with fixed endpoints; the result stays closed.
    Consecutive duplicates created by rounding are removed.
    """
    pts = [(float(p[0]), float(p[1])) for p in coords]
    if closed and len(pts) > 1 and pts[0] == pts[-1]:
        pts = pts[:-1]
    if len(pts) < 3:
        out = pts
    else:
        lat0 = sum(p[1] for p in pts) / len(pts)
        kx, ky = _local_xy(lat0)
        if closed:
            x0, y0 = pts[0]
            far = max(range(len(pts)), key=lambda k: (pts[k][0] - x0) ** 2 * kx * kx + (pts[k][1] - y0) ** 2 * ky * ky)
            a = pts[: far + 1]
            b = pts[far:] + [pts[0]]
            out = []
            for part in (a, b):
                xy = [(p[0] * kx, p[1] * ky) for p in part]
                mask = _dp_mask(xy, tol_m)
                kept = [p for p, m in zip(part, mask) if m]
                out.extend(kept if not out else kept[1:])
            out = out[:-1]  # drop the repeated first vertex, re-closed below
        else:
            xy = [(p[0] * kx, p[1] * ky) for p in pts]
            mask = _dp_mask(xy, tol_m)
            out = [p for p, m in zip(pts, mask) if m]
    rounded = []
    for x, y in out:
        q = [round(x, ndigits), round(y, ndigits)]
        if not rounded or q != rounded[-1]:
            rounded.append(q)
    if closed:
        if len(rounded) > 1 and rounded[0] == rounded[-1]:
            rounded.pop()
        if len(rounded) < 3:
            return []
        rounded.append(list(rounded[0]))
    return rounded


# --------------------------------------------------------------------------- polygons


def point_in_ring(pt, ring) -> bool:
    x, y = pt
    inside = False
    n = len(ring)
    j = n - 1
    for i in range(n):
        xi, yi = ring[i][0], ring[i][1]
        xj, yj = ring[j][0], ring[j][1]
        if (yi > y) != (yj > y):
            xint = (xj - xi) * (y - yi) / (yj - yi) + xi
            if x < xint:
                inside = not inside
        j = i
    return inside


def point_in_polygon(pt, rings) -> bool:
    """rings[0] exterior, rest holes."""
    if not rings or not point_in_ring(pt, rings[0]):
        return False
    return not any(point_in_ring(pt, h) for h in rings[1:])


def bbox_of(points):
    xs = [p[0] for p in points]
    ys = [p[1] for p in points]
    return [min(xs), min(ys), max(xs), max(ys)]


def _orient(ring, ccw: bool):
    r = [tuple(p[:2]) for p in ring]
    if r[0] == r[-1]:
        r = r[:-1]
    if (signed_area(r) > 0) != ccw:
        r = r[::-1]
    return r


def union_polygons(polygons, key_digits: int = 7):
    """Union polygons (each a list of rings, first exterior) by cancelling shared edges.

    Works when neighbours share identical vertices along common borders (true for
    topologically clean cadastral / administrative data). Returns a list of polygons
    (each a list of closed rings: exterior CCW first, then holes).
    """
    from collections import defaultdict

    edges: dict = defaultdict(int)
    for poly in polygons:
        for i, ring in enumerate(poly):
            r = _orient(ring, ccw=(i == 0))
            pts = [(round(p[0], key_digits), round(p[1], key_digits)) for p in r]
            pts.append(pts[0])
            for a, b in zip(pts, pts[1:]):
                if a == b:
                    continue
                if edges.get((b, a), 0) > 0:
                    edges[(b, a)] -= 1
                    if edges[(b, a)] == 0:
                        del edges[(b, a)]
                else:
                    edges[(a, b)] += 1
    out_from = defaultdict(list)
    for (a, b), c in edges.items():
        for _ in range(c):
            out_from[a].append(b)
    rings = []
    while out_from:
        start = next(iter(out_from))
        ring = [start]
        cur = start
        while True:
            nxts = out_from.get(cur)
            if not nxts:
                break
            nxt = nxts.pop()
            if not nxts:
                del out_from[cur]
            ring.append(nxt)
            cur = nxt
            if cur == start:
                break
        if len(ring) >= 4 and ring[0] == ring[-1]:
            rings.append([list(p) for p in ring])
    exteriors = [r for r in rings if signed_area(r[:-1]) > 0]
    holes = [r for r in rings if signed_area(r[:-1]) <= 0]
    polys = [[e] for e in exteriors]
    for h in holes:
        probe = h[0]
        # attach to the smallest exterior that contains the hole
        best = None
        for p in polys:
            if point_in_ring(probe, p[0]) or any(point_in_ring(q, p[0]) for q in h[1:4]):
                if best is None or ring_area_km2(p[0]) < ring_area_km2(best[0]):
                    best = p
        if best is not None:
            best.append(h)
    return polys


# --------------------------------------------------------------------------- Swiss LV95


def lv95_to_wgs84(e: float, n: float):
    """swisstopo approximate formulas (CH1903+/LV95 -> WGS84), accuracy about 1 m."""
    y = (e - 2_600_000) / 1_000_000
    x = (n - 1_200_000) / 1_000_000
    lam = 2.6779094 + 4.728982 * y + 0.791484 * y * x + 0.1306 * y * x * x - 0.0436 * y**3
    phi = 16.9023892 + 3.238272 * x - 0.270978 * y * y - 0.002528 * x * x - 0.0447 * y * y * x - 0.0140 * x**3
    return lam * 100 / 36, phi * 100 / 36


# --------------------------------------------------------------------------- GeoPackage / WKB


def parse_gpkg_geometry(blob: bytes):
    """Return (geom_type, coordinates) GeoJSON-style from a GeoPackage geometry blob."""
    if blob[:2] != b"GP":
        raise ValueError("not a GeoPackage geometry")
    flags = blob[3]
    env = (flags >> 1) & 0b111
    env_len = {0: 0, 1: 32, 2: 48, 3: 48, 4: 64}[env]
    return parse_wkb(blob[8 + env_len :])


def parse_wkb(buf: bytes):
    geom, _ = _wkb(buf, 0)
    return geom


def _arc_points(p0, p1, p2, step_deg: float = 5.0):
    """Linearise a circular arc through p0, p1, p2 (CircularString segment)."""
    (x0, y0), (x1, y1), (x2, y2) = p0, p1, p2
    d = 2 * (x0 * (y1 - y2) + x1 * (y2 - y0) + x2 * (y0 - y1))
    if abs(d) < 1e-12:
        return [p0, p1, p2]
    ux = ((x0**2 + y0**2) * (y1 - y2) + (x1**2 + y1**2) * (y2 - y0) + (x2**2 + y2**2) * (y0 - y1)) / d
    uy = ((x0**2 + y0**2) * (x2 - x1) + (x1**2 + y1**2) * (x0 - x2) + (x2**2 + y2**2) * (x1 - x0)) / d
    r = math.hypot(x0 - ux, y0 - uy)
    a0 = math.atan2(y0 - uy, x0 - ux)
    a1 = math.atan2(y1 - uy, x1 - ux)
    a2 = math.atan2(y2 - uy, x2 - ux)
    ccw = (x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0) > 0
    if ccw:
        while a2 <= a0:
            a2 += 2 * math.pi
    else:
        while a2 >= a0:
            a2 -= 2 * math.pi
    n = max(2, int(abs(math.degrees(a2 - a0)) / step_deg) + 1)
    del a1
    return [[ux + r * math.cos(a0 + (a2 - a0) * k / n), uy + r * math.sin(a0 + (a2 - a0) * k / n)] for k in range(n + 1)]


def _wkb(buf, off):
    bo = "<" if buf[off] == 1 else ">"
    (typ,) = struct.unpack_from(bo + "I", buf, off + 1)
    off += 5
    # ISO WKB: +1000 Z, +2000 M, +3000 ZM; EWKB flags 0x80000000 Z, 0x40000000 M
    iso = typ & 0x0FFFFFFF
    has_z = bool(typ & 0x80000000) or iso // 1000 in (1, 3)
    has_m = bool(typ & 0x40000000) or iso // 1000 in (2, 3)
    base = iso % 1000
    dim = 2 + int(has_z) + int(has_m)

    def point(o):
        vals = struct.unpack_from(bo + "d" * dim, buf, o)
        return [vals[0], vals[1]], o + 8 * dim

    def linestring(o):
        (n,) = struct.unpack_from(bo + "I", buf, o)
        o += 4
        pts = []
        for _ in range(n):
            p, o = point(o)
            pts.append(p)
        return pts, o

    def polygon(o):
        (nr,) = struct.unpack_from(bo + "I", buf, o)
        o += 4
        rings = []
        for _ in range(nr):
            r, o = linestring(o)
            rings.append(r)
        return rings, o

    if base == 1:
        p, off = point(off)
        return ("Point", p), off
    if base == 2:
        ls, off = linestring(off)
        return ("LineString", ls), off
    if base == 3:
        pg, off = polygon(off)
        return ("Polygon", pg), off
    if base == 8:  # CircularString -> linearised LineString
        ctrl, off = linestring(off)
        pts = [ctrl[0]]
        for k in range(0, len(ctrl) - 2, 2):
            pts.extend(_arc_points(ctrl[k], ctrl[k + 1], ctrl[k + 2])[1:])
        return ("LineString", pts), off
    if base == 9:  # CompoundCurve -> LineString
        (n,) = struct.unpack_from(bo + "I", buf, off)
        off += 4
        pts = []
        for _ in range(n):
            (_t, c), off = _wkb(buf, off)
            pts.extend(c if not pts else c[1:])
        return ("LineString", pts), off
    if base == 10:  # CurvePolygon -> Polygon
        (n,) = struct.unpack_from(bo + "I", buf, off)
        off += 4
        rings = []
        for _ in range(n):
            (_t, c), off = _wkb(buf, off)
            rings.append(c)
        return ("Polygon", rings), off
    if base in (4, 5, 6, 11, 12):
        (n,) = struct.unpack_from(bo + "I", buf, off)
        off += 4
        parts = []
        for _ in range(n):
            (_t, c), off = _wkb(buf, off)
            parts.append(c)
        name = {4: "MultiPoint", 5: "MultiLineString", 6: "MultiPolygon", 11: "MultiLineString", 12: "MultiPolygon"}[base]
        return (name, parts), off
    raise ValueError(f"unsupported WKB type {typ}")


# --------------------------------------------------------------------------- output


def write_json(path: Path, obj) -> int:
    path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(obj, ensure_ascii=False, separators=(",", ":"))
    path.write_text(text, encoding="utf-8")
    return len(text.encode("utf-8"))


def today_iso() -> str:
    import datetime as _dt

    return _dt.date.today().isoformat()
