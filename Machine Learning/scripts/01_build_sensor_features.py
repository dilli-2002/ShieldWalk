"""
ShieldWalk Tier 0 — Per-sensor environmental feature extraction (Epic 3)
=========================================================================

For every active pedestrian sensor, compute a fixed-radius "environmental
context" vector by querying the RDS database directly. Output is a JSON file
consumed by the Tier 1 training pipeline (02_train_ped_predictor.py) and by
the prediction Lambda at inference time, so that the radii used at training
exactly match the radii used at runtime.

Why per-sensor and radius-based (not block-based)
-------------------------------------------------
ShieldWalk scores at street/section granularity (see get-customised-routes
which scores each section of a route via min_distance_to_polyline against
features in radius `*_CORRIDOR_M`). Block-level aggregates would lose the
intra-block variation we need: two streets in the same CLUE block can have
quite different lighting/business density. By computing features as a
function of (lat, lng) with fixed radii, we get a model whose predictions
genuinely vary point-to-point — including for points far from any sensor
(US 3.5).

Why 137 sensors fixed at training time
--------------------------------------
The model trains on the historical data of these 137 sensors. Their spatial
features are constant (the sensors don't move), so we compute them once and
cache to JSON. Inference for arbitrary (lat, lng) re-runs the same SQL
template against the query point — radius semantics are identical, so the
model sees feature vectors drawn from the same distribution it was trained
on.

What this script outputs
------------------------
`Machine Learning/Models/sensor_features.json`:
  {
    "metadata": {
      "generated_at":          "2026-05-02T18:30:00+10:00",
      "radius_definitions_m":  { ... },        # radii used per dimension
      "anchor_locations":      { ... },        # CBD landmarks for distance feats
      "feature_columns":       [ ... ],        # ordered list of feature names
      "industry_groups":       { ... },        # ANZSIC4 prefix lists used
      "sensor_count":          137
    },
    "sensors": {
      "<sensor_id>": {
        "sensor_id":   1,
        "lat":         -37.8135,
        "lng":         144.9651,
        "<feature>":   <value>,
        ...
      },
      ...
    }
  }

Usage
-----
    export DB_HOST=...
    export DB_PORT=5432
    export DB_NAME=shieldwalk
    export DB_USER=Zora
    export DB_PASSWORD=...
    python "Machine Learning/scripts/01_build_sensor_features.py"

This script reads ONLY (SELECT) from RDS — it never writes back. Safe to
re-run; each run overwrites sensor_features.json with the latest snapshot.
"""

from __future__ import annotations

import json
import math
import os
import sys
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

import psycopg2
import psycopg2.extras


# ===========================================================================
# Paths & constants — KEEP IN SYNC WITH THE LAMBDA
# ===========================================================================
HERE        = Path(__file__).resolve().parent
MODEL_DIR   = HERE.parent / "Models"
OUTPUT_PATH = MODEL_DIR / "sensor_features.json"

MELBOURNE_TZ = ZoneInfo("Australia/Melbourne")

# --- Radius definitions (metres) -------------------------------------------
# Each dimension has its own radius reflecting how far away that feature
# meaningfully affects the walking experience. These MUST match the values
# the prediction Lambda uses at runtime — the lambda reads them from the
# metadata block of the output JSON to enforce that.
RADIUS_M = {
    "lights":        150,   # streetlight illumination is local
    "amenities":     250,   # toilets / fountains / services / furniture
    "bars":          200,   # bar-related risk falls off quickly
    "businesses":    250,   # commercial activity / "eyes on street"
    "residences":    250,   # residential density / "eyes on street"
    "landmarks":     500,   # landmarks attract ped flow from further away
}

# --- Anchor locations -----------------------------------------------------
# The model gets straight-line distance to each anchor as a feature so it
# can learn "near major hub" patterns even where sensors are sparse.
# Lat / lng pairs in WGS84.
ANCHORS = {
    "melbourne_central":         (-37.8104, 144.9628),  # train + retail hub (Mia's destination per Customer Journey)
    "flinders_street_station":   (-37.8183, 144.9671),  # main rail terminal
    "bourke_street_mall":        (-37.8136, 144.9648),  # peak pedestrian corridor
    "queen_victoria_market":     (-37.8076, 144.9568),  # tourist + market hub
}

# --- ANZSIC4 industry groupings -------------------------------------------
# We aggregate businesses into a few high-signal categories rather than
# using all 600+ ANZSIC4 codes (overfit risk + sparse data). Codes are
# matched by string prefix on biz_industry_code (which is TEXT in the DB).
INDUSTRY_GROUPS = {
    # Cafes/restaurants/takeaway/catering — "warm" foot traffic generators
    "food_beverage": ("4511", "4512", "4513"),
    # Retail trade (ANZSIC4 division G covers 39xx-43xx in 4-digit form)
    "retail":        ("39", "41", "42", "43"),
    # Pubs, taverns, bars, clubs (also covered by bar_pub table, but useful
    # to know unfiltered density of licensed venues for "Bar Risk" cross-check)
    "licensed":      ("4520", "4521", "4530"),
    # Accommodation (hotels / hostels) — tend to keep streets active at night
    "accommodation": ("4400", "4401", "4402"),
}

REQUIRED_ENV = ("DB_HOST", "DB_PORT", "DB_NAME", "DB_USER", "DB_PASSWORD")


# ===========================================================================
# Logging helpers
# ===========================================================================
def _section(title: str) -> None:
    bar = "=" * 64
    print()
    print(bar)
    print(f"  {title}")
    print(bar)


def _log(msg: str) -> None:
    print(f"  {msg}")


def _ok(msg: str) -> None:
    print(f"  ✓ {msg}")


# ===========================================================================
# DB
# ===========================================================================
def _connect():
    missing = [k for k in REQUIRED_ENV if not os.environ.get(k)]
    if missing:
        raise SystemExit(
            "ERROR: missing env vars: " + ", ".join(missing)
            + "\nSet them and re-run."
        )
    return psycopg2.connect(
        host=os.environ["DB_HOST"],
        port=int(os.environ["DB_PORT"]),
        dbname=os.environ["DB_NAME"],
        user=os.environ["DB_USER"],
        password=os.environ["DB_PASSWORD"],
        connect_timeout=15,
    )


def _ensure_required_geoms(cur) -> None:
    """Fail fast if 00_db_migration hasn't been run yet (geom missing)."""
    cur.execute(
        """
        SELECT f_table_name
          FROM geometry_columns
         WHERE f_table_schema = 'public'
           AND f_geometry_column = 'geom'
        """
    )
    have = {r[0] for r in cur.fetchall()}
    needed = {
        # tables this script SELECTs from in spatial mode
        "pedestrian_sensor", "street_light", "public_toilet", "drinking_fountain",
        "street_furniture", "support_service", "landmark",
        # tables that gained geom in 00_db_migration
        "bar_pub", "business", "residential_dwelling",
    }
    missing = needed - have
    if missing:
        raise RuntimeError(
            f"Missing geom on tables: {sorted(missing)}. "
            f"Run 00_db_migration.py first."
        )
    _ok(f"All {len(needed)} required geom columns present")


# ===========================================================================
# Math
# ===========================================================================
def _haversine_m(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    """Great-circle distance in metres — used for anchor distances."""
    R = 6_371_000.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlmb = math.radians(lng2 - lng1)
    a = (math.sin(dphi / 2) ** 2
         + math.cos(p1) * math.cos(p2) * math.sin(dlmb / 2) ** 2)
    return 2 * R * math.asin(min(1.0, math.sqrt(a)))


# ===========================================================================
# Per-sensor feature query
# ===========================================================================
def _build_feature_sql() -> str:
    """
    Build the single SQL template that returns ALL spatial features for one
    sensor in one round-trip. Using a CTE for the sensor row + scalar
    sub-selects against each feature table. PostGIS does spatial-index
    lookups via ST_DWithin on the geography type, which uses metres.

    Parameter binding order:
      $1 = sensor_id
    """
    # Build per-industry-group business counts dynamically so the column
    # names match INDUSTRY_GROUPS keys.
    industry_select_lines = []
    for group_name, prefixes in INDUSTRY_GROUPS.items():
        # Use ANY with a list of prefixes; biz_industry_code is TEXT.
        prefixes_sql = ", ".join(f"'{p}%%'" for p in prefixes)
        industry_select_lines.append(
            f"  (SELECT COUNT(*) FROM business b, sensor s\n"
            f"   WHERE b.biz_industry_code LIKE ANY (ARRAY[{prefixes_sql}])\n"
            f"     AND ST_DWithin(b.geom::geography, s.geom::geography, "
            f"{RADIUS_M['businesses']})) AS business_{group_name}_count_{RADIUS_M['businesses']}m"
        )
    industry_select = ",\n".join(industry_select_lines)

    return f"""
        WITH sensor AS (
            SELECT geom, sensor_latitude AS lat, sensor_longitude AS lng
              FROM pedestrian_sensor
             WHERE sensor_id = %s
        )
        SELECT
          -- ----- Lighting -----
          (SELECT COUNT(*) FROM street_light l, sensor s
           WHERE l.geom IS NOT NULL
             AND ST_DWithin(l.geom::geography, s.geom::geography, {RADIUS_M['lights']}))
              AS light_count_{RADIUS_M['lights']}m,
          (SELECT COALESCE(SUM(l.light_lux_level), 0) FROM street_light l, sensor s
           WHERE l.geom IS NOT NULL
             AND ST_DWithin(l.geom::geography, s.geom::geography, {RADIUS_M['lights']}))
              AS light_total_lux_{RADIUS_M['lights']}m,

          -- ----- Amenities (toilets / fountains / services / furniture) -----
          (SELECT COUNT(*) FROM public_toilet p, sensor s
           WHERE p.geom IS NOT NULL
             AND ST_DWithin(p.geom::geography, s.geom::geography, {RADIUS_M['amenities']}))
              AS toilet_count_{RADIUS_M['amenities']}m,
          (SELECT COUNT(*) FROM drinking_fountain f, sensor s
           WHERE f.geom IS NOT NULL
             AND ST_DWithin(f.geom::geography, s.geom::geography, {RADIUS_M['amenities']}))
              AS fountain_count_{RADIUS_M['amenities']}m,
          (SELECT COUNT(*) FROM support_service v, sensor s
           WHERE v.geom IS NOT NULL
             AND ST_DWithin(v.geom::geography, s.geom::geography, {RADIUS_M['amenities']}))
              AS service_count_{RADIUS_M['amenities']}m,
          (SELECT COUNT(*) FROM street_furniture u, sensor s
           WHERE u.geom IS NOT NULL
             AND ST_DWithin(u.geom::geography, s.geom::geography, {RADIUS_M['amenities']}))
              AS furniture_count_{RADIUS_M['amenities']}m,

          -- ----- Bar Risk -----
          (SELECT COUNT(*) FROM bar_pub b, sensor s
           WHERE b.geom IS NOT NULL
             AND ST_DWithin(b.geom::geography, s.geom::geography, {RADIUS_M['bars']}))
              AS bar_count_{RADIUS_M['bars']}m,
          (SELECT COALESCE(SUM(b.bar_patron_capacity), 0)::BIGINT FROM bar_pub b, sensor s
           WHERE b.geom IS NOT NULL
             AND b.bar_patron_capacity IS NOT NULL
             AND ST_DWithin(b.geom::geography, s.geom::geography, {RADIUS_M['bars']}))
              AS bar_capacity_{RADIUS_M['bars']}m,

          -- ----- Eyes-on-street: residential -----
          (SELECT COUNT(*) FROM residential_dwelling r, sensor s
           WHERE r.geom IS NOT NULL
             AND ST_DWithin(r.geom::geography, s.geom::geography, {RADIUS_M['residences']}))
              AS residential_count_{RADIUS_M['residences']}m,
          (SELECT COALESCE(SUM(r.dwell_count), 0)::BIGINT FROM residential_dwelling r, sensor s
           WHERE r.geom IS NOT NULL
             AND r.dwell_count IS NOT NULL
             AND ST_DWithin(r.geom::geography, s.geom::geography, {RADIUS_M['residences']}))
              AS residential_dwellings_{RADIUS_M['residences']}m,

          -- ----- Eyes-on-street: business density (total + by industry) -----
          (SELECT COUNT(*) FROM business b, sensor s
           WHERE b.geom IS NOT NULL
             AND ST_DWithin(b.geom::geography, s.geom::geography, {RADIUS_M['businesses']}))
              AS business_count_{RADIUS_M['businesses']}m,
{industry_select},

          -- ----- Landmarks -----
          (SELECT COUNT(*) FROM landmark m, sensor s
           WHERE m.geom IS NOT NULL
             AND ST_DWithin(m.geom::geography, s.geom::geography, {RADIUS_M['landmarks']}))
              AS landmark_count_{RADIUS_M['landmarks']}m
        FROM sensor;
    """


def _query_sensor_features(cur, sensor_id: int) -> dict:
    cur.execute(_build_feature_sql(), (sensor_id,))
    row = cur.fetchone()
    if row is None:
        # Sensor exists in our list but has no geom (shouldn't happen if
        # setup_postgis.py was run); return None so caller can skip.
        return {}
    return dict(row)


# ===========================================================================
# Main
# ===========================================================================
def main() -> None:
    _section("ShieldWalk Tier 0 — Per-sensor feature extraction")
    _log(f"Output: {OUTPUT_PATH}")
    MODEL_DIR.mkdir(parents=True, exist_ok=True)

    _section("1. Connecting to RDS")
    conn = _connect()
    cur  = conn.cursor()
    cur.execute("SELECT current_database(), version()")
    db_name, server_version = cur.fetchone()
    _ok(f"Connected to '{db_name}' as '{os.environ['DB_USER']}'"
        f" ({server_version.split(',')[0]})")
    _ensure_required_geoms(cur)

    _section("2. Loading active sensors")
    cur.execute(
        """
        SELECT sensor_id, sensor_latitude, sensor_longitude
          FROM pedestrian_sensor
         WHERE sensor_status = 'A'
           AND sensor_latitude IS NOT NULL
           AND sensor_longitude IS NOT NULL
           AND geom IS NOT NULL
         ORDER BY sensor_id
        """
    )
    sensors = cur.fetchall()
    _ok(f"Loaded {len(sensors)} active sensors with geometry")

    if len(sensors) == 0:
        raise RuntimeError(
            "No active sensors found — verify pedestrian_sensor.sensor_status"
            " values and that setup_postgis.py populated the geom column."
        )

    _section("3. Computing per-sensor features")
    # Use a DictCursor for the per-sensor query so we can address columns by name.
    feat_cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)

    sensors_out: dict[str, dict] = {}
    feature_columns_seen: list[str] | None = None

    for i, (sensor_id, lat, lng) in enumerate(sensors, start=1):
        feats = _query_sensor_features(feat_cur, sensor_id)
        if not feats:
            _log(f"  ⚠ sensor {sensor_id}: no row returned, skipping")
            continue

        # Anchor distances (computed in Python from the sensor's lat/lng).
        for anchor_name, (a_lat, a_lng) in ANCHORS.items():
            feats[f"dist_to_{anchor_name}_m"] = round(
                _haversine_m(float(lat), float(lng), a_lat, a_lng), 1
            )

        feats["sensor_id"] = int(sensor_id)
        feats["lat"]       = float(lat)
        feats["lng"]       = float(lng)

        # Coerce all numeric values to plain float/int (psycopg2 returns
        # Decimal for some aggregates, which json can't serialise).
        for k, v in list(feats.items()):
            if v is None:
                feats[k] = 0
            elif hasattr(v, "as_tuple"):  # Decimal duck-type
                feats[k] = float(v)

        sensors_out[str(int(sensor_id))] = feats

        if feature_columns_seen is None:
            # Capture column order from the first sensor (excluding metadata
            # keys we add ourselves).
            feature_columns_seen = [
                k for k in feats.keys()
                if k not in ("sensor_id", "lat", "lng")
            ]

        if i % 20 == 0 or i == len(sensors):
            print(f"\r    processed {i:>3}/{len(sensors)} sensors", end="", flush=True)

    print()
    feat_cur.close()
    cur.close()
    conn.close()

    if feature_columns_seen is None:
        raise RuntimeError("No sensors yielded features — aborting.")

    _section("4. Writing sensor_features.json")
    payload = {
        "metadata": {
            "generated_at":          datetime.now(MELBOURNE_TZ).isoformat(timespec="seconds"),
            "radius_definitions_m":  RADIUS_M,
            "anchor_locations":      {k: {"lat": v[0], "lng": v[1]} for k, v in ANCHORS.items()},
            "industry_groups":       {k: list(v) for k, v in INDUSTRY_GROUPS.items()},
            "feature_columns":       feature_columns_seen,
            "sensor_count":          len(sensors_out),
        },
        "sensors": sensors_out,
    }
    OUTPUT_PATH.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    size_kb = OUTPUT_PATH.stat().st_size / 1024
    _ok(f"Wrote {len(sensors_out)} sensors × {len(feature_columns_seen)} features"
        f" → {OUTPUT_PATH.name} ({size_kb:.1f} KB)")

    _section("5. Sanity summary")
    # Quick per-feature non-zero coverage so we catch obvious data gaps.
    for col in feature_columns_seen:
        non_zero = sum(1 for s in sensors_out.values() if s.get(col, 0) and s[col] > 0)
        pct = non_zero / len(sensors_out) * 100
        marker = "✓" if non_zero > 0 else "⚠"
        _log(f"  {marker} {col:<55s} non-zero in {non_zero:>3}/{len(sensors_out)} sensors ({pct:.0f}%)")

    _section("✅ Tier 0 done")
    _log("Next: 02_train_ped_predictor.py (Phase 3) trains LightGBM with these features.")


if __name__ == "__main__":
    try:
        main()
    except SystemExit:
        raise
    except Exception as exc:
        print(f"\n  ✗ Error: {exc}", file=sys.stderr)
        sys.exit(1)
