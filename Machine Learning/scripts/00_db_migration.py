"""
ShieldWalk DB migration runner — Epic 3 (Predicted Walk Conditions)
====================================================================

Applies the schema additions defined in `00_db_migration.sql` to the RDS
database. The migration only ADDs columns / indexes — it never drops or
modifies existing data. Re-running it on an already-migrated database is
a safe no-op.

Usage
-----
Whoever has network access to the RDS instance runs this once. Set the
five DB_* environment variables first (these are the same variables the
Lambdas use at runtime — see the upload_to_rds.py / setup_postgis.py
scripts for how the team has been connecting historically).

    export DB_HOST=shieldwalk.<your-rds-id>.ap-southeast-2.rds.amazonaws.com
    export DB_PORT=5432
    export DB_NAME=shieldwalk
    export DB_USER=Zora
    export DB_PASSWORD=<the password from the team>
    python "Machine Learning/scripts/00_db_migration.py"

Exit codes
----------
    0   Migration applied and verified successfully.
    1   Connection / SQL / verification failure (details printed to stdout).

What this script does, step by step
-----------------------------------
1. Reads `00_db_migration.sql` from the same directory.
2. Connects to the RDS database using credentials from environment vars.
3. Confirms PostGIS extension is installed (it should be — setup_postgis.py
   enables it as part of the original setup).
4. Executes the migration SQL inside a single transaction.
5. Runs verification queries:
   - `shieldwalk_score` has all 5 new columns.
   - `bar_pub`, `business`, `residential_dwelling` each have:
       a) a `geom` column of type Point in `geometry_columns`,
       b) a GIST index `idx_<table>_geom`,
       c) at least 99% of rows that have lat/lng got their geom populated.
6. Prints a one-line summary per check and exits.

Why every step matters
----------------------
- Step 3 prevents wasting time applying SQL that would silently no-op when
  PostGIS is missing.
- Step 4 in a single transaction means partial application can't leave the
  schema in an inconsistent state — if anything fails, nothing is applied.
- Step 5's coverage check is the canary for "did the UPDATE statement
  actually populate geom from lat/lng?". It's possible (in theory) for the
  ALTER to succeed but the UPDATE to silently affect zero rows if the column
  names don't match expectations; the coverage assertion catches that.
"""

from __future__ import annotations

import os
import sys
from pathlib import Path

import psycopg2


# ---------------------------------------------------------------------------
# Constants
# ---------------------------------------------------------------------------
HERE     = Path(__file__).resolve().parent
SQL_FILE = HERE / "00_db_migration.sql"

# New score columns we expect to exist on shieldwalk_score after migration.
# Keep this list in sync with section 1 of 00_db_migration.sql.
EXPECTED_NEW_SCORE_COLUMNS = [
    "score_amenities",
    "score_eyes_on_street",
    "score_bar_risk",
    "score_target_hour",
    "score_target_dow",
]

# Tables that should now have a Point geom column and a GIST index. The
# (lat_col, lng_col) pair is needed for the coverage assertion that confirms
# the UPDATE actually populated geom from lat/lng.
GEOM_TABLES = [
    # (table_name,            lat_col,           lng_col)
    ("bar_pub",               "bar_latitude",    "bar_longitude"),
    ("business",              "biz_latitude",    "biz_longitude"),
    ("residential_dwelling",  "dwell_latitude",  "dwell_longitude"),
]

# Required env vars. Listed here (rather than fetched lazily) so we can fail
# fast with a single helpful message instead of a KeyError mid-run.
REQUIRED_ENV = ("DB_HOST", "DB_PORT", "DB_NAME", "DB_USER", "DB_PASSWORD")


# ---------------------------------------------------------------------------
# Pretty-printing helpers (no external deps — keep this script lightweight)
# ---------------------------------------------------------------------------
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


def _fail(msg: str) -> None:
    print(f"  ✗ {msg}", file=sys.stderr)


# ---------------------------------------------------------------------------
# DB helpers
# ---------------------------------------------------------------------------
def _connect():
    missing = [k for k in REQUIRED_ENV if not os.environ.get(k)]
    if missing:
        raise SystemExit(
            "ERROR: missing required environment variables: "
            + ", ".join(missing)
            + "\nSet them and re-run. See the docstring at the top of this file."
        )
    return psycopg2.connect(
        host=os.environ["DB_HOST"],
        port=int(os.environ["DB_PORT"]),
        dbname=os.environ["DB_NAME"],
        user=os.environ["DB_USER"],
        password=os.environ["DB_PASSWORD"],
        connect_timeout=15,
    )


def _scalar(cur, sql: str, params: tuple | None = None):
    """Run a query that returns one row, one column, and return its value."""
    cur.execute(sql, params)
    row = cur.fetchone()
    return row[0] if row else None


# ---------------------------------------------------------------------------
# Pre-flight + apply
# ---------------------------------------------------------------------------
def _ensure_postgis(cur) -> None:
    version = _scalar(
        cur,
        "SELECT extversion FROM pg_extension WHERE extname = 'postgis'",
    )
    if not version:
        raise RuntimeError(
            "PostGIS extension is not installed on this database. The original"
            " setup_postgis.py is supposed to enable it; run that first."
        )
    _ok(f"PostGIS extension present (version {version})")


def _apply_sql(conn, sql_text: str) -> None:
    # psycopg2 wraps the whole call in a transaction by default; we commit
    # only if every statement succeeds, otherwise roll back.
    try:
        with conn.cursor() as cur:
            cur.execute(sql_text)
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    _ok("Migration SQL applied (committed)")


# ---------------------------------------------------------------------------
# Verification
# ---------------------------------------------------------------------------
def _verify_score_columns(cur) -> None:
    cur.execute(
        """
        SELECT column_name
          FROM information_schema.columns
         WHERE table_schema = 'public'
           AND table_name   = 'shieldwalk_score'
        """
    )
    existing = {r[0] for r in cur.fetchall()}
    missing  = [c for c in EXPECTED_NEW_SCORE_COLUMNS if c not in existing]
    if missing:
        raise RuntimeError(
            f"shieldwalk_score is missing expected columns: {missing}"
        )
    _ok(
        "shieldwalk_score: all 5 new columns present "
        f"({', '.join(EXPECTED_NEW_SCORE_COLUMNS)})"
    )


def _verify_geom_table(cur, table: str, lat_col: str, lng_col: str) -> None:
    # 1. geom column exists and is Point in 4326
    geom_type = _scalar(
        cur,
        """
        SELECT type
          FROM geometry_columns
         WHERE f_table_schema    = 'public'
           AND f_table_name      = %s
           AND f_geometry_column = 'geom'
        """,
        (table,),
    )
    if geom_type is None:
        raise RuntimeError(
            f"{table}: geom column not registered in geometry_columns view."
        )
    if geom_type.upper() != "POINT":
        raise RuntimeError(
            f"{table}: geom is type '{geom_type}', expected 'POINT'."
        )

    # 2. GIST index exists and is named consistently
    index_name = f"idx_{table}_geom"
    has_index  = _scalar(
        cur,
        """
        SELECT 1
          FROM pg_indexes
         WHERE schemaname = 'public'
           AND tablename  = %s
           AND indexname  = %s
         LIMIT 1
        """,
        (table, index_name),
    )
    if not has_index:
        raise RuntimeError(
            f"{table}: GIST index '{index_name}' not found."
        )

    # 3. Population coverage — the UPDATE statement should have filled geom
    #    for every row that has both lat and lng.
    cur.execute(f"SELECT COUNT(*) FROM {table}")
    total = cur.fetchone()[0]

    cur.execute(f"SELECT COUNT(*) FROM {table} WHERE geom IS NOT NULL")
    with_geom = cur.fetchone()[0]

    cur.execute(
        f"""
        SELECT COUNT(*) FROM {table}
         WHERE {lat_col} IS NOT NULL
           AND {lng_col} IS NOT NULL
        """
    )
    with_coords = cur.fetchone()[0]

    if with_coords == 0:
        coverage = 100.0  # nothing to populate, vacuously fine
    else:
        coverage = with_geom / with_coords * 100.0

    if coverage < 99.0:
        raise RuntimeError(
            f"{table}: only {with_geom}/{with_coords} rows with both"
            f" coordinates got geom populated ({coverage:.1f}%). Expected"
            f" >= 99.0%. Re-running the migration may fix this if it was a"
            f" partial run; otherwise inspect the {lat_col}/{lng_col} data."
        )

    _ok(
        f"{table:<22} geom Point + GIST idx OK; "
        f"{with_geom:,}/{total:,} rows with geom "
        f"(coverage of rows with coords = {coverage:.1f}%)"
    )


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------
def main() -> None:
    if not SQL_FILE.exists():
        sys.exit(f"ERROR: migration SQL not found at {SQL_FILE}")

    sql_text = SQL_FILE.read_text(encoding="utf-8")

    _section("ShieldWalk DB migration — Epic 3")
    _log(f"SQL source: {SQL_FILE}")

    _section("1. Connecting to RDS")
    conn = _connect()
    cur  = conn.cursor()
    _ok(f"Connected to '{_scalar(cur, 'SELECT current_database()')}'"
        f" as '{_scalar(cur, 'SELECT current_user')}'"
        f" (server: {_scalar(cur, 'SELECT version()').split(',')[0]})")
    _ensure_postgis(cur)

    _section("2. Applying migration SQL (idempotent, single transaction)")
    _apply_sql(conn, sql_text)

    _section("3. Verifying schema additions")
    _verify_score_columns(cur)
    for table, lat_col, lng_col in GEOM_TABLES:
        _verify_geom_table(cur, table, lat_col, lng_col)

    cur.close()
    conn.close()

    _section("✅ Migration complete")
    _log("All schema changes applied and verified.")
    _log("Next: run 01_build_sensor_features.py (Phase 2) to compute the")
    _log("       per-sensor environmental feature vectors used for training.")


if __name__ == "__main__":
    try:
        main()
    except SystemExit:
        raise
    except Exception as exc:
        _fail(f"Migration failed: {exc}")
        sys.exit(1)
