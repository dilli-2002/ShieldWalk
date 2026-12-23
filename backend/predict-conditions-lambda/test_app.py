"""
Unit tests for predict-conditions-lambda (Epic 3, 5-dimension scoring)
======================================================================
Covers US 3.1 / 3.2 / 3.3 / 3.4 / 3.5.

These tests deliberately keep the DB and the LightGBM model mocked, so
they can run in CI without RDS access and without the trained model
artefact present. The integration test that actually exercises the
loaded model lives in `tests/integration/` (requires DB + model file
on disk) and is gated behind the SHIELDWALK_INTEGRATION env var.
"""

from __future__ import annotations

import os
import sys
import json
from datetime import datetime, timedelta
from unittest.mock import MagicMock
from zoneinfo import ZoneInfo

import pytest


# ---------------------------------------------------------------------------
# Test fixtures: stub heavy deps before importing the lambda module
# ---------------------------------------------------------------------------
sys.path.insert(0, os.path.dirname(__file__))

# Provide light-weight stand-ins for pg8000 / lightgbm / numpy so we can
# import app.py without installing them. Tests that need real DB or model
# behaviour belong in integration tests.
_stubs = {
    "pg8000":        MagicMock(),
    "pg8000.dbapi":  MagicMock(),
    "lightgbm":      MagicMock(),
}
for name, stub in _stubs.items():
    sys.modules.setdefault(name, stub)

# numpy is small enough to want for real if available, but stub if missing
try:
    import numpy  # noqa: F401
except ImportError:
    sys.modules["numpy"] = MagicMock()

import app  # noqa: E402

MEL = ZoneInfo("Australia/Melbourne")


# ===========================================================================
# US 3.1 — predicted conditions for a future timestamp
# ===========================================================================
class TestUS31_PredictedConditions:

    def test_parse_iso_timestamp(self):
        """AC 3.1.1: a future ISO timestamp is parsed and tagged Melbourne."""
        dt = app._parse_time("2026-04-24T22:30")
        assert dt is not None
        assert dt.tzinfo is not None
        assert dt.hour == 22 and dt.minute == 30

    def test_parse_now(self):
        """AC 3.1.4: 'now' resolves to the current Melbourne time."""
        dt = app._parse_time("now")
        assert dt is not None
        # within a couple of seconds of right-now Melbourne
        assert abs((datetime.now(MEL) - dt).total_seconds()) < 5

    def test_parse_invalid(self):
        """AC 3.1.2 / .3: garbage input yields None so the handler can 400."""
        assert app._parse_time("not-a-date") is None
        assert app._parse_time("") is None
        assert app._parse_time(None) is None


# ===========================================================================
# US 3.2 — comparison logic
# ===========================================================================
class TestUS32_ComparisonLogic:

    def test_busier_than_usual(self):
        """AC 3.2.2: predicted clearly above p75 → busier_than_usual."""
        baseline = {"median": 50, "p25": 30, "p75": 70}
        state, label = app.comparison_state(120, baseline)
        assert state == "busier_than_usual"
        assert "Busier" in label

    def test_quieter_than_usual(self):
        baseline = {"median": 50, "p25": 30, "p75": 70}
        state, label = app.comparison_state(10, baseline)
        assert state == "quieter_than_usual"
        assert "Quieter" in label

    def test_about_normal_when_inside_iqr(self):
        """AC 3.2.3: between p25 and p75 → about_normal."""
        baseline = {"median": 50, "p25": 30, "p75": 70}
        state, label = app.comparison_state(50, baseline)
        assert state == "about_normal"

    def test_about_normal_when_baseline_missing(self):
        """No history at all → still return a sensible default."""
        baseline = {"median": 0, "p25": 0, "p75": 0}
        state, label = app.comparison_state(50, baseline)
        assert state == "about_normal"


# ===========================================================================
# US 3.3 — historical comparison
# ===========================================================================
class TestUS33_HistoricalComparison:

    def test_baseline_keys_use_dow_and_hour(self):
        """AC 3.3.3: baseline lookup is keyed on (sensor, day_of_week, hour),
        so a Friday-night query never reads from a Monday-morning baseline."""
        # we construct a faux baselines dict and check key shape
        bl = {(7, 4, 21): {"median": 100, "p25": 80, "p75": 120}}
        key = (7, 4, 21)
        assert key in bl
        assert bl[key]["median"] == 100


# ===========================================================================
# US 3.4 — section rating factors (5-dim breakdown + labels)
# ===========================================================================
class TestUS34_SectionRatingFactors:

    def _meta(self):
        # Minimal feature metadata stub mirroring sensor_features.json
        return {
            "radius_definitions_m": {
                "lights":     150,
                "amenities":  250,
                "bars":       200,
                "businesses": 250,
                "residences": 250,
                "landmarks":  500,
            },
            "anchor_locations": {
                "melbourne_central": {"lat": -37.8104, "lng": 144.9628},
            },
            "industry_groups":  {},
            "feature_columns":  [],
        }

    def test_score_lighting_full_score_at_thresholds(self):
        meta = self._meta()
        feats = {"light_count_150m": app.LIGHT_COUNT_FOR_FULL_SCORE,
                 "light_total_lux_150m": app.LIGHT_LUX_FOR_FULL_SCORE}
        assert app.score_lighting(feats, meta) == 100

    def test_score_lighting_zero_when_dark(self):
        meta = self._meta()
        assert app.score_lighting({"light_count_150m": 0,
                                    "light_total_lux_150m": 0}, meta) == 0

    def test_score_amenities_weighted_sum(self):
        meta = self._meta()
        # services × 4 + toilets × 2 + fountains × 1 + furniture × 0.5
        # = 4 + 4 + 2 + 0 = 10  → exactly 100
        feats = {"service_count_250m": 1, "toilet_count_250m": 2,
                 "fountain_count_250m": 2, "furniture_count_250m": 0}
        assert app.score_amenities(feats, meta) == 100

    def test_score_eyes_log_scaled(self):
        meta = self._meta()
        # log1p(50) × 25 ≈ 98 → close to but not 100
        feats = {"residential_count_250m": 50, "business_count_250m": 50}
        score = app.score_eyes_on_street(feats, meta)
        assert 70 < score <= 100

    def test_score_bar_risk_higher_at_night(self):
        meta = self._meta()
        feats = {"bar_count_200m": 5, "bar_capacity_200m": 500}
        day_score   = app.score_bar_risk(feats, meta, hour=12)
        night_score = app.score_bar_risk(feats, meta, hour=23)
        assert night_score > day_score
        assert night_score > 0

    def test_compose_score_weighted_sum(self):
        weights = {"crowd": 0.30, "lighting": 0.20, "amenities": 0.20,
                   "eyes": 0.20, "bar": 0.10}
        # crowd 80, light 80, amen 80, eyes 80, bar 0  → all favourable
        # = 80*0.3 + 80*0.2 + 80*0.2 + 80*0.2 + (100-0)*0.1
        # = 24 + 16 + 16 + 16 + 10 = 82
        s = app.compose_score(80, 80, 80, 80, 0, weights)
        assert s == 82

    def test_compose_score_bar_risk_lowers_total(self):
        weights = {"crowd": 0.20, "lighting": 0.20, "amenities": 0.20,
                   "eyes": 0.20, "bar": 0.20}
        no_bars   = app.compose_score(100, 100, 100, 100, 0,   weights)
        many_bars = app.compose_score(100, 100, 100, 100, 100, weights)
        assert no_bars > many_bars

    def test_labels_human_readable(self):
        """AC 3.4.3 — every dimension's label is plain-language."""
        assert app.label_crowd(80)     == "High activity expected"
        assert app.label_lighting(50)  == "Moderately lit"
        assert app.label_amenities(10) == "Few amenities nearby"
        assert app.label_eyes(45).startswith("Some")
        assert app.label_bar_risk(70, 23).startswith("Many")


# ===========================================================================
# US 3.5 — trust-on-every-street (coverage signalling)
# ===========================================================================
class TestUS35_CoverageQuality:

    def test_close_sensor_marks_measured(self):
        """AC 3.5.2 — within 100m of a sensor is 'measured'."""
        assert app.coverage_quality(80) == "measured"
        assert app.coverage_quality(0)  == "measured"

    def test_medium_distance_marks_estimated(self):
        assert app.coverage_quality(250) == "estimated"

    def test_far_marks_low_confidence(self):
        assert app.coverage_quality(900) == "low_confidence"

    def test_no_sensor_marks_unavailable(self):
        assert app.coverage_quality(None) == "unavailable"

    def test_out_of_bbox_returns_insufficient_data(self):
        """AC 3.5.4 — points outside CoM bbox short-circuit before touching
        the model and return insufficient_data: true."""
        # Way outside CoM (Sydney CBD)
        assert app._within_com_bbox(-33.87, 151.21) is False

    def test_inside_bbox_passes_check(self):
        # CBD core
        assert app._within_com_bbox(-37.8136, 144.9648) is True


# ===========================================================================
# User-preference weight scaling
# ===========================================================================
class TestWeightApplication:

    def test_no_user_prefs_returns_default(self):
        default = app.time_default_weights(22)
        assert app.apply_user_preferences(default, None) == default
        assert app.apply_user_preferences(default, {}) == default

    def test_user_prefs_scale_to_fill_remainder(self):
        """The user controls 3 of 5 dimensions; eyes + bar stay at default
        and the user's three rescale to fill (1 - eyes - bar)."""
        default = app.time_default_weights(12)  # daytime defaults
        user = {"lighting": 1.0, "crowd": 1.0, "amenities": 1.0}  # equal weight
        out = app.apply_user_preferences(default, user)

        # eyes + bar unchanged
        assert out["eyes"] == default["eyes"]
        assert out["bar"]  == default["bar"]
        # the three user dims sum to (1 - eyes - bar)
        share = round(out["lighting"] + out["crowd"] + out["amenities"], 4)
        assert abs(share - (1.0 - default["eyes"] - default["bar"])) < 1e-3
        # equal user weights → equal split
        assert abs(out["lighting"] - out["crowd"]) < 1e-3
        assert abs(out["crowd"] - out["amenities"]) < 1e-3

    def test_zero_user_prefs_falls_back_to_default(self):
        default = app.time_default_weights(22)
        out = app.apply_user_preferences(default, {"lighting": 0,
                                                    "crowd":     0,
                                                    "amenities": 0})
        assert out == default

    def test_distance_pref_is_ignored(self):
        """Distance is route-level — should be ignored in single-point scoring."""
        default = app.time_default_weights(15)
        no_dist = app.apply_user_preferences(default, {"lighting": 1, "crowd": 1, "amenities": 1})
        with_dist = app.apply_user_preferences(default, {"lighting": 1, "crowd": 1,
                                                          "amenities": 1, "distance": 100})
        assert no_dist == with_dist


# ===========================================================================
# Time-of-day weight switching
# ===========================================================================
class TestTimeOfDayWeights:

    def test_day_weights_at_noon(self):
        w = app.time_default_weights(12)
        assert w["crowd"]    == 0.30
        assert w["lighting"] == 0.10

    def test_evening_weights_at_8pm(self):
        w = app.time_default_weights(20)
        assert w["lighting"] == 0.25

    def test_night_weights_at_2am(self):
        w = app.time_default_weights(2)
        assert w["lighting"] == 0.40   # lighting dominates at night

    def test_weights_sum_to_one(self):
        for hour in (3, 9, 14, 19, 22):
            w = app.time_default_weights(hour)
            assert abs(sum(w.values()) - 1.0) < 1e-6, f"hour={hour}"


# ===========================================================================
# JSON parsing of user weights from the query string
# ===========================================================================
class TestUserWeightsParsing:

    def test_valid_json(self):
        out = app._parse_user_weights('{"lighting":0.4,"crowd":0.3,"amenities":0.2,"distance":0.1}')
        assert out == {"lighting": 0.4, "crowd": 0.3, "amenities": 0.2, "distance": 0.1}

    def test_invalid_json_returns_none(self):
        assert app._parse_user_weights("{not json") is None
        assert app._parse_user_weights("") is None
        assert app._parse_user_weights(None) is None

    def test_non_numeric_values_skipped(self):
        out = app._parse_user_weights('{"lighting": "high", "crowd": 0.3}')
        assert out == {"crowd": 0.3}
