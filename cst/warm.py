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


if __name__ == "__main__":
    main()
