# ShieldWalk Tier 1 — Pedestrian Count Predictor (Model Card)

_Generated 2026-05-02 from a reproducible run of the pipeline scripts in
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
- Time range: 2026-05-02T20:47:24+10:00.
- Train sensors: 117 (= 137 active − 20 held out for spatial CV).
- Train rows: 876,298.
- Val rows:   156,962.

## Architecture summary

LightGBM `regression` objective, gain-based feature importance.

```python
{
  "objective": "regression",
  "metric": [
    "mae",
    "rmse"
  ],
  "learning_rate": 0.05,
  "num_leaves": 63,
  "min_data_in_leaf": 50,
  "feature_fraction": 0.8,
  "bagging_fraction": 0.8,
  "bagging_freq": 5,
  "lambda_l2": 1.0,
  "verbose": -1
}
```

Early stopping at 50 rounds without val MAE improvement.

## Performance

### Held-out time period (Phase 3 main model)

Trained on all 137 sensors with a time-based split. These numbers
reflect how well the deployed model predicts FUTURE hours at
sensors it has historical data for.

- Train rows: 1,091,704
- Val rows:   194,943
- Test rows:  181,120

| Split | MAE | RMSE |
|---|---|---|
| Validation | 93.48 | 217.76 |
| Test       | 92.26 | 205.98 |


### Spatial leave-out cross-validation (Epic 3 AC 3.5.3 evidence)

The most important number for US 3.5. We trained a fresh model on
117 sensors with these 20 sensors held out
*entirely* (not a single row of their history was visible during
training), then asked the model to predict their counts using only the
spatial features derivable from their geography.

#### Held-out sensors

| sensor_id | sensor_description | block_region |
|---|---|---|
| 10 | Victoria Point | Docklands |
| 36 | Queen St (West) | Melbourne (CBD) |
| 39 | Alfred Place | Melbourne (CBD) |
| 75 | Spring St- Flinders st (West) | Melbourne (CBD) |
| 87 | Errol St (West) | North Melbourne |
| 8 | Webb Bridge | Docklands |
| 29 | St Kilda Rd-Alexandra Gardens | Melbourne (Remainder) |
| 30 | Lonsdale St (South) | Melbourne (CBD) |
| 63 | 231 Bourke St | Melbourne (CBD) |
| 70 | Errol Street (East) | North Melbourne |
| 71 | Westwood Place | Melbourne (CBD) |
| 78 | Harbour Esplanade (West) - Bike Path | Docklands |
| 143 | Mounted on Toilet - Spencer Street, Batman Park | Melbourne (CBD) |
| 179 | 61-67 Power Street Southbank | Southbank |
| 9 | Southern Cross Station | Docklands |
| 46 | Pelham St (South) | Carlton |
| 69 | Flinders Ln -Degraves St (Crossing) | Melbourne (CBD) |
| 86 | Queensberry St - Errol St (South) | North Melbourne |
| 144 | narrm ngarrgu Library - Level 1 - Lift 1 | Melbourne (CBD) |
| 150 | narrm ngarrgu Library - Level 1 Main Stairs B | Melbourne (CBD) |

#### Overall

| Metric | Value |
|---|---|
| Sensors held out | 20 |
| Test rows         | 288,031 |
| MAE              | 208.75 |
| RMSE             | 384.33 |
| R²               | -0.416 |

#### By part-of-day

| bucket | n | mae | rmse | r2 |
|---|---|---|---|---|
| Night (00-05) | 63527.0 | 32.79 | 72.37 | 0.24 |
| Morning (06-11) | 74909.0 | 159.35 | 296.45 | 0.15 |
| Afternoon (12-17) | 75192.0 | 375.25 | 563.55 | -1.09 |
| Evening (18-23) | 74403.0 | 240.47 | 397.39 | -0.90 |

#### By weekday kind

| bucket | n | mae | rmse | r2 |
|---|---|---|---|---|
| Weekday | 205007.0 | 202.03 | 373.87 | -0.25 |
| Weekend | 83024.0 | 225.35 | 409.01 | -0.96 |

#### By CLUE region

| bucket | n | mae | rmse | r2 |
|---|---|---|---|---|
| Melbourne (CBD) | 132473.0 | 285.93 | 467.85 | -2.13 |
| Docklands | 64931.0 | 173.37 | 347.02 | 0.43 |
| North Melbourne | 49570.0 | 64.77 | 90.13 | 0.32 |
| Melbourne (Remainder) | 17201.0 | 338.04 | 540.30 | -0.03 |
| Carlton | 13747.0 | 120.69 | 144.29 | -1.23 |
| Southbank | 10109.0 | 30.41 | 44.54 | 0.30 |

## Limitations

- The CV uses a *single* random fold of 20 sensors with seed
  42. Variance estimates would require k-fold; running this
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
   `python Machine\ Learning/scripts/00_db_migration.py`
2. Compute per-sensor features:
   `python Machine\ Learning/scripts/01_build_sensor_features.py`
3. Train the deployed model:
   `python Machine\ Learning/scripts/02_train_ped_predictor.py`
4. Run spatial CV + regenerate this card:
   `python Machine\ Learning/scripts/03_eval_spatial_cv.py`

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
