"""Live cost model: direct truck vs CST hub chain, per Euro pallet.

Pure functions over a flat input dict. `evaluate()` returns results, a cost breakdown, a time
and emission comparison, feasibility flags and a trace of every equation evaluated (keys from
cst/equations.py), so the UI can show each formula with the live numbers.
"""
from __future__ import annotations

import math
import sqlite3
from dataclasses import dataclass, field
from typing import Any

from cst import assumptions
from cst.equations import BY_KEY

# ------------------------------------------------------------------ inputs


@dataclass
class Inputs:
    params: dict[str, float]
    vehicles: dict[str, dict]
    surcharges: dict[str, float]
    handling_components: list[dict]
    emission_factors: dict[str, float]          # vehicle id -> kg CO2e per vehicle-km
    ban_end_h: float
    meta: dict[str, dict] = field(default_factory=dict)   # param key -> label/unit/origin/range
    builds: dict[str, dict] = field(default_factory=dict)  # 'land' | 'city' reference new-build hubs


def _h(hhmm: str) -> float:
    h, m = hhmm.split(":")
    return int(h) + int(m) / 60


def load_inputs(con: sqlite3.Connection) -> Inputs:
    con.row_factory = sqlite3.Row
    params, meta = {}, {}
    for r in con.execute("SELECT * FROM parameter"):
        params[r["key"]] = r["value"]
        meta[r["key"]] = {k: r[k] for k in ("label", "unit", "category", "origin", "low", "high", "source_ref", "note")}
    vehicles = {r["id"]: dict(r) for r in con.execute("SELECT * FROM vehicle_type")}
    surcharges = {r["id"]: r["value"] for r in con.execute("SELECT id, value FROM surcharge")}
    comps = [dict(r) for r in con.execute("SELECT * FROM handling_cost_component")]
    ban = con.execute("SELECT end_time FROM regulation WHERE id='night_ban_heavy'").fetchone()["end_time"]

    ef = {}
    dp = {r["id"]: r for r in con.execute("SELECT * FROM emission_factor")}
    for vid, v in vehicles.items():
        if vid == "van35_diesel":
            ef[vid] = dp["dp_van35_diesel"]["kg_co2e_per_vkm"]          # data pack value
            continue
        row = con.execute(
            "SELECT kg_co2e_per_vkm FROM emission_factor WHERE vehicle_class=? AND powertrain=? "
            "AND (distance_class='<150 km' OR distance_class IS NULL) AND source_id='mobitool_v31' ORDER BY distance_class DESC LIMIT 1",
            (v["vehicle_class"], v["powertrain"])).fetchone()
        ef[vid] = row["kg_co2e_per_vkm"] if row else None
    builds = {r["hub"]: dict(r) for r in con.execute("SELECT * FROM hub_reference_build")}
    return Inputs(params, vehicles, surcharges, comps, ef, _h(ban), meta, builds)


def apply_scenario(con: sqlite3.Connection, scenario_id: str | None, params: dict[str, float]) -> dict[str, float]:
    if not scenario_id or scenario_id == "base":
        return params
    out = dict(params)
    for r in con.execute("SELECT * FROM scenario_modifier WHERE scenario_id=?", (scenario_id,)):
        if r["target"] == "parameter":
            if r["field"] == "value":
                out[r["selector"]] = r["value"]
            elif r["field"] == "factor":
                out[r["selector"]] = out[r["selector"]] * r["value"]
    return out

# ------------------------------------------------------------------ trace


class Trace:
    def __init__(self):
        self.entries: list[dict[str, Any]] = []

    def rec(self, key: str, value: float, scope: str | None = None, **values: float) -> float:
        if key not in BY_KEY:
            raise KeyError(f"equation {key!r} is not registered in cst/equations.py")
        self.entries.append({"key": key, "scope": scope, "value": value, "values": values})
        return value

# ------------------------------------------------------------------ building blocks


def handling_per_step(I: Inputs, level: float, include_building: bool, wage_index: float = 1.0) -> float:
    total = 0.0
    for c in I.handling_components:
        if c["is_building"] and not include_building:
            continue
        v = c["low_chf_eup"] + level * (c["high_chf_eup"] - c["low_chf_eup"])
        total += v * (wage_index if c["id"] == "staff_direct" else 1.0)
    return total


def wage_adjusted_fix(P: dict, fix: float) -> float:
    """Fixed hourly rate with the driver share scaled by the wage index (1.0 = data pack)."""
    s = P.get("labour.driver_share_of_fix", 0.6)
    return fix * (1 - s + s * P.get("labour.wage_index", 1.0))


def var_rate(I: Inputs, P: dict, veh: dict, price_factor: float) -> float:
    var = veh["var_chf_per_km"]
    if veh["powertrain"] == "bev" and veh["vehicle_class"] in ("truck18", "semi40") and P["road.use_ev_practice_consumption"]:
        cls = veh["vehicle_class"]
        cons, real = P[f"ev.{cls}.kwh_per_100km_conservative"], P[f"ev.{cls}.kwh_per_100km_practice"]
        var -= (cons - real) / 100 * P["ev.electricity_price_chf_kwh"]
    return var * price_factor


def route(t: Trace, scope: str, I: Inputs, P: dict, veh_id: str, *, q: float, n: float, stem_km: float,
          stem_min: float, start_h: float, price_factor: float, access_h: float | None = None) -> dict:
    """Continuous-approximation multi-tour route from a depot into the service area."""
    veh = I.vehicles[veh_id]
    kg = P["demand.kg_per_eup"]
    # half-pallet granularity: one roll container = 0.5 EUP (a CH-legal cargo bike takes one roll container)
    cap = min(veh["capacity_eup"], math.floor(2 * 1000 * veh["payload_t"] / kg) / 2)
    t.rec("vehicle.capacity_eup", cap, scope, floor=veh["capacity_eup"], payload_t=veh["payload_t"], kg_per_eup=kg)
    cvar = t.rec("vehicle.var_rate", var_rate(I, P, veh, price_factor), scope, base=veh["var_chf_per_km"], price_factor=price_factor)
    cfix = wage_adjusted_fix(P, veh["fix_chf_per_h"])
    warnings = []
    if cap < 0.5:
        warnings.append(f"{veh['label']}: even one roll container ({kg / 2:.0f} kg) exceeds the payload ({veh['payload_t']} t).")
        cap = 0.5  # keep the model computable; flagged infeasible

    drop = q / n
    visits_per_stop = max(1, math.ceil(drop / cap))           # a stop bigger than the vehicle needs several visits
    nv = n * visits_per_stop
    drop_v = q / nv
    rho, kappa, area = P["geo.circuity"], P["geo.bhh_constant"], P["geo.service_area_km2"]
    v_city = P["route.speed_bike_kmh"] if veh["vehicle_class"] == "cargobike" else P["route.speed_city_kmh"]
    tau = t.rec("route.stop_time_min", P["route.service_min_per_stop"] + P["handling.load_unload_min_per_t"] * drop_v * kg / 1000,
                scope, s=P["route.service_min_per_stop"], drop=drop_v)
    delta = t.rec("route.inter_stop_min", 60 * rho * kappa * math.sqrt(area / n) / v_city, scope)
    load = P["route.load_min_per_tour"]
    # local access rules: motor vehicles may not deliver before access_h (pedestrian zones, district night bans).
    # A dispatcher leaves as late as possible so the first drop coincides with access, instead of idling at the gate.
    start_h = max(start_h, (access_h or 0) - (load + stem_min) / 60)
    wait = 0.0
    window = (P["demand.deadline_h"] - start_h) * 60

    by_cap = max(1, math.floor(cap / drop_v + 1e-9))
    by_time = math.floor((window - stem_min - load - wait) / (tau + delta)) if window > stem_min + load + wait else 0
    n_tour = min(by_cap, by_time)
    feasible = n_tour >= 1
    if not feasible:
        warnings.append(f"{scope}: no stop can be reached before the {P['demand.deadline_h']:.2f} h deadline "
                        f"(window {window:.0f} min, stem {stem_min:.0f} min) — deliveries are late.")
        n_tour = by_cap          # cost a capacity-limited tour; it simply arrives late (flagged, not inflated)
    t.rec("route.stops_per_tour", n_tour, scope, by_capacity=by_cap, by_time=by_time, window_min=window, access_wait_min=wait)
    m = t.rec("route.tours", math.ceil(nv / n_tour), scope)
    local_km = rho * kappa * math.sqrt(n * area)
    D = t.rec("route.distance_km", 2 * stem_km * m + local_km, scope, stem_km=stem_km, local_km=local_km)
    T_min = 2 * m * stem_min + nv * (tau + delta) + m * load
    T = t.rec("route.duration_h", T_min / 60, scope, stem_min=stem_min)

    # tours per vehicle inside the window, then vehicles needed
    tour_stops_min = n_tour * (tau + delta)
    first = load + stem_min + wait + tour_stops_min             # until last drop of the first tour
    cycle = load + 2 * stem_min + tour_stops_min                # a full later tour
    tpv = 1 + max(0, math.floor((window - first) / cycle)) if window >= first else 1
    k = t.rec("route.vehicles", math.ceil(m / tpv), scope, tours_per_vehicle=tpv)

    C = t.rec("route.cost_chf", D * cvar + T * cfix, scope, c_km=cvar, c_h=cfix)
    night_h = min(T / k, max(0.0, 6.0 - start_h)) * k if start_h < 6 else 0.0
    C_night = t.rec("route.night_bonus_chf", 0.10 * cfix * night_h, scope, night_hours=night_h)
    ef = I.emission_factors.get(veh_id) or 0.0
    E = t.rec("route.co2_kg", D * ef, scope, ef_kg_vkm=ef)
    last = start_h + (min(tpv, m) - 1) * cycle / 60 + first / 60
    return dict(vehicle=veh_id, capacity_eup=cap, tours=m, vehicles=k, tours_per_vehicle=tpv, stops_per_tour=n_tour,
                distance_km=D, duration_h=T, cost_chf=C, night_chf=C_night, co2_kg=E, feasible=feasible,
                last_delivery_h=last, avg_in_tour_min=load + stem_min + tour_stops_min / 2, c_km=cvar, c_h=cfix,
                start_h=start_h,
                stop_min=tau, inter_stop_min=delta, warnings=warnings)

# ------------------------------------------------------------------ the model


def evaluate(I: Inputs, overrides: dict[str, float] | None = None, choices: dict[str, str] | None = None) -> dict:
    P = dict(I.params)
    P.update(overrides or {})
    ch = {k: v["default"] for k, v in assumptions.CHOICES.items()}
    ch.update(choices or {})
    t = Trace()
    q = P["demand.eup_per_day"]
    # the jury's "pallets per stop" knob wins when it is set explicitly; otherwise stops come from their own slider
    if overrides and "demand.pallets_per_stop" in overrides and "demand.stops_per_day" not in overrides:
        P["demand.stops_per_day"] = max(1.0, q / max(1e-6, P["demand.pallets_per_stop"]))
    n = P["demand.stops_per_day"]
    P["demand.pallets_per_stop"] = q / n

    # data-pack identities (shown in the UI, checked in tests)
    t.rec("staff.hub.cost_chf_h", P["staff.hub.gross_salary_chf_year"] * (1 + P["staff.hub.employer_social_rate"]) / P["staff.hub.paid_hours_year"])
    K_h = t.rec("funicular.containers_per_h_dir", 3600 / P["funicular.cycle_s"])
    v_f = t.rec("funicular.speed_kmh", P["funicular.speed_m_s"] * 3.6)
    t_f = t.rec("funicular.transit_min", 60 * P["geo.funicular_distance_km"] / v_f + P["funicular.lift_transfer_min"])
    night_hours = (P["route.lastmile_start_h"] + 24 - 22) if P["route.lastmile_start_h"] < 22 else 0   # 22:00 -> start
    Q_night = t.rec("funicular.eup_per_night", K_h * P["funicular.eup_per_container"] * night_hours, None, hours=night_hours)
    i, life = P["hub.build.interest_rate"], P["hub.build.lifetime_years"]
    a = t.rec("hub.build.annuity_factor", i / (1 - (1 + i) ** -life))
    for hub, b in I.builds.items():                                    # display only (build vs rent)
        t.rec("hub.build.capital_cost_m2_year", b["investment_chf"] / b["gross_floor_area_m2"] * a, hub,
              investment_chf=b["investment_chf"], gross_floor_area_m2=b["gross_floor_area_m2"])
    diesel = P["road.diesel_price_chf_l"]
    s_fuel = t.rec("road.fuel_surcharge", max(0, math.floor((diesel - P["road.fuel_table_base_chf_l"]) / P["road.fuel_table_step_chf_l"] + 0.5)) / 100)

    level = P["handling.cost_level"]
    wi = P.get("labour.wage_index", 1.0)
    c_h_full = t.rec("handling.cost_per_step", handling_per_step(I, level, True, wi), "full")
    c_h_excl = t.rec("handling.cost_per_step", handling_per_step(I, level, False, wi), "excl_building")

    # ---------------- road chain: direct truck from the consolidation hub
    rv = I.vehicles[ch["road_vehicle"]]
    banned = rv["heavy_vehicle"] and P["road.night_ban_applies"]
    ready = P["demand.ready_h"]
    h_step = P["handling.time_per_step_min"]
    depart = max(I.ban_end_h, ready + h_step / 60) if banned else ready + h_step / 60
    t_lh = t.rec("road.linehaul_min", 60 * P["geo.road_distance_km"] / P["road.speed_linehaul_kmh"] * P["road.congestion_time_factor"]
                 + P["road.linehaul_delay_min"])
    t.rec("road.window_min", (P["demand.deadline_h"] - depart) * 60 - t_lh, None, depart_h=depart)
    road = route(t, "road", I, P, ch["road_vehicle"], q=q, n=n, stem_km=P["geo.road_distance_km"], stem_min=t_lh,
                 start_h=depart, price_factor=P["road.price_factor"], access_h=P["city.motor_access_h"])
    s_cong = I.surcharges["congestion"] * P["road.apply_congestion_surcharge"]
    s_fuel_eff = s_fuel * P["road.apply_fuel_surcharge"] * (rv["powertrain"] == "diesel")
    s_win = I.surcharges["delivery_by_0800"] * P["road.apply_window_surcharge"]
    C_sur = t.rec("road.surcharge_chf", road["cost_chf"] * (s_cong + s_fuel_eff) + n * s_win, None,
                  congestion=s_cong, fuel=s_fuel_eff, window_fee=s_win)
    c_road = t.rec("road.cost_per_eup", (road["cost_chf"] + C_sur + road["night_chf"]) / q + c_h_full)

    # ---------------- hub chain: CST container -> funicular -> distribution hub -> last mile
    # pallets reach the distribution hub after loading, funicular transit, container unload and cross-dock
    arrive_hub = ready + (h_step + t_f + h_step + h_step) / 60 + P.get("funicular.outage_h", 0.0)
    lm_start = max(P["route.lastmile_start_h"], arrive_hub)
    if I.vehicles[ch["lastmile_vehicle"]]["heavy_vehicle"] and P["road.night_ban_applies"]:
        lm_start = max(lm_start, I.ban_end_h)
    stem_km = P["geo.hub_to_area_km"]
    lm_motor = I.vehicles[ch["lastmile_vehicle"]]["vehicle_class"] != "cargobike"
    stem_min = 60 * stem_km / (P["route.speed_city_kmh"] if lm_motor else P["route.speed_bike_kmh"])
    lm = route(t, "lastmile", I, P, ch["lastmile_vehicle"], q=q, n=n, stem_km=stem_km, stem_min=stem_min,
               start_h=lm_start, price_factor=P["lastmile.price_factor"],
               access_h=P["city.motor_access_h"] if lm_motor else None)
    area = t.rec("hub.area_m2", max(P["hub.min_area_m2"], P["hub.m2_per_daily_eup"] * q))
    c_space = t.rec("hub.space_cost_per_eup", area * P["hub.rent_chf_m2_year"] / (q * P["demand.operating_days_year"]))
    c_unload = P["handling.cst_container_unload_chf"]
    c_lm = (lm["cost_chf"] + lm["night_chf"]) / q
    c_chain = t.rec("hub.chain_cost_excl_mainhaul", c_h_full + c_unload + c_h_excl + c_space + c_lm)
    x_max = t.rec("mainhaul.max_cost_per_eup", c_road - c_chain)
    X = P["mainhaul.price_chf_eup"]
    c_hub = t.rec("hub.cost_per_eup", c_chain + X)

    # ---------------- time
    t_road = t.rec("time.road_transit_min", h_step + t_lh + road["stops_per_tour"] * (road["stop_min"] + road["inter_stop_min"]) / 2)
    t_hub = t.rec("time.hub_transit_min", h_step + t_f + h_step + h_step + P["route.load_min_per_tour"] + stem_min
                  + lm["stops_per_tour"] * (lm["stop_min"] + lm["inter_stop_min"]) / 2)
    t.rec("time.road_last_delivery_h", road["last_delivery_h"])
    t.rec("time.hub_last_delivery_h", lm["last_delivery_h"])

    # ---------------- emissions
    e_road = t.rec("emissions.road_kg_per_eup", road["co2_kg"] / q)
    e_main = P["geo.funicular_distance_km"] * P["funicular.kwh_per_eup_km"] * P["emissions.electricity_kg_kwh"]
    e_hub = t.rec("emissions.hub_kg_per_eup", e_main + lm["co2_kg"] / q, None, mainhaul=e_main)

    warnings = road["warnings"] + lm["warnings"]
    if P.get("funicular.outage_h", 0.0) > 0:
        warnings.append(f"Funicular outage: pallets reach the city hub {P['funicular.outage_h']:g} h late "
                        f"(last mile starts {int(lm_start):02d}:{int(round(lm_start % 1 * 60)):02d}).")
    if q > Q_night:
        warnings.append(f"Demand {q:.0f} EUP exceeds what one funicular direction delivers before {lm_start:.1f} h ({Q_night:.0f} EUP).")

    return {
        "choices": ch,
        "schedule": {"goods_ready_h": ready, "truck_depart_h": depart, "truck_banned": bool(banned),
                     "hub_arrival_h": arrive_hub, "lastmile_start_h": lm_start, "deadline_h": P["demand.deadline_h"],
                     "motor_access_h": P["city.motor_access_h"]},
        "results": {
            "road_cost_per_eup": c_road, "hub_cost_excl_mainhaul_per_eup": c_chain, "mainhaul_max_per_eup": x_max,
            "mainhaul_price_per_eup": X, "hub_cost_per_eup": c_hub, "saving_per_eup": c_road - c_hub,
            "road_transit_min": t_road, "hub_transit_min": t_hub,
            "road_last_delivery_h": road["last_delivery_h"], "hub_last_delivery_h": lm["last_delivery_h"],
            "road_on_time": road["feasible"] and road["last_delivery_h"] <= P["demand.deadline_h"] + 1e-9,
            "hub_on_time": lm["feasible"] and lm["last_delivery_h"] <= P["demand.deadline_h"] + 1e-9,
            "road_co2_kg_per_eup": e_road, "hub_co2_kg_per_eup": e_hub,
            "funicular_utilisation": q / Q_night if Q_night else None,
        },
        "breakdown": {
            "road": [
                {"key": "handling_consol", "label": "Loading at consolidation hub", "chf_per_eup": c_h_full},
                {"key": "vehicle_km", "label": "Truck km cost", "chf_per_eup": road["distance_km"] * road["c_km"] / q},
                {"key": "vehicle_h", "label": "Truck hours incl. driver", "chf_per_eup": road["duration_h"] * road["c_h"] / q},
                {"key": "surcharges", "label": "Surcharges (congestion, fuel, window)", "chf_per_eup": C_sur / q},
                {"key": "night", "label": "Night-work bonus", "chf_per_eup": road["night_chf"] / q},
            ],
            "hub": [
                {"key": "handling_consol", "label": "Loading CST container", "chf_per_eup": c_h_full},
                {"key": "mainhaul", "label": "Main haul (freight funicular)", "chf_per_eup": X, "variable": True},
                {"key": "container_unload", "label": "Unloading CST container", "chf_per_eup": c_unload},
                {"key": "handling_dist", "label": "Cross-dock at distribution hub", "chf_per_eup": c_h_excl},
                {"key": "hub_space", "label": "Hub space", "chf_per_eup": c_space},
                {"key": "lastmile_km", "label": "Last-mile km cost", "chf_per_eup": lm["distance_km"] * lm["c_km"] / q},
                {"key": "lastmile_h", "label": "Last-mile hours incl. driver", "chf_per_eup": lm["duration_h"] * lm["c_h"] / q},
                {"key": "night", "label": "Night-work bonus", "chf_per_eup": lm["night_chf"] / q},
            ],
        },
        "routes": {"road": road, "lastmile": lm},
        "warnings": warnings,
        "trace": t.entries,
        "params": P,
    }

# ------------------------------------------------------------------ analyses


# Scenario definitions and what-if knobs are not uncertainties: they are explored with scenarios,
# sliders and the volume curve, not in the tornado chart.
SENSITIVITY_EXCLUDE_CATEGORIES = {"demand", "result"}
SENSITIVITY_EXCLUDE_KEYS = {"road.linehaul_delay_min", "road.price_factor", "lastmile.price_factor",
                            "route.lastmile_start_h", "road.diesel_price_chf_l"}


def sensitivity(I: Inputs, overrides: dict | None = None, choices: dict | None = None, metric: str = "mainhaul_max_per_eup") -> list[dict]:
    base = evaluate(I, overrides, choices)
    P = base["params"]
    y0 = base["results"][metric]
    out = []
    for key, m in I.meta.items():
        if (m["low"] is None or m["high"] is None or m["unit"] == "on/off"
                or m["category"] in SENSITIVITY_EXCLUDE_CATEGORIES or key in SENSITIVITY_EXCLUDE_KEYS):
            continue
        ys = []
        for v in (m["low"], m["high"]):
            ys.append(evaluate(I, {**(overrides or {}), key: v}, choices)["results"][metric])
        out.append({"key": key, "label": m["label"], "unit": m["unit"], "origin": m["origin"], "base": P[key],
                    "low": m["low"], "high": m["high"], "y_low": ys[0], "y_high": ys[1],
                    "swing": abs(ys[1] - ys[0])})
    out.sort(key=lambda r: -r["swing"])
    return [{"metric": metric, "base_value": y0}, *out]


def volume_curve(I: Inputs, overrides: dict | None = None, choices: dict | None = None,
                 volumes: list[float] | None = None) -> list[dict]:
    base = {**I.params, **(overrides or {})}
    drop = base["demand.eup_per_day"] / base["demand.stops_per_day"]
    volumes = volumes or [5, 10, 20, 40, 80, 150, 300, 600, 1200]
    out = []
    for vq in volumes:
        r = evaluate(I, {**(overrides or {}), "demand.eup_per_day": vq, "demand.stops_per_day": max(1, round(vq / drop))}, choices)
        out.append({"eup_per_day": vq, **{k: r["results"][k] for k in
                    ("road_cost_per_eup", "hub_cost_excl_mainhaul_per_eup", "mainhaul_max_per_eup", "road_on_time", "hub_on_time")}})
    return out


# ------------------------------------------------------------------ break-even (handbook question 1)

def _crossing(xs: list[float], ys: list[float], level: float) -> float | None:
    """First x where the piecewise-linear curve crosses `level` (None if it never does in range)."""
    for (x0, y0), (x1, y1) in zip(zip(xs, ys), zip(xs[1:], ys[1:])):
        if (y0 - level) == 0:
            return x0
        if (y0 - level) * (y1 - level) < 0:
            return x0 + (level - y0) * (x1 - x0) / (y1 - y0)
    return None


def breakeven(I: Inputs, overrides: dict | None = None, choices: dict | None = None, target_x: float | None = None) -> dict:
    """Under which conditions is the extra handling recovered? Sweeps pallets per stop, distance between
    stops and daily volume; reports where X_max = 0 (handling recovered by the last mile alone) and where
    X_max = target_x (the chain beats the truck at that main-haul price)."""
    ov = dict(overrides or {})
    base = evaluate(I, ov, choices)
    P = base["params"]
    q, n = P["demand.eup_per_day"], P["demand.stops_per_day"]
    pps = q / n
    rho, kappa, A = P["geo.circuity"], P["geo.bhh_constant"], P["geo.service_area_km2"]
    spacing = rho * kappa * math.sqrt(A / n)
    X = P["mainhaul.price_chf_eup"] if target_x is None else target_x
    level = P["handling.cost_level"]
    wi = P.get("labour.wage_index", 1.0)
    extra = P["handling.cst_container_unload_chf"] + handling_per_step(I, level, False, wi)

    def run(o):
        r = evaluate(I, {**ov, **o}, choices)["results"]
        return r["road_cost_per_eup"], r["hub_cost_excl_mainhaul_per_eup"], r["mainhaul_max_per_eup"]

    sweeps = {
        "pallets_per_stop": ([0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4, 6, 8],
                             lambda v: {"demand.stops_per_day": max(1.0, q / v)}),
        "stop_spacing_km": ([0.2, 0.3, 0.5, 0.75, 1.0, 1.5, 2.0, 3.0, 4.0],
                            lambda v: {"geo.service_area_km2": n * (v / (rho * kappa)) ** 2}),
        "eup_per_day": ([5, 10, 20, 40, 80, 150, 300, 600, 1200],
                        lambda v: {"demand.eup_per_day": v, "demand.stops_per_day": max(1.0, v / pps)}),
    }
    curves, thresholds = {}, {}
    for key, (xs, mk) in sweeps.items():
        pts = []
        for v in xs:
            road, chain, xmax = run(mk(v))
            pts.append({"x": v, "road": road, "chain": chain, "x_max": xmax})
        curves[key] = pts
        ys = [p["x_max"] for p in pts]
        thresholds[key] = {"recovered_at": _crossing(xs, ys, 0.0), "competitive_at": _crossing(xs, ys, X),
                           "better_when": "above" if ys[-1] > ys[0] else "below"}

    specs = [("pallets_per_stop", "pallets per stop", lambda v: f"{v:.1f}"),
             ("stop_spacing_km", "km between stops", lambda v: f"{v:.1f}"),
             ("eup_per_day", "pallets per day", lambda v: f"{v:.0f}")]
    works, never, always = [], [], []
    for key, unit, fmt in specs:
        t, pts = thresholds[key], curves[key]
        if t["competitive_at"] is not None:
            works.append(f"{'≥' if t['better_when'] == 'above' else '≤'} {fmt(t['competitive_at'])} {unit}")
        elif all(p["x_max"] >= X for p in pts):
            always.append(unit)
        else:
            never.append(f"{unit} ({fmt(pts[0]['x'])}–{fmt(pts[-1]['x'])})")

    all_x = [p["x_max"] for c in curves.values() for p in c]
    recovered = all(v > 0 for v in all_x)
    first = (f"The two extra handling steps (CHF {extra:.2f} per pallet) are recovered in every tested case: "
             f"the chain without main haul stays CHF {min(all_x):.0f}–{max(all_x):.0f} per pallet below the truck"
             if recovered else
             f"The extra handling (CHF {extra:.2f} per pallet) is not always recovered: X_max ranges from "
             f"CHF {min(all_x):.0f} to {max(all_x):.0f} per pallet")
    second = f"At a main-haul price of CHF {X:.0f} per pallet the chain also beats the truck"
    if works:
        second += " with " + " or ".join(works)
    if always:
        second += (" for any " if not works else "; it does so for any ") + " and ".join(always)
    if never:
        second += ("; changing " if (works or always) else " only if other inputs change: changing ") + \
                  " or ".join(never) + " alone does not get there"
    answer = f"{first}. {second} (other inputs unchanged)."
    return {"base": {"road_cost_per_eup": base["results"]["road_cost_per_eup"],
                     "hub_cost_excl_mainhaul_per_eup": base["results"]["hub_cost_excl_mainhaul_per_eup"],
                     "mainhaul_max_per_eup": base["results"]["mainhaul_max_per_eup"],
                     "pallets_per_stop": pps, "stop_spacing_km": spacing, "eup_per_day": q},
            "target_x": X, "extra_handling_chf_per_eup": extra, "curves": curves, "thresholds": thresholds,
            "answer": answer}
