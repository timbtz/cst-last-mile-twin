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
    p("demand.pallets_per_stop", "Pallets per stop (drop size)", 2.0, "EUP/stop", "demand", 0.25, 8,
      "Jury knob from the handbook. When set, stops per day = pallets per day ÷ pallets per stop."),
    p("labour.wage_index", "Hourly wage index (drivers and hub staff)", 1.0, "× data pack", "labour", 0.7, 1.5,
      "Scales the driver share of the vehicle hourly rates and the staff share of handling costs."),
    p("labour.driver_share_of_fix", "Driver share of the vehicle hourly rate", 0.6, "share", "labour", 0.4, 0.8,
      "The data pack's fixed rate includes the driver (wage, relief, social, expenses); its share is our assumption."),
    p("demand.kg_per_eup", "Average pallet weight", 250, "kg/EUP", "demand", 150, 750,
      "Bakery ~250 kg (150–350); fruit & vegetables ~550 kg (450–750). CST max 1 t per pallet.", origin=R, source_ref="docs/research/zurich-context-and-demand.md#5"),
    p("demand.deadline_h", "Delivery deadline", 7.0, "h (clock)", "demand", 6.0, 10.0, "Case: before 07:00."),
    p("demand.operating_days_year", "Delivery days per year", 300, "days/year", "demand", 250, 360, "Mon–Sat."),

    # ----- geography
    p("geo.road_distance_km", "Road distance consolidation hub → city area", 70, "km", "geo", 50, 120,
      "Härkingen → Zurich: 66.8–72.8 km (free-flow routing).", origin=R, source_ref="docs/research/zurich-context-and-demand.md#1"),
    p("geo.funicular_distance_km", "Funicular distance Härkingen → Zürich Zentrum Nord", 62, "km", "geo", 40, 80,
      "Measured along the SUG corridor centreline (web/data/geo/switzerland.json); the whole first section incl. "
      "Niederbipp/Neuendorf is ~70–75 km; the data pack's reference is 50 km.", origin=R,
      source_ref="Sachplan Verkehr, Teil Unterirdischer Gütertransport (2025) via switzerland.json"),
    p("geo.service_area_km2", "Delivery area", 7, "km²", "geo", 1, 90,
      "Pilot corridor Kreis 5 → 4 → 1 (densest food-service districts)."),
    p("geo.circuity", "Road circuity factor (road km / straight-line km)", 1.3, "–", "geo", 1.1, 1.6),
    p("geo.bhh_constant", "Tour-length constant κ (Beardwood–Halton–Hammersley)", 0.7124, "–", "geo", 0.57, 0.92),
    p("geo.hub_to_area_km", "Distribution hub → delivery area (stem)", 3, "km", "geo", 0.5, 6,
      "Zentrum-Nord hub (Herdern/Hardturm area): customers 2–6 km away.", origin=R, source_ref="docs/research/zurich-context-and-demand.md#3"),

    # ----- road chain
    p("road.speed_linehaul_kmh", "Truck line-haul speed (free flow)", 78, "km/h", "road", 50, 85,
      "Härkingen → Zurich in 48–56 min at night.", origin=R, source_ref="docs/research/zurich-context-and-demand.md#1"),
    p("road.congestion_time_factor", "Congestion time factor on the line haul", 1.0, "×", "road", 1.0, 2.5,
      "1.0 before 06:00; TomTom Zurich: ×1.3 at 06:00, ×1.7 at 07–09, ×2.0 at 17:00.", origin=R, source_ref="docs/research/zurich-context-and-demand.md#6"),
    p("road.night_ban_applies", "Night driving ban applies to this freight (> 3.5 t, 22:00–05:00)", 0, "on/off", "road", 0, 1,
      "Assume qualifying bread and produce under VRV Art. 91a. Excludes deep-frozen, UHT or sterilised food and requires a use-by period ≤ 30 days. "
      "On for pharma and general cargo.", origin=R, source_ref="docs/research/zurich-context-and-demand.md#2"),
    p("city.motor_access_h", "Earliest delivery by motor vehicles in the area", 5.0, "h (clock)", "road", 3.0, 5.5,
      "Pedestrian-zone motor access is generally 05:00–12:00. Morning routing uses 05:30 for Kreis 4 as a proxy for signed local zones.",
      origin=R, source_ref="docs/research/zurich-context-and-demand.md#2"),
    p("road.linehaul_delay_min", "Construction / incident delay on the line haul", 0, "min", "road", 0, 180,
      "What-if: road works on the A1 section."),
    p("road.price_factor", "Road price factor (tolls, road pricing, fuel taxes)", 1.0, "×", "road", 0.8, 1.6,
      "What-if: +20 % road prices = 1.2. Applies to variable km cost of road vehicles on the line haul."),
    p("demand.ready_h", "Goods ready at the consolidation hub", 2.0, "h (clock)", "demand", 0.0, 4.5,
      "Same for both chains. The truck leaves when goods are ready (or at 05:00 if the night ban applies); "
      "the hub chain must first absorb funicular transit and two handling steps."),
    p("road.apply_congestion_surcharge", "Apply congestion surcharge", 1, "on/off", "road", 0, 1),
    p("road.apply_fuel_surcharge", "Apply fuel surcharge (diesel)", 1, "on/off", "road", 0, 1),
    p("road.apply_window_surcharge", "Apply 'delivery by 08:00' fee per shipment", 0, "on/off", "road", 0, 1,
      "Carrier price for guaranteed early delivery (CHF 80/shipment). Off = own-fleet cost view."),
    p("road.use_ev_practice_consumption", "E-trucks: use practice consumption", 0, "on/off", "road", 0, 1),

    # ----- routing (shared by both chains)
    p("route.speed_city_kmh", "Urban speed, vans and trucks (04:00–07:00)", 30, "km/h", "route", 17, 34,
      "TomTom Zurich 2025: ~34 km/h 04–06, 26 at 06:00, 20 at 07–09, 22 all-day average.", origin=R, source_ref="docs/research/zurich-context-and-demand.md#6"),
    p("route.speed_bike_kmh", "Cargo-bike speed (moving)", 14, "km/h", "route", 10, 18,
      "Brussels / London cargo-bike studies.", origin=R, source_ref="docs/research/vehicles-and-routing-tools.md#2c"),
    p("route.service_min_per_stop", "Fixed service time per stop", 6, "min", "route", 3, 15,
      "Research: 5 min/stop + 2 min/EUP (vans); unloading per kg comes from the data pack's 5 min/1,000 kg.",
      origin=R, source_ref="docs/research/vehicles-and-routing-tools.md#4"),
    p("route.load_min_per_tour", "Loading time per tour at the depot", 10, "min", "route", 3, 30),
    p("route.lastmile_start_h", "Earliest last-mile start (hub staffing)", 4.0, "h (clock)", "lastmile", 2.0, 6.0,
      "Actual start is the later of this and the pallets' arrival at the hub. Vehicles ≤ 3.5 t are not subject to the night ban."),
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

    # ----- Switzerland network what-if (line haul between hubs and cities)
    p("network.road_load_factor", "Truck load factor on the line haul", 0.8, "share", "network", 0.5, 1.0),
    p("network.road_speed_kmh", "Truck speed on motorway edges", 75, "km/h", "network", 55, 85),
    p("network.rail_chf_per_eup_km", "Rail freight cost per pallet-km", 0.10, "CHF/(EUP·km)", "network", 0.05, 0.25,
      "Wagonload / combined transport; no data-pack value. Stress-test this."),
    p("network.rail_speed_kmh", "Rail freight speed incl. shunting and waiting", 40, "km/h", "network", 25, 70),
    p("network.rail_kg_co2e_per_eup_km", "Rail CO₂e per pallet-km", 0.0037, "kg CO₂e/(EUP·km)", "network", 0.002, 0.02,
      "mobitool v3.1 Swiss electric freight train 9.3 g/tkm × ~0.4 t per pallet.", origin=R, source_ref="mobitool v3.1"),
    p("network.transfer_chf_eup", "Mode change at a terminal/hub (one handling step)", 6.7, "CHF/EUP", "network", 4.05, 14.0,
      "Midpoint of the data pack's full handling cost 4.05–9.30; market cross-dock is 14."),
    p("network.value_of_time_chf_eup_h", "Shipper value of time", 2.0, "CHF/(EUP·h)", "network", 0, 15,
      "Generalized cost = CHF + value of time × hours. 0 = pure cost."),

    # ----- network design (which depots, which customers) and digital-twin events
    p("design.microhub_capex_chf", "Micro-hub fit-out (racks, ramps, charging)", 250000, "CHF per site", "design", 50000, 1000000,
      "One-off investment to equip a rented warehouse, logistics site or parking level as a micro-hub."),
    p("design.cst_hub_capex_chf", "Last-mile fit-out inside a CST city hub", 1000000, "CHF per hub", "design", 200000, 5000000,
      "Sorting area, dock equipment and fleet charging for the last-mile operator; the CST hub itself is CST's investment."),
    p("design.price_discount", "Price discount vs today's direct-road cost", 0.10, "share", "design", 0.0, 0.30,
      "Customers pay what their delivery costs today minus this discount (willingness-to-pay anchor)."),
    p("funicular.outage_h", "Funicular outage before the morning wave", 0, "h", "funicular", 0, 6,
      "Digital-twin event: pallets reach the city hub this many hours later."),

    # ----- main haul (the unknown) and emissions
    p("mainhaul.price_chf_eup", "Assumed main-haul price", 25, "CHF/EUP", "result", 0, 120,
      "Free variable: the model also returns the maximum CST can charge."),
    p("funicular.kwh_per_eup_km", "Funicular energy per pallet-km", 0.02, "kWh/(EUP·km)", "emissions", 0.005, 0.1),
    p("emissions.electricity_kg_kwh", "Electricity emission factor", 0.017, "kg CO₂e/kWh", "emissions", 0.017, 0.13,
      "ewz Zurich supply mix 2022 (data pack); Swiss consumer mix is higher.", origin="research", source_ref="8_Personal_Emissionen!B14"),
]

# Vehicle capacities and e-cargo bike costs are not in the data pack.
# Source: docs/research/vehicles-and-routing-tools.md (sections 1-2, "Recommended modelling defaults").
VEHICLE_ASSUMPTIONS = {
    #                  capacity_eup  origin  note
    "van35_diesel":   (5, R, "eSprinter L3 class: 4–5 floor positions (8 with box body); payload 0.85 t usually binds first."),
    "van35_bev":      (5, R, "As diesel van."),
    "truck18_diesel": (18, R, "18 EUP rigid (Gebrüder Weiss, Chalmers)."),
    "truck18_bev":    (18, R, "As diesel truck."),
    "semi40_diesel":  (33, R, "13.6 m trailer, 33 EUP."),
    "semi40_bev":     (33, R, "13.6 m trailer, 33 EUP."),
    "cargobike_bev":  (1, R, "1 EUP footprint or 1 roll container; Swiss law (ASTRA: 450 kg gross, 1.00 m wide) leaves ~150–180 kg payload."),
}

CARGOBIKE = dict(payload_t=0.165, var_chf_per_km=0.12, fix_chf_per_h=37.5, purchase_chf=15000, lifetime_years=5,
                 km_per_year=8000, hours_per_year=2000)
CARGOBIKE_NOTE = (" Rates: CHF 35–40/h (rider GAV minimum CHF 22.56–23.90/h gross + leasing + overhead) and CHF 0.10–0.15/km;"
                  " speed ~14 km/h. Research estimate, low–medium confidence.")


def apply_vehicle_assumptions(vehicles: list[dict]) -> None:
    for v in vehicles:
        cap, origin, note = VEHICLE_ASSUMPTIONS[v["id"]]
        v["capacity_eup"] = cap
        v["capacity_origin"] = origin
        v["note"] = ((v.get("note") or "") + " Capacity: " + note).strip()
        if v["id"] == "cargobike_bev":
            v.update(CARGOBIKE)
            v["origin"] = R
            v["source_id"] = None
            v["source_ref"] = "docs/research/vehicles-and-routing-tools.md#2c"
            v["total_chf_per_h"] = None
            v["total_chf_per_km"] = None
            v["note"] += CARGOBIKE_NOTE


# Model choices (categorical) with defaults.
CHOICES = {
    "road_vehicle": {"default": "truck18_diesel", "options": ["van35_diesel", "van35_bev", "truck18_diesel", "truck18_bev", "semi40_diesel", "semi40_bev"]},
    "lastmile_vehicle": {"default": "van35_bev", "options": ["van35_bev", "van35_diesel", "cargobike_bev", "truck18_bev"]},
}

SCENARIOS = [
    dict(id="base", label="Base case", description="Data pack values and team defaults."),
    dict(id="a1_works", label="Road works on the A1", description="Construction on the motorway section: +90 min line-haul delay for trucks."),
    dict(id="a1_closed", label="A1 closed (Wiggertal–Birrfeld)", description="Network what-if: one A1 section is closed; trucks detour via Lucerne, rail and CST keep running."),
    dict(id="road_pricing_20", label="Road prices +20 %", description="Road pricing / tolls raise the variable km cost of road vehicles by 20 %."),
    dict(id="morning_peak", label="Morning peak", description="Delivery by 09:00 in the morning peak: line haul ×1.7, city 20 km/h (TomTom Zurich 2025)."),
    dict(id="night_ban", label="Non-food freight (night ban)", description="Goods not exempt from the 22:00–05:00 ban for vehicles > 3.5 t (e.g. pharma): trucks leave at 05:00."),
    dict(id="demand_peak", label="Demand peak +50 %", description="Digital-twin event: 50 % more pallets and stops on the same day (e.g. before holidays)."),
    dict(id="funicular_outage", label="Funicular outage (3 h)", description="Digital-twin event: the funicular stops for 3 hours overnight; pallets reach the city hub late."),
    dict(id="bundled_shippers", label="Bakery + produce bundled", description="Case step 2: a fruit and vegetable wholesaler joins; heavier pallets, shared stops."),
]

SCENARIO_MODIFIERS = [
    dict(scenario_id="a1_works", target="parameter", selector="road.linehaul_delay_min", field="value", value=90, note=None),
    dict(scenario_id="a1_works", target="edge", selector="corridor:hub_haerkingen|zurich|A1", field="time_add_min", value=90,
         note="Network view: the 90 min are spread over the A1 sections between Härkingen and Zurich."),
    dict(scenario_id="a1_closed", target="edge", selector="between:jct_wiggertal|jct_birrfeld", field="closed", value=1,
         note="Network view only: the A1 section Wiggertal–Birrfeld is closed; trucks detour via A2/Lucerne/A4."),
    dict(scenario_id="road_pricing_20", target="parameter", selector="road.price_factor", field="value", value=1.2, note=None),
    dict(scenario_id="morning_peak", target="parameter", selector="road.congestion_time_factor", field="value", value=1.7, note=None),
    dict(scenario_id="morning_peak", target="parameter", selector="route.speed_city_kmh", field="value", value=20, note=None),
    dict(scenario_id="morning_peak", target="parameter", selector="demand.deadline_h", field="value", value=9.0, note=None),
    dict(scenario_id="bundled_shippers", target="parameter", selector="demand.eup_per_day", field="value", value=34, note=None),
    dict(scenario_id="bundled_shippers", target="parameter", selector="demand.stops_per_day", field="value", value=14, note=None),
    dict(scenario_id="bundled_shippers", target="parameter", selector="demand.kg_per_eup", field="value", value=374, note="20 EUP bakery @250 kg + 14 EUP produce @550 kg"),
    dict(scenario_id="night_ban", target="parameter", selector="road.night_ban_applies", field="value", value=1, note="Non-food freight (e.g. pharma)"),
    dict(scenario_id="demand_peak", target="parameter", selector="demand.eup_per_day", field="value", value=30, note="+50 % of the base 20"),
    dict(scenario_id="demand_peak", target="parameter", selector="demand.stops_per_day", field="value", value=15, note="+50 % of the base 10"),
    dict(scenario_id="funicular_outage", target="parameter", selector="funicular.outage_h", field="value", value=3, note=None),
]


# Shippers of the big Zurich scenario (docs/research/pharma-vaccine-scenario.md §8.2).
# Volumes in roll containers (RC); 1 EUP = 2 RC. Customers are real OSM locations; volumes are assumptions.
SHIPPERS = [
    dict(id="P1", label="Pharma wholesaler → pharmacies", sector="pharma", origin_name="Galexis/Avosano DCs Niederbipp",
         origin_lat=47.27886, origin_lon=7.70099, temp_class="ambient_15_25", customers="pharmacy", n_customers=104,
         rc_per_drop=0.125, drops_per_day=2, windows=[(6.5, 8.0), (13.0, 15.5)], service_min=5, night_ban=1,
         kg_per_rc=90, cold_share=0.08, source_ref="docs/research/pharma-vaccine-scenario.md#8.2"),
    dict(id="V1", label="Vaccine surge (2–8 °C) → pharmacies", sector="pharma", origin_name="Alloga Burgdorf",
         origin_lat=47.06456, origin_lon=7.60120, temp_class="cold_chain_2_8", customers="pharmacy", n_customers=104,
         rc_per_drop=0.015, drops_per_day=1, windows=[(6.5, 10.0)], service_min=3, night_ban=1, kg_per_rc=60, cold_share=1.0,
         source_ref="docs/research/pharma-vaccine-scenario.md#8.2", note="Weeks 40–48 ≈ 1.5 RC/day for the city; off-season ≈ 0.2 RC/day."),
    dict(id="B1", label="Bakery chain → branches + B2B", sector="bakery", origin_name="Central bakery (Mittelland)",
         origin_lat=None, origin_lon=None, temp_class="ambient", customers="bakery+cafe", n_customers=100,
         rc_per_drop=0.78, drops_per_day=1, windows=[(4.5, 6.5)], service_min=10, night_ban=0, kg_per_rc=125, cold_share=0.15,
         source_ref="docs/research/pharma-vaccine-scenario.md#8.2", note="40 branches × 1.5 RC + 60 B2B × 0.3 RC = 78 RC/day."),
    dict(id="F1", label="Fruit & vegetable wholesaler → restaurants", sector="produce", origin_name="F&V wholesaler (Härkingen)",
         origin_lat=None, origin_lon=None, temp_class="chilled_2_8", customers="restaurant+cafe", n_customers=300,
         rc_per_drop=0.4, drops_per_day=1, windows=[(5.5, 10.0)], service_min=8, night_ban=0, kg_per_rc=275, cold_share=1.0,
         source_ref="docs/research/pharma-vaccine-scenario.md#8.2"),
]


# Zurich urban speed by hour of day, km/h (TomTom Traffic Index 2025, city area, weekdays;
# docs/research/zurich-context-and-demand.md §6). Hours not listed are interpolated from neighbours.
TRAFFIC_KMH = {0: 34, 4: 34, 5: 34, 6: 26, 7: 20, 8: 20, 9: 21, 12: 23, 16: 20, 17: 17, 18: 19, 20: 27, 22: 32, 23: 34}
TRAFFIC_ALLDAY_KMH = 22.0          # the routing base speed for vans/trucks corresponds to the all-day average


def traffic_kmh(hour: float) -> float:
    """City speed at a clock hour: from Open Data Zürich hourly traffic counts (calibrated to TomTom) when available,
    otherwise the TomTom profile."""
    from cst import opendata
    measured = opendata.hourly_kmh()
    if measured:
        h0 = int(hour) % 24
        f = hour - int(hour)
        return measured[h0] + (measured[(h0 + 1) % 24] - measured[h0]) * f
    hs = sorted(TRAFFIC_KMH)
    h = hour % 24
    lo = max(x for x in hs if x <= h)
    hi = min((x for x in hs if x > h), default=24)
    v_hi = TRAFFIC_KMH.get(hi % 24, TRAFFIC_KMH[0])
    return TRAFFIC_KMH[lo] + (v_hi - TRAFFIC_KMH[lo]) * (h - lo) / (hi - lo)


# Carriers (Transporteure) for the last mile: archetypes, not named companies. Fleet sizes and the markup on
# the data-pack full-cost rates (carrier margin) are assumptions; every one is labelled as such in the UI.
CARRIERS = [
    dict(id="bike_courier", label="Cargo-bike courier", kind="cargo bikes", markup=0.15,
         fleet={"cargobike_bev": 30}, note="Local velo-courier type; riders at GAV wages; exempt from motor-vehicle access rules."),
    dict(id="evan_operator", label="E-van city logistics", kind="e-vans (ambient + refrigerated)", markup=0.12,
         fleet={"van35_bev": 40, "van35_bev:reefer": 30}, note="City logistics company with electric vans; refrigerated for chilled goods."),
    dict(id="etruck_operator", label="E-truck city distribution", kind="18 t e-trucks", markup=0.10,
         fleet={"truck18_bev": 30, "truck18_bev:reefer": 15}, note="Store-delivery operator with electric trucks (supermarket drops)."),
    dict(id="classic_carrier", label="Conventional carrier (diesel)", kind="diesel vans + trucks", markup=0.08,
         fleet={"van35_diesel": 30, "truck18_diesel": 30}, note="Today's type of carrier; cheapest rates, highest CO₂e."),
]
