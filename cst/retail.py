"""Multi-chain retail case for the Zurich last mile: every supermarket in the city by chain.

Store locations are real (OpenStreetMap via web/data/geo/zurich.json). Volumes per store are
ASSUMPTIONS scaled from the Coop case anchor (~20 EUP per supermarket per day, see
docs/research/second-case-retail.md); chain DC locations are town-level approximations.
The question this case answers is the city end: which CST hub should goods arrive at, and how
cheaply can each chain's stores be reached from there.
"""
from __future__ import annotations

import json
from pathlib import Path

from cst import cases

ZURICH = Path(__file__).resolve().parent.parent / "web" / "data" / "geo" / "zurich.json"
CASE_ID = "retail_zurich"

# chain key, label, matching brands, EUP per store per day (assumption), DC (approx.), service min
CHAINS = [
    ("COOP", "Coop supermarkets", {"Coop", "Coop City"}, 16, ("Coop DC Schafisheim (AG)", 47.375, 8.138), 20),
    ("MIG", "Migros supermarkets", {"Migros", "Outlet Migros"}, 16, ("Migros Verteilbetrieb Neuendorf (SO)", 47.302, 7.799), 20),
    ("MIGP", "Migros partner shops (VOI)", {"VOI Migros Partner", "VOI"}, 4, ("Migros Verteilbetrieb Neuendorf (SO)", 47.302, 7.799), 10),
    ("DEN", "Denner discount", {"Denner"}, 6, ("Denner DC Mägenwil (AG)", 47.411, 8.231), 12),
    ("ALDI", "ALDI SUISSE", {"ALDI", "Aldi"}, 14, ("ALDI SUISSE DC Embrach (ZH)", 47.506, 8.594), 18),
    ("LIDL", "Lidl Schweiz", {"Lidl"}, 14, ("Lidl DC Perlen (LU)", 47.109, 8.354), 18),
    ("IND", "Spar and independent grocers", None, 3, ("Various wholesalers (assumed Härkingen region)", 47.304, 7.822), 10),
]
META = {
    "title": "All Zurich supermarkets by chain: where should goods arrive?",
    "story": "166 real supermarket locations in the City of Zurich (Coop, Migros, Denner, ALDI, Lidl, Spar, independents). "
             "Each chain's daily volume arrives at a CST city hub and is delivered by e-trucks; we compare arrival hubs "
             "(Zentrum Nord/Süd, Oerlikon, Nord, Ost) and a multi-hub plan.",
    "sources": [{"what": "Store locations", "source": "OpenStreetMap via web/data/geo/zurich.json", "url": "https://www.openstreetmap.org/copyright",
                 "licence": "ODbL"},
                {"what": "Volume anchor ~20 EUP/supermarket/day", "source": "docs/research/second-case-retail.md", "url": None, "licence": "-"}],
    "notes": ["EUP per store per day by chain format are assumptions (L).", "DC coordinates are town-level approximations (L).",
              "Single morning wave 05:00–10:00 and service times are assumptions (L)."],
}


cases.GENERATED_META[CASE_ID] = META          # registered at import, so the API lists the title


def chain_of(brand: str | None, name: str | None) -> str:
    b = (brand or "").strip() or (name or "").split(" ")[0]
    for key, _, brands, *_ in CHAINS:
        if brands and b in brands:
            return key
    return "IND"


def case_dict(path: Path = ZURICH) -> dict:
    pois = [p for p in json.loads(path.read_text(encoding="utf-8"))["pois"] if p["kind"] == "supermarket"]
    sites, shippers = [], []
    for key, label, _, eup, (dc_name, lat, lon), service in CHAINS:
        stores = [p for p in pois if chain_of(p.get("brand"), p.get("name")) == key]
        if not stores:
            continue
        site_id = f"dc_{key.lower()}"
        sites.append({"id": site_id, "kind": "distribution_centre", "name": dc_name, "lat": lat, "lon": lon, "confidence": "L"})
        shippers.append({
            "id": key, "label": label, "sector": "retail", "origin_site": site_id, "temp_class": "ambient",
            "windows": [[5.0, 10.0]], "service_min": service, "night_ban": 1, "kg_per_rc": 150, "baseline_vehicle": "truck18_diesel",
            "customers": [{"id": p["id"], "name": p.get("name") or label, "lat": p["lat"], "lon": p["lon"],
                           "district": p.get("district"), "rc_per_drop": 2 * eup} for p in stores],
        })
    return {"meta": META, "sites": sites, "upstream_flows": [], "shippers": shippers}


def build(con, path: Path = ZURICH) -> dict:
    return cases.load_dict(con, CASE_ID, case_dict(path), default_src="zurich.json")
