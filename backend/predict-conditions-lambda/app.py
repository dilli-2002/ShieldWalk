"""
predict-conditions-lambda — Epic 3 (Predicted Walk Conditions)
================================================================

Returns a 0–100 ShieldWalk Comfort Score for an arbitrary
(latitude, longitude, target_time) triple inside the City of Melbourne,
plus a breakdown across the five scoring dimensions and a
Mia-friendly comparison label ("busier than usual" etc).

The score is computed from a Tier 1 LightGBM pedestrian-count predictor
plus a Tier 2 deterministic 5-dimension weighted rule. See:
  - Machine Learning/scripts/01_build_sensor_features.py  (Tier 0 features)
  - Machine Learning/scripts/02_train_ped_predictor.py    (Tier 1 ML model)
  - Machine Learning/scripts/03_eval_spatial_cv.py        (Tier 1 evaluation)
  - docs/model_card.md                                    (Performance evidence)

Query string parameters
-----------------------
  lat=<float>           required — latitude  in WGS84 (decimal degrees)
  lng=<float>           required — longitude in WGS84
  target_time=<iso>     required (or use target_times) — when to score for
                        "now" is allowed for current-time queries
  target_times=<csv>    optional — comma-separated ISO timestamps (max 6)
                        for side-by-side comparison (US 3.2)
  weights=<json>        optional — user preference weights as JSON, e.g.
                        {"lighting":0.35,"crowd":0.25,"amenities":0.20,
                         "distance":0.20}
                        Distance is ignored at single-point scoring (it's
                        a route-level property handled by
                        get-customised-routes). The other three rescale
                        the default time-of-day weights for crowd /
                        lighting / amenities; eyes-on-street and bar-risk
                        retain fixed (time-of-day-default) weights so
                        users can't accidentally turn off the night-time
                        bar penalty.
  radius_m=<int>        deprecated — accepted for backwards compatibility
                        with the iteration-1 frontend but ignored.
                        All radii now come from sensor_features.json.

Response (single-prediction mode, target_time=...)
--------------------------------------------------
  {
    "prediction": {
      "target_time":         "2026-04-24T22:00:00+10:00",
      "is_predicted":        true,
      "comfort_score":       72,
      "breakdown": {
         "crowd":          {"score": 68, "label": "Moderate activity",
                            "predicted_count": 245, "data_source": "..."},
         "lighting":       {"score": 80, "label": "Well lit",         ...},
         "amenities":      {"score": 60, "label": "Some amenities",   ...},
         "eyes_on_street": {"score": 65, "label": "Active surroundings",...},
         "bar_risk":       {"score": 35, "label": "Few licensed venues",
                            "time_factor": "evening (×0.6)",         ...}
      },
      "weights_applied":      { "crowd": 0.21, "lighting": 0.21, ...},
      "activity_detail":      { back-compat fields used by iter-1 UI },
      "coverage_quality":     "measured" | "estimated" | "low_confidence",
      "nearest_sensor": {
        "sensor_id": 7,
        "distance_m": 80.3,
        "description": "..."
      },
      "explanation":          "Limited lighting on this stretch ...",
      "insufficient_data":    false,
      "disclaimer":           "..."
    }
  }

Response (comparison mode, target_times=...)
--------------------------------------------
  { "comparison": [ {prediction-1}, {prediction-2}, ... ] }

Response (out of CoM bounds)
----------------------------
  { "prediction": { "insufficient_data": true,
                    "explanation": "Outside City of Melbourne coverage." } }

Cold-start behaviour
--------------------
The LightGBM model (.txt), sensor_features.json (radii / anchors /
feature columns) and sensor_baselines.csv (sensor × dow × hour →
median/p25/p75) are all loaded once on cold start and cached in module
globals. Subsequent invocations on the same warm container reuse them
in memory.

Why we keep RDS connection open per invocation
----------------------------------------------
The Lambda is in the same VPC as RDS; cold-start connection is ~150ms,
warm-container reuse is single-digit ms. We lazily create the
connection and reuse it across invocations on the same container by
checking if the existing connection is still alive.
"""

from __future__ import annotations

import csv
import json
import math
import os
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

import numpy as np
import pg8000.dbapi
import lightgbm as lgb


# ===========================================================================
# Constants
# ===========================================================================
HERE                  = Path(__file__).resolve().parent
MODEL_PATH            = HERE / "lgbm_ped_model.txt"
FEATURES_PATH         = HERE / "sensor_features.json"
BASELINES_PATH        = HERE / "sensor_baselines.csv"

MELBOURNE_TZ          = ZoneInfo("Australia/Melbourne")

# City-of-Melbourne bounding box (approximate). Used as a cheap pre-check
# before issuing the more expensive PostGIS containment query against the
# actual CoM polygon. Anything outside this box is definitely outside CoM.
COM_BBOX = {"min_lat": -37.86, "max_lat": -37.78,
            "min_lng": 144.91, "max_lng": 145.00}

CORS_HEADERS = {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Headers": "*",
}

# Time-of-day default weights — sum to 1.0 inside each row.
# These come straight from the architecture decision in our planning:
#   day:     people on the streets and other "eyes" matter most
#   evening: lighting starts to matter more
#   night:   lighting dominates; bar penalty in full effect
WEIGHTS_DAY     = {"crowd": 0.30, "lighting": 0.10, "amenities": 0.20,
                   "eyes": 0.30, "bar": 0.10}
WEIGHTS_EVENING = {"crowd": 0.25, "lighting": 0.25, "amenities": 0.20,
                   "eyes": 0.20, "bar": 0.10}
WEIGHTS_NIGHT   = {"crowd": 0.15, "lighting": 0.40, "amenities": 0.15,
                   "eyes": 0.20, "bar": 0.10}

# Score-shape calibration constants
# (kept here, not in DB, because they're product-design values)
LIGHT_COUNT_FOR_FULL_SCORE   = 30      # lights/150m → contributes 100 to lighting
LIGHT_LUX_FOR_FULL_SCORE     = 5000    # total lux/150m → contributes 100 to lighting
AMENITY_WEIGHTED_FULL_SCORE  = 10.0    # weighted amenity sum → 100
RES_LOG_SCALE                = 25.0    # log1p(res_count) × 25 = 100 at ~50 dwellings
BIZ_LOG_SCALE                = 25.0    # log1p(biz_count) × 25 = 100 at ~50 businesses
CROWD_P75_TARGET             = 0.80    # predicted == 80% of p75 → score 100

# Bar-risk time factor (multiplier on the raw bar density score)
#   day:     0.2 (bars during the day are mostly fine — actually bring eyes)
#   evening: 0.6
#   night:   1.0 (full risk)
BAR_TIME_FACTOR_DAY     = 0.2
BAR_TIME_FACTOR_EVENING = 0.6
BAR_TIME_FACTOR_NIGHT   = 1.0


# ===========================================================================
# Lazy-loaded globals (cold-start once, warm-reuse)
# ===========================================================================
_model            = None    # lgb.Booster
_features_meta    = None    # dict from sensor_features.json
_baselines        = None    # {(sensor_id, dow, hour): {...}}
_feature_columns  = None    # ordered list passed to model.predict
_db_conn          = None    # pg8000 connection


def _load_model() -> lgb.Booster:
    global _model
    if _model is None:
        _model = lgb.Booster(model_file=str(MODEL_PATH))
    return _model


def _load_features_meta() -> dict:
    """Loads sensor_features.json and returns the metadata block. The
    metadata contains:
      - radius_definitions_m: dict of dimension → radius in metres
      - anchor_locations: dict of name → {"lat":, "lng":}
      - industry_groups: dict of group → list of ANZSIC4 prefixes
      - feature_columns: ordered list of spatial feature names
    The exact same object is read by the training pipeline, so radii
    used at training and at inference are guaranteed to match.
    """
    global _features_meta, _feature_columns
    if _features_meta is None:
        payload         = json.loads(FEATURES_PATH.read_text(encoding="utf-8"))
        _features_meta  = payload["metadata"]
        # Spatial cols + temporal cols, in the same order Phase 3 used.
        _feature_columns = list(_features_meta["feature_columns"]) + [
            "hour", "day_of_week", "month",
            "is_weekend", "season", "part_of_day",
        ]
    return _features_meta


def _load_baselines() -> dict:
    """Load (sensor_id, dow, hour) → {median, p25, p75} into memory."""
    global _baselines
    if _baselines is not None:
        return _baselines
    table: dict = {}
    with open(BASELINES_PATH, "r", newline="", encoding="utf-8") as f:
        reader = csv.DictReader(f)
        for row in reader:
            try:
                key = (
                    int(row["sensor_id"]),
                    int(row["day_of_week"]),
                    int(row["hour"]),
                )
            except (KeyError, ValueError):
                continue
            table[key] = {
                "median": float(row.get("baseline_median") or 0),
                "p25":    float(row.get("baseline_p25")    or 0),
                "p75":    float(row.get("baseline_p75")    or 0),
            }
    _baselines = table
    return _baselines


def _db_connect():
    """Open or reuse a pg8000 connection. Detects dropped/idle connections
    and reconnects transparently."""
    global _db_conn
    if _db_conn is not None:
        try:
            cur = _db_conn.cursor()
            cur.execute("SELECT 1")
            cur.fetchone()
            cur.close()
            return _db_conn
        except Exception:
            try:
                _db_conn.close()
            except Exception:
                pass
            _db_conn = None
    _db_conn = pg8000.dbapi.connect(
        host=os.environ["DB_HOST"],
        port=int(os.environ.get("DB_PORT", "5432")),
        database=os.environ["DB_NAME"],
        user=os.environ["DB_USER"],
        password=os.environ["DB_PASSWORD"],
        timeout=10,
    )
    return _db_conn


# ===========================================================================
# Math helpers
# ===========================================================================
def _clip(v: float, lo: float = 0, hi: float = 100) -> int:
    return int(round(max(lo, min(hi, v))))


def _haversine_m(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    R = 6_371_000.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlmb = math.radians(lng2 - lng1)
    a = (math.sin(dphi / 2) ** 2
         + math.cos(p1) * math.cos(p2) * math.sin(dlmb / 2) ** 2)
    return 2 * R * math.asin(min(1.0, math.sqrt(a)))


def _season(month: int) -> int:
    if month in (12, 1, 2):  return 1
    if month in (3, 4, 5):   return 2
    if month in (6, 7, 8):   return 3
    return 4


def _part_of_day(hour: int) -> int:
    if hour < 6:   return 0
    if hour < 12:  return 1
    if hour < 18:  return 2
    return 3


# ===========================================================================
# Spatial feature SQL (mirrors 01_build_sensor_features.py)
# ===========================================================================
def _build_point_feature_sql(meta: dict) -> str:
    """Build the SQL template that returns ALL spatial features for an
    arbitrary lat/lng point. Mirrors the CTE-based query in
    01_build_sensor_features.py — radii and industry groupings come from
    the same metadata block, so training-time and inference-time features
    are guaranteed to use identical definitions.

    Parameter binding order: $1 = longitude, $2 = latitude.
    Note pg8000 paramstyle is "format" (%s); literal `%` characters in
    LIKE patterns must be doubled to `%%` so psycopg2/pg8000 doesn't
    interpret them as format specifiers. We do this when building the
    industry-prefix SQL fragment below.
    """
    R = meta["radius_definitions_m"]
    industry_groups = meta["industry_groups"]

    industry_lines: list[str] = []
    for group_name, prefixes in industry_groups.items():
        prefixes_sql = ", ".join(f"'{p}%%'" for p in prefixes)
        industry_lines.append(
            f"""        (SELECT COUNT(*) FROM business b, point p
              WHERE b.geom IS NOT NULL
                AND b.biz_industry_code LIKE ANY (ARRAY[{prefixes_sql}])
                AND ST_DWithin(b.geom::geography, p.geom, {R['businesses']}))
              AS business_{group_name}_count_{R['businesses']}m"""
        )
    industry_select = ",\n".join(industry_lines)

    return f"""
        WITH point AS (
            SELECT ST_SetSRID(ST_MakePoint(%s, %s), 4326)::geography AS geom
        )
        SELECT
        -- Lighting
        (SELECT COUNT(*) FROM street_light l, point p
          WHERE l.geom IS NOT NULL
            AND ST_DWithin(l.geom::geography, p.geom, {R['lights']}))
          AS light_count_{R['lights']}m,
        (SELECT COALESCE(SUM(l.light_lux_level), 0) FROM street_light l, point p
          WHERE l.geom IS NOT NULL
            AND ST_DWithin(l.geom::geography, p.geom, {R['lights']}))
          AS light_total_lux_{R['lights']}m,

        -- Amenities
        (SELECT COUNT(*) FROM public_toilet t, point p
          WHERE t.geom IS NOT NULL
            AND ST_DWithin(t.geom::geography, p.geom, {R['amenities']}))
          AS toilet_count_{R['amenities']}m,
        (SELECT COUNT(*) FROM drinking_fountain f, point p
          WHERE f.geom IS NOT NULL
            AND ST_DWithin(f.geom::geography, p.geom, {R['amenities']}))
          AS fountain_count_{R['amenities']}m,
        (SELECT COUNT(*) FROM support_service v, point p
          WHERE v.geom IS NOT NULL
            AND ST_DWithin(v.geom::geography, p.geom, {R['amenities']}))
          AS service_count_{R['amenities']}m,
        (SELECT COUNT(*) FROM street_furniture u, point p
          WHERE u.geom IS NOT NULL
            AND ST_DWithin(u.geom::geography, p.geom, {R['amenities']}))
          AS furniture_count_{R['amenities']}m,

        -- Bar Risk
        (SELECT COUNT(*) FROM bar_pub b, point p
          WHERE b.geom IS NOT NULL
            AND ST_DWithin(b.geom::geography, p.geom, {R['bars']}))
          AS bar_count_{R['bars']}m,
        (SELECT COALESCE(SUM(b.bar_patron_capacity), 0)::BIGINT FROM bar_pub b, point p
          WHERE b.geom IS NOT NULL
            AND b.bar_patron_capacity IS NOT NULL
            AND ST_DWithin(b.geom::geography, p.geom, {R['bars']}))
          AS bar_capacity_{R['bars']}m,

        -- Eyes-on-street: residential
        (SELECT COUNT(*) FROM residential_dwelling r, point p
          WHERE r.geom IS NOT NULL
            AND ST_DWithin(r.geom::geography, p.geom, {R['residences']}))
          AS residential_count_{R['residences']}m,
        (SELECT COALESCE(SUM(r.dwell_count), 0)::BIGINT FROM residential_dwelling r, point p
          WHERE r.geom IS NOT NULL
            AND r.dwell_count IS NOT NULL
            AND ST_DWithin(r.geom::geography, p.geom, {R['residences']}))
          AS residential_dwellings_{R['residences']}m,

        -- Eyes-on-street: business
        (SELECT COUNT(*) FROM business b, point p
          WHERE b.geom IS NOT NULL
            AND ST_DWithin(b.geom::geography, p.geom, {R['businesses']}))
          AS business_count_{R['businesses']}m,
{industry_select},

        -- Landmarks
        (SELECT COUNT(*) FROM landmark m, point p
          WHERE m.geom IS NOT NULL
            AND ST_DWithin(m.geom::geography, p.geom, {R['landmarks']}))
          AS landmark_count_{R['landmarks']}m
        FROM point;
    """


def _query_spatial_features(cur, lat: float, lng: float, meta: dict) -> dict:
    sql = _build_point_feature_sql(meta)
    cur.execute(sql, (lng, lat))
    row = cur.fetchone()
    col_names = [d[0] for d in cur.description]
    feats = {col_names[i]: row[i] for i in range(len(col_names))} if row else {}

    # Coerce pg8000's Decimal/None values to plain numerics
    for k, v in list(feats.items()):
        if v is None:
            feats[k] = 0
        elif hasattr(v, "as_tuple"):  # decimal.Decimal duck-type
            feats[k] = float(v)

    # Anchor distances — same set used at training; computed in Python so
    # we don't need ST_Distance round-trips.
    for name, latlng in meta["anchor_locations"].items():
        feats[f"dist_to_{name}_m"] = round(
            _haversine_m(lat, lng, latlng["lat"], latlng["lng"]), 1
        )
    return feats


def _query_nearest_sensor(cur, lat: float, lng: float) -> dict | None:
    """Returns the nearest active sensor and its distance in metres,
    or None if none reachable. Used for the comparison label and the
    coverage_quality flag."""
    cur.execute(
        """
        SELECT sensor_id,
               sensor_description,
               sensor_latitude,
               sensor_longitude,
               ST_Distance(
                   geom::geography,
                   ST_SetSRID(ST_MakePoint(%s, %s), 4326)::geography
               ) AS distance_m
          FROM pedestrian_sensor
         WHERE sensor_status = 'A'
           AND geom IS NOT NULL
         ORDER BY geom <-> ST_SetSRID(ST_MakePoint(%s, %s), 4326)
         LIMIT 1
        """,
        (lng, lat, lng, lat),
    )
    row = cur.fetchone()
    if row is None:
        return None
    return {
        "sensor_id":   int(row[0]),
        "description": row[1],
        "lat":         float(row[2]) if row[2] is not None else None,
        "lng":         float(row[3]) if row[3] is not None else None,
        "distance_m":  float(row[4]) if row[4] is not None else float("inf"),
    }


# ===========================================================================
# Per-dimension scoring functions (Tier 2)
# ===========================================================================
def score_crowd(predicted_count: float, baseline_p75: float) -> int:
    """Scale predicted count against the historical 75th-percentile for
    this (sensor, dow, hour). Predicted ≈ 80% of p75 → 100. Above that,
    capped. Below that, scaled linearly down to 0."""
    if baseline_p75 <= 0:
        # No baseline — use absolute thresholds (rough). 200 ped/hour ≈ 100.
        return _clip(predicted_count / 200 * 100)
    ratio = predicted_count / baseline_p75
    return _clip(ratio / CROWD_P75_TARGET * 100)


def score_lighting(features: dict, meta: dict) -> int:
    R = meta["radius_definitions_m"]["lights"]
    count = features.get(f"light_count_{R}m", 0)
    lux   = features.get(f"light_total_lux_{R}m", 0)
    count_score = min(100, count / LIGHT_COUNT_FOR_FULL_SCORE * 100)
    lux_score   = min(100, lux   / LIGHT_LUX_FOR_FULL_SCORE   * 100)
    return _clip((count_score + lux_score) / 2)


def score_amenities(features: dict, meta: dict) -> int:
    R = meta["radius_definitions_m"]["amenities"]
    toilets    = features.get(f"toilet_count_{R}m", 0)
    fountains  = features.get(f"fountain_count_{R}m", 0)
    services   = features.get(f"service_count_{R}m", 0)
    furniture  = features.get(f"furniture_count_{R}m", 0)
    weighted = (
        services  * 4.0
        + toilets   * 2.0
        + fountains * 1.0
        + furniture * 0.5
    )
    return _clip(weighted / AMENITY_WEIGHTED_FULL_SCORE * 100)


def score_eyes_on_street(features: dict, meta: dict) -> int:
    Rr = meta["radius_definitions_m"]["residences"]
    Rb = meta["radius_definitions_m"]["businesses"]
    res_count = features.get(f"residential_count_{Rr}m", 0)
    biz_count = features.get(f"business_count_{Rb}m", 0)
    res_score = min(100, math.log1p(res_count) * RES_LOG_SCALE)
    biz_score = min(100, math.log1p(biz_count) * BIZ_LOG_SCALE)
    return _clip((res_score + biz_score) / 2)


def score_bar_risk(features: dict, meta: dict, hour: int) -> int:
    """Returns 0–100 where 0 = no nearby bar pressure, 100 = max risk for
    this time of day. The scoring formula combines
    (5 × bar_count) + (capacity / 50) and then multiplies by a
    time-of-day factor that's near-zero during the day and 1.0 at night."""
    R = meta["radius_definitions_m"]["bars"]
    bar_count    = features.get(f"bar_count_{R}m", 0)
    bar_capacity = features.get(f"bar_capacity_{R}m", 0)

    if 6 <= hour < 18:
        tf = BAR_TIME_FACTOR_DAY
    elif 18 <= hour < 22:
        tf = BAR_TIME_FACTOR_EVENING
    else:
        tf = BAR_TIME_FACTOR_NIGHT

    raw = bar_count * 5 + bar_capacity / 50
    return _clip(raw * tf)


# ===========================================================================
# Weights
# ===========================================================================
def time_default_weights(hour: int) -> dict:
    if 6 <= hour < 18:
        return dict(WEIGHTS_DAY)
    if 18 <= hour < 22:
        return dict(WEIGHTS_EVENING)
    return dict(WEIGHTS_NIGHT)


def apply_user_preferences(default: dict, user_prefs: dict | None) -> dict:
    """Map user's (lighting, crowd, amenities, distance) sliders onto our
    5-dimension weight vector. `distance` is dropped (route-level only).
    Eyes-on-street and bar weights stay at their time-of-day default;
    the user's three remaining preferences scale to fill the remainder
    of the budget so all weights still sum to 1.0.

    If `user_prefs` is missing or sums to zero, the default weights are
    returned unchanged.
    """
    if not user_prefs:
        return default

    user_l = float(user_prefs.get("lighting",  0) or 0)
    user_c = float(user_prefs.get("crowd",     0) or 0)
    user_a = float(user_prefs.get("amenities", 0) or 0)
    user_total = user_l + user_c + user_a
    if user_total <= 0:
        return default

    fixed = default["eyes"] + default["bar"]
    available = 1.0 - fixed
    scale = available / user_total

    out = dict(default)
    out["lighting"]  = round(user_l * scale, 4)
    out["crowd"]     = round(user_c * scale, 4)
    out["amenities"] = round(user_a * scale, 4)
    return out


def compose_score(crowd: int, lighting: int, amenities: int, eyes: int,
                  bar_risk: int, weights: dict) -> int:
    """Weighted sum of the four positive dimensions plus (100 - bar_risk)
    so that more bar pressure subtracts from the score."""
    raw = (
        crowd     * weights["crowd"]
        + lighting  * weights["lighting"]
        + amenities * weights["amenities"]
        + eyes      * weights["eyes"]
        + (100 - bar_risk) * weights["bar"]
    )
    return _clip(raw)


# ===========================================================================
# Labels (human-readable for AC 3.4.3)
# ===========================================================================
def label_crowd(score: int) -> str:
    if score >= 70: return "High activity expected"
    if score >= 40: return "Moderate activity expected"
    if score > 0:   return "Low activity expected"
    return "Very low activity expected"


def label_lighting(score: int) -> str:
    if score >= 70: return "Well lit"
    if score >= 40: return "Moderately lit"
    if score > 0:   return "Limited lighting"
    return "No nearby lighting data"


def label_amenities(score: int) -> str:
    if score >= 70: return "Good amenity coverage"
    if score >= 40: return "Some amenities nearby"
    if score > 0:   return "Few amenities nearby"
    return "No amenities nearby"


def label_eyes(score: int) -> str:
    if score >= 70: return "Active surroundings"
    if score >= 40: return "Some surrounding activity"
    if score > 0:   return "Quiet surroundings"
    return "Very quiet surroundings"


def label_bar_risk(score: int, hour: int) -> str:
    if score >= 60:
        return "Many licensed venues — be alert at this hour"
    if score >= 30:
        return "Some licensed venues nearby"
    return "Few licensed venues"


def coverage_quality(distance_m: float | None) -> str:
    """How close is the nearest sensor that contributed signal to this
    point's prediction? Drives the dotted-vs-solid styling on the map
    per AC 3.5.2."""
    if distance_m is None:
        return "unavailable"
    if distance_m <= 100:
        return "measured"
    if distance_m <= 500:
        return "estimated"
    return "low_confidence"


def comparison_state(predicted_count: float, baseline: dict) -> tuple[str, str]:
    p25 = baseline.get("p25", 0)
    p75 = baseline.get("p75", 0)
    if p25 == 0 and p75 == 0:
        return "about_normal", "About normal for this time"
    if predicted_count < p25:
        return "quieter_than_usual", "Quieter than usual for this time"
    if predicted_count > p75:
        return "busier_than_usual", "Busier than usual for this time"
    return "about_normal", "About normal for this time"


# ===========================================================================
# Time parsing
# ===========================================================================
def _parse_time(ts: str) -> datetime | None:
    if not ts:
        return None
    if ts.lower() == "now":
        return datetime.now(MELBOURNE_TZ)
    try:
        dt = datetime.fromisoformat(ts)
    except ValueError:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=MELBOURNE_TZ)
    return dt


def _parse_user_weights(raw: str | None) -> dict | None:
    if not raw:
        return None
    try:
        obj = json.loads(raw)
        if isinstance(obj, dict):
            return {k.lower(): float(v) for k, v in obj.items()
                    if isinstance(v, (int, float))}
    except (json.JSONDecodeError, ValueError, TypeError):
        pass
    return None


def _within_com_bbox(lat: float, lng: float) -> bool:
    return (COM_BBOX["min_lat"] <= lat <= COM_BBOX["max_lat"]
            and COM_BBOX["min_lng"] <= lng <= COM_BBOX["max_lng"])


# ===========================================================================
# Core prediction
# ===========================================================================
def predict_for_time(
    target_dt: datetime,
    lat: float,
    lng: float,
    user_prefs: dict | None = None,
) -> dict:
    """Compute a comfort score + breakdown for the (lat, lng, target_dt) triple.

    Returns the JSON-serialisable dict that becomes one element of the
    response body."""
    is_now = (
        target_dt.replace(microsecond=0)
        == datetime.now(MELBOURNE_TZ).replace(microsecond=0)
    )

    # Out-of-bounds short circuit (AC 3.5.4)
    if not _within_com_bbox(lat, lng):
        return {
            "target_time":     target_dt.isoformat(),
            "is_predicted":    not is_now,
            "comfort_score":   0,
            "insufficient_data": True,
            "explanation":     "We don't have enough data for this area "
                               "(outside City of Melbourne).",
            "disclaimer":      "Predictions only available within the "
                               "City of Melbourne municipal boundary.",
        }

    meta      = _load_features_meta()
    model     = _load_model()
    baselines = _load_baselines()

    conn = _db_connect()
    cur  = conn.cursor()
    try:
        features    = _query_spatial_features(cur, lat, lng, meta)
        nearest     = _query_nearest_sensor(cur, lat, lng)
    finally:
        cur.close()

    # Build the model input vector in the exact column order Phase 3 used.
    temporal = {
        "hour":        target_dt.hour,
        "day_of_week": target_dt.weekday(),
        "month":       target_dt.month,
        "is_weekend":  1 if target_dt.weekday() >= 5 else 0,
        "season":      _season(target_dt.month),
        "part_of_day": _part_of_day(target_dt.hour),
    }
    feature_columns = _feature_columns  # set by _load_features_meta
    row = []
    for col in feature_columns:
        if col in features:
            row.append(float(features[col]))
        elif col in temporal:
            row.append(float(temporal[col]))
        else:
            row.append(0.0)
    X = np.array([row], dtype=np.float32)

    predicted_count = max(0.0, float(model.predict(X)[0]))

    # Baseline lookup for comparison label (use nearest sensor's baseline)
    if nearest:
        bkey = (nearest["sensor_id"], target_dt.weekday(), target_dt.hour)
        baseline = baselines.get(bkey, {"median": 0, "p25": 0, "p75": 0})
    else:
        baseline = {"median": 0, "p25": 0, "p75": 0}

    # Tier 2 dimension scores
    crowd_s     = score_crowd(predicted_count, baseline.get("p75", 0))
    light_s     = score_lighting(features, meta)
    amen_s      = score_amenities(features, meta)
    eyes_s      = score_eyes_on_street(features, meta)
    bar_risk_s  = score_bar_risk(features, meta, target_dt.hour)

    weights_default = time_default_weights(target_dt.hour)
    weights_applied = apply_user_preferences(weights_default, user_prefs)

    final = compose_score(crowd_s, light_s, amen_s, eyes_s, bar_risk_s, weights_applied)

    cmp_state, cmp_label = comparison_state(predicted_count, baseline)
    cov                  = coverage_quality(nearest["distance_m"] if nearest else None)

    Rl = meta["radius_definitions_m"]["lights"]
    Ra = meta["radius_definitions_m"]["amenities"]
    Rb = meta["radius_definitions_m"]["bars"]
    Rr = meta["radius_definitions_m"]["residences"]
    Rbz = meta["radius_definitions_m"]["businesses"]

    breakdown = {
        "crowd": {
            "score":           crowd_s,
            "label":           label_crowd(crowd_s),
            "predicted_count": int(round(predicted_count)),
            "baseline_p25":    int(round(baseline.get("p25", 0))),
            "baseline_median": int(round(baseline.get("median", 0))),
            "baseline_p75":    int(round(baseline.get("p75", 0))),
            "data_source": (
                f"ML estimate" if not nearest
                else f"ML estimate, calibrated against sensor "
                     f"{nearest['sensor_id']} ({int(round(nearest['distance_m']))}m away)"
            ),
        },
        "lighting": {
            "score":         light_s,
            "label":         label_lighting(light_s),
            "light_count":   int(features.get(f"light_count_{Rl}m", 0)),
            "total_lux":     round(float(features.get(f"light_total_lux_{Rl}m", 0)), 1),
            "data_source":   f"{int(features.get(f'light_count_{Rl}m', 0))} lights within {Rl}m",
        },
        "amenities": {
            "score":           amen_s,
            "label":           label_amenities(amen_s),
            "toilet_count":    int(features.get(f"toilet_count_{Ra}m", 0)),
            "fountain_count":  int(features.get(f"fountain_count_{Ra}m", 0)),
            "service_count":   int(features.get(f"service_count_{Ra}m", 0)),
            "furniture_count": int(features.get(f"furniture_count_{Ra}m", 0)),
            "data_source":     f"Counts within {Ra}m",
        },
        "eyes_on_street": {
            "score":              eyes_s,
            "label":              label_eyes(eyes_s),
            "residential_count":  int(features.get(f"residential_count_{Rr}m", 0)),
            "residential_dwellings": int(features.get(f"residential_dwellings_{Rr}m", 0)),
            "business_count":     int(features.get(f"business_count_{Rbz}m", 0)),
            "data_source":        f"Residences + businesses within {max(Rr, Rbz)}m",
        },
        "bar_risk": {
            "score":           bar_risk_s,
            "label":           label_bar_risk(bar_risk_s, target_dt.hour),
            "bar_count":       int(features.get(f"bar_count_{Rb}m", 0)),
            "bar_capacity":    int(features.get(f"bar_capacity_{Rb}m", 0)),
            "time_factor":     "day"     if 6 <= target_dt.hour < 18
                                else "evening" if 18 <= target_dt.hour < 22
                                else "night",
            "data_source":     f"{int(features.get(f'bar_count_{Rb}m', 0))} bars within {Rb}m, "
                               f"weighted by hour-of-day risk",
        },
    }

    explanation_parts = []
    if light_s < 40:
        explanation_parts.append("limited lighting on this stretch")
    if amen_s < 40:
        explanation_parts.append("few amenities nearby")
    if eyes_s < 40:
        explanation_parts.append("quiet surroundings (few residents/businesses)")
    if bar_risk_s >= 60:
        explanation_parts.append("nearby bars increase late-night risk")
    if not explanation_parts:
        if final >= 70:
            explanation = "Good coverage on lighting, amenities, and surrounding activity."
        else:
            explanation = "Conditions are mixed — check the breakdown for what's driving the score."
    else:
        explanation = "Score reduced because: " + "; ".join(explanation_parts) + "."

    return {
        "target_time":      target_dt.isoformat(),
        "is_predicted":     not is_now,
        "comfort_score":    final,
        "score":            final,  # alias retained for older callers
        "breakdown":        breakdown,
        "weights_applied":  {k: round(v, 4) for k, v in weights_applied.items()},
        "weights_default":  {k: round(v, 4) for k, v in weights_default.items()},
        # Back-compat block for the iteration-1 frontend (PredictionPanel
        # currently reads activity_detail.*). Phase 6 will adapt the UI to
        # the breakdown above; until then this keeps the old UI functional.
        "activity_detail": {
            "predicted_pedestrians": int(round(predicted_count)),
            "baseline_median":       int(round(baseline.get("median", 0))),
            "comparison":            cmp_state,
            "comparison_label":      cmp_label,
        },
        "comparison":            cmp_state,
        "comparison_label":      cmp_label,
        "nearest_sensor":        nearest,
        "coverage_quality":      cov,
        "explanation":           explanation,
        "insufficient_data":     False,
        "disclaimer": (
            "Predicted conditions based on historical patterns and the "
            "surrounding environment. Actual conditions may vary."
        ),
    }


# ===========================================================================
# HTTP plumbing
# ===========================================================================
def _ok(body: dict) -> dict:
    return {
        "statusCode": 200,
        "headers":    CORS_HEADERS,
        "body":       json.dumps(body, default=str),
    }


def _bad_request(message: str) -> dict:
    return {
        "statusCode": 400,
        "headers":    CORS_HEADERS,
        "body":       json.dumps({"error": message}),
    }


def _server_error(message: str) -> dict:
    return {
        "statusCode": 500,
        "headers":    CORS_HEADERS,
        "body":       json.dumps({"error": message}),
    }


def lambda_handler(event, context):
    # Handle CORS preflight without touching the DB
    if (event.get("requestContext", {}).get("http", {}).get("method", "GET")) == "OPTIONS":
        return {"statusCode": 204, "headers": CORS_HEADERS, "body": ""}

    params = event.get("queryStringParameters") or {}

    # ---- lat / lng ------------------------------------------------------
    lat_raw, lng_raw = params.get("lat"), params.get("lng")
    if lat_raw is None or lng_raw is None:
        return _bad_request("lat and lng query parameters are required")
    try:
        lat = float(lat_raw)
        lng = float(lng_raw)
    except ValueError:
        return _bad_request("lat and lng must be numeric")

    # ---- user preference weights (optional) -----------------------------
    user_prefs = _parse_user_weights(params.get("weights"))

    # ---- target_time / target_times --------------------------------------
    target_times_raw = params.get("target_times")
    target_time_raw  = params.get("target_time")

    try:
        if target_times_raw:
            time_strings = [t.strip() for t in target_times_raw.split(",") if t.strip()]
            if len(time_strings) < 2:
                return _bad_request("target_times must contain at least 2 timestamps")
            if len(time_strings) > 6:
                return _bad_request("Maximum 6 time slots for comparison")
            results = []
            for ts in time_strings:
                dt = _parse_time(ts)
                if dt is None:
                    return _bad_request(f"Invalid time format: {ts}")
                results.append(predict_for_time(dt, lat, lng, user_prefs))
            return _ok({"comparison": results})

        elif target_time_raw:
            dt = _parse_time(target_time_raw)
            if dt is None:
                return _bad_request(f"Invalid time format: {target_time_raw}")
            return _ok({"prediction": predict_for_time(dt, lat, lng, user_prefs)})

        else:
            return _bad_request("target_time or target_times is required")

    except Exception as exc:
        return _server_error(f"{type(exc).__name__}: {exc}")
