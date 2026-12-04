"""Team assumptions: everything the data pack does not provide.

Every value here is stored with origin='assumption' (or 'research' once backed by a cited
source) so the UI labels it, and every one has a low/high range so the jury can move it and
the sensitivity analysis can stress-test it. Update values here as research comes in.
"""
from __future__ import annotations

A = "assumption"
R = "research"


def p(key, label, value, unit, category, low=None, high=None, note=None, origin=A, source_ref=None, source_id="team_assumption"):
    return dict(key=key, label=label, label_de=None, value=value, low=low, high=high, unit=unit, category=category,
                origin=origin, source_id=source_id if origin == A else None, source_ref=source_ref, note=note)


PARAMETERS = [
    # ----- demand (case example step 1: bakery chain, 10 shops, ~2 EUP each, before 07:00)
    p("demand.eup_per_day", "Pallets per day into the area", 20, "EUP/day", "demand", 5, 2000,
      "Case example: bakery chain with 10 shops, about 2 pallets each."),
    p("demand.stops_per_day", "Delivery stops per day", 10, "stops/day", "demand", 1, 1000),
    p("demand.kg_per_eup", "Average pallet weight", 250, "kg/EUP", "demand", 100, 600,
      "Bakery goods are light; fruit and vegetables ~400–600 kg."),
    p("demand.deadline_h", "Delivery deadline", 7.0, "h (clock)", "demand", 6.0, 10.0, "Case: before 07:00."),
    p("demand.operating_days_year", "Delivery days per year", 300, "days/year", "demand", 250, 360, "Mon–Sat."),

    # ----- geography
    p("geo.road_distance_km", "Road distance consolidation hub → city area", 60, "km", "geo", 30, 120,
      "Härkingen → Zurich by A1 is roughly 60–65 km; refine with OpenRouteService."),
    p("geo.funicular_distance_km", "Funicular distance consolidation hub → distribution hub", 50, "km", "geo", 20, 80,
      "Starts at the CST reference distance (5_System)."),
    p("geo.service_area_km2", "Delivery area", 8, "km²", "geo", 1, 90, "Roughly Kreis 1 plus parts of Kreis 4/5."),
    p("geo.circuity", "Road circuity factor (road km / straight-line km)", 1.3, "–", "geo", 1.1, 1.6),
    p("geo.bhh_constant", "Tour-length constant κ (Beardwood–Halton–Hammersley)", 0.7124, "–", "geo", 0.57, 0.92),
    p("geo.hub_to_area_km", "Distribution hub → delivery area (stem)", 1.5, "km", "geo", 0.3, 6),

    # ----- road chain
    p("road.speed_linehaul_kmh", "Truck line-haul speed (free flow)", 70, "km/h", "road", 40, 80),
    p("road.congestion_time_factor", "Congestion time factor on the line haul", 1.0, "×", "road", 1.0, 2.5,
      "1.0 at 05:00; morning peak in Zurich is much higher."),
    p("road.linehaul_delay_min", "Construction / incident delay on the line haul", 0, "min", "road", 0, 180,
      "What-if: road works on the A1 section."),
    p("road.price_factor", "Road price factor (tolls, road pricing, fuel taxes)", 1.0, "×", "road", 0.8, 1.6,
      "What-if: +20 % road prices = 1.2. Applies to variable km cost of road vehicles on the line haul."),
    p("road.ready_h", "Earliest truck departure if not banned", 4.0, "h (clock)", "road", 0, 6),
    p("road.apply_congestion_surcharge", "Apply congestion surcharge", 1, "on/off", "road", 0, 1),
    p("road.apply_fuel_surcharge", "Apply fuel surcharge (diesel)", 1, "on/off", "road", 0, 1),
    p("road.apply_window_surcharge", "Apply 'delivery by 08:00' fee per shipment", 0, "on/off", "road", 0, 1,
      "Carrier price for guaranteed early delivery (CHF 80/shipment). Off = own-fleet cost view."),
    p("road.use_ev_practice_consumption", "E-trucks: use practice consumption", 0, "on/off", "road", 0, 1),

    # ----- routing (shared by both chains)
    p("route.speed_city_kmh", "Urban speed (early morning)", 22, "km/h", "route", 10, 35),
    p("route.service_min_per_stop", "Fixed service time per stop", 8, "min", "route", 3, 20),
    p("route.load_min_per_tour", "Loading time per tour at the depot", 10, "min", "route", 3, 30),
    p("route.lastmile_start_h", "Last-mile start at the distribution hub", 4.0, "h (clock)", "lastmile", 2.0, 6.0,
      "Vehicles ≤ 3.5 t are not subject to the night driving ban."),
    p("lastmile.price_factor", "Last-mile price factor", 1.0, "×", "lastmile", 0.8, 1.6),

    # ----- handling and hub
    p("handling.cost_level", "Handling cost level within the data pack range", 0.5, "0 = low … 1 = high", "handling", 0, 1),
    p("handling.cst_container_unload_chf", "Unload CST container (per EUP)", 1.5, "CHF/EUP", "handling", 0, 5,
      "Not in the data pack. Automated goods lift; mostly staff time."),
    p("handling.time_per_step_min", "Handling time per transshipment", 4, "min/EUP", "handling", 1, 10),
    p("funicular.lift_transfer_min", "Goods-lift transfer into the hub", 10, "min", "funicular", 3, 30),
    p("hub.rent_chf_m2_year", "Distribution hub rent", 205, "CHF/(m²·year)", "hub", 70, 260,
      "Default: midpoint of the data pack's city-centre range (150–260)."),
    p("hub.min_area_m2", "Minimum hub area", 300, "m²", "hub", 100, 2000),
    p("hub.m2_per_daily_eup", "Hub area per daily pallet", 2.5, "m²/(EUP/day)", "hub", 1, 6,
      "Staging, sorting, ramps, charging and parking for the last-mile fleet."),

    # ----- main haul (the unknown) and emissions
    p("mainhaul.price_chf_eup", "Assumed main-haul price", 25, "CHF/EUP", "result", 0, 120,
      "Free variable: the model also returns the maximum CST can charge."),
    p("funicular.kwh_per_eup_km", "Funicular energy per pallet-km", 0.02, "kWh/(EUP·km)", "emissions", 0.005, 0.1),
    p("emissions.electricity_kg_kwh", "Electricity emission factor", 0.017, "kg CO₂e/kWh", "emissions", 0.017, 0.13,
      "ewz Zurich supply mix 2022 (data pack); Swiss consumer mix is higher.", origin="research", source_ref="8_Personal_Emissionen!B14"),
]

# Vehicle capacities and e-cargo bike costs are not in the data pack.
VEHICLE_ASSUMPTIONS = {
    #                  capacity_eup  note
    "van35_diesel":   (4, "Box van: ~5–6 floor positions, payload 0.85 t usually binds first."),
    "van35_bev":      (4, "As diesel van."),
    "truck18_diesel": (15, "7.2–7.7 m box body."),
    "truck18_bev":    (15, "As diesel truck."),
    "semi40_diesel":  (33, "13.6 m trailer."),
    "semi40_bev":     (33, "13.6 m trailer."),
    "cargobike_bev":  (1, "Pallet-carrying e-cargo bike (e.g. ONO / Rytle class)."),
}

CARGOBIKE = dict(payload_t=0.25, var_chf_per_km=0.08, fix_chf_per_h=42.0, purchase_chf=15000, lifetime_years=5,
                 km_per_year=8000, hours_per_year=2000)


def apply_vehicle_assumptions(vehicles: list[dict]) -> None:
    for v in vehicles:
        cap, note = VEHICLE_ASSUMPTIONS[v["id"]]
        v["capacity_eup"] = cap
        v["capacity_origin"] = A
        v["note"] = ((v.get("note") or "") + " Capacity: " + note).strip()
        if v["id"] == "cargobike_bev":
            v.update(CARGOBIKE)
            v["total_chf_per_h"] = None
            v["total_chf_per_km"] = None
            v["note"] += " Rates: rider ~CHF 36/h (hub staff rate as proxy) + bike capital and overhead."


# Model choices (categorical) with defaults.
CHOICES = {
    "road_vehicle": {"default": "truck18_diesel", "options": ["van35_diesel", "van35_bev", "truck18_diesel", "truck18_bev", "semi40_diesel", "semi40_bev"]},
    "lastmile_vehicle": {"default": "van35_bev", "options": ["van35_bev", "van35_diesel", "cargobike_bev", "truck18_bev"]},
}

SCENARIOS = [
    dict(id="base", label="Base case", description="Data pack values and team defaults."),
    dict(id="a1_works", label="Road works on the A1", description="Construction on the motorway section: +90 min line-haul delay for trucks."),
    dict(id="road_pricing_20", label="Road prices +20 %", description="Road pricing / tolls raise the variable km cost of road vehicles by 20 %."),
    dict(id="morning_peak", label="Morning peak", description="Line haul in the morning peak: congestion doubles truck travel time."),
    dict(id="bundled_shippers", label="Bakery + produce bundled", description="Case step 2: a fruit and vegetable wholesaler joins; heavier pallets, shared stops."),
]

SCENARIO_MODIFIERS = [
    dict(scenario_id="a1_works", target="parameter", selector="road.linehaul_delay_min", field="value", value=90, note=None),
    dict(scenario_id="road_pricing_20", target="parameter", selector="road.price_factor", field="value", value=1.2, note=None),
    dict(scenario_id="morning_peak", target="parameter", selector="road.congestion_time_factor", field="value", value=2.0, note=None),
    dict(scenario_id="morning_peak", target="parameter", selector="demand.deadline_h", field="value", value=9.0, note=None),
    dict(scenario_id="bundled_shippers", target="parameter", selector="demand.eup_per_day", field="value", value=34, note=None),
    dict(scenario_id="bundled_shippers", target="parameter", selector="demand.stops_per_day", field="value", value=14, note=None),
    dict(scenario_id="bundled_shippers", target="parameter", selector="demand.kg_per_eup", field="value", value=330, note=None),
]
