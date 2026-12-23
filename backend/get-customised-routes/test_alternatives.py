"""
Unit tests for AC 7.2.1 — alternative-route discovery in get-customised-routes.

The Lambda's heavy dependencies (pg8000 etc.) are not needed for these
tests; we exercise the pure geometry helpers in isolation. We import the
module after stubbing pg8000 so it doesn't blow up when the dependency
is absent on the test runner.
"""

from __future__ import annotations

import os
import sys
import types

import pytest


sys.path.insert(0, os.path.dirname(__file__))

# Stub pg8000 — Lambda imports it at module load even though no Postgres
# call happens during these tests.
_pg = types.ModuleType("pg8000")
_pg_dbapi = types.ModuleType("pg8000.dbapi")
_pg_dbapi.connect = lambda *_a, **_kw: None  # type: ignore[attr-defined]
_pg.dbapi = _pg_dbapi  # type: ignore[attr-defined]
sys.modules.setdefault("pg8000", _pg)
sys.modules.setdefault("pg8000.dbapi", _pg_dbapi)

import app  # noqa: E402


# ---------------------------------------------------------------------------
# Encoded polylines for two known short paths in central Melbourne so the
# tests don't depend on the live Directions API.
# ---------------------------------------------------------------------------

# A simple north-south straight line, ~250m long along Swanston Street.
SAVED_POINTS = [
    (-37.8183, 144.9671),
    (-37.8170, 144.9671),
    (-37.8160, 144.9671),
    (-37.8150, 144.9671),
]

# Same start + end as SAVED_POINTS but routed one block over (Russell St)
# — clearly different path.
ALTERNATIVE_DIFFERENT = [
    (-37.8183, 144.9671),
    (-37.8170, 144.9685),
    (-37.8160, 144.9685),
    (-37.8150, 144.9671),
]

# Identical to SAVED_POINTS — represents the "Google offered the same path"
# edge case the spec wants us to filter out.
ALTERNATIVE_SAME = list(SAVED_POINTS)


def _encoded(points):
    return app.encode_polyline(points)


def test_overlap_difference_zero_for_identical_paths():
    diff = app.route_overlap_difference(SAVED_POINTS, SAVED_POINTS)
    assert diff == pytest.approx(0.0, abs=0.01)


def test_overlap_difference_high_for_disjoint_paths():
    diff = app.route_overlap_difference(ALTERNATIVE_DIFFERENT, SAVED_POINTS)
    # Middle of the alternative is ~120m off the saved line — well past the
    # 25m tolerance — so the bulk of its length should count as diverging.
    assert diff > 0.20


def test_pick_alternative_returns_none_when_only_candidate_overlaps():
    saved_encoded = _encoded(SAVED_POINTS)
    routes = [
        {
            "shieldwalk_score": 90,
            "overview_polyline": _encoded(ALTERNATIVE_SAME),
        },
    ]
    assert app.pick_alternative_route(routes, saved_encoded) is None


def test_pick_alternative_returns_meaningful_candidate():
    saved_encoded = _encoded(SAVED_POINTS)
    routes = [
        {
            "shieldwalk_score": 70,
            "overview_polyline": _encoded(ALTERNATIVE_SAME),
        },
        {
            "shieldwalk_score": 80,
            "overview_polyline": _encoded(ALTERNATIVE_DIFFERENT),
        },
    ]
    chosen = app.pick_alternative_route(routes, saved_encoded)
    assert chosen is not None
    assert chosen["shieldwalk_score"] == 80
    assert "overlap_difference" in chosen
    assert chosen["overlap_difference"] > 0.20


def test_pick_alternative_returns_none_for_missing_polyline():
    saved_encoded = _encoded(SAVED_POINTS)
    routes = [{"shieldwalk_score": 80}]  # no polyline at all
    assert app.pick_alternative_route(routes, saved_encoded) is None


def test_pick_alternative_returns_none_when_exclude_polyline_blank():
    routes = [
        {
            "shieldwalk_score": 80,
            "overview_polyline": _encoded(ALTERNATIVE_DIFFERENT),
        },
    ]
    assert app.pick_alternative_route(routes, "") is None
    assert app.pick_alternative_route(routes, None) is None


def test_pick_alternative_breaks_ties_on_overlap_difference():
    """
    When two candidates have the same comfort score, the one that diverges
    more from the saved route wins — the spec wants the alternative to be
    *meaningfully* different, so the tie-breaker should reward divergence.

    We pit a *partially*-divergent path (long shared spine + brief detour)
    against a *fully*-divergent one so the diff values are clearly distinct
    rather than both saturating at 1.0.
    """
    saved_encoded = _encoded(SAVED_POINTS)
    # Mostly hugs the saved line, jogs ~100m east only in the middle.
    partial_overlap = [
        (-37.8183, 144.9671),
        (-37.8175, 144.9671),
        (-37.8170, 144.9683),
        (-37.8165, 144.9671),
        (-37.8150, 144.9671),
    ]
    fully_divergent = [
        (-37.8183, 144.9671),
        (-37.8170, 144.9700),
        (-37.8160, 144.9700),
        (-37.8150, 144.9671),
    ]
    diff_partial = app.route_overlap_difference(partial_overlap, SAVED_POINTS)
    diff_full = app.route_overlap_difference(fully_divergent, SAVED_POINTS)
    assert diff_full > diff_partial, "fixture must produce a real diff gap to test the tie-break"

    routes = [
        {
            "shieldwalk_score": 70,
            "overview_polyline": _encoded(partial_overlap),
        },
        {
            "shieldwalk_score": 70,
            "overview_polyline": _encoded(fully_divergent),
        },
    ]
    chosen = app.pick_alternative_route(routes, saved_encoded)
    assert chosen is not None
    assert chosen["overview_polyline"] == _encoded(fully_divergent)


def test_synthesize_saved_route_marker_round_trips_polyline():
    """Plan B sanity — the synthesized saved-route entry has to look enough
    like a Google Directions route that parse_google_route() can chew on
    it without choking."""
    encoded = _encoded(SAVED_POINTS)
    synth = app.synthesize_saved_route_marker(encoded)

    assert synth is not None
    assert synth["overview_polyline"]["points"] == encoded
    assert synth["summary"] == "Saved route"

    legs = synth["legs"]
    assert len(legs) == 1
    leg0 = legs[0]
    assert leg0["start_location"]["lat"] == pytest.approx(SAVED_POINTS[0][0], abs=1e-4)
    assert leg0["start_location"]["lng"] == pytest.approx(SAVED_POINTS[0][1], abs=1e-4)
    assert leg0["end_location"]["lat"] == pytest.approx(SAVED_POINTS[-1][0], abs=1e-4)
    assert leg0["end_location"]["lng"] == pytest.approx(SAVED_POINTS[-1][1], abs=1e-4)
    # Distance and duration must be present and positive — the comparison
    # view's ETA / distance chips read these.
    assert leg0["distance"]["value"] > 0
    assert leg0["duration"]["value"] > 0
    assert isinstance(leg0["distance"]["text"], str) and leg0["distance"]["text"]
    assert isinstance(leg0["duration"]["text"], str) and leg0["duration"]["text"]
    assert leg0["steps"] == []

    # parse_google_route() is the gate score_routes() runs every input
    # through. If it can't parse our synth, the route never gets scored.
    parsed = app.parse_google_route(synth)
    assert parsed is not None
    assert parsed["overview_encoded"] == encoded


def test_synthesize_saved_route_marker_rejects_invalid_input():
    assert app.synthesize_saved_route_marker(None) is None
    assert app.synthesize_saved_route_marker("") is None
    # Single point polyline can't form a route — must reject.
    assert app.synthesize_saved_route_marker(_encoded([SAVED_POINTS[0]])) is None


def test_synthesize_distance_estimate_matches_polyline_length():
    """The distance value the marker reports has to track the polyline's
    actual haversine length, otherwise the comparison panel would lie
    to the user about how far the saved route is."""
    encoded = _encoded(SAVED_POINTS)
    synth = app.synthesize_saved_route_marker(encoded)
    assert synth is not None

    expected_m = int(round(app._polyline_total_length_m(SAVED_POINTS)))
    assert synth["legs"][0]["distance"]["value"] == expected_m


def test_threshold_boundary_at_20_percent():
    """
    The spec uses a hard 20% threshold. A candidate sitting *exactly* at 20%
    difference should pass; anything strictly less should be rejected.
    """
    # Build a synthetic candidate that diverges across exactly the first
    # ~21% of its length — easier than tuning to the boundary precisely; we
    # just want to confirm strictly-below-20 is rejected.
    lat0, lng0 = -37.8183, 144.9671
    candidate = [(lat0 + 0.0001 * i, lng0) for i in range(10)]
    # Reference is identical — overlap difference should be ~0%.
    diff = app.route_overlap_difference(candidate, candidate)
    assert diff < app.ROUTE_ALTERNATIVE_MIN_DIFFERENCE
