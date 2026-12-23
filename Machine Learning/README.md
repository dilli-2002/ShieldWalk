# ShieldWalk Machine Learning Pipeline

Offline scripts that produce the model artefacts the
`predict-conditions-lambda` and the route-scoring Lambdas rely on.

The pipeline is intentionally **RDS-driven**: every script reads from the
production database; no local CSV files are needed at runtime. The raw
CSVs in `Datas/` are kept on local disk only (gitignored) and are the
source for the one-off `upload_to_rds.py` import that already populated
RDS.

---

## Pipeline overview (run in order)

```
RDS (already populated)
  │
  ▼
00_db_migration.sql          ──run by──▶ 00_db_migration.py
   (adds 5 score columns + geom on bar_pub / business / residential_dwelling)
  │
  ▼
01_build_sensor_features.py  ──writes──▶ Models/sensor_features.json
   (per-sensor environmental features: 137 rows × ~30 columns)
  │
  ▼
02_train_ped_predictor.py    ──writes──▶ Models/lgbm_ped_model.txt
                              ──writes──▶ Models/sensor_baselines.csv
                              ──writes──▶ Outputs/feature_importance.csv
                              ──writes──▶ Outputs/test_predictions.csv
                              ──writes──▶ Outputs/training_metrics.json
  │
  ▼
03_eval_spatial_cv.py        ──writes──▶ docs/model_card.md
                              ──writes──▶ Outputs/spatial_cv_results.csv
   (held-out-sensor evaluation — the headline AC 3.5.3 numbers)
```

Total wall-clock time is roughly **15 minutes** on a laptop that can
reach RDS, of which ~10 min is the LightGBM training in step 02.

---

## Prerequisites

1. **Python 3.10+** with these packages:
   ```bash
   pip install pandas numpy psycopg2-binary lightgbm scikit-learn
   ```
2. **Network access to the RDS instance** (your IP must be in the SG
   inbound list, or run from a VPC-attached environment).
3. **Five environment variables**:
   ```bash
   export DB_HOST=<RDS endpoint>
   export DB_PORT=5432
   export DB_NAME=shieldwalk
   export DB_USER=Zora
   export DB_PASSWORD=<the password>
   ```

The same five variables are what the Lambdas use at runtime — sharing
the contract avoids drift between training and serving.

---

## Run order — copy-paste

```bash
# 1. Schema migration (idempotent, ~10 seconds)
python "Machine Learning/scripts/00_db_migration.py"

# 2. Per-sensor feature extraction (~1 minute)
python "Machine Learning/scripts/01_build_sensor_features.py"

# 3. Train the deployed model (~10 minutes)
python "Machine Learning/scripts/02_train_ped_predictor.py"

# 4. Spatial cross-validation + auto-regenerate model card (~3 minutes)
python "Machine Learning/scripts/03_eval_spatial_cv.py"

# 5. Commit the produced artefacts so the Lambda CI can bundle them
git add "Machine Learning/Models/lgbm_ped_model.txt" \
        "Machine Learning/Models/sensor_features.json" \
        "Machine Learning/Models/sensor_baselines.csv" \
        "Machine Learning/Outputs/" \
        docs/model_card.md
git commit -m "ML: refresh trained artefacts ($(date +%Y-%m-%d))"
```

The CI workflows (`.github/workflows/apply.yml` and
`.github/workflows/deploy-branch.yml`) copy the three `Models/*` files
into `backend/predict-conditions-lambda/` right before Terraform zips
the Lambda. If any file is missing the deploy fails with a pointer
back to this README.

---

## What goes where

| Path | Contents | Committed? |
|---|---|---|
| `Machine Learning/Datas/` | Raw CSVs (City of Melbourne open data + ABS xlsx). ~200 MB total. | ❌ gitignored — too large; regenerable from public sources. |
| `Machine Learning/scripts/` | The four pipeline scripts described above. | ✅ |
| `Machine Learning/Models/` | Generated artefacts consumed at runtime. | ✅ (small files; the deploy needs them.) |
| `Machine Learning/Outputs/` | Diagnostic output (feature importance, CV details, training metrics). | ✅ (small; useful for code review.) |
| `Machine Learning/Notebooks/` | _(none in this iteration — see scripts.)_ | — |
| `docs/model_card.md` | Auto-generated model card surfacing the AC 3.5.3 numbers. | ✅ |

---

## When to refresh

- **After adding new sensors** to RDS (re-run from step 2 onwards so
  their features go into the training set).
- **After a significant time period passes** — e.g. quarterly — so the
  model captures recent shifts in walking patterns.
- **After changing scoring radii or anchor locations** in
  `01_build_sensor_features.py` (re-run all of 1, 2, 3 — the radii
  are stamped into the JSON metadata so the Lambda picks them up).

---

## How the Lambda uses these files

`backend/predict-conditions-lambda/app.py` (the runtime path that
Mia hits whenever the app asks "how comfortable is this point at this
time?") loads the three `Models/*` files lazily on cold start:

```python
_load_model()           → Booster(model_file="lgbm_ped_model.txt")
_load_features_meta()   → json.loads("sensor_features.json")["metadata"]
                          (radii + anchor coords + feature column order —
                           used to build feature vectors at inference
                           time that match training-time conventions)
_load_baselines()       → csv.DictReader("sensor_baselines.csv")
                          → {(sensor_id, dow, hour): {median, p25, p75}}
                          (powers the "busier than usual" comparison
                           label per US 3.3)
```

For radii / anchor positions / industry groupings, the Lambda reads
**directly from `sensor_features.json::metadata`** rather than
hardcoding values. That is the contract: change those constants in
`01_build_sensor_features.py`, re-run the pipeline, the Lambda picks
them up on next deploy. No code change needed.

---

## Ethics-relevant exclusions

We deliberately **exclude crime data and SEIFA** from this pipeline.
The reasons are documented in detail in `docs/model_card.md`. The
short version:

- Crime is suburb-level inside CoM and would either be a constant
  feature (within a single suburb) or risk teaching the model
  "high-crime suburb → fewer pedestrians" — neither is useful and the
  latter is harmful. Crime context is surfaced as a separate per-suburb
  advisory feature (your teammate's component), not blended into the
  ShieldWalk score.
- SEIFA correlates with pedestrian patterns but using a socio-economic
  index in a safety-adjacent score risks penalising lower-income
  streets. Excluded from features; can still be used post-hoc to audit
  whether the model's predictions correlate with SEIFA decile (a
  fairness check, not an input).
