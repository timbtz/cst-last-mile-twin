"""Network what-if on a toy graph: A1 corridor Härkingen–Aarau–Zurich, a longer A3 detour, rail and CST."""
import pytest

from cst import db, model, network
from cst.network import Edge, Graph


def toy_graph() -> Graph:
    nodes = {n: {"id": n, "name": n, "kind": k} for n, k in [
        ("hub_haerkingen", "consolidation_hub"), ("aarau", "city"), ("zurich", "city"), ("basel", "city")]}
    edges = [
        Edge("a1_h_a", "road", "hub_haerkingen", "aarau", 30, "A1"),
        Edge("a1_a_z", "road", "aarau", "zurich", 40, "A1"),
        Edge("a2_h_b", "road", "hub_haerkingen", "basel", 45, "A2"),
        Edge("a3_b_z", "road", "basel", "zurich", 85, "A3"),
        Edge("rail_h_z", "rail", "hub_haerkingen", "zurich", 65, "SBB"),
        Edge("cst_h_z", "cst", "hub_haerkingen", "zurich", 72, "CST", "planned_first_section"),
    ]
    return Graph(nodes, edges)


@pytest.fixture(scope="module")
def I():
    return model.load_inputs(db.connect())


@pytest.fixture(scope="module")
def P(I):
    return {**I.params, "funicular.speed_kmh": I.params["funicular.speed_m_s"] * 3.6}


def test_road_only_equals_multimodal_without_alternatives(I, P):
    g = toy_graph()
    rates = network.mode_rates(P, I.vehicles, I.emission_factors)
    road = network.shortest(g, "hub_haerkingen", P, rates, allowed={"road"})
    same = network.shortest(g, "hub_haerkingen", P, rates, allowed={"road"}, modifiers=[])
    assert road["zurich"]["chf_per_eup"] == pytest.approx(same["zurich"]["chf_per_eup"])
    assert road["zurich"]["path"] == ["a1_h_a", "a1_a_z"]


def test_corridor_delay_is_spread_not_multiplied(I):
    g = toy_graph()
    eff = network._edge_effects(g.edges, [{"select": "corridor:hub_haerkingen|zurich|A1", "time_add_min": 90}])
    assert eff["a1_h_a"]["time_add_min"] + eff["a1_a_z"]["time_add_min"] == pytest.approx(90)
    assert eff["a3_b_z"]["time_add_min"] == 0


def test_road_works_push_trucks_to_detour_then_to_rail_or_cst(I, P):
    g = toy_graph()
    P2 = {**P, "network.value_of_time_chf_eup_h": 15.0}
    works = [{"select": "corridor:hub_haerkingen|zurich|A1", "time_add_min": 180}]
    base = network.compare(g, "hub_haerkingen", P2, I.vehicles, I.emission_factors)
    detour = network.compare(g, "hub_haerkingen", P2, I.vehicles, I.emission_factors, modifiers=works)
    jammed = network.compare(g, "hub_haerkingen", P2, I.vehicles, I.emission_factors,
                             modifiers=works + [{"select": "name:A3", "time_add_min": 120}])
    zur = lambda res: next(r for r in res["destinations"] if r["node"] == "zurich")
    assert zur(base)["winner"] == "road" and zur(base)["road"]["path"] == ["a1_h_a", "a1_a_z"]
    # A1 works: trucks take the A2/A3 detour via Basel, still road
    assert zur(detour)["road"]["path"] == ["a2_h_b", "a3_b_z"]
    # detour congested too: Zurich switches to rail or CST
    assert zur(jammed)["winner"] != "road"
    assert "rail_h_z" in jammed["edge_flows"] or "cst_h_z" in jammed["edge_flows"]


def test_closed_corridor_forces_detour(I, P):
    g = toy_graph()
    rates = network.mode_rates(P, I.vehicles, I.emission_factors)
    closed = network.shortest(g, "hub_haerkingen", P, rates, allowed={"road"},
                              modifiers=[{"select": "corridor:hub_haerkingen|zurich|A1", "closed": True}])
    assert closed["zurich"]["path"] == ["a2_h_b", "a3_b_z"]


def test_road_pricing_raises_road_rate(I, P):
    r0 = network.mode_rates(P, I.vehicles, I.emission_factors)["road"]["chf_km"]
    r1 = network.mode_rates({**P, "road.price_factor": 1.2}, I.vehicles, I.emission_factors)["road"]["chf_km"]
    assert r1 > r0


def test_cst_status_filter(I, P):
    g = toy_graph()
    rates = network.mode_rates({**P, "mainhaul.price_chf_eup": 0.0}, I.vehicles, I.emission_factors)
    without = network.shortest(g, "hub_haerkingen", P, rates, allowed={"road", "rail", "cst"}, cst_status=set())
    assert not any(step == "cst_h_z" for step in without["zurich"]["path"])
