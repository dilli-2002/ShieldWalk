import hashlib
import json
import os
from datetime import datetime, timezone

import pg8000.dbapi

PERIOD_YEARS = 5
ALLOWED_TABLES = ("SA2", "SA3")

# Thresholds that decide whether a signal is interesting enough to surface.

LIFT_THRESHOLD = 1.5         
TREND_THRESHOLD = 0.20       
PERCENTILE_HIGH = 0.90       
PERCENTILE_ABOVE = 0.75      
PERCENTILE_BELOW = 0.25      
RECENT_MIN_COUNT = 30       

# 1.5x the state median for that division → distinctive
# +20% recent year vs prior baseline → trending
# top 10% → "among the highest"
# top 25% → "above-average"
# bottom 25% → reassurance angle
# ignore tiny absolute counts when claiming a trend



def db_connect():
    return pg8000.dbapi.connect(
        host=os.environ["DB_HOST"],
        port=int(os.environ.get("DB_PORT", "5432")),
        database=os.environ["DB_NAME"],
        user=os.environ["DB_USER"],
        password=os.environ["DB_PASSWORD"],
    )


def _ordinal(n):
    if 10 <= (n % 100) <= 20:
        suffix = "th"
    else:
        suffix = {1: "st", 2: "nd", 3: "rd"}.get(n % 10, "th")
    return f"{n}{suffix}"


def _label_phrase(division_label):
    label = (division_label or "").strip()
    if not label:
        return "offences"
    if len(label) > 2 and label[0].isalpha() and label[1] == " ":
        label = label[2:]
    label = label.lower()
    if "offence" in label or label.endswith("s"):
        return label
    return label + "s"


def _confidence_from_method(method):
    if not method:
        return "unknown"
    method_lower = method.lower()
    if "exact" in method_lower or "(vic.) suffix" in method_lower or "hyphen format" in method_lower:
        return "exact"
    if "lga exact" in method_lower or "lga partial" in method_lower:
        return "lga-only"
    return "fuzzy"


# Sentence templates — picked deterministically by suburb id so the same area
# always gets the same wording on revisit.

TEMPLATES = {
    "trend": [
        "Recent uptick in {phrase} reported around {suburb} ({pct}+ vs prior years).",
        "{phrase} have risen sharply in {suburb} recently — {pct}+ above the prior baseline.",
        "Heads up — {phrase} are trending higher in {suburb} (last year up {pct}).",
    ],
    "distinctive": [
        "{suburb} stands out for {phrase} — about {lift}× the Victorian median.",
        "Unusually high {phrase} in {suburb} — roughly {lift}× the typical Victorian suburb.",
        "{phrase} run notably higher in {suburb} than across most of Victoria ({lift}× the median).",
    ],
    "rank_high": [
        "{suburb} ranks {ord} in Victoria for {phrase} over the past {years} years.",
        "Among Victoria's top areas for {phrase}: {suburb} is {ord} (last {years} yr).",
    ],
    "rank_above": [
        "{suburb} sees above-average {phrase} compared with the rest of Victoria.",
        "{phrase} run a bit higher than the Victorian average in {suburb}.",
    ],
    "reassurance": [
        "{suburb} reports below-average {phrase} compared with most of Victoria.",
        "Lower-than-typical {phrase} in {suburb} over the past {years} years.",
    ],
    "fallback": [
        "{suburb} — recent activity recorded for {phrase}.",
        "Tap to see what's been recorded in {suburb} over the past {years} years.",
    ],
}


def _stable_pick(items, seed_key):
    """Deterministic pick from a list, keyed on suburb id so phrasing is stable per area."""
    if not items:
        return None
    h = hashlib.md5(str(seed_key).encode()).digest()[0]
    return items[h % len(items)]


def _format_pct(p):
    """0.38 → '38%'."""
    return f"{int(round(p * 100))}%"


def _format_lift(x):
    return f"{x:.1f}"


def _resolve_sa3_for_sa2(cur, sa2_id):
    cur.execute(
        """
        SELECT s3.id, s3."SA3_NAME21"
        FROM vic_sa2_area s2
        JOIN vic_sa3_area s3 ON s2."SA3_CODE21" = s3."SA3_CODE21"
        WHERE s2.id = %s
        LIMIT 1
        """,
        (sa2_id,),
    )
    return cur.fetchone()


def _lookup_name(cur, ref_table, ref_id):
    if ref_table == "SA2":
        cur.execute('SELECT "SA2_NAME21" FROM vic_sa2_area WHERE id = %s', (ref_id,))
    else:
        cur.execute('SELECT "SA3_NAME21" FROM vic_sa3_area WHERE id = %s', (ref_id,))
    row = cur.fetchone()
    return row[0] if row else None



# Signal calculations


def _fetch_top_divisions(cur, ref_table, ref_id):
    """Top 3 divisions for the area over the 5-yr window. Returns rows of (label, total, method)."""
    cur.execute(
        """
        SELECT cbs_offence_division,
               SUM(cbs_offence_count) AS total,
               MIN(match_method) AS method
        FROM crime_geo_mapping_id
        WHERE referenced_table = %s
          AND referenced_id = %s
          AND cbs_year::int >= EXTRACT(YEAR FROM NOW())::int - %s
        GROUP BY cbs_offence_division
        ORDER BY total DESC
        LIMIT 3
        """,
        (ref_table, ref_id, PERIOD_YEARS),
    )
    return cur.fetchall()


def _fetch_distinctive_division(cur, ref_table, ref_id):
    """
    For each division this area has, compare its total against the median across
    all peer areas (same ref_table). Return the division with the highest "lift".
    Returns (division_label, total, lift) or None.
    """
    cur.execute(
        """
        WITH peer_totals AS (
            SELECT referenced_id, cbs_offence_division,
                   SUM(cbs_offence_count)::float AS total
            FROM crime_geo_mapping_id
            WHERE referenced_table = %s
              AND cbs_year::int >= EXTRACT(YEAR FROM NOW())::int - %s
            GROUP BY referenced_id, cbs_offence_division
        ),
        medians AS (
            SELECT cbs_offence_division,
                   PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY total) AS median_total
            FROM peer_totals
            GROUP BY cbs_offence_division
        )
        SELECT pt.cbs_offence_division,
               pt.total,
               CASE WHEN m.median_total > 0
                    THEN pt.total / m.median_total
                    ELSE NULL END AS lift
        FROM peer_totals pt
        JOIN medians m USING (cbs_offence_division)
        WHERE pt.referenced_id = %s
        ORDER BY lift DESC NULLS LAST
        LIMIT 1
        """,
        (ref_table, PERIOD_YEARS, ref_id),
    )
    row = cur.fetchone()
    if not row or row[2] is None:
        return None
    return (row[0], int(row[1]), float(row[2]))


def _fetch_trend_division(cur, ref_table, ref_id):
    """
    Return (division_label, recent_count, pct_change) for the division with the
    largest recent-year vs prior-baseline jump, or None if no division qualifies.
    """
    cur.execute(
        """
        WITH yearly AS (
            SELECT cbs_year::int AS yr,
                   cbs_offence_division,
                   SUM(cbs_offence_count) AS total
            FROM crime_geo_mapping_id
            WHERE referenced_table = %s
              AND referenced_id = %s
              AND cbs_year::int >= EXTRACT(YEAR FROM NOW())::int - %s
            GROUP BY cbs_year, cbs_offence_division
        ),
        latest_yr AS (SELECT MAX(yr) AS yr FROM yearly),
        recent AS (
            SELECT y.cbs_offence_division, y.total AS recent_total
            FROM yearly y, latest_yr l
            WHERE y.yr = l.yr
        ),
        baseline AS (
            SELECT y.cbs_offence_division, AVG(y.total) AS avg_total
            FROM yearly y, latest_yr l
            WHERE y.yr < l.yr
            GROUP BY y.cbs_offence_division
        )
        SELECT r.cbs_offence_division,
               r.recent_total,
               CASE WHEN b.avg_total > 0
                    THEN (r.recent_total - b.avg_total) / b.avg_total
                    ELSE NULL END AS pct_change
        FROM recent r
        JOIN baseline b USING (cbs_offence_division)
        WHERE r.recent_total >= %s
        ORDER BY pct_change DESC NULLS LAST
        LIMIT 1
        """,
        (ref_table, ref_id, PERIOD_YEARS, RECENT_MIN_COUNT),
    )
    row = cur.fetchone()
    if not row or row[2] is None:
        return None
    return (row[0], int(row[1]), float(row[2]))


def _fetch_rank_and_percentile(cur, ref_table, ref_id, division_label):
    """Rank + percentile of this area among peer areas for the given division."""
    cur.execute(
        """
        WITH totals AS (
            SELECT referenced_id, SUM(cbs_offence_count) AS total
            FROM crime_geo_mapping_id
            WHERE referenced_table = %s
              AND cbs_offence_division = %s
              AND cbs_year::int >= EXTRACT(YEAR FROM NOW())::int - %s
            GROUP BY referenced_id
        )
        SELECT RANK() OVER (ORDER BY total DESC) AS rank,
               PERCENT_RANK() OVER (ORDER BY total) AS pct_rank,
               COUNT(*) OVER () AS peer_count
        FROM totals
        WHERE referenced_id = %s
        """,
        (ref_table, division_label, PERIOD_YEARS, ref_id),
    )
    row = cur.fetchone()
    if not row:
        return None, None, None
    return int(row[0]), float(row[1]) if row[1] is not None else None, int(row[2])



# Headline picker — chooses the best signal in priority order.

def _pick_headline(suburb, seed_key, top_divisions, signals, match_confidence):
    """
    Decide the most interesting story to tell about this area.

    Priority:
      1. Trend spike (recent year up >= TREND_THRESHOLD)
      2. Distinctive division (lift >= LIFT_THRESHOLD)
      3. Rank/percentile (only when match_confidence == 'exact')
      4. Reassurance (bottom-quartile for the top-3 division)
      5. Fallback ("recorded activity")

    Returns (category, sentence, headline_division).
    """
    trend = signals.get("trend")
    distinctive = signals.get("distinctive")
    rank_info = signals.get("rank_info")

    # 1. Trend
    if trend and trend[2] is not None and trend[2] >= TREND_THRESHOLD:
        division, _recent, pct = trend
        tmpl = _stable_pick(TEMPLATES["trend"], seed_key)
        return (
            "trend",
            tmpl.format(suburb=suburb, phrase=_label_phrase(division), pct=_format_pct(pct)),
            division,
        )

    # 2. Distinctive
    if distinctive and distinctive[2] >= LIFT_THRESHOLD:
        division, _total, lift = distinctive
        tmpl = _stable_pick(TEMPLATES["distinctive"], seed_key)
        return (
            "distinctive",
            tmpl.format(suburb=suburb, phrase=_label_phrase(division), lift=_format_lift(lift)),
            division,
        )

    # 3. Rank — only for exact-confidence matches
    if match_confidence == "exact" and rank_info and rank_info["pct_rank"] is not None:
        division = rank_info["division"]
        rank = rank_info["rank"]
        pct_rank = rank_info["pct_rank"]
        if pct_rank >= PERCENTILE_HIGH:
            tmpl = _stable_pick(TEMPLATES["rank_high"], seed_key)
            return (
                "rank_high",
                tmpl.format(
                    suburb=suburb,
                    phrase=_label_phrase(division),
                    ord=_ordinal(rank),
                    years=PERIOD_YEARS,
                ),
                division,
            )
        if pct_rank >= PERCENTILE_ABOVE:
            tmpl = _stable_pick(TEMPLATES["rank_above"], seed_key)
            return (
                "rank_above",
                tmpl.format(suburb=suburb, phrase=_label_phrase(division)),
                division,
            )
        if pct_rank <= PERCENTILE_BELOW:
            tmpl = _stable_pick(TEMPLATES["reassurance"], seed_key)
            return (
                "reassurance",
                tmpl.format(suburb=suburb, phrase=_label_phrase(division), years=PERIOD_YEARS),
                division,
            )


    # 4. Fallback
    if top_divisions:
        division = top_divisions[0]["label"]
        tmpl = _stable_pick(TEMPLATES["fallback"], seed_key)
        return (
            "fallback",
            tmpl.format(suburb=suburb, phrase=_label_phrase(division), years=PERIOD_YEARS),
            division,
        )
    return None


def _build_insight(cur, ref_table, ref_id):
    div_rows = _fetch_top_divisions(cur, ref_table, ref_id)
    if not div_rows:
        return None

    top_divisions = [{"label": r[0], "count": int(r[1])} for r in div_rows]
    top_division_label = div_rows[0][0]
    suburb_total = int(div_rows[0][1])
    match_confidence = _confidence_from_method(div_rows[0][2])

    rank, pct_rank, peer_count = _fetch_rank_and_percentile(
        cur, ref_table, ref_id, top_division_label
    )

    distinctive = _fetch_distinctive_division(cur, ref_table, ref_id)
    trend = _fetch_trend_division(cur, ref_table, ref_id)

    suburb_name = _lookup_name(cur, ref_table, ref_id) or "this area"

    # Suppress numeric rank for non-exact matches (LGA fan-out problem).
    rank_for_response = rank if match_confidence == "exact" else None

    rank_info = (
        {
            "division": top_division_label,
            "rank": rank,
            "pct_rank": pct_rank,
            "peer_count": peer_count,
        }
        if rank is not None
        else None
    )

    seed_key = f"{ref_table}:{ref_id}"
    headline = _pick_headline(
        suburb_name,
        seed_key,
        top_divisions,
        {"trend": trend, "distinctive": distinctive, "rank_info": rank_info},
        match_confidence,
    )

    if headline is None:
        return None

    category, sentence, headline_division = headline

    return {
        "ref": {"table": ref_table, "id": int(ref_id)},
        "suburb": suburb_name,
        "headline_category": category,
        "headline_division": headline_division,
        "top_offence_label": top_division_label,
        "rank": rank_for_response,
        "total_in_suburb": suburb_total,
        "period_years": PERIOD_YEARS,
        "match_confidence": match_confidence,
        "display_sentence": sentence,
        "top_divisions": top_divisions,
        "signals": {
            "trend_pct": trend[2] if trend else None,
            "trend_division": trend[0] if trend else None,
            "distinctive_lift": distinctive[2] if distinctive else None,
            "distinctive_division": distinctive[0] if distinctive else None,
            "percentile_rank": pct_rank,
        },
    }


def get_insight_with_fallback(cur, ref_table, ref_id):
    """Try the requested ref; if SA2 has no rows, fall back to its parent SA3."""
    insight = _build_insight(cur, ref_table, ref_id)
    if insight is not None:
        return insight, "primary"
    if ref_table == "SA2":
        sa3_row = _resolve_sa3_for_sa2(cur, ref_id)
        if sa3_row:
            sa3_id = sa3_row[0]
            sa3_insight = _build_insight(cur, "SA3", sa3_id)
            if sa3_insight is not None:
                return sa3_insight, "sa3-fallback"
    return None, "empty"


def lambda_handler(event, context):
    headers = {"Content-Type": "application/json"}
    try:
        params = (event.get("queryStringParameters") or {}) if event else {}
        ref_table = (params.get("ref_table") or "SA2").upper()
        ref_id_raw = params.get("ref_id")

        if ref_table not in ALLOWED_TABLES:
            return {
                "statusCode": 400,
                "headers": headers,
                "body": json.dumps({"error": f"ref_table must be one of {ALLOWED_TABLES}"}),
            }
        try:
            ref_id = int(ref_id_raw)
        except (TypeError, ValueError):
            return {
                "statusCode": 400,
                "headers": headers,
                "body": json.dumps({"error": "ref_id must be an integer"}),
            }

        conn = db_connect()
        try:
            cur = conn.cursor()
            insight, source = get_insight_with_fallback(cur, ref_table, ref_id)
        finally:
            conn.close()

        if insight is None:
            return {
                "statusCode": 204,
                "headers": headers,
                "body": "",
            }

        insight["source"] = source
        insight["served_at"] = datetime.now(timezone.utc).isoformat()
        return {
            "statusCode": 200,
            "headers": headers,
            "body": json.dumps(insight),
        }

    except Exception as e:
        return {
            "statusCode": 500,
            "headers": headers,
            "body": json.dumps({"error": str(e)}),
        }
