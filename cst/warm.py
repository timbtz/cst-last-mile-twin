"""Pre-compute slow results (the city-wide PyVRP run) so the demo answers instantly.

    uv run python -m cst.warm
"""
from __future__ import annotations

import time

from cst import api


def main() -> None:
    con, _ = api.state()
    if not con.execute("SELECT COUNT(*) FROM demand").fetchone()[0]:
        print("warm: no Zurich scenario (geodata missing) — skipped")
        return
    t0 = time.time()
    res = api.scenario_zurich_route(api.ZurichRouteRequest())
    p = res["portfolio"]
    print(f"warm: Zurich route {res['n_stops']} stops, {len(res['routes'])} routes, feasible={res['feasible']}, "
          f"last mile CHF {res['cost_chf']:.0f}/day, X_max CHF {p['mainhaul_max_per_eup']:.2f}/EUP "
          f"({time.time() - t0:.0f} s, cached={res['cached']})")


if __name__ == "__main__":
    main()
