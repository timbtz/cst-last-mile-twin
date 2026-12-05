"""The pitch demand model: four customer groups scaled from the canton table to the agglomeration."""
import math

from cst import pitch


def test_segments_hit_their_targets():
    sites, optional = pitch.build_sites()
    for seg in pitch.SEGMENTS:
        scaled = sum(s["eup_in"] for s in sites if s["seg"] == seg["id"] and s["kind"] != "pharmacy")
        assert math.isclose(scaled, pitch.TARGET[seg["id"]], rel_tol=1e-6)
    assert math.isclose(sum(s["eup_in"] for s in optional), pitch.TARGET["build"], rel_tol=1e-6)


def test_scope_is_the_agglomeration():
    sites, optional = pitch.build_sites()
    for s in sites + optional:
        assert 47.27 < s["lat"] < 47.49 and 8.34 < s["lon"] < 8.70, s["name"]
    assert 40 <= sum(1 for s in sites if s["kind"] == "b2b_cluster" and s["eup_in"] > 0) <= 50


def test_outbound_freight_becomes_pickup_only_stops():
    sites, _ = pitch.build_sites()
    stops = pitch.to_stops(sites)
    pickups = [s for s in stops if s.eup == 0]
    assert pickups and all(0 < s.pickup_eup <= pitch.OUT_CHUNK_EUP for s in pickups)
    assert math.isclose(sum(s.pickup_eup for s in stops), sum(s["eup_out"] for s in sites), rel_tol=1e-9)
    assert len({s.id for s in stops}) == len(stops)
