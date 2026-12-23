-- ===========================================================================
-- ShieldWalk Database Migration — Epic 3 (Predicted Walk Conditions)
-- ===========================================================================
--
-- Purpose
-- -------
-- Adds the schema additions required for the new 5-dimension scoring (Crowd /
-- Lighting / Amenities / Eyes-on-street / Bar Risk) and the spatial indexes
-- that the predict-conditions Lambda + the offline training pipeline rely on
-- when querying RDS.
--
-- This script is IDEMPOTENT: every ALTER / CREATE statement uses an
-- `IF NOT EXISTS` guard, so re-running it on an already-migrated database is
-- a no-op. It only ADDs columns / indexes — it never DROPs or modifies data.
--
-- Applied via: python 00_db_migration.py  (which sources DB credentials
-- from environment variables and verifies success).
--
-- Changes in this migration
-- -------------------------
--   1. shieldwalk_score: add 5 columns (3 new score dimensions + 2 time tags).
--   2. bar_pub:              add geom column + populate + GIST spatial index.
--   3. business:             add geom column + populate + GIST spatial index.
--   4. residential_dwelling: add geom column + populate + GIST spatial index.
--
-- Why we add geom to those 3 tables
-- ---------------------------------
-- setup_postgis.py (the original spatial setup) added `geom` to 7 point-feature
-- tables (pedestrian_sensor, street_light, support_service, public_toilet,
-- drinking_fountain, street_furniture, landmark). It deliberately skipped
-- bar_pub, business, residential_dwelling. The new scoring needs to query
-- these three tables by spatial radius (e.g. "bars within 200m of this point"),
-- so we add Point geometry and GIST indexes on the existing lat/lng columns.
-- ===========================================================================


-- ---------------------------------------------------------------------------
-- 1. shieldwalk_score: extend with new dimension + time-tag columns
-- ---------------------------------------------------------------------------
-- The original table (created by upload_to_rds.py) had three score columns:
--   score_pedestrian / score_lighting / score_service.
-- These remain (back-compat); we add the columns the new 5-dim scoring needs.
-- score_target_hour / score_target_dow let us cache scores per (block, hour,
-- day-of-week) tuple if we ever pre-materialise predictions.

ALTER TABLE shieldwalk_score
    ADD COLUMN IF NOT EXISTS score_amenities      DOUBLE PRECISION,
    ADD COLUMN IF NOT EXISTS score_eyes_on_street DOUBLE PRECISION,
    ADD COLUMN IF NOT EXISTS score_bar_risk       DOUBLE PRECISION,
    ADD COLUMN IF NOT EXISTS score_target_hour    INTEGER,
    ADD COLUMN IF NOT EXISTS score_target_dow     INTEGER;


-- ---------------------------------------------------------------------------
-- 2. bar_pub: add Point geometry + populate + GIST index
-- ---------------------------------------------------------------------------
-- Source columns: bar_longitude, bar_latitude (DOUBLE PRECISION).
-- ST_MakePoint takes (lng, lat) order — DO NOT swap.
-- The UPDATE only fills rows where geom is currently NULL, so re-running the
-- migration after partial population just tops up the missing rows.

ALTER TABLE bar_pub
    ADD COLUMN IF NOT EXISTS geom geometry(Point, 4326);

UPDATE bar_pub
   SET geom = ST_SetSRID(ST_MakePoint(bar_longitude, bar_latitude), 4326)
 WHERE geom IS NULL
   AND bar_longitude IS NOT NULL
   AND bar_latitude  IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_bar_pub_geom
    ON bar_pub USING GIST (geom);


-- ---------------------------------------------------------------------------
-- 3. business: add Point geometry + populate + GIST index
-- ---------------------------------------------------------------------------
-- Source columns: biz_longitude, biz_latitude.
-- This table has ~19,000 rows; the index is essential to keep
-- ST_DWithin queries under tens of milliseconds at runtime.

ALTER TABLE business
    ADD COLUMN IF NOT EXISTS geom geometry(Point, 4326);

UPDATE business
   SET geom = ST_SetSRID(ST_MakePoint(biz_longitude, biz_latitude), 4326)
 WHERE geom IS NULL
   AND biz_longitude IS NOT NULL
   AND biz_latitude  IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_business_geom
    ON business USING GIST (geom);


-- ---------------------------------------------------------------------------
-- 4. residential_dwelling: add Point geometry + populate + GIST index
-- ---------------------------------------------------------------------------
-- Source columns: dwell_longitude, dwell_latitude.
-- Used for the Eyes-on-street dimension at scoring time.

ALTER TABLE residential_dwelling
    ADD COLUMN IF NOT EXISTS geom geometry(Point, 4326);

UPDATE residential_dwelling
   SET geom = ST_SetSRID(ST_MakePoint(dwell_longitude, dwell_latitude), 4326)
 WHERE geom IS NULL
   AND dwell_longitude IS NOT NULL
   AND dwell_latitude  IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_residential_dwelling_geom
    ON residential_dwelling USING GIST (geom);
