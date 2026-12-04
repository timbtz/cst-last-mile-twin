"""Load the mobitool v3.1 goods-transport factors (tidy extract) as emission factors."""
from __future__ import annotations

import csv
from pathlib import Path

POWERTRAIN = {
    "Diesel": "diesel", "Battery electric": "bev", "Compressed gas": "cng", "Hybrid diesel": "hev_diesel",
    "Plugin Hybrid diesel": "phev_diesel", "Fuel cell electric": "fcev",
}


def _vehicle_class(vehicle: str, size: str) -> str:
    if size == "Cargo bike":
        return "cargobike"
    if vehicle == "Fleet average truck":
        return "fleet_" + size.replace("fleet average", "").replace(",", "").strip().replace(" ", "_").replace(".", "") or "fleet_all"
    prefix = "semi" if vehicle == "Articulated truck" else ("van" if size == "3.5t" else "truck")
    return prefix + size.replace("t", "").replace(".", "")


def emission_factors(path: Path) -> list[dict]:
    out = []
    with open(path, encoding="utf-8", newline="") as fh:
        for i, r in enumerate(csv.DictReader(fh), start=2):
            vclass = _vehicle_class(r["vehicle"], r["size_or_description"])
            pt = POWERTRAIN.get(r["powertrain"], r["powertrain"].lower().replace(" ", "_"))
            dist = r["distance_class"]
            dist_key = {"<150 km": "lt150", "150-400 km": "150to400", ">400 km": "gt400"}.get(dist, "na")
            out.append(dict(
                id=f"mobitool_{dist_key}_{vclass}_{pt}", label=f"{r['vehicle']} {r['size_or_description']}, {r['powertrain']} ({dist})",
                vehicle_class=vclass, powertrain=pt, distance_class=None if dist_key == "na" else dist,
                kg_co2e_per_vkm=float(r["kg_co2e_per_vkm"]),
                g_co2e_per_tkm=float(r["g_co2e_per_unit"]) if r["functional_unit_in_source"] == "tkm" else None,
                kg_co2e_per_kwh=None, default_load_t=float(r["default_load_t"]),
                electricity_kwh_per_100km=float(r["electricity_kwh_per_100km"]) if r["electricity_kwh_per_100km"] else None,
                origin="research", source_id="mobitool_v31", source_ref=f"mobitool_goods_factors_tidy.csv:{i}",
                note=("Per vehicle-km = g/tkm x default load. Electric factors use mobitool's default Swiss consumer mix."
                      if r["functional_unit_in_source"] == "tkm" else "Passenger section (per pkm, 1 rider)."),
            ))
    # some (vehicle class, powertrain, distance) combos repeat in mobitool (fleet averages); keep first
    seen, unique = set(), []
    for row in out:
        if row["id"] not in seen:
            seen.add(row["id"])
            unique.append(row)
    return unique
