"""Shared helpers for the Open Data Zürich build scripts in scripts/opendata/.

HOW TO RE-RUN
-------------
This module is not run directly. From the project root:

    uv run --with pyarrow python scripts/opendata/build_all.py            # all outputs, cached raw files
    uv run --with pyarrow python scripts/opendata/build_all.py --refresh  # download everything again
    uv run pytest tests/test_opendata.py -q                               # validate web/data/opendata/*.json

Each build_*.py script can also be run on its own and takes --refresh. Only
build_traffic_counts.py needs pyarrow (the MIV counts are read from the official Parquet file).

Raw downloads are cached in data/raw/opendata/ (gitignored). Outputs go to web/data/opendata/.
Requests use the generic User-Agent "cst-hackathon-opendata/0.1" and carry no personal data.
Downloaded files are untrusted: they are parsed as JSON/CSV/Parquet only, never executed.

What is in here (standard library only):
- fetch(): GET with on-disk cache, size cap and atomic write
- wfs_geojson(): GetFeature as GeoJSON from the Stadt Zürich WFS (www.ogd.stadt-zuerich.ch)
- ckan_package(): package_show from data.stadt-zuerich.ch (licence and modification date)
- Districts: the 12 Kreise from web/data/geo/zurich.json with point-in-polygon lookup
- simplify(): Douglas-Peucker in metres plus rounding to 5 decimals
- lv95_to_wgs84(), zurich_holidays(), day_type(), norm(), meta(), write_json()
"""

from __future__ import annotations

import datetime as dt
import json
import math
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
RAW = ROOT / "data" / "raw" / "opendata"
OUT = ROOT / "web" / "data" / "opendata"
GEO_ZURICH = ROOT / "web" / "data" / "geo" / "zurich.json"

USER_AGENT = "cst-hackathon-opendata/0.1"
CKAN = "https://data.stadt-zuerich.ch/api/3/action/package_show"
WFS = "https://www.ogd.stadt-zuerich.ch/wfs/geoportal/"
CC0 = "CC0 1.0 (Creative Commons Zero)"
PUBLISHER_STZH = "Stadt Zürich (Open Data Zürich, data.stadt-zuerich.ch)"
ND = 5  # coordinate decimals, about 1 m
MAX_OUT_BYTES = 2_000_000
KREISE = [f"kreis_{i}" for i in range(1, 13)]


# --------------------------------------------------------------------------- HTTP


def fetch(url: str, dest: Path, *, refresh: bool = False, timeout: float = 180, retries: int = 2,
          max_bytes: int = 300 * 1024 * 1024) -> Path:
    """Download url into dest (cached unless refresh) and return dest. Streams to disk with a size cap."""
    dest = Path(dest)
    if dest.exists() and dest.stat().st_size > 0 and not refresh:
        return dest
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_suffix(dest.suffix + ".part")
    last: Exception | None = None
    for attempt in range(retries + 1):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
            size = 0
            with urllib.request.urlopen(req, timeout=timeout) as resp, open(tmp, "wb") as fh:
                while chunk := resp.read(1 << 20):
                    size += len(chunk)
                    if size > max_bytes:
                        raise RuntimeError(f"download larger than {max_bytes} bytes: {url}")
                    fh.write(chunk)
            if size == 0:
                raise RuntimeError(f"empty response: {url}")
            tmp.replace(dest)
            return dest
        except (urllib.error.URLError, TimeoutError, ConnectionError) as err:  # pragma: no cover - network
            last = err
            time.sleep(2 + 3 * attempt)
    raise RuntimeError(f"download failed: {url}: {last}")


def fetch_json(url: str, dest: Path, **kw):
    return json.loads(fetch(url, dest, **kw).read_bytes())


def wfs_url(service: str, typename: str) -> str:
    q = {"SERVICE": "WFS", "VERSION": "1.1.0", "REQUEST": "GetFeature", "TYPENAME": typename,
         "OUTPUTFORMAT": "application/vnd.geo+json"}
    return WFS + service + "?" + urllib.parse.urlencode(q)


def wfs_geojson(service: str, typename: str, dest: Path, *, refresh: bool = False) -> dict:
    """GeoJSON FeatureCollection (WGS84 lon/lat) from the Stadt Zürich WFS."""
    data = fetch_json(wfs_url(service, typename), dest, refresh=refresh)
    if data.get("type") != "FeatureCollection" or "features" not in data:
        raise ValueError(f"unexpected WFS response for {service}/{typename}")
    return data


def ckan_package(package_id: str, *, refresh: bool = False) -> dict:
    """CKAN package_show result (cached). Used for licence, title and modification date."""
    dest = RAW / "ckan" / f"{package_id}.json"
    url = CKAN + "?" + urllib.parse.urlencode({"id": package_id})
    res = fetch_json(url, dest, refresh=refresh)
    if not res.get("success"):
        raise RuntimeError(f"CKAN package_show failed for {package_id}")
    return res["result"]


def dataset_url(package_id: str) -> str:
    return f"https://data.stadt-zuerich.ch/dataset/{package_id}"


def retrieved(path: Path) -> str:
    """Date a cached raw file was downloaded (its mtime), ISO format."""
    return dt.date.fromtimestamp(Path(path).stat().st_mtime).isoformat()


def licence_of(pkg: dict) -> str:
    lid = (pkg.get("license_id") or "").lower()
    if lid in ("cc-zero", "cc0", "cc0-1.0"):
        return CC0
    return pkg.get("license_title") or lid or "unknown"


# --------------------------------------------------------------------------- geometry


def lv95_to_wgs84(e: float, n: float):
    """swisstopo approximate formulas (CH1903+/LV95 -> WGS84), about 1 m accuracy. Returns (lon, lat)."""
    y = (e - 2_600_000) / 1_000_000
    x = (n - 1_200_000) / 1_000_000
    lam = 2.6779094 + 4.728982 * y + 0.791484 * y * x + 0.1306 * y * x * x - 0.0436 * y**3
    phi = 16.9023892 + 3.238272 * x - 0.270978 * y * y - 0.002528 * x * x - 0.0447 * y * y * x - 0.0140 * x**3
    return lam * 100 / 36, phi * 100 / 36


def point_in_ring(x: float, y: float, ring) -> bool:
    inside = False
    j = len(ring) - 1
    for i in range(len(ring)):
        xi, yi = ring[i][0], ring[i][1]
        xj, yj = ring[j][0], ring[j][1]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi) + xi:
            inside = not inside
        j = i
    return inside


class Districts:
    """The 12 Stadtkreise from web/data/geo/zurich.json (Stadt Zürich 'Stadtkreise', CC0).

    zurich.json stores each Kreis as a list of rings (outer rings and holes). The even-odd rule
    over all rings of a Kreis gives the correct answer for both multipolygons and holes.
    """

    def __init__(self, path: Path = GEO_ZURICH):
        doc = json.loads(Path(path).read_text(encoding="utf-8"))
        self.bbox = doc["meta"]["bbox"]  # [minlon, minlat, maxlon, maxlat] of the city boundary
        self.items = []
        for d in doc["districts"]:
            rings = d["rings"]
            xs = [p[0] for r in rings for p in r]
            ys = [p[1] for r in rings for p in r]
            self.items.append((d["id"], d.get("area_km2"), rings, (min(xs), min(ys), max(xs), max(ys))))
        self.area_km2 = {i: a for i, a, _, _ in self.items}

    def kreis_of(self, lon: float, lat: float) -> str | None:
        for did, _, rings, (x0, y0, x1, y1) in self.items:
            if x0 <= lon <= x1 and y0 <= lat <= y1:
                inside = False
                for r in rings:
                    if point_in_ring(lon, lat, r):
                        inside = not inside
                if inside:
                    return did
        return None

    def in_bbox(self, lon: float, lat: float) -> bool:
        x0, y0, x1, y1 = self.bbox
        return x0 <= lon <= x1 and y0 <= lat <= y1


def kreis_id(n) -> str | None:
    try:
        k = int(n)
    except (TypeError, ValueError):
        return None
    return f"kreis_{k}" if 1 <= k <= 12 else None


def _local_k(lat0: float):
    return 111_320.0 * math.cos(math.radians(lat0)), 110_574.0


def _dp_keep(xy, tol):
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
            t = 0.0 if L2 == 0 else max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / L2))
            d2 = (px - ax - t * dx) ** 2 + (py - ay - t * dy) ** 2
            if d2 > best:
                best, idx = d2, k
        if best > tol2:
            keep[idx] = True
            stack += [(i, idx), (idx, j)]
    return keep


def simplify_ring(ring, tol_m: float = 3.0, nd: int = ND):
    """Douglas-Peucker (tolerance in metres) on a closed lon/lat ring, rounded to nd decimals, closed."""
    pts = [(float(p[0]), float(p[1])) for p in ring]
    if len(pts) > 1 and pts[0] == pts[-1]:
        pts = pts[:-1]
    if len(pts) < 3:
        return []
    kx, ky = _local_k(sum(p[1] for p in pts) / len(pts))
    x0, y0 = pts[0]
    far = max(range(len(pts)), key=lambda k: ((pts[k][0] - x0) * kx) ** 2 + ((pts[k][1] - y0) * ky) ** 2)
    out = []
    for part in (pts[: far + 1], pts[far:] + [pts[0]]):
        mask = _dp_keep([(p[0] * kx, p[1] * ky) for p in part], tol_m)
        kept = [p for p, m in zip(part, mask) if m]
        out.extend(kept if not out else kept[1:])
    res = []
    for x, y in out[:-1]:
        q = [round(x, nd), round(y, nd)]
        if not res or q != res[-1]:
            res.append(q)
    if len(res) > 1 and res[0] == res[-1]:
        res.pop()
    if len(res) < 3:
        return []
    return res + [list(res[0])]


def ring_area_m2(ring) -> float:
    if len(ring) < 3:
        return 0.0
    kx, ky = _local_k(sum(p[1] for p in ring) / len(ring))
    s = 0.0
    for (x1, y1), (x2, y2) in zip(ring, ring[1:] + ring[:1]):
        s += (x1 * kx) * (y2 * ky) - (x2 * kx) * (y1 * ky)
    return abs(s) / 2


def centroid(points):
    return sum(p[0] for p in points) / len(points), sum(p[1] for p in points) / len(points)


# --------------------------------------------------------------------------- calendar


def easter(y: int) -> dt.date:
    """Gregorian Easter Sunday (anonymous Gregorian algorithm)."""
    a, b, c = y % 19, y // 100, y % 100
    d, e = b // 4, b % 4
    f = (b + 8) // 25
    g = (b - f + 1) // 3
    h = (19 * a + b - d - g + 15) % 30
    i, k = c // 4, c % 4
    l_ = (32 + 2 * e + 2 * i - h - k) % 7
    m = (a + 11 * h + 22 * l_) // 451
    month = (h + l_ - 7 * m + 114) // 31
    day = (h + l_ - 7 * m + 114) % 31 + 1
    return dt.date(y, month, day)


def zurich_holidays(y: int) -> set[str]:
    """Public holidays in the City of Zurich (full days): New Year, Berchtoldstag, Good Friday, Easter Monday,
    1 May, Ascension, Whit Monday, 1 August, Christmas, St Stephen's Day. ISO date strings."""
    e = easter(y)
    days = [dt.date(y, 1, 1), dt.date(y, 1, 2), e - dt.timedelta(2), e + dt.timedelta(1), dt.date(y, 5, 1),
            e + dt.timedelta(39), e + dt.timedelta(50), dt.date(y, 8, 1), dt.date(y, 12, 25), dt.date(y, 12, 26)]
    return {d.isoformat() for d in days}


def day_type(day_iso: str, holidays: set[str]) -> str:
    wd = dt.date.fromisoformat(day_iso).isoweekday()
    return "sunday" if (wd == 7 or day_iso in holidays) else "saturday" if wd == 6 else "weekday"


def norm(values, how: str = "peak"):
    m = max(values) if how == "peak" else sum(values) / len(values)
    m = m or 1
    return [round(v / m, 3) for v in values]


# --------------------------------------------------------------------------- output


def meta(*, title: str, publisher: str, url: str, licence: str, retrieved_date: str, records: int,
         notes: list[str], **extra) -> dict:
    m = {
        "title": title,
        "publisher": publisher,
        "url": url,
        "licence": licence,
        "retrieved": retrieved_date,
        "generated": dt.date.today().isoformat(),
        "records": records,
        "crs": "WGS84 lon/lat, 5 decimals",
        "notes": notes,
    }
    m.update(extra)
    return m


def write_json(name: str, obj) -> Path:
    path = OUT / name
    path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(obj, ensure_ascii=False, separators=(",", ":"))
    size = len(text.encode("utf-8"))
    if size > MAX_OUT_BYTES:
        raise SystemExit(f"{name} would be {size / 1e6:.2f} MB, above the 2 MB budget")
    path.write_text(text, encoding="utf-8")
    print(f"wrote {path.relative_to(ROOT)} ({size / 1e3:.0f} kB)")
    return path


def cli(doc: str):
    import argparse

    ap = argparse.ArgumentParser(description=doc.strip().splitlines()[0])
    ap.add_argument("--refresh", action="store_true", help="ignore the raw cache and download again")
    return ap
