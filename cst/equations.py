"""Equation registry: every relationship the cost model uses, with LaTeX for the UI.

The model (cst/model.py) records a trace entry for each equation key it evaluates; a test
asserts that every registered equation is evaluated and every traced key is registered, so
the documentation shown to the jury can never drift from the code.
"""
from __future__ import annotations

from dataclasses import dataclass, field


@dataclass(frozen=True)
class Equation:
    key: str
    title: str
    latex: str
    description: str
    unit: str
    category: str
    inputs: dict[str, str] = field(default_factory=dict)   # symbol -> parameter/equation key
    source_ref: str | None = None


REGISTRY: list[Equation] = [
    # ---------------------------------------------------------------- data-pack identities
    Equation("staff.hub.cost_chf_h", "Hub staff cost per hour",
             r"c_{staff} = \frac{W_{gross}\,(1 + s_{social})}{H_{paid}}",
             "Gross annual salary plus employer social contributions, spread over paid hours.",
             "CHF/h", "staff",
             {"W_{gross}": "staff.hub.gross_salary_chf_year", "s_{social}": "staff.hub.employer_social_rate",
              "H_{paid}": "staff.hub.paid_hours_year"}, "8_Personal_Emissionen!B9"),
    Equation("funicular.containers_per_h_dir", "Funicular capacity per direction",
             r"K_{h} = \frac{3600}{\tau_{cycle}}", "One container every cycle time.", "containers/h", "funicular",
             {r"\tau_{cycle}": "funicular.cycle_s"}, "5_System!B7"),
    Equation("funicular.speed_kmh", "Funicular speed", r"v_{f} = 3.6\, v_{m/s}", "Unit conversion.", "km/h", "funicular",
             {"v_{m/s}": "funicular.speed_m_s"}, "5_System!B14"),
    Equation("funicular.transit_min", "Main-haul transit time",
             r"t_{f} = \frac{60\, d_{f}}{v_{f}} + t_{lift}",
             "Constant-speed transit (no congestion) plus goods-lift transfer into the distribution hub.",
             "min", "funicular", {"d_f": "geo.funicular_distance_km", "v_f": "funicular.speed_kmh", "t_{lift}": "funicular.lift_transfer_min"}),
    Equation("funicular.eup_per_night", "Funicular pallets in the night window",
             r"Q_{night} = K_{h}\cdot n_{eup/c} \cdot (t_{start} - t_{open})",
             "How many pallets one direction can bring in before the last-mile start.", "EUP", "funicular",
             {"K_h": "funicular.containers_per_h_dir", "n_{eup/c}": "funicular.eup_per_container"}),
    Equation("hub.build.annuity_factor", "Annuity factor",
             r"a = \frac{i}{1 - (1+i)^{-n}}", "Converts an investment into an equal yearly capital cost.", "1/year", "hub",
             {"i": "hub.build.interest_rate", "n": "hub.build.lifetime_years"}, "3_Hubflaechen!B32"),
    Equation("hub.build.capital_cost_m2_year", "New-build capital cost per m²",
             r"c_{cap} = \frac{I}{GF}\cdot a", "Yearly capital cost per m² of gross floor area (excl. land, operation).",
             "CHF/(m²·year)", "hub", {"I": "hub_reference_build.investment_chf", "GF": "hub_reference_build.gross_floor_area_m2", "a": "hub.build.annuity_factor"},
             "3_Hubflaechen!B33"),
    Equation("road.fuel_surcharge", "Diesel fuel surcharge (ASTAG table)",
             r"s_{fuel} = \frac{1}{100}\max\!\left(0, \left\lfloor \frac{p_{diesel}-p_{0}}{\Delta p} + \tfrac12 \right\rfloor\right)",
             "0 % at CHF 1.64/l, +1 % per CHF 0.09/l (bands centred on each step).", "share", "road",
             {"p_{diesel}": "road.diesel_price_chf_l", "p_0": "road.fuel_table_base_chf_l", r"\Delta p": "road.fuel_table_step_chf_l"},
             "1_Strasse!B15"),
    Equation("vehicle.var_rate", "Variable rate incl. energy adjustment",
             r"c_{km}' = \phi_{road}\left(c_{km} - \frac{e_{rates}-e_{real}}{100}\, p_{el}\right)",
             "E-trucks: the data pack rates use conservative consumption; we can swap in practice values. "
             "φ_road is the what-if road price factor (e.g. road pricing, tolls).",
             "CHF/km", "vehicle",
             {"c_km": "vehicle.var_chf_per_km", "e_{rates}": "ev.*.kwh_per_100km_conservative", "e_{real}": "ev.*.kwh_per_100km_practice",
              "p_{el}": "ev.electricity_price_chf_kwh", r"\phi_{road}": "road.price_factor"}, "1_Strasse!A3"),
    Equation("vehicle.capacity_eup", "Effective vehicle capacity",
             r"Q_{veh} = \min\!\left(Q_{floor},\ \tfrac12\left\lfloor\frac{2000\,P}{m_{eup}}\right\rfloor\right)",
             "Floor positions or payload, whichever binds, in half-pallet steps (1 roll container = ½ EUP).", "EUP", "vehicle",
             {"Q_{floor}": "vehicle.capacity_eup", "P": "vehicle.payload_t", "m_{eup}": "demand.kg_per_eup"}),

    # ---------------------------------------------------------------- routing approximation
    Equation("route.stop_time_min", "Time per stop",
             r"\tau = s + u\, \frac{q}{n}\,\frac{m_{eup}}{1000}",
             "Fixed service time plus unloading at the data pack's 5 min per 1,000 kg.", "min", "route",
             {"s": "route.service_min_per_stop", "u": "handling.load_unload_min_per_t", "q": "demand.eup_per_day",
              "n": "demand.stops_per_day", "m_{eup}": "demand.kg_per_eup"}, "4_Umschlag!A29"),
    Equation("route.inter_stop_min", "Travel between stops",
             r"\delta = \frac{60\,\rho\,\kappa\sqrt{A/n}}{v_{city}}",
             "Mean distance between neighbouring stops in a random tour (Beardwood–Halton–Hammersley).",
             "min", "route", {r"\rho": "geo.circuity", r"\kappa": "geo.bhh_constant", "A": "geo.service_area_km2",
                              "n": "demand.stops_per_day", "v_{city}": "route.speed_city_kmh"}),
    Equation("route.stops_per_tour", "Stops per tour",
             r"n_{tour} = \min\!\left(\left\lfloor\frac{Q_{veh}}{q/n}\right\rfloor,\ \left\lfloor\frac{T_{win} - 2 t_{stem}}{\tau+\delta}\right\rfloor\right)",
             "Limited by capacity and by the delivery window (before the deadline, after the night ban).",
             "stops", "route", {"Q_{veh}": "vehicle.capacity_eup", "T_{win}": "route.window_min", "t_{stem}": "route.stem_min"}),
    Equation("route.tours", "Number of tours", r"m = \left\lceil \frac{n}{n_{tour}} \right\rceil", "", "tours", "route",
             {"n": "demand.stops_per_day", "n_{tour}": "route.stops_per_tour"}),
    Equation("route.distance_km", "Route distance (continuous approximation)",
             r"D = 2\,r\,m + \rho\,\kappa\sqrt{n A}",
             "Stem distance to and from the area for each tour plus the local tour (Daganzo).", "km", "route",
             {"r": "route.stem_km", "m": "route.tours", r"\rho": "geo.circuity", r"\kappa": "geo.bhh_constant", "A": "geo.service_area_km2"}),
    Equation("route.duration_h", "Route duration",
             r"T = \frac{2\,m\,t_{stem} + n(\tau + \delta) + m\,t_{load}}{60}", "Driving, stopping and loading time over all tours.", "h", "route",
             {"t_{stem}": "route.stem_min", r"\tau": "route.stop_time_min", r"\delta": "route.inter_stop_min", "t_{load}": "route.load_min_per_tour"}),
    Equation("route.vehicles", "Vehicles needed", r"k = \left\lceil \frac{60\,T}{T_{win}} \right\rceil", "Tours run in parallel when one vehicle cannot do them all in the window.", "vehicles", "route"),
    Equation("route.cost_chf", "Tour cost (data pack formula)",
             r"C = D \cdot c_{km}' + T \cdot c_{h}", "Kosten einer Fahrt = km × variabler Satz + Stunden × fixer Satz.",
             "CHF", "route", {"D": "route.distance_km", "c_{km}'": "vehicle.var_rate", "T": "route.duration_h", "c_h": "vehicle.fix_chf_per_h"},
             "2_Fahrzeugkosten!A2"),
    Equation("route.night_bonus_chf", "Night-work time bonus",
             r"C_{night} = 0.10\cdot c_{h}\cdot k\cdot h_{23\text{–}06}", "Regular night work 23:00–06:00 earns 10 % time bonus (applied to the full hourly rate, conservative).",
             "CHF", "route", {"c_h": "vehicle.fix_chf_per_h"}, "1_Strasse!A32"),
    Equation("route.co2_kg", "Route emissions", r"E = D \cdot e_{veh}", "Life-cycle factor per vehicle-km (mobitool / data pack).", "kg CO₂e", "emissions",
             {"D": "route.distance_km", "e_{veh}": "emission_factor.kg_co2e_per_vkm"}),

    # ---------------------------------------------------------------- road chain
    Equation("road.linehaul_min", "Line-haul time (truck)",
             r"t_{lh} = \frac{60\, d_{road}}{v_{lh}}\,f_{cong} + \Delta t_{works}",
             "Highway time, scaled by congestion; construction delays add directly.", "min", "road",
             {"d_{road}": "geo.road_distance_km", "v_{lh}": "road.speed_linehaul_kmh", "f_{cong}": "road.congestion_time_factor",
              r"\Delta t_{works}": "road.linehaul_delay_min"}),
    Equation("road.window_min", "Truck delivery window",
             r"T_{win} = 60\,(t_{deadline} - t_{depart}) - t_{lh},\quad t_{depart} = \begin{cases}\max(t_{ban,end},\ t_{ready}) & \text{if the night ban applies}\\ t_{ready} & \text{otherwise}\end{cases}",
             "Trucks over 3.5 t may not leave before 05:00 unless the freight is exempt (fresh food, VRV Art. 91a lit. g).", "min", "road",
             {"t_{deadline}": "demand.deadline_h", "t_{ban,end}": "regulation.night_ban_heavy.end"}, "1_Strasse!A31"),
    Equation("road.surcharge_chf", "Road surcharges",
             r"C_{sur} = C\,(s_{cong} + s_{fuel}) + n\, s_{window}",
             "Congestion (% of freight), diesel fuel (% of freight, diesel only), optional time-window fee per shipment.", "CHF", "road",
             {"s_{cong}": "surcharge.congestion", "s_{fuel}": "road.fuel_surcharge", "s_{window}": "surcharge.delivery_by_0800"}, "1_Strasse!A13"),
    Equation("road.cost_per_eup", "Direct truck: cost per pallet",
             r"c_{road} = \frac{C_{tour} + C_{sur} + C_{night}}{q} + c_{h,consol}",
             "The benchmark: everything the direct truck costs per pallet from the consolidation hub to the customer.", "CHF/EUP", "road"),

    # ---------------------------------------------------------------- hub chain
    Equation("handling.cost_per_step", "Handling cost per step",
             r"c_{h} = \sum_{k \in \mathcal{K}} c_k", "Sum of the data pack's full-cost components (low, mid or high); the distribution hub excludes building/rent because we count its space explicitly.",
             "CHF/EUP", "handling", {"c_k": "handling_cost_component.*"}, "4_Umschlag!A5"),
    Equation("hub.area_m2", "Distribution hub area",
             r"A_{hub} = \max(A_{min},\ a_{eup}\, q)", "Space grows with daily throughput, with a minimum footprint.", "m²", "hub",
             {"A_{min}": "hub.min_area_m2", "a_{eup}": "hub.m2_per_daily_eup", "q": "demand.eup_per_day"}),
    Equation("hub.space_cost_per_eup", "Hub space per pallet",
             r"c_{space} = \frac{A_{hub}\, r_{m^2}}{q\, D_{year}}", "Rent (or new-build capital cost) spread over the pallets handled per year.", "CHF/EUP", "hub",
             {"r_{m^2}": "hub.rent_chf_m2_year", "D_{year}": "demand.operating_days_year"}, "3_Hubflaechen!A4"),
    Equation("hub.chain_cost_excl_mainhaul", "Hub chain without main haul",
             r"c_{chain} = c_{h,consol} + c_{unload} + c_{h,dist} + c_{space} + \frac{C_{lm} + C_{night,lm}}{q}",
             "Loading the CST container, unloading it, cross-docking, hub space and the last mile.", "CHF/EUP", "hub"),
    Equation("mainhaul.max_cost_per_eup", "Maximum main-haul price per pallet",
             r"X_{max} = c_{road} - c_{chain}",
             "The case question: the most the freight funicular may cost per pallet so the whole chain still beats the direct truck.",
             "CHF/EUP", "result"),
    Equation("hub.cost_per_eup", "Hub chain: cost per pallet", r"c_{hub} = c_{chain} + X", "With an assumed main-haul price X.", "CHF/EUP", "result",
             {"X": "mainhaul.price_chf_eup"}),

    # ---------------------------------------------------------------- time + emissions
    Equation("time.road_transit_min", "Truck transit time per pallet",
             r"t_{road} = t_{load} + t_{lh} + \tfrac12\,T_{city}", "Loading, line haul, and on average half of the city tour.", "min", "time"),
    Equation("time.hub_transit_min", "Hub chain transit time per pallet",
             r"t_{hub} = t_{load} + t_{f} + t_{unload} + t_{xdock} + \tfrac12\,T_{tour,lm}", "Excludes planned overnight dwell at the hub.", "min", "time"),
    Equation("time.road_last_delivery_h", "Truck: last delivery", r"t_{last} = t_{depart} + \frac{t_{lh} + T_{tour}}{60}", "", "h", "time"),
    Equation("time.hub_last_delivery_h", "Hub chain: last delivery",
             r"t_{last} = t_{lm,start} + \frac{T_{tour,lm}}{60},\quad t_{lm,start} = \max\!\left(t_{staff},\ t_{ready} + \frac{3\,t_{h} + t_f}{60}\right)",
             "The last mile starts when the hub is staffed and the pallets have arrived.", "h", "time"),
    Equation("emissions.road_kg_per_eup", "Truck CO₂e per pallet", r"e_{road} = \frac{D_{road}\, e_{veh}}{q}", "", "kg CO₂e/EUP", "emissions"),
    Equation("emissions.hub_kg_per_eup", "Hub chain CO₂e per pallet",
             r"e_{hub} = d_f\, w_f\, e_{el} + \frac{D_{lm}\, e_{lm}}{q}", "Funicular electricity plus last-mile vehicle.", "kg CO₂e/EUP", "emissions",
             {"w_f": "funicular.kwh_per_eup_km", "e_{el}": "emissions.electricity_kg_kwh"}),
]

BY_KEY = {e.key: e for e in REGISTRY}
assert len(BY_KEY) == len(REGISTRY), "duplicate equation keys"
