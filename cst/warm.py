"""Pre-compute slow results (the city-wide PyVRP run) so the demo answers instantly.

    uv run python -m cst.warm
"""
from __future__ import annotations

import time

from cst import api


def main() -> None:
    con, _ = api.state()
    for case in api.list_cases():
        t0 = time.time()
        res = api.scenario_case_route(case["case_id"], api.ZurichRouteRequest())
        p = res["portfolio"]
        print(f"warm: {case['case_id']}: {res['n_stops']} stops, {len(res['routes'])} routes, feasible={res['feasible']}, "
              f"last mile CHF {res['cost_chf']:.0f}/day, X_max CHF {p['mainhaul_max_per_eup']:.2f}/EUP "
              f"({time.time() - t0:.0f} s, cached={res['cached']})")
        t0 = time.time()
        hubs = api.scenario_case_hubs(case["case_id"], api.HubRequest())
        print(f"warm: {case['case_id']} hubs: best = {hubs['best']} ({time.time() - t0:.0f} s, cached={hubs['cached']})")
        t0 = time.time()
        b = api.scenario_case_bundling(case["case_id"], api.BundlingRequest())
        print(f"warm: {case['case_id']} bundling: " + ", ".join(f"{x['label'][:24]} {x['saving_pct']:.0f}%" for x in b["steps"][1:])
              + f" ({time.time() - t0:.0f} s, cached={b['cached']})")
        # the routing view's default "Compare options" request (web/src/viz/routing.js)
        t0 = time.time()
        ship = [r["shipper_id"] for r in api.scenario_case(case["case_id"])["shippers"]]
        cst_ids = (["van35_bev", "van35_bev:reefer", "cargobike_bev"] if case["case_id"] == "zurich"
                   else ["truck18_bev", "truck18_bev:reefer", "van35_bev"])
        cmp = api.compare(case["case_id"], api.CompareRequest(
            shippers=ship, road_fleet={"truck18_diesel": 40, "van35_diesel": 40}, cst_fleet={k: 40 for k in cst_ids},
            hubs=["hub_zurich_zentrum_nord"], runtime_s=6))
        print(f"warm: {case['case_id']} compare: best = {cmp['best']}, CST may charge CHF {cmp['mainhaul_max_vs_today']:.1f}/EUP "
              f"({time.time() - t0:.0f} s, cached={cmp['cached']})")


def warm_designs() -> None:
    """Default network design (the configurator's first view) and a cheaper-main-haul variant."""
    for options in ({"max_depots": 1}, {"max_depots": 2},
                    {"max_depots": 2, "exact_depots": 2}, {"max_depots": 3, "exact_depots": 3},
                    {"max_depots": 2, "road_uplift": 0.2, "carbon_chf_t": 100}):
        api.network_design(api.DesignRequest(**options))
    for ov, obj in (({}, "profit"), ({"mainhaul.price_chf_eup": 10.0}, "profit"), ({}, "volume")):
        t0 = time.time()
        r = api.network_design(api.DesignRequest(overrides=ov, objective=obj))
        b = r["best"]
        print(f"warm: design {obj} {ov or 'default'}: depots {[d['name'] for d in b['depots']]}, served {b['served']}, "
              f"profit/day CHF {b['profit_day']:.0f} ({time.time() - t0:.0f} s, cached={r['cached']})")


if __name__ == "__main__":
    main()
    warm_designs()
