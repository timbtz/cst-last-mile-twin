"""Constraint registry: every rule and limit the case imposes, with its source and how the model uses it.

`modelled` says how each constraint enters the model:
  'hard'       enforced in the cost model or the routing (a plan that breaks it is infeasible or flagged)
  'parameter'  a slider / parameter the jury can move; the model reacts to it
  'accounting' a counting rule (e.g. every handling step is costed)
  'not_yet'    known and documented, not modelled yet (an open gap, stated openly)
`refs` lists parameter keys (checked by tests against the parameter table) and equation keys.
"""
from __future__ import annotations

Z = "docs/research/zurich-context-and-demand.md"
V = "docs/research/vehicles-and-routing-tools.md"
PH = "docs/research/pharma-vaccine-scenario.md"
HB = "CST case handbook §5"

CATEGORIES = {
    "case": "Case rules (handbook)",
    "time": "Time: bans, access windows, deadlines",
    "vehicle": "Vehicles and loading units",
    "labour": "Labour law and staff",
    "temperature": "Temperature and cold chain",
    "system": "CST system and hubs",
    "traffic": "Traffic",
    "data": "Data use",
}

C = [
    # ---------------------------------------------------------------- case rules (handbook §5)
    dict(id="per_pallet", category="case", title="All values per Euro pallet",
         statement="Every cost and time is expressed per EUP (1,200 × 800 mm).", value="1 EUP", source=HB,
         modelled="accounting", how="All results are CHF/EUP and min/EUP; roll containers count as ½ EUP.", refs=["units.roll_containers_per_eup"]),
    dict(id="system_boundary", category="case", title="System boundary starts at the consolidation hub",
         statement="Road: direct truck from the consolidation hub to the customer. Hub model: consolidation hub → funicular → distribution hub → last mile. Pre-carriage excluded.",
         value="Härkingen → Zurich", source=HB, modelled="hard",
         how="Both chains start at Härkingen with goods ready at the same time (demand.ready_h); loading there is costed for both.",
         refs=["demand.ready_h", "geo.road_distance_km", "geo.funicular_distance_km"]),
    dict(id="distance_reference", category="case", title="Hub-to-city distance: choose and justify (CST reference ≈ 50 km)",
         statement="Teams choose the consolidation-hub-to-city distance; CST uses about 50 km as a reference.",
         value="road 70 km, funicular 62 km", source=f"{HB}; Sachplan SUG corridor; {Z}", modelled="parameter",
         how="Road 70 km (Härkingen → Zurich routing); funicular 62 km measured along the SUG corridor to Zürich Zentrum Nord.",
         refs=["geo.road_distance_km", "geo.funicular_distance_km", "funicular.reference_distance_km"]),
    dict(id="mainhaul_variable", category="case", title="Main haul is a variable",
         statement="There are no CST cost figures for the funicular; show the maximum main-haul cost per pallet that keeps the chain competitive.",
         value="X_max", source=HB, modelled="hard", how="X_max = road cost − chain cost without main haul; the assumed price X is a slider.",
         refs=["mainhaul.price_chf_eup", "mainhaul.max_cost_per_eup"]),
    dict(id="every_handling_counts", category="case", title="Every handling step counts",
         statement="Each handling uses the rate of its handling form; unloading the CST container is its own handling step.",
         value="+2 steps vs the truck", source=HB, modelled="accounting",
         how="Chain = loading at consolidation + CST container unload + cross-dock at the city hub; the truck pays only the loading.",
         refs=["handling.cst_container_unload_chf", "handling.cost_level", "handling.cost_per_step"]),
    dict(id="one_cost_basis", category="case", title="One cost basis throughout",
         statement="Some CST data are costs, others market prices incl. margin; use one basis consistently and say which.",
         value="full cost", source=HB, modelled="accounting",
         how="We use the data pack's full-cost handling ranges (not the Citytrans market prices) and ASTAG full-cost vehicle rates everywhere.",
         refs=["handling.cost_level"]),
    dict(id="data_vs_assumptions", category="case", title="Separate CST data from assumptions",
         statement="Label every assumption with its source or reasoning.", value="origin label", source=HB, modelled="accounting",
         how="Every stored value has origin cst / derived / research / assumption and a cell reference or source.", refs=[]),
    dict(id="sensitivity", category="case", title="Show sensitivity",
         statement="Show how the result changes with key assumptions (e.g. pallets per stop, hourly wage, daily volume).",
         value="tornado + break-even", source=HB, modelled="parameter",
         how="Tornado over every ranged parameter; break-even sweeps of pallets per stop, distance between stops and daily volume.",
         refs=["demand.pallets_per_stop", "labour.wage_index", "demand.eup_per_day"]),

    # ---------------------------------------------------------------- time
    dict(id="night_ban", category="time", title="Night driving ban for vehicles over 3.5 t",
         statement="Goods vehicles over 3.5 t may not drive 22:00–05:00. VRV Art. 91a covers food with a use-by period of at most 30 days that is neither deep-frozen, UHT nor sterilised.",
         value="22:00–05:00", source=f"data pack 1_Strasse!A31; {Z}", modelled="parameter",
         how="Weekday routing restricts heavy vehicles to 05:00–22:00 unless all offered loads qualify under the case assumption.",
         refs=["road.night_ban_applies"]),
    dict(id="sunday_ban", category="time", title="Sunday driving ban for vehicles over 3.5 t",
         statement="Goods vehicles over 3.5 t may not drive on Sundays.", value="Sunday", source="data pack 1_Strasse!A31",
         modelled="not_yet", how="We model a weekday (Mon–Sat delivery days); a Sunday scenario is not built.", refs=["demand.operating_days_year"]),
    dict(id="old_town_access", category="time", title="Old-town pedestrian zones: delivery 05:00–12:00",
         statement="Delivery access only 05:00–12:00 at walking pace, keeping 3 m free; outside that a day permit (CHF 10).",
         value="05:00–12:00", source=Z, modelled="hard",
         how="Morning access floors apply to all stops. Afternoon access and street-specific cycling permissions are not verified.",
         refs=["city.motor_access_h"]),
    dict(id="district_night_bans", category="time", title="District night-driving bans (Kreis 4 until 05:30, inner Kreis 5 until 03:00)",
         statement="Local night-driving bans in residential districts.", value="≤ 05:30", source=Z, modelled="parameter",
         how="Covered by the access-time slider (range up to 05:30).", refs=["city.motor_access_h"]),
    dict(id="langstrasse", category="time", title="Langstrasse section closed 05:30–22:00",
         statement="A 60 m section of Langstrasse is closed to private traffic during the day.", value="05:30–22:00", source=Z,
         modelled="not_yet", how="Not in the straight-line distance matrix; would need the street network.", refs=[]),
    dict(id="quiet_hours", category="time", title="City quiet hours 22:00–07:00",
         statement="Noise rules (in force since 1 Apr 2026) limit noisy activity at night, e.g. unloading.", value="22:00–07:00", source=Z,
         modelled="not_yet", how="Electric vans and cargo bikes are quiet; unloading noise is not modelled.", refs=[]),
    dict(id="delivery_windows", category="time", title="Customer delivery windows",
         statement="Bakery 04:30–06:30, produce 05:30–10:00, pharmacies 06:30–08:00 and 13:00–15:30, supermarkets 05:00–10:00 (case: bakery before 07:00).",
         value="per shipper", source=f"pitch deck; {PH}", modelled="hard",
         how="Time windows per stop in PyVRP; the cost model checks the last delivery against the deadline.",
         refs=["demand.deadline_h"]),

    # ---------------------------------------------------------------- vehicles and loading units
    dict(id="vehicle_capacity", category="vehicle", title="Vehicle floor space and payload",
         statement="Van 3.5 t: 5 EUP, 0.85 t; truck 18 t: 18 EUP, 8 t (e-truck 6.8 t); semi 40 t: 33 EUP, 26 t.",
         value="min(floor, payload)", source=f"data pack 2_Fahrzeugkosten; {V}", modelled="hard",
         how="Capacity = floor positions or payload, whichever binds, in ½-pallet steps; two load dimensions in PyVRP.",
         refs=["demand.kg_per_eup", "vehicle.capacity_eup"]),
    dict(id="cargo_bike_law", category="vehicle", title="Cargo bikes: max 450 kg total, 1.00 m wide",
         statement="Heavy cargo e-bikes: ≤ 450 kg gross, ≤ 1.00 m wide (since 1 Jul 2025); light ones ≤ 250 kg, 25 km/h.",
         value="≈ 165 kg payload", source=f"ASTRA; {V}; {Z}", modelled="hard",
         how="Cargo-bike payload 165 kg: one roll container per trip; pallets heavier than that are infeasible.", refs=["route.speed_bike_kmh"]),
    dict(id="cst_container", category="vehicle", title="One CST container = 1 EUP or 2 roll containers (max 1 t)",
         statement="The funicular carries small containers of one Euro pallet or two roll containers.", value="1 EUP / 2 RC",
         source="data pack 5_System; {Z}".format(Z=Z), modelled="hard", how="Demand in roll containers is converted 2 RC = 1 EUP.",
         refs=["funicular.eup_per_container", "funicular.roll_containers_per_container"]),
    dict(id="loading_time", category="vehicle", title="Loading and unloading time",
         statement="5 minutes per 1,000 kg for loading or unloading (Swiss Post Cargo).", value="5 min/t", source="data pack 4_Umschlag!A29",
         modelled="hard", how="Part of the time per stop; plus a fixed service time per stop.",
         refs=["handling.load_unload_min_per_t", "route.service_min_per_stop"]),
    dict(id="todays_vehicles", category="vehicle", title="Only vehicles available today",
         statement="The concept must work with today's vehicles.", value="e-vans, e-trucks, cargo bikes", source=HB, modelled="hard",
         how="Fleet limited to the data pack's vans/trucks (diesel and electric) and CH-legal cargo bikes.", refs=[]),

    # ---------------------------------------------------------------- labour
    dict(id="driver_shift", category="labour", title="Driver working time",
         statement="Driver working and driving time rules (ARV 1, GAV 42.5 h/week).", value="≤ 9 h per shift", source=f"{HB}; {V}",
         modelled="hard", how="One route = one driver shift of at most 9 h in PyVRP.", refs=[]),
    dict(id="night_work_bonus", category="labour", title="Night work 23:00–06:00: 10 % time bonus",
         statement="Regular night work gives drivers a 10 % time bonus as rest time.", value="+10 %", source="data pack 1_Strasse!A32",
         modelled="hard", how="Costed on hours driven between 23:00 and 06:00 (conservatively on the full hourly rate).", refs=["route.night_bonus_chf"]),
    dict(id="hub_staff_cost", category="labour", title="Hub staff cost",
         statement="Median warehouse wage Zurich CHF 58,300/year + 19 % social contributions over 1,900 paid hours.", value="CHF 36.51/h",
         source="data pack 8_Personal_Emissionen", modelled="parameter",
         how="Wage index scales the staff share of handling and the driver share of vehicle rates.",
         refs=["staff.hub.gross_salary_chf_year", "labour.wage_index", "labour.driver_share_of_fix"]),

    # ---------------------------------------------------------------- temperature
    dict(id="chilled_reefer", category="temperature", title="Chilled goods need a refrigerated vehicle (+20 %)",
         statement="Produce and chilled food at 2–8 °C travel in refrigerated bodies; refrigerated vehicle surcharge +20 % of the vehicle rate.",
         value="+20 %", source="data pack 1_Strasse (Kühlfahrzeug)", modelled="hard",
         how="Chilled stops can only be served by refrigerated e-vans/e-trucks in PyVRP (separate load dimension).", refs=[]),
    dict(id="gdp_vaccines", category="temperature", title="Vaccines: GDP 2–8 °C",
         statement="Vaccines need Good Distribution Practice at 2–8 °C; qualified passive boxes hold 34.5 h.", value="2–8 °C, 34.5 h",
         source=PH, modelled="hard", how="Vaccines ride in passive cold boxes on any vehicle; one CST container per shipper (no co-loading in the tube).", refs=[]),

    # ---------------------------------------------------------------- CST system and hubs
    dict(id="funicular_capacity", category="system", title="Funicular capacity",
         statement="One container every 2 s at 10 m/s: 1,800 containers per hour and direction, up to 60,000 per day in the whole system.",
         value="1,800 /h/dir", source="data pack 5_System", modelled="hard",
         how="Daily demand is checked against what one direction delivers before the last mile starts (warning if exceeded).",
         refs=["funicular.cycle_s", "funicular.containers_per_h_dir", "funicular.containers_per_day_system"]),
    dict(id="funicular_transit", category="system", title="Constant speed, no congestion",
         statement="36 km/h steady; about 1.7 min per km.", value="36 km/h", source="data pack 5_System", modelled="hard",
         how="Transit time = distance / speed + goods-lift transfer.", refs=["funicular.speed_m_s", "funicular.lift_transfer_min"]),
    dict(id="hub_handling_capacity", category="system", title="Hub handling capacity ≈ 1,000 pallets/h",
         statement="CST quotes about 1,000 pallets per hour of handling per hub.", value="1,000 EUP/h", source=Z,
         modelled="not_yet", how="Not binding for our volumes (≤ 2,040 EUP/day); a SimPy hub simulation would check queues.", refs=[]),
    dict(id="hub_sites", category="system", title="Hub sites from the federal sectoral plan",
         statement="City hubs Zürich Zentrum Nord/Süd and Oerlikon (first section), Nord and Ost (open).", value="5 candidates",
         source="Sachplan Verkehr, Teil Unterirdischer Gütertransport (2025)", modelled="hard",
         how="Routing and the hub comparison use these sites; micro-hubs can be added by the user.", refs=[]),
    dict(id="hub_space", category="system", title="Hub space has to be paid",
         statement="Market rents by location (city centre CHF 150–260 per m² and year) or new-build capital cost.", value="CHF 205/m²·a",
         source="data pack 3_Hubflaechen", modelled="parameter", how="Hub area grows with daily pallets (minimum footprint).",
         refs=["hub.rent_chf_m2_year", "hub.min_area_m2", "hub.m2_per_daily_eup"]),
    dict(id="hub_hours", category="system", title="Hub operating hours",
         statement="Opening and transfer times are team assumptions.", value="from 04:00", source="handbook §4 (assumption)", modelled="parameter",
         how="Last mile starts at the later of hub staffing and pallet arrival.", refs=["route.lastmile_start_h"]),

    # ---------------------------------------------------------------- traffic
    dict(id="traffic", category="traffic", title="Zurich traffic by hour of day",
         statement="City speeds: ~34 km/h 04–06, 26 at 06:00, 20 at 07–09, 17 at 17:00 (TomTom 2025).", value="17–34 km/h", source=Z,
         modelled="parameter", how="Urban speed slider; routing and micro-hub what-ifs use the hour profile; congestion factor on the line haul.",
         refs=["route.speed_city_kmh", "road.congestion_time_factor"]),
    dict(id="road_works", category="traffic", title="Road works and closures",
         statement="Construction on the A1 delays trucks; a closed section forces a detour.", value="what-if", source="network model",
         modelled="parameter", how="Line-haul delay slider and network edge modifiers (A1 works, A1 closed).", refs=["road.linehaul_delay_min"]),

    # ---------------------------------------------------------------- data use
    dict(id="data_use", category="data", title="CST data only for the hackathon",
         statement="Use the CST files only for this hack, do not publish them (e.g. public repository) and delete them after the event.",
         value="private", source="handbook §8; data pack 0_README", modelled="accounting",
         how="Data pack and database are gitignored; private repository; the Docker image stays local.", refs=[]),
]

BY_ID = {c["id"]: c for c in C}
assert len(BY_ID) == len(C), "duplicate constraint ids"


# ---------------------------------------------------------------- per-vehicle view

C += [
    dict(id="driving_licence", category="vehicle", title="Driving licence by vehicle",
         statement="Vans up to 3.5 t (e-vans up to 4.25 t) on a category B licence; trucks need C/CE; heavy cargo e-bikes need a plate and category M.",
         value="B / C / CE / M", source=Z, modelled="accounting",
         how="Shown per vehicle; staffing assumes drivers with the right licence (wage in the vehicle rates).", refs=[]),
    dict(id="lsva", category="vehicle", title="Heavy-vehicle fee (LSVA)",
         statement="Diesel trucks over 3.5 t pay the distance-related heavy-vehicle fee (Euro VI 2.39 Rp per tonne-km); e-trucks are exempt until 2030.",
         value="2.39 Rp/tkm diesel", source=Z, modelled="not_yet",
         how="Not added separately: we assume the ASTAG full-cost rates already include it; road pricing is a slider.",
         refs=["road.price_factor"]),
]
BY_ID = {c["id"]: c for c in C}

VEHICLE_RULES = ["capacity", "night_ban", "sunday_ban", "city_access", "licence", "speed", "shift", "chilled",
                 "bike_limits", "lsva", "co2", "rates"]
RULE_LABELS = {
    "capacity": "Pallets per trip (floor / payload)", "night_ban": "Night ban 22–05", "sunday_ban": "Sunday ban",
    "city_access": "City access (old town 05:00, Kreis 4 05:30)", "licence": "Licence", "speed": "City speed",
    "shift": "Driver shift", "chilled": "Chilled goods (2–8 °C)", "bike_limits": "Cargo-bike limits (450 kg, 1.00 m)",
    "lsva": "Heavy-vehicle fee (LSVA)", "co2": "CO₂e per km", "rates": "Cost rates (incl. driver)",
}


def _hhmm(h: float) -> str:
    return f"{int(h):02d}:{int(round(h % 1 * 60)):02d}"


def _cell(status: str, text: str, modelled: str, constraint: str | None = None) -> dict:
    """status: applies | exempt | conditional | n/a ; modelled: hard | parameter | accounting | not_yet."""
    return {"status": status, "text": text, "modelled": modelled, "constraint": constraint}


def vehicle_matrix(I, params: dict | None = None) -> dict:
    """Which constraint applies to which vehicle, with the values the model uses."""
    P = {**I.params, **(params or {})}
    kg = P["demand.kg_per_eup"]
    rows = []
    for vid, v in I.vehicles.items():
        cls, heavy, bev = v["vehicle_class"], bool(v["heavy_vehicle"]), v["powertrain"] == "bev"
        bike = cls == "cargobike"
        cap = min(v["capacity_eup"], (2 * 1000 * v["payload_t"] // kg) / 2)
        cells = {
            "capacity": (_cell("applies", f"{cap:g} EUP at {kg:.0f} kg/EUP (floor {v['capacity_eup']:g}, payload {v['payload_t']:g} t)"
                               + (" — one roll container per trip" if bike else ""), "hard", "vehicle_capacity") if cap >= 0.5 else
                         _cell("applies", f"Cannot carry this load: one roll container weighs {kg / 2:.0f} kg, payload is "
                                          f"{v['payload_t'] * 1000:.0f} kg", "hard", "vehicle_capacity")),
            "night_ban": (_cell("conditional", "Applies; fresh food exempt (VRV 91a g)", "parameter", "night_ban") if heavy
                          else _cell("exempt", "≤ 3.5 t: may drive at night", "hard", "night_ban")),
            "sunday_ban": (_cell("applies", "No Sunday driving", "not_yet", "sunday_ban") if heavy
                           else _cell("exempt", "≤ 3.5 t", "not_yet", "sunday_ban")),
            "city_access": (_cell("conditional", "Push the bike unless signage permits riding", "parameter", "old_town_access") if bike
                            else _cell("applies", f"No delivery before {_hhmm(P['city.motor_access_h'])}", "hard", "old_town_access")),
            "licence": _cell("applies", "none (light) / M + plate (heavy)" if bike else ("B (e-van up to 4.25 t)" if cls == "van35" else
                                                                                       "C" if cls == "truck18" else "CE"),
                             "accounting", "driving_licence"),
            "speed": (_cell("applies", f"{P['route.speed_bike_kmh']:g} km/h, no congestion on cycle lanes", "parameter", "traffic") if bike
                      else _cell("applies", f"{P['route.speed_city_kmh']:g} km/h (17–34 by hour of day)", "parameter", "traffic")),
            "shift": _cell("applies", "Rider shift ≤ 9 h (GAV wage)" if bike else "≤ 9 h per route; +10 % time 23–06", "hard", "driver_shift"),
            "chilled": (_cell("conditional", "Passive insulated box only (not modelled)", "not_yet", "chilled_reefer") if bike
                        else _cell("conditional", "Refrigerated body +20 % rate; required for 2–8 °C produce", "hard", "chilled_reefer")),
            "bike_limits": (_cell("applies", "≤ 450 kg gross, ≤ 1.00 m wide → ~165 kg payload", "hard", "cargo_bike_law") if bike
                            else _cell("n/a", "", "accounting")),
            "lsva": (_cell("applies", "2.39 Rp per tonne-km (assumed in rates)", "not_yet", "lsva") if heavy and not bev else
                     _cell("exempt", "e-truck exempt until 2030" if heavy else "≤ 3.5 t: no LSVA", "not_yet", "lsva")),
            "co2": _cell("applies", f"{(I.emission_factors.get(vid) or 0):.3f} kg/km (life cycle)", "hard", None),
            "rates": _cell("applies", f"CHF {v['var_chf_per_km']:.2f}/km + {v['fix_chf_per_h']:.2f}/h", "hard", None),
        }
        rows.append({"id": vid, "label": v["label"], "class": cls, "powertrain": v["powertrain"], "heavy": heavy,
                     "origin": v["origin"], "cells": cells})
    order = {"cargobike": 0, "van35": 1, "truck18": 2, "semi40": 3}
    rows.sort(key=lambda r: (order.get(r["class"], 9), r["powertrain"] != "bev"))
    return {"rules": [{"id": k, "label": RULE_LABELS[k]} for k in VEHICLE_RULES], "vehicles": rows,
            "kg_per_eup": kg, "note": "Status: applies / exempt / conditional; the badge says whether the model enforces it."}
