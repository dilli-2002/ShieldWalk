"""
rescore-routes — re-weight pre-scored route sections (Epic 1 + Epic 3)
=======================================================================

Takes a `{routes: [...], weights: {...}}` payload where each route has
already been chopped into sections by get-customised-routes (with raw
per-dimension scores attached) and recomputes the combined
`shieldwalk_score` for the user's preferred weights without going back
to the database.

The scoring model here is the SAME as the one in get-customised-routes
and predict-conditions-lambda — duplicated by design (each Lambda folder
ships independently). When changing scoring conventions, update all
three together.

Phase 5b changes
----------------
- The user-tunable weights are still the four sliders defined in
  AC 1.1.1 (Lighting / Crowd / Distance / Amenities, sum to 1.0).
- Two backend-fixed dimensions — Eyes-on-street and Bar Risk — are
  always present in the score with their default weights (sum to 0.30).
  The user's four sliders rescale to fill the remaining 0.70.
- The Bar Risk dimension is treated specially: a HIGH bar_risk_score
  means MORE nearby alcohol-related pressure (worse comfort), so we
  contribute (100 - score) instead of score during weighting.
"""

import json


# User-tunable weights — these are the 4 sliders defined in AC 1.1.1.
DEFAULT_USER_WEIGHTS = {
    "lighting":  0.35,
    "crowd":     0.25,
    "distance":  0.20,
    "amenities": 0.20,
}

# Backend-fixed weights — Eyes-on-street and Bar Risk are NOT exposed as
# user sliders. They contribute a constant 30% of the score regardless of
# the user's preferences (matches get-customised-routes / predict-conditions
# semantics).
DEFAULT_FIXED_WEIGHTS = {
    "eyes":     0.20,
    "bar_risk": 0.10,
}

DEFAULT_WEIGHTS = {**DEFAULT_USER_WEIGHTS, **DEFAULT_FIXED_WEIGHTS}


def bad_request(msg):
    return {
        "statusCode": 400,
        "headers": {"Content-Type": "application/json"},
        "body": json.dumps({"error": msg}),
    }


def _clip(v):
    v = int(round(v))
    return max(0, min(100, v))


def normalize_weights(raw):
    """Rescale user-supplied weights to fit the 6-dimension scoring model.

    The user's four weights (lighting / crowd / distance / amenities) are
    rescaled to sum to (1 - DEFAULT_FIXED_WEIGHTS sum) = 0.70 by default.
    Eyes and bar_risk weights are taken from DEFAULT_FIXED_WEIGHTS and
    merged in. The returned dict always contains all 6 keys and sums to 1.0.

    If the caller zeros out all four user weights, we fall back to
    DEFAULT_USER_WEIGHTS to avoid producing a degenerate scoring rule.
    """
    user_keys = ("lighting", "crowd", "distance", "amenities")
    raw = raw or {}

    user_w = {}
    for k in user_keys:
        try:
            user_w[k] = max(0.0, float(raw.get(k, DEFAULT_USER_WEIGHTS[k])))
        except (TypeError, ValueError):
            user_w[k] = DEFAULT_USER_WEIGHTS[k]

    user_total = sum(user_w.values())
    if user_total <= 0:
        user_w = dict(DEFAULT_USER_WEIGHTS)
        user_total = sum(user_w.values())

    fixed_total = sum(DEFAULT_FIXED_WEIGHTS.values())
    available   = 1.0 - fixed_total
    scale       = available / user_total

    return {
        **{k: user_w[k] * scale for k in user_keys},
        **DEFAULT_FIXED_WEIGHTS,
    }


# NOTE: duplicated from get-customised-routes/app.py by design — each
# Lambda folder is intentionally self-contained (one dir = one
# deployable function). When changing the combination rule, update both
# copies together.
def combine_section_score(dim_scores, dim_covered, weights):
    """Weighted average over covered dimensions only.

    bar_risk is a "risk" dimension — higher score = more nearby bars =
    worse comfort. We contribute (100 - score) for that one dimension so
    that the final number remains in the "higher is better" frame Mia
    sees in the UI.
    """
    total_w = 0.0
    total_s = 0.0
    for dim, score in dim_scores.items():
        if not dim_covered.get(dim, True):
            continue
        w = weights.get(dim, 0.0)
        if w <= 0:
            continue
        total_w += w
        if dim == "bar_risk":
            total_s += w * (100 - score)
        else:
            total_s += w * score
    if total_w <= 0:
        return 0
    return int(round(total_s / total_w))


def rescore_routes(routes, weights):
    out = []
    for route in routes or []:
        sections_in = route.get("sections") or []
        sec_out = []
        sec_combined_values = []

        route_distance_score = route.get("distance_score", 0)

        for sec in sections_in:
            light_score    = _clip(sec.get("light_score",    0))
            crowd_score    = _clip(sec.get("crowd_score",    0))
            amen_score     = _clip(sec.get("amenities_score", 0))
            distance_score = _clip(sec.get("distance_score", route_distance_score))
            # Phase 5b additions — fall back to neutral defaults when
            # operating on legacy route payloads that pre-date Phase 5b.
            eyes_score     = _clip(sec.get("eyes_score",     0))
            bar_risk_score = _clip(sec.get("bar_risk_score", 0))

            dim_scores = {
                "lighting":  light_score,
                "crowd":     crowd_score,
                "distance":  distance_score,
                "amenities": amen_score,
                "eyes":      eyes_score,
                "bar_risk":  bar_risk_score,
            }
            dim_covered = {
                "lighting":  bool(sec.get("light_covered",     True)),
                "crowd":     bool(sec.get("crowd_covered",     True)),
                "distance":  True,
                "amenities": bool(sec.get("amenities_covered", sec.get("amenities_score", 0) > 0)),
                "eyes":      bool(sec.get("eyes_covered",      sec.get("eyes_score",      0) > 0)),
                "bar_risk":  True,   # bar_risk is always "covered" — zero is informative
            }
            combined = combine_section_score(dim_scores, dim_covered, weights)
            sec_combined_values.append(combined)

            new_sec = dict(sec)
            new_sec["shieldwalk_score"] = combined
            new_sec["low_confidence"] = sum(1 for v in dim_covered.values() if not v) >= 2
            sec_out.append(new_sec)

        route_score = (
            int(round(sum(sec_combined_values) / len(sec_combined_values)))
            if sec_combined_values
            else 0
        )

        new_route = dict(route)
        new_route["sections"] = sec_out
        new_route["shieldwalk_score"] = route_score
        out.append(new_route)
    return out


def _parse_body(event):
    raw = event.get("body")
    if raw is None:
        return {}
    if isinstance(raw, (dict, list)):
        return raw
    try:
        return json.loads(raw)
    except (TypeError, ValueError):
        return None


def lambda_handler(event, context):
    body = _parse_body(event)
    if body is None:
        return bad_request("Invalid JSON body")
    if not isinstance(body, dict):
        return bad_request("Body must be a JSON object")

    routes = body.get("routes")
    if not isinstance(routes, list):
        return bad_request("routes must be a list")

    weights = normalize_weights(body.get("weights") or {})
    rescored = rescore_routes(routes, weights)

    return {
        "statusCode": 200,
        "headers": {"Content-Type": "application/json"},
        "body": json.dumps({"routes": rescored, "weights": weights}, default=str),
    }
