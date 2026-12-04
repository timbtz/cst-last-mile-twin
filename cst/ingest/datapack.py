"""Normalize the CST data pack CSVs (one per sheet) into SQLite rows.

Each extractor locates its table by header text, parses numbers, and records the exact
cell reference (e.g. '2_Fahrzeugkosten!H6') so every value in the DB is traceable.
"""
from __future__ import annotations

import re
import sqlite3
from pathlib import Path

from cst.parse import Sheet, num, num_range

SHEETS = {
    "road": "1_Strasse",
    "vehicles": "2_Fahrzeugkosten",
    "hub": "3_Hubflaechen",
    "handling": "4_Umschlag",
    "system": "5_System",
    "staff": "8_Personal_Emissionen",
}

# ---------------------------------------------------------------- vehicles (sheet 2)

VEHICLES = {
    "Lieferwagen 3,5 t, Diesel":     ("van35_diesel",  "Van 3.5 t, diesel",        "van35",  "diesel", 3.5, 0),
    "Lieferwagen 3,5 t, elektrisch": ("van35_bev",     "Van 3.5 t, electric",      "van35",  "bev",    3.5, 0),
    "LKW 18 t, Diesel":              ("truck18_diesel", "Truck 18 t, diesel",      "truck18", "diesel", 18, 1),
    "LKW 18 t, elektrisch":          ("truck18_bev",   "Truck 18 t, electric",     "truck18", "bev",    18, 1),
    "Sattelzug 40 t, Diesel":        ("semi40_diesel", "Semi-trailer 40 t, diesel", "semi40", "diesel", 40, 1),
    "Sattelzug 40 t, elektrisch":    ("semi40_bev",    "Semi-trailer 40 t, electric", "semi40", "bev",  40, 1),
    "E-Cargo-Bike":                  ("cargobike_bev", "E-cargo bike",             "cargobike", "bev", None, 0),
}


def vehicles(sh: Sheet) -> list[dict]:
    header, rows = sh.table("Fahrzeug", min_filled=2)
    out = []
    for r in rows:
        name = r.get(0)
        if name not in VEHICLES:
            continue
        vid, label, vclass, pt, gross, heavy = VEHICLES[name]
        fields = ["payload_t", "purchase_chf", "lifetime_years", "km_per_year", "hours_per_year",
                  "var_chf_per_km", "fix_chf_per_h", "total_chf_per_h", "total_chf_per_km"]
        vals = {f: num(r.get(i + 1)) for i, f in enumerate(fields)}
        missing = vals["var_chf_per_km"] is None
        out.append({
            "id": vid, "label": label, "label_de": name, "vehicle_class": vclass, "powertrain": pt,
            "gross_weight_t": gross, **vals, "capacity_eup": None, "capacity_origin": None,
            "heavy_vehicle": heavy,
            "origin": "assumption" if missing else "cst",
            "source_id": "team_assumption" if missing else "astag_cost_model",
            "source_ref": sh.ref(r.idx, 0),
            "note": "Not in the data pack: costs and capacity are our assumption." if missing else None,
        })
    return out


def tour_example(sh: Sheet) -> dict:
    """The data pack's worked tour example (used as a regression test of our equations)."""
    vals = {}
    for key, prefix in [("vehicle", "Fahrzeug (aus Tabelle oben)"), ("distance_km", "Tourdistanz"),
                        ("duration_h", "Tourdauer"), ("eup", "Gelieferte Paletten"),
                        ("tour_cost_chf", "Tourkosten (CHF)"), ("cost_per_eup_chf", "Kosten pro Palette")]:
        r = sh.find(prefix)
        vals[key] = r.get(1) if key == "vehicle" else num(r.get(1))
    vals["vehicle_id"] = VEHICLES[vals.pop("vehicle")][0]
    return vals


def ev_energy_parameters(sh: Sheet) -> list[dict]:
    """E-truck energy note: conservative vs practice consumption and the electricity price."""
    r = sh.find("Elektro-LKW")
    ref = sh.ref(r.idx, 0)
    base = dict(category="vehicle_energy", origin="cst", source_id="cst_datapack", source_ref=ref)
    return [
        dict(key="ev.truck18.kwh_per_100km_conservative", label="E-truck 18 t consumption in the rates", unit="kWh/100 km", value=150, **base),
        dict(key="ev.truck18.kwh_per_100km_practice", label="E-truck 18 t consumption in practice", unit="kWh/100 km", value=100, low=100, high=150, **base),
        dict(key="ev.semi40.kwh_per_100km_conservative", label="E-semi 40 t consumption in the rates", unit="kWh/100 km", value=250, **base),
        dict(key="ev.semi40.kwh_per_100km_practice", label="E-semi 40 t consumption in practice", unit="kWh/100 km", value=120, low=120, high=250, **base),
        dict(key="ev.electricity_price_chf_kwh", label="Electricity price for e-trucks", unit="CHF/kWh", value=0.50, low=0.20, high=0.80, **base),
    ]

# ---------------------------------------------------------------- surcharges (sheet 1)

SURCHARGES = {
    "Stauzuschlag": ("congestion", "Congestion surcharge"),
    "Treibstoffzuschlag (Diesel, national)": ("fuel_diesel", "Fuel surcharge (diesel, national)"),
    "Avisierung durch Chauffeur": ("notification_driver", "Delivery notice by driver"),
    "Terminvereinbarung durch Kundendienst": ("appointment", "Appointment by customer service"),
    "Slot-Buchung": ("slot_booking", "Slot booking"),
    "Zustellung bis 08.00 Uhr": ("delivery_by_0800", "Delivery by 08:00"),
    "Zustellung bis 10.00 Uhr": ("delivery_by_1000", "Delivery by 10:00"),
    "Zustellung bis 12.00 Uhr": ("delivery_by_1200", "Delivery by 12:00"),
    "Fixtermin ±30 Min.": ("fixed_time_30min", "Fixed time ±30 min"),
    "Zeitfenster 2 Stunden": ("time_window_2h", "2-hour time window"),
    "Stockwerklieferung": ("floor_delivery", "Delivery to floor"),
    "Wartezeit": ("waiting_time", "Waiting time"),
    "Palettentausch": ("pallet_exchange", "Pallet exchange"),
    "Gefahrgut": ("dangerous_goods", "Dangerous goods"),
    "Off-Hours (Nacht, Wochenende)": ("off_hours", "Off-hours (night, weekend)"),
    "Kühlfahrzeug": ("refrigerated", "Refrigerated vehicle"),
}


def _surcharge_kind(unit: str) -> str:
    u = unit.lower()
    if u.startswith("% der fracht"):
        return "pct_freight"
    if u.startswith("% des stundenansatzes"):
        return "pct_hourly_rate"
    if u.startswith("% des fahrzeugtarifs"):
        return "pct_vehicle_rate"
    if "pro auftrag" in u:
        return "chf_per_order"
    if "pro sendung" in u:
        return "chf_per_shipment"
    if "pro stunde" in u:
        return "chf_per_hour"
    if "pro 100 kg" in u:
        return "chf_per_100kg"
    raise ValueError(f"unknown surcharge unit {unit!r}")


def surcharges(sh: Sheet) -> list[dict]:
    header, rows = sh.table("Zuschlag", min_filled=3)
    out = []
    for r in rows:
        name, value, unit, applies, note = (r.get(i) for i in range(5))
        sid, label = SURCHARGES[name]
        kind = _surcharge_kind(unit)
        mn = mx = None
        if m := re.search(r"mind\. CHF (\d+(?:\.\d+)?)", unit):
            mn = float(m.group(1))
        if m := re.search(r"CHF (\d+)\s*[–-]\s*(\d+)", unit):
            mn, mx = float(m.group(1)), float(m.group(2))
        src = ("carrier_congestion_2025" if sid == "congestion" else
               "astag_fuel_2026" if sid == "fuel_diesel" else
               "citytrans_2025" if sid in ("off_hours", "refrigerated") else "swisspost_cargo_2026")
        out.append({
            "id": sid, "label": label, "label_de": name, "value": num(value), "kind": kind,
            "min_chf": mn, "max_chf": mx, "applies_to": applies,
            "diesel_only": 1 if sid == "fuel_diesel" else 0,
            "origin": "cst", "source_id": src, "source_ref": sh.ref(r.idx, 1), "note": note or None,
        })
    return out


def fuel_parameters(sh: Sheet) -> list[dict]:
    r = sh.find("Treibstoffzuschlag")
    ref = sh.ref(r.idx, 4)
    base = dict(category="road", origin="cst", source_id="astag_fuel_2026", source_ref=ref)
    return [
        dict(key="road.diesel_price_chf_l", label="Diesel price (October 2026 mean)", unit="CHF/l", value=2.40, low=1.64, high=3.20, **base),
        dict(key="road.fuel_table_base_chf_l", label="ASTAG fuel table: 0 % at", unit="CHF/l", value=1.64, **base),
        dict(key="road.fuel_table_step_chf_l", label="ASTAG fuel table: +1 % per", unit="CHF/l", value=0.09, **base),
    ]


def regulations(sh: Sheet) -> list[dict]:
    r = sh.find("Regeln: Nachtfahrverbot")
    ref = sh.ref(r.idx, 0)
    base = dict(origin="cst", source_id="cst_datapack", source_ref=ref)
    return [
        dict(id="night_ban_heavy", label="Night driving ban for goods vehicles > 3.5 t", applies_to="heavy_vehicle",
             start_time="22:00", end_time="05:00", days="daily", effect="ban", value=None, note=None, **base),
        dict(id="sunday_ban_heavy", label="Sunday driving ban for goods vehicles > 3.5 t", applies_to="heavy_vehicle",
             start_time="00:00", end_time="24:00", days="sunday", effect="ban", value=None, note=None, **base),
        dict(id="night_work_time_bonus", label="Regular night work: 10 % time bonus as rest time for drivers",
             applies_to="driver", start_time="23:00", end_time="06:00", days="daily", effect="time_surcharge",
             value=0.10, note=None, **base),
    ]

# ---------------------------------------------------------------- hub space (sheet 3)

RENTS = {
    "Peripherie": ("periphery", "Periphery"),
    "Stadtrand / Agglomeration": ("suburban", "City edge / agglomeration"),
    "Innenstadt": ("city_centre", "City centre"),
    "Kühlfläche (jede Lage)": ("cold_storage", "Cold storage (any location)"),
}


def hub_rents(sh: Sheet) -> list[dict]:
    header, rows = sh.table("Lage", min_filled=2)
    out = []
    for r in rows:
        cls, label = RENTS[r.get(0)]
        out.append(dict(location_class=cls, label=label, label_de=r.get(0), low_chf_m2_year=num(r.get(1)),
                        high_chf_m2_year=num(r.get(2)), basis=r.get(3), origin="cst", source_id="jll_2026",
                        source_ref=sh.ref(r.idx, 1)))
    return out


def hub_reference_builds(sh: Sheet) -> tuple[list[dict], list[dict]]:
    get = lambda prefix: sh.find(prefix)
    inv, gf = get("Investition total"), get("Geschossfläche")
    comp, comp_area = get("davon Komplementärnutzung"), get("Komplementärnutzung, Nutzfläche")
    builds = []
    for col, hub in [(1, "land"), (2, "city")]:
        builds.append(dict(hub=hub, investment_chf=num(inv.get(col)), gross_floor_area_m2=num(gf.get(col)),
                           complementary_invest_chf=num(comp.get(col)), complementary_area_m2=num(comp_area.get(col)),
                           origin="cst", source_id="cst_hub_estimates", source_ref=sh.ref(inv.idx, col)))
    life, rate = get("Nutzungsdauer (Annahme)"), get("Zinssatz (Annahme)")
    params = [
        dict(key="hub.build.lifetime_years", label="New-build hub lifetime", unit="years", value=num(life.get(1)),
             low=25, high=60, category="hub", origin="cst", source_id="cst_hub_estimates", source_ref=sh.ref(life.idx, 1),
             note="Marked as assumption by CST."),
        dict(key="hub.build.interest_rate", label="Interest rate for hub investment", unit="1/year", value=num(rate.get(1)),
             low=0.02, high=0.07, category="hub", origin="cst", source_id="cst_hub_estimates", source_ref=sh.ref(rate.idx, 1),
             note="Marked as assumption by CST."),
    ]
    return builds, params

# ---------------------------------------------------------------- handling (sheet 4)

COMPONENTS = {
    "Personal (direkt)": ("staff_direct", "Staff (direct)", 0),
    "Fördermittel": ("equipment", "Handling equipment", 0),
    "Energie": ("energy", "Energy", 0),
    "Verbrauchsmaterial": ("consumables", "Consumables", 0),
    "Gebäude / Miete": ("building_rent", "Building / rent", 1),
    "IT-Systeme": ("it_systems", "IT systems", 0),
    "Administration": ("administration", "Administration", 0),
    "Sicherheit / Versicherung": ("security_insurance", "Security / insurance", 0),
    "Störungsreserve": ("disruption_reserve", "Disruption reserve", 0),
}

RATES = {
    "Palette ein- oder auslagern (eine Bewegung)": ("pallet_move", "Store or retrieve pallet (one move)"),
    "Cross-Dock Palette (unverändert)": ("cross_dock", "Cross-dock pallet (unchanged)"),
    "Wareneingang": ("goods_in", "Goods receipt"),
    "Kommissionierung": ("picking", "Picking"),
    "Entladen des CST-Behälters (1 EUP oder 2 Rollcontainer)": ("cst_container_unload", "Unload CST container (1 EUP or 2 roll containers)"),
    "Gekühlter Umschlag": ("chilled_handling", "Chilled handling"),
}


def handling_components(sh: Sheet) -> list[dict]:
    header, rows = sh.table("Kostenart", min_filled=3, stop_prefixes=("Summe",))
    out = []
    for r in rows:
        cid, label, is_b = COMPONENTS[r.get(0)]
        out.append(dict(id=cid, label=label, label_de=r.get(0), low_chf_eup=num(r.get(1)), high_chf_eup=num(r.get(2)),
                        cost_group={"direkt": "direct", "indirekt": "indirect"}[r.get(3)], is_building=is_b, origin="cst", source_id="handling_ranges",
                        source_ref=sh.ref(r.idx, 1)))
    return out


def handling_totals(sh: Sheet) -> dict:
    """Sums as printed in the sheet; used only to cross-check our own summation."""
    out = {}
    for key, prefix in [("direct", "Summe direkte Kosten"), ("indirect", "Summe indirekte Kosten"),
                        ("full", "Vollkosten"), ("full_excl_building", "Vollkosten exkl. Gebäude / Miete")]:
        r = sh.find(prefix, exact=True)
        out[key] = (num(r.get(1)), num(r.get(2)))
    return out


def handling_rates(sh: Sheet) -> list[dict]:
    header, rows = sh.table("Umschlagsform", min_filled=3, stop_prefixes=("Zeitreferenz",))
    out = []
    for r in rows:
        rid, label = RATES[r.get(0)]
        cost, unit, time_txt, src = r.get(1), r.get(2), r.get(3), r.get(4)
        extra = None
        if "+" in cost:
            first, extra_txt = (x.strip() for x in cost.split("+"))
            lo = hi = num(first)
            extra = num(extra_txt)
        else:
            lo, hi = num_range(cost)
        basis = "missing" if lo is None else ("derived" if rid == "cross_dock" else "market_price_incl_margin")
        out.append(dict(
            id=rid, label=label, label_de=r.get(0), chf_low=lo, chf_high=hi, chf_extra_item=extra, unit=unit,
            time_min=num(time_txt), basis=basis,
            origin="assumption" if lo is None else ("derived" if rid == "cross_dock" else "cst"),
            source_id="team_assumption" if lo is None else ("citytrans_2025" if rid in ("pallet_move", "cross_dock") else "fulfillment_oberbipp"),
            source_ref=sh.ref(r.idx, 1), note=src or None))
    return out


def handling_time_parameters(sh: Sheet) -> list[dict]:
    r = sh.find("Zeitreferenz")
    return [dict(key="handling.load_unload_min_per_t", label="Loading or unloading time", unit="min per 1,000 kg",
                 value=5, low=3, high=10, category="handling", origin="cst", source_id="swisspost_cargo_2026",
                 source_ref=sh.ref(r.idx, 0))]

# ---------------------------------------------------------------- funicular system (sheet 5)

SYSTEM = {
    ("Beladung pro Behälter", "EUP"): ("funicular.eup_per_container", "Load per container", "cst"),
    ("Takt", "Sekunden"): ("funicular.cycle_s", "Cycle time between containers", "cst"),
    ("Förderkapazität pro Richtung", "Behälter"): ("funicular.containers_per_h_dir", "Conveying capacity per direction", "cst"),
    ("Gesamtkapazität System", "Behälter"): ("funicular.containers_per_day_system", "Total system capacity", "cst"),
    ("Rollcontainer pro Behälter", "Rollcontainer"): ("funicular.roll_containers_per_container", "Roll containers per container (alternative to 1 EUP)", "cst"),
    ("Paletten pro Stunde und Richtung", "EUP"): ("funicular.eup_per_h_dir", "Pallets per hour and direction", "derived"),
    ("Paletten pro Tag, gesamtes System", "EUP"): ("funicular.eup_per_day_system", "Pallets per day, whole system", "derived"),
    ("Umrechnung EUP ↔ Rollcontainer", "Rollcontainer"): ("units.roll_containers_per_eup", "Roll containers per EUP", "cst"),
    ("Fördergeschwindigkeit", "m pro"): ("funicular.speed_m_s", "Conveying speed", "cst"),
    ("Fördergeschwindigkeit", "km pro"): ("funicular.speed_kmh", "Conveying speed", "derived"),
    ("Transitzeit pro km", "Minuten"): ("funicular.transit_min_per_km", "Transit time per km", "derived"),
    ("Referenzdistanz Konsolidierungshub – Stadt", "km"): ("funicular.reference_distance_km", "Reference distance consolidation hub – city", "cst"),
}

UNITS = {
    "funicular.eup_per_container": "EUP/container", "funicular.cycle_s": "s",
    "funicular.containers_per_h_dir": "containers/h", "funicular.containers_per_day_system": "containers/day",
    "funicular.roll_containers_per_container": "roll containers/container", "funicular.eup_per_h_dir": "EUP/h",
    "funicular.eup_per_day_system": "EUP/day", "units.roll_containers_per_eup": "roll containers/EUP",
    "funicular.speed_m_s": "m/s", "funicular.speed_kmh": "km/h", "funicular.transit_min_per_km": "min/km",
    "funicular.reference_distance_km": "km",
}


def system_parameters(sh: Sheet) -> list[dict]:
    header, rows = sh.table("Parameter", min_filled=3)
    out = []
    for r in rows:
        key = None
        for (name, unit_prefix), spec in SYSTEM.items():
            if r.get(0) == name and r.get(2).startswith(unit_prefix):
                key, label, origin = spec
        if key is None:
            raise KeyError(f"unmapped system row {r.cells}")
        extra = {}
        if key == "funicular.reference_distance_km":
            extra = dict(low=20, high=80, note="CST reference; choose and justify your own distance.")
        out.append(dict(key=key, label=label, label_de=r.get(0), value=num(r.get(1)), unit=UNITS[key],
                        category="funicular", origin=origin,
                        source_id="cst_system" if origin == "cst" else None,
                        source_ref=sh.ref(r.idx, 1), **extra))
    return out

# ---------------------------------------------------------------- staff + emissions (sheet 8)

STAFF = {
    "Bruttojahreslohn": ("staff.hub.gross_salary_chf_year", "Gross annual salary, warehouse worker (ZH median)", "CHF/year", "cst", "lohncheck_2026", 50000, 70000),
    "Arbeitgeberbeiträge": ("staff.hub.employer_social_rate", "Employer social security contributions", "share of gross", "cst", "astag_cost_model", 0.15, 0.25),
    "Bezahlte Arbeitsstunden": ("staff.hub.paid_hours_year", "Paid working hours per year", "h/year", "cst", "cst_datapack", 1700, 2100),
    "Personalkosten pro Stunde": ("staff.hub.cost_chf_h", "Staff cost per hour (formula)", "CHF/h", "derived", None, None, None),
    "Referenz: Marktpreis": ("staff.hub.market_rate_chf_h", "Market price warehouse staff (incl. margin)", "CHF/h", "cst", "citytrans_2025", None, None),
}

EMISSIONS = {
    "Lieferwagen < 3,5 t, Benzin/Diesel": ("dp_van35_diesel", "Van < 3.5 t, petrol/diesel", "van35", "diesel", "mobitool_v30"),
    "LKW 3,5–7,5 t, Diesel": ("dp_truck75_diesel", "Truck 3.5–7.5 t, diesel", "truck75", "diesel", "mobitool_v30"),
    "Strom, Liefermix Stadt Zürich (ewz), 2022": ("dp_electricity_ewz", "Electricity, Zurich supply mix (ewz), 2022", None, None, "ewz_2022"),
}


def staff_parameters(sh: Sheet) -> list[dict]:
    header, rows = sh.table("Position", min_filled=3)
    out = []
    for r in rows:
        for prefix, (key, label, unit, origin, src, lo, hi) in STAFF.items():
            if r.get(0).startswith(prefix):
                out.append(dict(key=key, label=label, label_de=r.get(0), value=num(r.get(1)), low=lo, high=hi, unit=unit,
                                category="staff", origin=origin, source_id=src, source_ref=sh.ref(r.idx, 1)))
    return out


def emission_factors(sh: Sheet) -> list[dict]:
    header, rows = sh.table("Fahrzeug / Energie", min_filled=3)
    out = []
    for r in rows:
        eid, label, vclass, pt, src = EMISSIONS[r.get(0)]
        v = num(r.get(1))
        per_kwh = "kWh" in r.get(2)
        out.append(dict(id=eid, label=label, vehicle_class=vclass, powertrain=pt, distance_class=None,
                        kg_co2e_per_vkm=None if per_kwh else v, g_co2e_per_tkm=None,
                        kg_co2e_per_kwh=v if per_kwh else None, default_load_t=None, electricity_kwh_per_100km=None,
                        origin="cst", source_id=src, source_ref=sh.ref(r.idx, 1), note=None))
    return out


def load_sheets(raw_dir: Path) -> dict[str, Sheet]:
    return {k: Sheet(raw_dir / f"{name}.csv", name) for k, name in SHEETS.items()}
