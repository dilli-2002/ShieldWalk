"""
ShieldWalk Tier 1 — Pedestrian count predictor (LightGBM, Epic 3)
==================================================================

Trains a LightGBM regressor that predicts the pedestrian count for any
(lat, lng, time) inside the City of Melbourne — including streets that
have no dedicated sensor (US 3.5).

Reads ONLY from RDS — no local CSVs touched.

Architecture rationale
----------------------
The model is deliberately built to *not* depend on lag features
(prev_hour_count, prev_day_same_hour, prev_week_same_hour). Iteration 1
trained with these and got nice-looking train/test metrics, but at
inference time those values are unknown for any street that doesn't have
a sensor — exactly the streets we care most about. The previous code
papered over this by substituting baseline medians, which is a textbook
train/serve skew: at training the model saw real noisy lag values, at
serving it sees smoothed medians. Predictions degrade silently.

This pipeline trains on what's actually available at inference: the
sensor's spatial-context features (which depend only on the sensor's
location, computed once by 01_build_sensor_features.py) plus temporal
features derived from the timestamp. The Lambda will compute the same
spatial features for arbitrary (lat, lng) on demand, so what the model
sees at training and serving is identical in distribution.

Why we drop these iteration-1 features
--------------------------------------
- year:       the data only spans 2024-03 → 2026-03 (3 distinct years).
              Tree models can't extrapolate continuous features outside
              their training range.
- covid_flag: always 0 inside the data range. Constant feature, useless.
- sensor_id_encoded: locks the model to known sensors. Defeats US 3.5.
- prev_*_count: see "Architecture rationale" above.

Outputs
-------
  Machine Learning/Models/lgbm_ped_model.txt
      LightGBM Booster saved with .save_model(); load via Booster(model_file=...)

  Machine Learning/Models/sensor_baselines.csv
      (sensor_id, day_of_week, hour) → median, p25, p75, count
      Used by the prediction Lambda for the "busier/quieter than usual"
      comparison (US 3.3) and as a fallback when ML output is suspicious.

  Machine Learning/Outputs/feature_importance.csv
      Sorted gain-based importance of every feature column.

  Machine Learning/Outputs/test_predictions.csv
      Sample of held-out (sensor, timestamp, actual, predicted) rows for
      manual sanity-check.

  Machine Learning/Outputs/training_metrics.json
      Train/val/test MAE & RMSE plus dataset sizes and run params.

Usage
-----
    export DB_HOST=...
    export DB_PORT=5432
    export DB_NAME=shieldwalk
    export DB_USER=Zora
    export DB_PASSWORD=...
    python "Machine Learning/scripts/02_train_ped_predictor.py"

Prerequisites
-------------
- 00_db_migration.py applied (geom on bar_pub / business / residential_dwelling).
- 01_build_sensor_features.py run (sensor_features.json present).
- pip install pandas numpy lightgbm psycopg2-binary scikit-learn
"""

from __future__ import annotations

import json
import os
import sys
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

import numpy as np
import pandas as pd
import psycopg2

import lightgbm as lgb
from sklearn.metrics import mean_absolute_error, mean_squared_error


# ===========================================================================
# Paths & constants
# ===========================================================================
HERE        = Path(__file__).resolve().parent
ML_ROOT     = HERE.parent
MODEL_DIR   = ML_ROOT / "Models"
OUTPUT_DIR  = ML_ROOT / "Outputs"

SENSOR_FEATURES_PATH = MODEL_DIR / "sensor_features.json"
MODEL_OUT_PATH       = MODEL_DIR / "lgbm_ped_model.txt"
BASELINES_OUT_PATH   = MODEL_DIR / "sensor_baselines.csv"
FEATURE_IMP_PATH     = OUTPUT_DIR / "feature_importance.csv"
TEST_PRED_PATH       = OUTPUT_DIR / "test_predictions.csv"
METRICS_PATH         = OUTPUT_DIR / "training_metrics.json"

MELBOURNE_TZ = ZoneInfo("Australia/Melbourne")

# Time-based split (data range 2024-03-29 → 2026-03-28).
# The split is fixed (not configurable) so the model card numbers are
# always reproducible — comparing two training runs is meaningful.
TRAIN_END_EXCLUSIVE = "2025-10-01"  # train < this date
VAL_END_EXCLUSIVE   = "2026-01-01"  # val < this date and >= TRAIN_END
# Test = >= VAL_END_EXCLUSIVE

# LightGBM hyperparameters — chosen for the data scale (~1.5M rows,
# ~30 spatial + 6 temporal features). Conservative regularisation to
# avoid memorising sensor-specific quirks; we want spatial generalisation.
LGB_PARAMS = {
    "objective":        "regression",
    "metric":           ["mae", "rmse"],
    "learning_rate":    0.05,
    "num_leaves":       63,
    "min_data_in_leaf": 50,
    "feature_fraction": 0.8,
    "bagging_fraction": 0.8,
    "bagging_freq":     5,
    "lambda_l2":        1.0,
    "verbose":          -1,
}
NUM_BOOST_ROUND   = 2000
EARLY_STOP_ROUNDS = 50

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


# ===========================================================================
# Feature loading & engineering
# ===========================================================================
def _load_sensor_features() -> tuple[pd.DataFrame, list[str], dict]:
    """
    Read sensor_features.json (output of Phase 2) and return:
      - DataFrame of features, indexed by sensor_id
      - list of feature column names
      - the metadata dict
    """
    if not SENSOR_FEATURES_PATH.exists():
        raise SystemExit(
            f"ERROR: {SENSOR_FEATURES_PATH} not found.\n"
            "Run 01_build_sensor_features.py (Phase 2) first."
        )
    payload = json.loads(SENSOR_FEATURES_PATH.read_text(encoding="utf-8"))
    metadata = payload["metadata"]
    sensors  = payload["sensors"]
    feature_columns = metadata["feature_columns"]

    rows = []
    for sid_str, feats in sensors.items():
        row = {"sensor_id": int(sid_str)}
        for col in feature_columns:
            row[col] = feats.get(col, 0)
        rows.append(row)

    df = pd.DataFrame(rows).set_index("sensor_id")
    _ok(f"Loaded {len(df)} sensors × {len(feature_columns)} spatial features"
        f" (generated {metadata['generated_at']})")
    return df, feature_columns, metadata


def _season_from_month(m: int) -> int:
    """Melbourne seasons: Summer=1 (Dec-Feb), Autumn=2 (Mar-May),
    Winter=3 (Jun-Aug), Spring=4 (Sep-Nov)."""
    if m in (12, 1, 2):  return 1
    if m in (3, 4, 5):   return 2
    if m in (6, 7, 8):   return 3
    return 4


def _part_of_day(h: int) -> int:
    """Coarse time-of-day bucket: 0=night(0-5), 1=morning(6-11),
    2=afternoon(12-17), 3=evening(18-23)."""
    if h < 6:   return 0
    if h < 12:  return 1
    if h < 18:  return 2
    return 3


def _add_temporal_features(df: pd.DataFrame) -> pd.DataFrame:
    """Add hour / day_of_week / month / is_weekend / season / part_of_day
    columns derived from hourly_date + hourly_hour."""
    df = df.copy()
    df["hourly_date"] = pd.to_datetime(df["hourly_date"])

    df["hour"]        = df["hourly_hour"].astype(int)
    df["day_of_week"] = df["hourly_date"].dt.dayofweek.astype(int)
    df["month"]       = df["hourly_date"].dt.month.astype(int)
    df["is_weekend"]  = (df["day_of_week"] >= 5).astype(int)
    df["season"]      = df["month"].apply(_season_from_month).astype(int)
    df["part_of_day"] = df["hour"].apply(_part_of_day).astype(int)

    return df


def _load_pedestrian_history(conn, sensor_ids: list[int]) -> pd.DataFrame:
    """
    Pull the entire ped_count_hourly table joined with active sensors.
    ~1.47M rows × small columns ≈ 100-150MB pandas — fits comfortably
    in any laptop's memory.
    """
    _log("Querying ped_count_hourly (this can take 60-90s on first run)...")
    sql = """
        SELECT
            h.hourly_sensor_id  AS sensor_id,
            h.hourly_date,
            h.hourly_hour,
            h.hourly_total_count
          FROM ped_count_hourly h
          JOIN pedestrian_sensor s
            ON s.sensor_id = h.hourly_sensor_id
         WHERE s.sensor_status = 'A'
           AND h.hourly_total_count IS NOT NULL
           AND h.hourly_total_count >= 0
           AND h.hourly_sensor_id = ANY(%s)
    """
    df = pd.read_sql(sql, conn, params=(list(sensor_ids),))
    _ok(f"Loaded {len(df):,} rows ({df['hourly_date'].min()} → {df['hourly_date'].max()})")
    return df


# ===========================================================================
# Train / val / test split
# ===========================================================================
TEMPORAL_COLS = ["hour", "day_of_week", "month", "is_weekend", "season", "part_of_day"]


def _split_dataset(df: pd.DataFrame) -> dict[str, pd.DataFrame]:
    train_mask = df["hourly_date"] <  pd.Timestamp(TRAIN_END_EXCLUSIVE)
    val_mask   = (df["hourly_date"] >= pd.Timestamp(TRAIN_END_EXCLUSIVE)) & \
                 (df["hourly_date"] <  pd.Timestamp(VAL_END_EXCLUSIVE))
    test_mask  = df["hourly_date"] >= pd.Timestamp(VAL_END_EXCLUSIVE)
    return {
        "train": df[train_mask].reset_index(drop=True),
        "val":   df[val_mask].reset_index(drop=True),
        "test":  df[test_mask].reset_index(drop=True),
    }


# ===========================================================================
# Baselines (US 3.3 — busier/quieter than usual)
# ===========================================================================
def _compute_baselines(train_df: pd.DataFrame) -> pd.DataFrame:
    """
    For each (sensor_id, day_of_week, hour), compute median / p25 / p75 /
    count over the training portion. Used by the prediction Lambda for
    the comparison label and as a sanity-check fallback.
    """
    grp = train_df.groupby(["sensor_id", "day_of_week", "hour"])["hourly_total_count"]
    out = grp.agg(
        baseline_median="median",
        baseline_p25=lambda x: x.quantile(0.25),
        baseline_p75=lambda x: x.quantile(0.75),
        baseline_count="count",
    ).reset_index()
    return out


# ===========================================================================
# Main
# ===========================================================================
def main() -> None:
    _section("ShieldWalk Tier 1 — LightGBM pedestrian-count predictor")
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    MODEL_DIR.mkdir(parents=True, exist_ok=True)

    # ---------------------------------------------------------------- 1
    _section("1. Loading sensor features (from Phase 2 output)")
    sensor_features, spatial_cols, metadata = _load_sensor_features()

    # ---------------------------------------------------------------- 2
    _section("2. Pulling historical counts from RDS")
    conn = _connect()
    history = _load_pedestrian_history(conn, sensor_features.index.tolist())
    conn.close()

    # ---------------------------------------------------------------- 3
    _section("3. Joining with spatial features + adding temporal features")
    history = history.merge(sensor_features, left_on="sensor_id", right_index=True, how="inner")
    _log(f"After spatial join: {len(history):,} rows × {history.shape[1]} cols")

    history = _add_temporal_features(history)
    _ok("Temporal features added")

    # Final feature column ordering — KEEP IN SYNC with the Lambda.
    feature_cols = spatial_cols + TEMPORAL_COLS
    target_col   = "hourly_total_count"

    # ---------------------------------------------------------------- 4
    _section("4. Train / val / test split (time-based)")
    splits = _split_dataset(history)
    for name, sub in splits.items():
        if len(sub) == 0:
            raise RuntimeError(
                f"{name} split is empty — check the split-date constants and"
                f" the data range ({history['hourly_date'].min()} →"
                f" {history['hourly_date'].max()})."
            )
        _log(f"{name:>5}: {len(sub):>8,} rows  "
             f"({sub['hourly_date'].min().date()} → {sub['hourly_date'].max().date()})")

    X_train, y_train = splits["train"][feature_cols], splits["train"][target_col]
    X_val,   y_val   = splits["val"][feature_cols],   splits["val"][target_col]
    X_test,  y_test  = splits["test"][feature_cols],  splits["test"][target_col]

    # ---------------------------------------------------------------- 5
    _section("5. Training LightGBM")
    train_set = lgb.Dataset(X_train, label=y_train, feature_name=feature_cols)
    val_set   = lgb.Dataset(X_val,   label=y_val,   reference=train_set)

    booster = lgb.train(
        params=LGB_PARAMS,
        train_set=train_set,
        num_boost_round=NUM_BOOST_ROUND,
        valid_sets=[train_set, val_set],
        valid_names=["train", "val"],
        callbacks=[
            lgb.early_stopping(EARLY_STOP_ROUNDS, first_metric_only=True),
            lgb.log_evaluation(period=100),
        ],
    )
    _ok(f"Training stopped at iteration {booster.best_iteration}")

    # ---------------------------------------------------------------- 6
    _section("6. Evaluating on test set (genuinely unseen)")
    y_pred_test = np.maximum(booster.predict(X_test), 0)  # counts can't be negative
    test_mae  = mean_absolute_error(y_test, y_pred_test)
    test_rmse = np.sqrt(mean_squared_error(y_test, y_pred_test))

    # also compute val for the metrics file
    y_pred_val  = np.maximum(booster.predict(X_val), 0)
    val_mae     = mean_absolute_error(y_val, y_pred_val)
    val_rmse    = np.sqrt(mean_squared_error(y_val, y_pred_val))

    _log(f"Validation MAE = {val_mae:.2f}    RMSE = {val_rmse:.2f}")
    _log(f"Test       MAE = {test_mae:.2f}    RMSE = {test_rmse:.2f}")
    _log(f"Test naive-zero baseline MAE = {y_test.abs().mean():.2f}"
         f" (the model needs to beat this for the feature engineering to be worth it)")

    # ---------------------------------------------------------------- 7
    _section("7. Saving artefacts")
    booster.save_model(str(MODEL_OUT_PATH))
    _ok(f"Model → {MODEL_OUT_PATH.relative_to(ML_ROOT)}")

    baselines = _compute_baselines(splits["train"])
    baselines.to_csv(BASELINES_OUT_PATH, index=False)
    _ok(f"Baselines ({len(baselines):,} rows) → {BASELINES_OUT_PATH.relative_to(ML_ROOT)}")

    importance = pd.DataFrame({
        "feature":    feature_cols,
        "importance": booster.feature_importance(importance_type="gain"),
    }).sort_values("importance", ascending=False)
    importance.to_csv(FEATURE_IMP_PATH, index=False)
    _ok(f"Feature importance → {FEATURE_IMP_PATH.relative_to(ML_ROOT)}")

    # Test-set predictions sample (full 1M+ rows would be too big to commit).
    sample = splits["test"][["sensor_id", "hourly_date", "hourly_hour", target_col]].copy()
    sample["predicted"] = y_pred_test
    # Limit to 5000 rows uniformly sampled to keep the file small but
    # diagnostic-useful.
    if len(sample) > 5000:
        sample = sample.sample(5000, random_state=42).sort_values(["sensor_id", "hourly_date", "hourly_hour"])
    sample.to_csv(TEST_PRED_PATH, index=False)
    _ok(f"Test predictions sample ({len(sample):,} rows) → {TEST_PRED_PATH.relative_to(ML_ROOT)}")

    metrics = {
        "generated_at": datetime.now(MELBOURNE_TZ).isoformat(timespec="seconds"),
        "data_range": {
            "min": str(history["hourly_date"].min()),
            "max": str(history["hourly_date"].max()),
        },
        "split_dates": {
            "train_end_exclusive": TRAIN_END_EXCLUSIVE,
            "val_end_exclusive":   VAL_END_EXCLUSIVE,
        },
        "row_counts": {k: int(len(v)) for k, v in splits.items()},
        "feature_columns_count": len(feature_cols),
        "best_iteration": int(booster.best_iteration),
        "lgb_params": LGB_PARAMS,
        "metrics": {
            "val":  {"mae": float(val_mae),  "rmse": float(val_rmse)},
            "test": {"mae": float(test_mae), "rmse": float(test_rmse)},
        },
        "top_features_by_gain": importance.head(10).to_dict(orient="records"),
        "sensor_features_metadata": metadata,
    }
    METRICS_PATH.write_text(json.dumps(metrics, indent=2, default=str), encoding="utf-8")
    _ok(f"Training metrics → {METRICS_PATH.relative_to(ML_ROOT)}")

    _section("✅ Tier 1 training done")
    _log("Top 10 features by gain:")
    for _, row in importance.head(10).iterrows():
        _log(f"    {row['feature']:<55s} {row['importance']:>12,.0f}")
    _log("")
    _log("Next: 03_eval_spatial_cv.py (Phase 4) measures generalisation to")
    _log("       held-out sensors — the actual evidence for US 3.5.")


if __name__ == "__main__":
    try:
        main()
    except SystemExit:
        raise
    except Exception as exc:
        print(f"\n  ✗ Error: {exc}", file=sys.stderr)
        sys.exit(1)
