"""
ShieldWalk Tier 1 — Spatial cross-validation + Model Card (Epic 3 / AC 3.5.3)
==============================================================================

This is the ONLY part of the pipeline that produces honest evidence for the
US 3.5 promise: "we can give a meaningful comfort score on streets that
don't have a sensor."

The standard time-based train/test split in Phase 3 measures how well the
model predicts FUTURE data at sensors it already saw during training. That's
not the question we care about — every sensor has data. The question is:
*if we put a hypothetical sensor on a street the model has never seen, how
close to reality would its predictions be?*

Spatial leave-out cross-validation
----------------------------------
1. Pick HOLDOUT_COUNT (default 20) sensors at random with a fixed seed.
   These are removed *entirely* from training — not just their data, the
   sensors themselves.
2. Train a fresh LightGBM model on the remaining ~117 sensors using the
   same hyperparameters and split dates as Phase 3.
3. Predict the held-out sensors' historical counts using only their
   *spatial features* (which we still have because they're computed from
   geography, not from history).
4. Compare predictions vs ground truth. Report MAE / RMSE / R² overall and
   broken down by part-of-day, weekday/weekend, and region (block_region
   from clue_block, e.g. "Melbourne CBD" / "Carlton" / "Docklands" / etc.).

What this DOES NOT prove
------------------------
- That the model is good at every street in CoM. Some streets have very
  unusual environments not represented in any sensor's neighbourhood.
- That the model is fair — see the Ethics section in the generated model
  card for what we deliberately excluded (crime, SEIFA) and how we handle
  the long tail of low-density areas.

What it DOES prove
------------------
- A grounded number we can publish as the "expected error band" on any
  sensorless prediction. The Lambda surfaces this as the confidence band
  per AC 3.5.3.

Outputs
-------
  Machine Learning/Outputs/spatial_cv_results.csv
      One row per (held-out sensor, hour-bucket) with actual / predicted
      / abs_error so anyone can re-derive the headline numbers.

  docs/model_card.md
      Human-readable model card with:
        - intended use, training data, architecture,
        - phase-3 train/val/test metrics,
        - this script's spatial CV metrics,
        - limitations & ethics,
        - reproduction steps.

Usage
-----
    export DB_HOST=...
    export DB_PORT=5432
    export DB_NAME=shieldwalk
    export DB_USER=Zora
    export DB_PASSWORD=...
    python "Machine Learning/scripts/03_eval_spatial_cv.py"

Prerequisites
-------------
- Phase 1, 2, 3 already run (we don't load the Phase-3 model — we retrain
  from scratch on the smaller 117-sensor set, otherwise the held-out
  sensors' data would have leaked into the deployed model).
- pip install pandas numpy lightgbm psycopg2-binary scikit-learn
"""

from __future__ import annotations

import json
import os
import random
import sys
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

import numpy as np
import pandas as pd
import psycopg2

import lightgbm as lgb
from sklearn.metrics import mean_absolute_error, mean_squared_error, r2_score


# ===========================================================================
# Paths & constants
# ===========================================================================
HERE                  = Path(__file__).resolve().parent
ML_ROOT               = HERE.parent
REPO_ROOT             = ML_ROOT.parent
MODEL_DIR             = ML_ROOT / "Models"
OUTPUT_DIR            = ML_ROOT / "Outputs"
DOCS_DIR              = REPO_ROOT / "docs"

SENSOR_FEATURES_PATH  = MODEL_DIR  / "sensor_features.json"
TRAINING_METRICS_PATH = OUTPUT_DIR / "training_metrics.json"
CV_RESULTS_PATH       = OUTPUT_DIR / "spatial_cv_results.csv"
MODEL_CARD_PATH       = DOCS_DIR   / "model_card.md"

MELBOURNE_TZ = ZoneInfo("Australia/Melbourne")

HOLDOUT_COUNT = 20   # sensors held out from training entirely
RNG_SEED      = 42   # so the same 20 sensors are picked on every re-run

# Use the same split dates as Phase 3 so the comparison is apples-to-apples.
TRAIN_END_EXCLUSIVE = "2025-10-01"
VAL_END_EXCLUSIVE   = "2026-01-01"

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

TEMPORAL_COLS = ["hour", "day_of_week", "month", "is_weekend", "season", "part_of_day"]
REQUIRED_ENV  = ("DB_HOST", "DB_PORT", "DB_NAME", "DB_USER", "DB_PASSWORD")


# ===========================================================================
# Logging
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
# Helpers (mirror Phase 3 so we don't introduce subtle drift)
# ===========================================================================
def _connect():
    missing = [k for k in REQUIRED_ENV if not os.environ.get(k)]
    if missing:
        raise SystemExit("ERROR: missing env vars: " + ", ".join(missing))
    return psycopg2.connect(
        host=os.environ["DB_HOST"],
        port=int(os.environ["DB_PORT"]),
        dbname=os.environ["DB_NAME"],
        user=os.environ["DB_USER"],
        password=os.environ["DB_PASSWORD"],
        connect_timeout=15,
    )


def _season(m: int) -> int:
    if m in (12, 1, 2):  return 1
    if m in (3, 4, 5):   return 2
    if m in (6, 7, 8):   return 3
    return 4


def _part_of_day(h: int) -> int:
    if h < 6:   return 0
    if h < 12:  return 1
    if h < 18:  return 2
    return 3


def _add_temporal(df: pd.DataFrame) -> pd.DataFrame:
    df = df.copy()
    df["hourly_date"] = pd.to_datetime(df["hourly_date"])
    df["hour"]        = df["hourly_hour"].astype(int)
    df["day_of_week"] = df["hourly_date"].dt.dayofweek.astype(int)
    df["month"]       = df["hourly_date"].dt.month.astype(int)
    df["is_weekend"]  = (df["day_of_week"] >= 5).astype(int)
    df["season"]      = df["month"].apply(_season).astype(int)
    df["part_of_day"] = df["hour"].apply(_part_of_day).astype(int)
    return df


def _load_sensor_features() -> tuple[pd.DataFrame, list[str], dict]:
    if not SENSOR_FEATURES_PATH.exists():
        raise SystemExit(
            f"ERROR: {SENSOR_FEATURES_PATH} not found. Run Phase 2 first."
        )
    payload  = json.loads(SENSOR_FEATURES_PATH.read_text(encoding="utf-8"))
    metadata = payload["metadata"]
    rows = []
    for sid_str, feats in payload["sensors"].items():
        row = {"sensor_id": int(sid_str)}
        for col in metadata["feature_columns"]:
            row[col] = feats.get(col, 0)
        rows.append(row)
    return pd.DataFrame(rows).set_index("sensor_id"), metadata["feature_columns"], metadata


def _load_history(conn, sensor_ids):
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
    return pd.read_sql(sql, conn, params=(list(sensor_ids),))


def _load_sensor_regions(conn, sensor_ids):
    """For each sensor, fetch the block_region of the CLUE block it sits in.
    Used for region-stratified evaluation in the model card."""
    sql = """
        SELECT s.sensor_id,
               s.sensor_description,
               COALESCE(c.block_region, 'Unknown') AS block_region
          FROM pedestrian_sensor s
     LEFT JOIN clue_block c ON c.block_id = s.block_id
         WHERE s.sensor_id = ANY(%s)
    """
    return pd.read_sql(sql, conn, params=(list(sensor_ids),)).set_index("sensor_id")


# ===========================================================================
# Metric helpers
# ===========================================================================
def _metrics(actual: np.ndarray, predicted: np.ndarray) -> dict:
    actual    = np.asarray(actual)
    predicted = np.asarray(predicted)
    if len(actual) == 0:
        return {"n": 0, "mae": None, "rmse": None, "r2": None}
    return {
        "n":    int(len(actual)),
        "mae":  float(mean_absolute_error(actual, predicted)),
        "rmse": float(np.sqrt(mean_squared_error(actual, predicted))),
        "r2":   float(r2_score(actual, predicted)) if len(actual) > 1 else None,
    }


# ===========================================================================
# Model card writer
# ===========================================================================
def _write_model_card(
    *,
    holdout_sensors:   pd.DataFrame,    # sensor_id index, sensor_description + block_region
    overall:           dict,
    by_part_of_day:    pd.DataFrame,
    by_weekday_kind:   pd.DataFrame,
    by_region:         pd.DataFrame,
    phase3_metrics:    dict | None,
    feature_columns:   list[str],
    sensor_meta:       dict,
    n_train_sensors:   int,
    n_train_rows:      int,
    n_val_rows:        int,
) -> None:
    DOCS_DIR.mkdir(parents=True, exist_ok=True)

    today = datetime.now(MELBOURNE_TZ).date().isoformat()

    def _fmt_mae(v):
        return "—" if v is None else f"{v:.2f}"

    def _fmt_r2(v):
        return "—" if v is None else f"{v:.3f}"

    def _table(df, value_cols):
        rows = ["| " + " | ".join(df.columns) + " |"]
        rows.append("|" + "|".join(["---"] * len(df.columns)) + "|")
        for _, r in df.iterrows():
            cells = []
            for c in df.columns:
                v = r[c]
                if c in value_cols and isinstance(v, float):
                    cells.append(f"{v:.2f}")
                else:
                    cells.append(str(v) if v is not None else "—")
            rows.append("| " + " | ".join(cells) + " |")
        return "\n".join(rows)

    phase3_block = ""
    if phase3_metrics:
        m = phase3_metrics.get("metrics", {})
        rc = phase3_metrics.get("row_counts", {})
        phase3_block = (
            "### Held-out time period (Phase 3 main model)\n\n"
            "Trained on all 137 sensors with a time-based split. These numbers\n"
            "reflect how well the deployed model predicts FUTURE hours at\n"
            "sensors it has historical data for.\n\n"
            f"- Train rows: {rc.get('train', '—'):,}\n"
            f"- Val rows:   {rc.get('val', '—'):,}\n"
            f"- Test rows:  {rc.get('test', '—'):,}\n\n"
            "| Split | MAE | RMSE |\n"
            "|---|---|---|\n"
            f"| Validation | {_fmt_mae(m.get('val', {}).get('mae'))} |"
            f" {_fmt_mae(m.get('val', {}).get('rmse'))} |\n"
            f"| Test       | {_fmt_mae(m.get('test', {}).get('mae'))} |"
            f" {_fmt_mae(m.get('test', {}).get('rmse'))} |\n"
        )

    md = f"""# ShieldWalk Tier 1 — Pedestrian Count Predictor (Model Card)

_Generated {today} from a reproducible run of the pipeline scripts in
`Machine Learning/scripts/`._

## What this model is

A LightGBM regressor that estimates the hourly pedestrian count at any
location inside the City of Melbourne, given:
- the location's surrounding environmental context (lighting, residences,
  businesses, bars, amenities, distance to major hubs), and
- the time of day / day of week / season.

It powers the **Crowd** dimension of the ShieldWalk comfort score and is
the mechanism behind US 3.5 (giving a meaningful score on streets that
don't have a dedicated pedestrian counter).

## Intended use

- Inputs: a single `(latitude, longitude, target_time)` triple inside the
  CoM polygon. The Lambda computes the spatial features for that point on
  demand and runs them through this model.
- Output: a non-negative pedestrian count per hour, used as a regressor
  for the Crowd score component.

**Out of scope**: predicting at locations outside the City of Melbourne;
predicting for time periods more than ~6 days ahead (no recent data signal
that far out); use as a safety classifier (we estimate activity, not
incidents).

## Training data

- Source: AWS RDS, table `ped_count_hourly` joined with `pedestrian_sensor`
  (status = 'A').
- Spatial features per sensor: produced by
  `01_build_sensor_features.py`, using the radii recorded in
  `Machine Learning/Models/sensor_features.json::metadata.radius_definitions_m`.
- Temporal features: hour, day_of_week, month, is_weekend, season,
  part_of_day. Derived from `hourly_date` + `hourly_hour`.
- Time range: {sensor_meta.get('generated_at', 'see sensor_features.json')}.
- Train sensors: {n_train_sensors} (= 137 active − {HOLDOUT_COUNT} held out for spatial CV).
- Train rows: {n_train_rows:,}.
- Val rows:   {n_val_rows:,}.

## Architecture summary

LightGBM `regression` objective, gain-based feature importance.

```python
{json.dumps(LGB_PARAMS, indent=2)}
```

Early stopping at {EARLY_STOP_ROUNDS} rounds without val MAE improvement.

## Performance

{phase3_block}

### Spatial leave-out cross-validation (Epic 3 AC 3.5.3 evidence)

The most important number for US 3.5. We trained a fresh model on
{n_train_sensors} sensors with these {HOLDOUT_COUNT} sensors held out
*entirely* (not a single row of their history was visible during
training), then asked the model to predict their counts using only the
spatial features derivable from their geography.

#### Held-out sensors

{_table(holdout_sensors.reset_index()[["sensor_id", "sensor_description", "block_region"]], [])}

#### Overall

| Metric | Value |
|---|---|
| Sensors held out | {overall['n_sensors']} |
| Test rows         | {overall['metrics']['n']:,} |
| MAE              | {_fmt_mae(overall['metrics']['mae'])} |
| RMSE             | {_fmt_mae(overall['metrics']['rmse'])} |
| R²               | {_fmt_r2(overall['metrics']['r2'])} |

#### By part-of-day

{_table(by_part_of_day, ["mae", "rmse", "r2"])}

#### By weekday kind

{_table(by_weekday_kind, ["mae", "rmse", "r2"])}

#### By CLUE region

{_table(by_region, ["mae", "rmse", "r2"])}

## Limitations

- The CV uses a *single* random fold of {HOLDOUT_COUNT} sensors with seed
  {RNG_SEED}. Variance estimates would require k-fold; running this
  script with different seeds is the simplest way to spot-check.
- The model has zero coverage outside the CoM polygon. The Lambda
  enforces this with a polygon containment check (AC 3.5.4) and returns
  `insufficient_data: true` for queries outside.
- Pedestrian counts are noisier than stable urban features like land
  use or lighting. Expect higher relative error in low-traffic hours
  (00:00 – 05:00) than in peak hours.
- Bar opening hours change over time; the bar-density features here are
  static snapshots from the training data window.

## Ethics: what we deliberately excluded

- **Crime data** (`crime_by_suburb` table): suburb-level granularity,
  constant across all CBD streets. Including it would either be
  uninformative inside CoM (constant feature) or risk the model learning
  spurious "high-crime suburb → fewer pedestrians" associations that
  could reinforce stigma. Crime context is surfaced as a separate
  per-suburb advisory feature, not blended into the comfort score.
- **SEIFA index**: socio-economic indices correlate with ped patterns
  but using them in a safety-adjacent score risks penalising streets in
  lower-income areas. Excluded from features; can be used post-hoc to
  audit whether the model's predictions correlate with SEIFA decile
  (a fairness check), but not as a model input.

## Reproducing this card

1. Run the database migration once (idempotent):
   `python Machine\\ Learning/scripts/00_db_migration.py`
2. Compute per-sensor features:
   `python Machine\\ Learning/scripts/01_build_sensor_features.py`
3. Train the deployed model:
   `python Machine\\ Learning/scripts/02_train_ped_predictor.py`
4. Run spatial CV + regenerate this card:
   `python Machine\\ Learning/scripts/03_eval_spatial_cv.py`

All four steps need RDS read access. Steps 2-4 produce artefacts in
`Machine Learning/Models/` and `Machine Learning/Outputs/`; step 4
overwrites this file.

## Files referenced

- `Machine Learning/Models/lgbm_ped_model.txt` — deployed model
  (trained on all 137 sensors; the spatial-CV model in this card is
  built and discarded ephemerally and is _not_ what serves traffic).
- `Machine Learning/Models/sensor_features.json` — per-sensor spatial
  features (also includes the radii / anchor positions used).
- `Machine Learning/Models/sensor_baselines.csv` — sensor × dow × hour
  median / p25 / p75 used by the Lambda for "busier than usual" labels.
- `Machine Learning/Outputs/spatial_cv_results.csv` — per-row CV details.
- `Machine Learning/Outputs/training_metrics.json` — Phase 3 metrics dump.
- `Machine Learning/Outputs/feature_importance.csv` — feature gain ranking.
"""
    MODEL_CARD_PATH.write_text(md, encoding="utf-8")


# ===========================================================================
# Main
# ===========================================================================
def main() -> None:
    _section("ShieldWalk Tier 1 — Spatial leave-out cross-validation")

    # ---------------------------------------------------------------- 1
    _section("1. Loading sensor features + history")
    sensor_features, spatial_cols, sensor_meta = _load_sensor_features()

    conn = _connect()
    history = _load_history(conn, sensor_features.index.tolist())
    sensor_meta_db = _load_sensor_regions(conn, sensor_features.index.tolist())
    conn.close()

    history = history.merge(sensor_features, left_on="sensor_id", right_index=True, how="inner")
    history = _add_temporal(history)
    _ok(f"Joined history: {len(history):,} rows")

    # ---------------------------------------------------------------- 2
    _section(f"2. Picking {HOLDOUT_COUNT} held-out sensors (seed={RNG_SEED})")
    rnd = random.Random(RNG_SEED)
    all_sensors = sorted(sensor_features.index.tolist())
    holdout_ids = sorted(rnd.sample(all_sensors, HOLDOUT_COUNT))
    train_ids   = [s for s in all_sensors if s not in set(holdout_ids)]

    _log(f"Train sensors: {len(train_ids)}")
    _log(f"Held out sensors: {holdout_ids}")

    holdout_meta = sensor_meta_db.loc[
        sensor_meta_db.index.intersection(holdout_ids)
    ].copy()

    # ---------------------------------------------------------------- 3
    _section("3. Splitting data and training the held-out model")
    train_mask = (history["sensor_id"].isin(train_ids)
                  & (history["hourly_date"] < pd.Timestamp(TRAIN_END_EXCLUSIVE)))
    val_mask   = (history["sensor_id"].isin(train_ids)
                  & (history["hourly_date"] >= pd.Timestamp(TRAIN_END_EXCLUSIVE))
                  & (history["hourly_date"] <  pd.Timestamp(VAL_END_EXCLUSIVE)))
    eval_mask  = history["sensor_id"].isin(holdout_ids)

    feature_cols = spatial_cols + TEMPORAL_COLS
    target_col   = "hourly_total_count"

    X_train, y_train = history.loc[train_mask, feature_cols], history.loc[train_mask, target_col]
    X_val,   y_val   = history.loc[val_mask,   feature_cols], history.loc[val_mask,   target_col]
    eval_df          = history.loc[eval_mask].copy()

    _log(f"Train rows:    {len(X_train):,}")
    _log(f"Val rows:      {len(X_val):,}")
    _log(f"Held-out rows: {len(eval_df):,}")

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
            lgb.log_evaluation(period=200),
        ],
    )
    _ok(f"Trained {len(train_ids)}-sensor model up to iter {booster.best_iteration}")

    # ---------------------------------------------------------------- 4
    _section(f"4. Predicting the {HOLDOUT_COUNT} held-out sensors")
    eval_df = eval_df.merge(
        sensor_meta_db[["sensor_description", "block_region"]],
        left_on="sensor_id", right_index=True, how="left",
    )
    eval_df["predicted"] = np.maximum(booster.predict(eval_df[feature_cols]), 0)
    eval_df["abs_error"] = (eval_df["predicted"] - eval_df[target_col]).abs()

    overall_metrics = _metrics(eval_df[target_col], eval_df["predicted"])
    _log(f"Overall MAE = {overall_metrics['mae']:.2f}    "
         f"RMSE = {overall_metrics['rmse']:.2f}    "
         f"R² = {overall_metrics['r2']:.3f}")

    # Stratified breakdowns
    pod_label = {0: "Night (00-05)", 1: "Morning (06-11)",
                 2: "Afternoon (12-17)", 3: "Evening (18-23)"}
    by_pod = (
        eval_df.groupby("part_of_day")
               .apply(lambda g: pd.Series(_metrics(g[target_col], g["predicted"])))
               .reset_index()
    )
    by_pod["part_of_day"] = by_pod["part_of_day"].map(pod_label)
    by_pod = by_pod.rename(columns={"part_of_day": "bucket"})

    eval_df["weekday_kind"] = np.where(eval_df["is_weekend"] == 1, "Weekend", "Weekday")
    by_wk = (
        eval_df.groupby("weekday_kind")
               .apply(lambda g: pd.Series(_metrics(g[target_col], g["predicted"])))
               .reset_index()
               .rename(columns={"weekday_kind": "bucket"})
    )

    by_region = (
        eval_df.groupby("block_region")
               .apply(lambda g: pd.Series(_metrics(g[target_col], g["predicted"])))
               .reset_index()
               .rename(columns={"block_region": "bucket"})
               .sort_values("n", ascending=False)
    )

    # ---------------------------------------------------------------- 5
    _section("5. Saving CV details")
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    keep_cols = ["sensor_id", "block_region", "hourly_date", "hour", "day_of_week",
                 "is_weekend", "part_of_day", target_col, "predicted", "abs_error"]
    eval_df[keep_cols].to_csv(CV_RESULTS_PATH, index=False)
    _ok(f"CV details ({len(eval_df):,} rows) → {CV_RESULTS_PATH.relative_to(ML_ROOT)}")

    # ---------------------------------------------------------------- 6
    _section("6. Writing model card")
    phase3 = None
    if TRAINING_METRICS_PATH.exists():
        phase3 = json.loads(TRAINING_METRICS_PATH.read_text(encoding="utf-8"))

    _write_model_card(
        holdout_sensors=holdout_meta,
        overall={"n_sensors": HOLDOUT_COUNT, "metrics": overall_metrics},
        by_part_of_day=by_pod,
        by_weekday_kind=by_wk,
        by_region=by_region,
        phase3_metrics=phase3,
        feature_columns=feature_cols,
        sensor_meta=sensor_meta,
        n_train_sensors=len(train_ids),
        n_train_rows=len(X_train),
        n_val_rows=len(X_val),
    )
    _ok(f"Model card → {MODEL_CARD_PATH.relative_to(REPO_ROOT)}")

    _section("✅ Spatial CV done")
    _log(f"Headline number for AC 3.5.3:")
    _log(f"   MAE on {HOLDOUT_COUNT} totally-unseen sensors = {overall_metrics['mae']:.2f}")
    _log(f"   (RMSE = {overall_metrics['rmse']:.2f}, R² = {overall_metrics['r2']:.3f},"
         f" n = {overall_metrics['n']:,})")
    _log("")
    _log("Next: rewrite predict-conditions-lambda (Phase 5) so it loads")
    _log("       lgbm_ped_model.txt and computes the new 5-dim score.")


if __name__ == "__main__":
    try:
        main()
    except SystemExit:
        raise
    except Exception as exc:
        print(f"\n  ✗ Error: {exc}", file=sys.stderr)
        sys.exit(1)
