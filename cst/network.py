"""Switzerland-wide network what-if: road vs rail vs CST between hubs and cities.

The graph comes from web/data/geo/switzerland.json (nodes + edges with mode road|rail|cst).
We search a layered graph whose states are (node, mode). Moving along an edge costs CHF per
pallet-km and time; changing mode at a node costs a handling step. Edge modifiers model what-ifs:

    {"select": "name:A1",           "time_add_min": 90}      # road works on every A1 edge
    {"select": "edge:<id>",         "time_factor": 2.0}      # congestion on one section
    {"select": "mode:road",         "cost_factor": 1.2}      # road pricing +20 %
    {"select": "between:bern|zurich", "closed": true}        # section closed
    {"select": "corridor:hub_haerkingen|zurich|A1", "time_add_min": 90}
        # the A1 stretch on the road path between two nodes; the 90 min are spread over its
        # edges by length, so a corridor-wide delay is not multiplied by the number of sections

For each destination we report the best road-only chain and the best multimodal chain, so the
map can show which relations switch to rail or CST when the road gets slower or dearer.
"""
from __future__ import annotations

import heapq
import json
import math
from dataclasses import dataclass, field
from pathlib import Path

GEO = Path(__file__).resolve().parent.parent / "web" / "data" / "geo" / "switzerland.json"
MODES = ("road", "rail", "cst")


@dataclass
class Edge:
    id: str
    mode: str
    a: str
    b: str
    km: float
    name: str = ""
    status: str = "existing"
    coords: list = field(default_factory=list)


@dataclass
class Graph:
    nodes: dict[str, dict]
    edges: list[Edge]

    @property
    def mode_by_id(self) -> dict[str, str]:
        if not hasattr(self, "_modes"):
            self._modes = {e.id: e.mode for e in self.edges}
        return self._modes

    @classmethod
    def load(cls, path: Path = GEO) -> "Graph":
        d = json.loads(path.read_text(encoding="utf-8"))
        nodes = {n["id"]: n for n in d["nodes"]}
        for c in d.get("cities", []):
            nodes.setdefault(c["id"], {**c, "kind": "city"})
        edges = [Edge(e["id"], e["mode"], e["from"], e["to"], float(e["distance_km"]), e.get("name", ""),
                      e.get("status", "existing"), e.get("coords", [])) for e in d["edges"]]
        edges += access_edges(nodes, edges)
        return cls(nodes, edges)


def _km(a: dict, b: dict) -> float:
    R = 6371.0088
    p1, p2 = math.radians(a["lat"]), math.radians(b["lat"])
    dp, dl = p2 - p1, math.radians(b["lon"] - a["lon"])
    h = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * R * math.asin(math.sqrt(h))


def access_edges(nodes: dict[str, dict], edges: list[Edge], circuity: float = 1.3) -> list[Edge]:
    """Schematic road access for CST hubs that have no road edge: link each to its nearest road node.

    Without these, goods could ride the funicular into a Zurich hub but never reach the city by road.
    """
    road_nodes = {x for e in edges if e.mode in ("road", "access") for x in (e.a, e.b)}
    targets = [m for m in road_nodes if nodes[m].get("kind") == "city"]
    out = []
    # Only city-distribution hubs get access roads (hub -> its city). Collection hubs along the line are
    # intermediate stops; giving them road links would let paths hop between hubs and skip the funicular.
    for nid, n in nodes.items():
        if n.get("kind") == "distribution_hub" and nid not in road_nodes and targets:
            near = min(targets, key=lambda m: _km(n, nodes[m]))
            out.append(Edge(f"access_{nid}", "access", nid, near, round(_km(n, nodes[near]) * circuity, 2),
                            "Access (schematic)", "schematic",
                            [[n["lon"], n["lat"]], [nodes[near]["lon"], nodes[near]["lat"]]]))
    return out


def mode_rates(P: dict, vehicles: dict, ef: dict) -> dict[str, dict]:
    """CHF, hours and kg CO2e per pallet-km for each mode (line-haul level, not last mile)."""
    semi = vehicles[P.get("network.road_vehicle_id", "semi40_diesel")] if "network.road_vehicle_id" in P else vehicles["semi40_diesel"]
    eup = semi["capacity_eup"] * P["network.road_load_factor"]
    v_road = P["network.road_speed_kmh"]
    fuel = 1 + P["road.apply_fuel_surcharge"] * 0.08 + P["road.apply_congestion_surcharge"] * 0.0728
    road_chf = (semi["var_chf_per_km"] * P["road.price_factor"] + semi["fix_chf_per_h"] / v_road) * fuel / eup
    return {
        "road": {"chf_km": road_chf, "h_km": P["road.congestion_time_factor"] / v_road,
                 "co2_km": (ef.get("semi40_diesel") or 0) / eup},
        "rail": {"chf_km": P["network.rail_chf_per_eup_km"], "h_km": 1 / P["network.rail_speed_kmh"],
                 "co2_km": P["network.rail_kg_co2e_per_eup_km"]},
        "cst": {"chf_km": P["mainhaul.price_chf_eup"] / P["geo.funicular_distance_km"], "h_km": 1 / P["funicular.speed_kmh"],
                "co2_km": P["funicular.kwh_per_eup_km"] * P["emissions.electricity_kg_kwh"]},
    }


def _matches(e: Edge, select: str) -> bool:
    kind, _, val = select.partition(":")
    if kind == "mode":
        return e.mode == val
    if kind == "name":
        return e.name == val
    if kind == "edge":
        return e.id == val
    if kind == "between":
        a, _, b = val.partition("|")
        return {e.a, e.b} == {a, b}
    return False


def corridor_edges(edges: list[Edge], a: str, b: str, name: str | None = None) -> list[Edge]:
    """Road edges on the shortest road path a -> b (optionally only those carrying `name`)."""
    adj: dict[str, list[tuple[str, Edge]]] = {}
    for e in edges:
        if e.mode == "road":
            adj.setdefault(e.a, []).append((e.b, e))
            adj.setdefault(e.b, []).append((e.a, e))
    dist, prev, pq = {a: 0.0}, {}, [(0.0, a)]
    while pq:
        d, u = heapq.heappop(pq)
        if u == b:
            break
        if d > dist[u]:
            continue
        for v, e in adj.get(u, []):
            nd = d + e.km
            if nd < dist.get(v, math.inf):
                dist[v], prev[v] = nd, (u, e)
                heapq.heappush(pq, (nd, v))
    path, u = [], b
    while u in prev:
        u, e = prev[u]
        path.append(e)
    return [e for e in reversed(path) if name is None or e.name == name]


def _edge_effects(edges: list[Edge], modifiers: list[dict]) -> dict[str, dict]:
    eff = {e.id: {"time_factor": 1.0, "time_add_min": 0.0, "cost_factor": 1.0, "closed": False} for e in edges}
    for m in modifiers or []:
        kind, _, val = m["select"].partition(":")
        if kind == "corridor":
            a, b, *name = val.split("|")
            sel = corridor_edges(edges, a, b, name[0] if name else None)
            total_km = sum(e.km for e in sel) or 1.0
            shares = {e.id: e.km / total_km for e in sel}
        else:
            shares = {e.id: 1.0 for e in edges if _matches(e, m["select"])}
        for eid, share in shares.items():
            x = eff[eid]
            x["time_factor"] *= m.get("time_factor", 1.0)
            x["time_add_min"] += m.get("time_add_min", 0.0) * share
            x["cost_factor"] *= m.get("cost_factor", 1.0)
            x["closed"] = x["closed"] or bool(m.get("closed", False))
    return eff


def modifiers_from_scenario(con, scenario_id: str | None) -> list[dict]:
    """Edge/mode modifiers stored in scenario_modifier (target 'edge')."""
    if not scenario_id:
        return []
    out = []
    for r in con.execute("SELECT selector, field, value FROM scenario_modifier WHERE scenario_id=? AND target='edge'", (scenario_id,)):
        out.append({"select": r["selector"], r["field"]: (bool(r["value"]) if r["field"] == "closed" else r["value"])})
    return out


def shortest(g: Graph, origin: str, P: dict, rates: dict, *, allowed: set[str], modifiers: list[dict] | None = None,
             cst_status: set[str] | None = None) -> dict[str, dict]:
    """Generalized-cost Dijkstra over (node, mode) states.

    Fair accounting: every chain loads once at the origin and unloads once at the destination, so
    the search may start in any allowed mode at the origin and finish in any mode at a node;
    only intermediate mode changes (e.g. truck -> rail terminal -> rail) pay a handling step.
    Hub access roads ('access') are usable from every mode at road rates.
    """
    cst_status = cst_status if cst_status is not None else {"planned_first_section", "planned_network", "existing"}
    eff = _edge_effects(g.edges, modifiers or [])
    vot = P["network.value_of_time_chf_eup_h"]
    h_cost = P["network.transfer_chf_eup"]
    h_time = P["handling.time_per_step_min"] / 60

    adj: dict[tuple[str, str], list[tuple[tuple[str, str], Edge, str]]] = {}
    for e in g.edges:
        if eff[e.id]["closed"] or (e.mode == "cst" and e.status not in cst_status):
            continue
        layers = allowed if e.mode == "access" else ({e.mode} & allowed)
        rate_mode = "road" if e.mode == "access" else e.mode
        for m in layers:
            for u, v in ((e.a, e.b), (e.b, e.a)):
                adj.setdefault((u, m), []).append(((v, m), e, rate_mode))
    modes_at: dict[str, set[str]] = {}
    for (u, m), lst in adj.items():
        if any(e.mode != "access" for _, e, _ in lst):
            modes_at.setdefault(u, set()).add(m)

    best: dict[tuple, tuple] = {}
    prev: dict[tuple, tuple] = {}
    pq = []
    for m in modes_at.get(origin, set()) | ({"road"} & allowed):
        best[(origin, m)] = (0.0, 0.0, 0.0, 0.0)
        heapq.heappush(pq, (0.0, (origin, m)))
    while pq:
        gc, s_ = heapq.heappop(pq)
        if gc > best[s_][0] + 1e-12:
            continue
        _, chf, hrs, co2 = best[s_]
        node, mode = s_
        steps = []
        for (t, e, rm) in adj.get(s_, []):
            x = eff[e.id]
            r = rates[rm]
            dt = e.km * r["h_km"] * x["time_factor"] + x["time_add_min"] / 60
            dc = e.km * r["chf_km"] * x["cost_factor"]
            steps.append((t, dc, dt, e.km * r["co2_km"], e.id))
        for m2 in modes_at.get(node, set()):                  # intermediate mode change = one handling step
            if m2 != mode:
                steps.append(((node, m2), h_cost, h_time, 0.0, f"transfer:{mode}->{m2}"))
        for (t, dc, dt, de, via) in steps:
            cand = (gc + dc + vot * dt, chf + dc, hrs + dt, co2 + de)
            if t not in best or cand[0] < best[t][0] - 1e-12:
                best[t] = cand
                prev[t] = (s_, via)
                heapq.heappush(pq, (cand[0], t))

    out: dict[str, dict] = {}
    for (node, mode), (gc, chf, hrs, co2) in best.items():
        if node == origin or (node in out and out[node]["gen_cost"] <= gc):
            continue
        path, st = [], (node, mode)
        while st in prev:
            st0, via = prev[st]
            path.append(via)
            st = st0
        path.reverse()
        out[node] = {"gen_cost": gc, "chf_per_eup": chf, "hours": hrs, "co2_kg_per_eup": co2, "path": path,
                     "modes": sorted({m for m in (_mode_of(g, p) for p in path) if m and m != "access"})}
    return out


def _mode_of(g: Graph, step: str) -> str | None:
    if step.startswith("transfer:"):
        return None
    return g.mode_by_id.get(step)


def compare(g: Graph, origin: str, P: dict, vehicles: dict, ef: dict, *, modifiers: list[dict] | None = None,
            cst_status: set[str] | None = None) -> dict:
    """Per destination city: best road-only chain vs best chain overall, plus break-even values."""
    rates = mode_rates(P, vehicles, ef)
    kw = dict(modifiers=modifiers, cst_status=cst_status)
    road = shortest(g, origin, P, rates, allowed={"road"}, **kw)
    multi = shortest(g, origin, P, rates, allowed=set(MODES), **kw)
    via_cst = shortest(g, origin, P, rates, allowed={"cst"}, **kw)
    via_rail = shortest(g, origin, P, rates, allowed={"road", "rail"}, **kw)
    vot = P["network.value_of_time_chf_eup_h"]
    cst_rate = rates["cst"]["chf_km"]
    km_by_id = {e.id: e.km for e in g.edges}
    rows, flows = [], {}
    for node, n in g.nodes.items():
        if node == origin or n.get("kind") != "city" or (node not in road and node not in multi):
            continue
        r, m = road.get(node), multi.get(node)
        non_road = [x for x in (m or {}).get("modes", []) if x != "road"]
        winner = "+".join(non_road) if m and non_road and (not r or m["gen_cost"] < r["gen_cost"] - 1e-9) else "road"
        chosen = m if winner != "road" else r
        for step in (chosen or {}).get("path", []):
            if not step.startswith("transfer:"):
                flows[step] = flows.get(step, 0) + 1
        alts = [a for a in (via_cst.get(node), via_rail.get(node) if via_rail.get(node) and "rail" in via_rail[node]["modes"] else None) if a]
        alt = min(alts, key=lambda a: a["gen_cost"]) if alts else None
        be = {}
        if r and alt:
            gap = alt["gen_cost"] - r["gen_cost"]                      # > 0: road still ahead
            be["road_delay_min_to_switch"] = (60 * gap / vot) if vot > 0 and gap > 0 else (0.0 if gap <= 0 else None)
            be["road_cost_factor_to_switch"] = ((alt["gen_cost"] - vot * r["hours"]) / r["chf_per_eup"]) if r["chf_per_eup"] else None
        c = via_cst.get(node)
        if r and c:
            cst_km = sum(km_by_id.get(step, 0) for step in c["path"] if g.mode_by_id.get(step) == "cst")
            if cst_km:
                rest = c["gen_cost"] - cst_rate * cst_km                # everything except the main-haul charge
                be["mainhaul_max_chf_per_eup"] = (r["gen_cost"] - rest) * P["geo.funicular_distance_km"] / cst_km
                be["cst_km"] = cst_km
        rows.append({"node": node, "name": n.get("name", node), "kind": n.get("kind"), "road": r, "multimodal": m,
                     "via_cst": c, "winner": winner, "breakeven": be,
                     "saving_chf_per_eup": (r["chf_per_eup"] - m["chf_per_eup"]) if r and m else None})
    rows.sort(key=lambda x: (x["winner"] == "road", x["name"]))
    return {"origin": origin, "rates": rates, "destinations": rows, "edge_flows": flows}
