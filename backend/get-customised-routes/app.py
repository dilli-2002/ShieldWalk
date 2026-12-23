import json
import math
import os
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from urllib.parse import urlencode
from urllib.request import Request, urlopen
from zoneinfo import ZoneInfo

import pg8000.dbapi

SENSOR_API_BASE = "https://data.melbourne.vic.gov.au/api/explore/v2.1/catalog/datasets/pedestrian-counting-system-past-hour-counts-per-minute/exports/json?where=sensing_datetime%20%3E%3D%20now(hours%3D-1)"

DIRECTIONS_URL = "https://maps.googleapis.com/maps/api/directions/json"

CROWD_CORRIDOR_M = 150.0
CROWD_COVERAGE_M = 300.0

LIGHTING_CORRIDOR_M = 30.0
LIGHTING_COVERAGE_M = 200.0

AMENITIES_CORRIDOR_M = 50.0

# Eyes-on-street and Bar Risk dimensions (Epic 3, Phase 5b — kept consistent
# with predict-conditions-lambda's radius/scoring conventions so a route's
# section score and a single-point score for the same street agree).
EYES_CORRIDOR_M = 50.0   # residential + business density along the section
BAR_CORRIDOR_M  = 50.0   # bar proximity along the section

MIN_DISTANCE_M = 10.0
SECTION_TARGET_LENGTH_M = 150.0
EARTH_RADIUS_M = 6371000.0
BBOX_PAD_M = 400.0

# User-tunable weights — these are the 4 sliders defined in
# AC 1.1.1 (Lighting / Crowd / Distance / Amenities, sums to 1.0).
DEFAULT_USER_WEIGHTS = {
    "lighting":  0.35,
    "crowd":     0.25,
    "distance":  0.20,
    "amenities": 0.20,
}

# Backend-fixed weights — Eyes-on-street and Bar Risk are NOT exposed as
# user sliders. They contribute a constant 30% of the score regardless of
# the user's preferences, so a user who maxes out "Lighting" can't
# accidentally turn off the night-time bar penalty (AC 3.4 + Ethics
# Canvas: predictable safety floor). The user's 4 weights are rescaled
# to fill the remaining 70%.
DEFAULT_FIXED_WEIGHTS = {
    "eyes":     0.20,
    "bar_risk": 0.10,
}

# Combined defaults (sum to 1.0). Mostly used when a request supplies no
# weights at all.
DEFAULT_WEIGHTS = {**DEFAULT_USER_WEIGHTS, **DEFAULT_FIXED_WEIGHTS}

AMENITY_SUB_WEIGHTS = {
    "support_open": 4.0,
    "toilet": 2.0,
    "fountain": 1.0,
    "furniture": 0.5,
}

# Bar-risk time-of-day factor (matches predict-conditions-lambda).
# get-customised-routes runs against "now" so we use the current
# Melbourne hour to pick the multiplier when scoring sections.
BAR_TIME_FACTOR_DAY     = 0.2   # 06:00 – 17:59 — bars mostly add eyes
BAR_TIME_FACTOR_EVENING = 0.6   # 18:00 – 21:59 — moderate weight
BAR_TIME_FACTOR_NIGHT   = 1.0   # 22:00 – 05:59 — full risk weight

MELBOURNE_TZ = ZoneInfo("Australia/Melbourne")
DAY_COLS = [
    "svc_hours_monday",
    "svc_hours_tuesday",
    "svc_hours_wednesday",
    "svc_hours_thursday",
    "svc_hours_friday",
    "svc_hours_saturday",
    "svc_hours_sunday",
]


def db_connect():

    return pg8000.dbapi.connect(
        host=os.environ["DB_HOST"],
        port=int(os.environ.get("DB_PORT", "5432")),
        database=os.environ["DB_NAME"],
        user=os.environ["DB_USER"],
        password=os.environ["DB_PASSWORD"],
        timeout=10,
    )


def bad_request(msg):
    return {
        "statusCode": 400,
        "headers": {"Content-Type": "application/json"},
        "body": json.dumps({"error": msg}),
    }


# Open-hours parsing ,handles "25:00" overnight + yesterday spillover
def _hhmm_to_minutes(s):
    if not s or not isinstance(s, str):
        return None
    parts = s.split(":")
    if len(parts) < 2:
        return None
    try:
        return int(parts[0]) * 60 + int(parts[1])
    except ValueError:
        return None


def _parse_hours_json(raw):
    if not raw:
        return []
    data = raw
    if isinstance(raw, str):
        try:
            data = json.loads(raw)
        except (TypeError, ValueError):
            return []
    if isinstance(data, dict):
        data = [data]
    if not isinstance(data, list):
        return []
    windows = []
    for entry in data:
        if not isinstance(entry, dict):
            continue
        sm = _hhmm_to_minutes(entry.get("start") or entry.get("open"))
        em = _hhmm_to_minutes(entry.get("end") or entry.get("close"))
        if sm is None or em is None:
            continue
        windows.append((sm, em))
    return windows


def is_service_open(today_raw, yesterday_raw, current_mins):
    for start, end in _parse_hours_json(today_raw):
        if end <= 1440:
            if start <= current_mins < end:
                return True
        elif current_mins >= start:
            return True
    for _, end in _parse_hours_json(yesterday_raw):
        if end > 1440 and current_mins < (end - 1440):
            return True
    return False


# Data fetching
def fetch_sensor_counts():
    req = Request(SENSOR_API_BASE, headers={"Accept": "application/json"})
    with urlopen(req, timeout=25) as resp:
        data = json.loads(resp.read().decode())

    # /exports/json returns a bare list; /records returns {"results": [...]}.
    if isinstance(data, list):
        results = data
    else:
        results = data.get("results", []) or []
    aggregated = {}

    for row in results:
        loc_id = row.get("location_id")
        if loc_id is None:
            continue
        try:
            count = int(row.get("total_of_directions") or 0)
        except (TypeError, ValueError):
            count = 0
        sensing_dt = row.get("sensing_datetime")
        existing = aggregated.get(loc_id)
        if not existing:
            aggregated[loc_id] = {
                "location_id": loc_id,
                "total_of_directions": count,
                "sensing_datetime": sensing_dt,
            }
            continue
        existing["total_of_directions"] += count
        if sensing_dt and (
            not existing["sensing_datetime"] or sensing_dt > existing["sensing_datetime"]
        ):
            existing["sensing_datetime"] = sensing_dt

    return aggregated


def fetch_sensor_locations():
    conn = db_connect()
    try:
        cur = conn.cursor()
        cur.execute(
            "SELECT sensor_id, sensor_description, sensor_latitude, sensor_longitude "
            "FROM pedestrian_sensor"
        )
        rows = cur.fetchall()
        col_names = [d[0] for d in cur.description]
    finally:
        conn.close()
    return {r["sensor_id"]: r for r in (dict(zip(col_names, row)) for row in rows)}


def _bbox_from_points(points, pad_m=BBOX_PAD_M):
    if not points:
        return None
    lats = [p[0] for p in points]
    lngs = [p[1] for p in points]
    avg_lat = (min(lats) + max(lats)) / 2
    lat_pad = pad_m / 111000.0
    lng_pad = pad_m / (111000.0 * max(0.1, math.cos(math.radians(avg_lat))))
    return (
        min(lats) - lat_pad,
        max(lats) + lat_pad,
        min(lngs) - lng_pad,
        max(lngs) + lng_pad,
    )


def _bbox_union(points_lists):
    merged = []
    for pts in points_lists:
        merged.extend(pts)
    return _bbox_from_points(merged)


def _rows_as_dicts(cur):
    col_names = [d[0] for d in cur.description]
    return [dict(zip(col_names, row)) for row in cur.fetchall()]


def fetch_spatial_features(bbox):
    """Returns (lights, toilets, fountains, furniture, services,
                bars, residences, businesses) — each a list of
    feature dicts filtered to the route bbox.

    Bars / residences / businesses were added for Epic 3 Phase 5b so that
    the route scorer can compute the new Eyes-on-street and Bar-risk
    dimensions consistently with the single-point predict-conditions
    Lambda. They depend on the geom + GIST index added by
    Machine Learning/scripts/00_db_migration.sql — running the migration
    is a prerequisite for this code to be fast (it still works without
    indexes, just slowly).
    """
    if not bbox:
        return [], [], [], [], [], [], [], []
    min_lat, max_lat, min_lng, max_lng = bbox
    env_args = (min_lng, min_lat, max_lng, max_lat)
    env_sql = "ST_MakeEnvelope(%s, %s, %s, %s, 4326)"

    conn = db_connect()
    try:
        cur = conn.cursor()

        cur.execute(
            f"SELECT ST_Y(geom) AS lat, ST_X(geom) AS lng "
            f"FROM street_light_grid WHERE geom && {env_sql}",
            env_args,
        )
        lights = _rows_as_dicts(cur)

        cur.execute(
            f"SELECT ST_Y(geom) AS lat, ST_X(geom) AS lng "
            f"FROM public_toilet WHERE geom && {env_sql}",
            env_args,
        )
        toilets = _rows_as_dicts(cur)

        cur.execute(
            f"SELECT ST_Y(geom) AS lat, ST_X(geom) AS lng "
            f"FROM drinking_fountain WHERE geom && {env_sql}",
            env_args,
        )
        fountains = _rows_as_dicts(cur)

        cur.execute(
            f"SELECT ST_Y(geom) AS lat, ST_X(geom) AS lng "
            f"FROM street_furniture_grid WHERE geom && {env_sql}",
            env_args,
        )
        furniture = _rows_as_dicts(cur)

        day_cols_sql = ", ".join(DAY_COLS)
        cur.execute(
            f"SELECT ST_Y(geom) AS lat, ST_X(geom) AS lng, {day_cols_sql} "
            f"FROM support_service WHERE geom && {env_sql}",
            env_args,
        )
        service_rows = _rows_as_dicts(cur)

        # ---- Phase 5b additions ----
        cur.execute(
            f"SELECT ST_Y(geom) AS lat, ST_X(geom) AS lng, "
            f"       COALESCE(bar_patron_capacity, 0) AS capacity "
            f"  FROM bar_pub WHERE geom && {env_sql}",
            env_args,
        )
        bars = _rows_as_dicts(cur)

        cur.execute(
            f"SELECT ST_Y(geom) AS lat, ST_X(geom) AS lng, "
            f"       COALESCE(dwell_count, 1) AS dwell_count "
            f"  FROM residential_dwelling WHERE geom && {env_sql}",
            env_args,
        )
        residences = _rows_as_dicts(cur)

        cur.execute(
            f"SELECT ST_Y(geom) AS lat, ST_X(geom) AS lng "
            f"  FROM business WHERE geom && {env_sql}",
            env_args,
        )
        businesses = _rows_as_dicts(cur)
    finally:
        conn.close()

    now_local = datetime.now(MELBOURNE_TZ)
    current_mins = now_local.hour * 60 + now_local.minute
    today_idx = now_local.weekday()
    yday_idx = (today_idx - 1) % 7
    today_col = DAY_COLS[today_idx]
    yday_col = DAY_COLS[yday_idx]

    services = [
        {
            "lat": float(r["lat"]),
            "lng": float(r["lng"]),
            "open": is_service_open(r.get(today_col), r.get(yday_col), current_mins),
        }
        for r in service_rows
    ]

    def _coords(rows):
        return [{"lat": float(r["lat"]), "lng": float(r["lng"])} for r in rows]

    bars_out = [
        {"lat": float(r["lat"]), "lng": float(r["lng"]),
         "capacity": int(r.get("capacity") or 0)}
        for r in bars
    ]
    residences_out = [
        {"lat": float(r["lat"]), "lng": float(r["lng"]),
         "dwell_count": int(r.get("dwell_count") or 1)}
        for r in residences
    ]
    businesses_out = _coords(businesses)

    return (
        _coords(lights), _coords(toilets), _coords(fountains),
        _coords(furniture), services,
        bars_out, residences_out, businesses_out,
    )


def build_sensor_list(counts, locations):
    sensors = []
    for loc_id, count_data in counts.items():
        loc = locations.get(loc_id)
        if not loc:
            continue
        sensors.append(
            {
                "id": loc_id,
                "lat": float(loc["sensor_latitude"]),
                "lng": float(loc["sensor_longitude"]),
                "count": int(count_data["total_of_directions"]),
            }
        )
    return sensors


def fetch_directions(origin, destination, api_key):
    q = urlencode(
        {
            "origin": origin,
            "destination": destination,
            "mode": "walking",
            "alternatives": "true",
            "key": api_key,
        }
    )
    url = f"{DIRECTIONS_URL}?{q}"
    req = Request(url, headers={"Accept": "application/json"})
    with urlopen(req, timeout=25) as resp:
        return json.loads(resp.read().decode())


# ---------- Polyline + geometry utilities ----------
def decode_polyline(encoded):
    if not encoded:
        return []
    coordinates = []
    index = 0
    lat = 0
    lng = 0
    strlen = len(encoded)
    while index < strlen:
        result = 0
        shift = 0
        while True:
            b = ord(encoded[index]) - 63
            index += 1
            result |= (b & 0x1F) << shift
            shift += 5
            if b < 0x20:
                break
        dlat = ~(result >> 1) if result & 1 else result >> 1
        lat += dlat

        result = 0
        shift = 0
        while True:
            b = ord(encoded[index]) - 63
            index += 1
            result |= (b & 0x1F) << shift
            shift += 5
            if b < 0x20:
                break
        dlng = ~(result >> 1) if result & 1 else result >> 1
        lng += dlng

        coordinates.append((lat * 1e-5, lng * 1e-5))
    return coordinates


def encode_polyline(coords):
    if not coords:
        return ""

    def _encode_unsigned(u):
        chunks = []
        while u >= 0x20:
            chunks.append(chr((0x20 | (u & 0x1F)) + 63))
            u >>= 5
        chunks.append(chr(u + 63))
        return "".join(chunks)

    result = []
    prev_lat = 0
    prev_lng = 0
    for lat, lng in coords:
        ilat = int(round(lat * 1e5))
        ilng = int(round(lng * 1e5))
        dlat = ilat - prev_lat
        dlng = ilng - prev_lng
        prev_lat = ilat
        prev_lng = ilng
        slat = ~(dlat << 1) if dlat < 0 else (dlat << 1)
        slng = ~(dlng << 1) if dlng < 0 else (dlng << 1)
        result.append(_encode_unsigned(slat))
        result.append(_encode_unsigned(slng))
    return "".join(result)


def haversine_m(lat1, lng1, lat2, lng2):
    p1 = math.radians(lat1)
    p2 = math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlmb = math.radians(lng2 - lng1)
    a = math.sin(dphi / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dlmb / 2) ** 2
    return 2 * EARTH_RADIUS_M * math.asin(min(1.0, math.sqrt(a)))


def point_to_segment_distance_m(pla, plo, ala, alo, bla, blo):
    ref_lat = (ala + bla) / 2.0
    ref_lng = (alo + blo) / 2.0
    phi = math.radians(ref_lat)

    def to_xy(lat, lng):
        x = math.radians(lng - ref_lng) * EARTH_RADIUS_M * math.cos(phi)
        y = math.radians(lat - ref_lat) * EARTH_RADIUS_M
        return x, y

    px, py = to_xy(pla, plo)
    ax, ay = to_xy(ala, alo)
    bx, by = to_xy(bla, blo)
    abx, aby = bx - ax, by - ay
    ab2 = abx * abx + aby * aby
    if ab2 < 1e-12:
        return math.hypot(px - ax, py - ay)
    t = max(0.0, min(1.0, ((px - ax) * abx + (py - ay) * aby) / ab2))
    cx, cy = ax + t * abx, ay + t * aby
    return math.hypot(px - cx, py - cy)


def min_distance_to_polyline(slat, slng, points):
    if len(points) < 2:
        if len(points) == 1:
            return haversine_m(slat, slng, points[0][0], points[0][1])
        return float("inf")
    best = float("inf")
    for i in range(len(points) - 1):
        a = points[i]
        b = points[i + 1]
        d = point_to_segment_distance_m(slat, slng, a[0], a[1], b[0], b[1])
        if d < best:
            best = d
    return best


# Used by Epic 7.2 (AC 7.2.1) to decide whether a candidate alternative is
# meaningfully different from the saved route the user already knows.
ROUTE_OVERLAP_TOLERANCE_M = 25.0
ROUTE_ALTERNATIVE_MIN_DIFFERENCE = 0.20  # 20% — anything less = "essentially the same path"


def _polyline_total_length_m(points):
    total = 0.0
    for i in range(1, len(points)):
        total += haversine_m(
            points[i - 1][0], points[i - 1][1], points[i][0], points[i][1]
        )
    return total


def route_overlap_difference(candidate_points, reference_points,
                             tolerance_m=ROUTE_OVERLAP_TOLERANCE_M):
    """
    Estimate the *length-weighted* fraction of the candidate route that does
    NOT lie within ``tolerance_m`` of the reference route's polyline.

    Returns a float in [0.0, 1.0]:
      - 0.0 → candidate hugs the reference exactly (same path)
      - 1.0 → candidate is entirely off the reference path

    The frontend / handler treat values below ROUTE_ALTERNATIVE_MIN_DIFFERENCE
    as "no meaningful alternative" and return null. We weight by segment
    length so a candidate that diverges briefly through a small back-street
    isn't rewarded just because the back-street has many vertices.
    """
    if len(candidate_points) < 2 or len(reference_points) < 2:
        return 1.0

    total_len = 0.0
    diverging_len = 0.0
    for i in range(1, len(candidate_points)):
        a = candidate_points[i - 1]
        b = candidate_points[i]
        seg_len = haversine_m(a[0], a[1], b[0], b[1])
        if seg_len <= 0:
            continue
        # Sample the segment midpoint — adequate for typical Google walking
        # routes which have short (~10-30m) segments.
        mid_lat = (a[0] + b[0]) / 2.0
        mid_lng = (a[1] + b[1]) / 2.0
        d = min_distance_to_polyline(mid_lat, mid_lng, reference_points)
        total_len += seg_len
        if d > tolerance_m:
            diverging_len += seg_len

    if total_len <= 0:
        return 1.0
    return diverging_len / total_len


def pick_alternative_route(scored_routes, exclude_polyline_encoded,
                           min_difference=ROUTE_ALTERNATIVE_MIN_DIFFERENCE):
    """
    Given a list of already-scored ShieldWalk routes and the saved route's
    encoded polyline, return the single best alternative — i.e. the highest
    *comfort score* whose path differs from the saved route by at least
    ``min_difference``. Returns ``None`` when nothing qualifies (the spec's
    AC 7.2.1 empty-state trigger).
    """
    if not scored_routes or not exclude_polyline_encoded:
        return None

    reference_points = decode_polyline(exclude_polyline_encoded)
    if len(reference_points) < 2:
        return None

    candidates = []
    for route in scored_routes:
        encoded = route.get("overview_polyline") or route.get("encoded_polyline")
        if not encoded:
            continue
        candidate_points = decode_polyline(encoded)
        diff = route_overlap_difference(candidate_points, reference_points)
        if diff < min_difference:
            continue
        candidates.append((route, diff))

    if not candidates:
        return None

    # Prefer the highest comfort score; break ties on the most-different path.
    candidates.sort(
        key=lambda item: (item[0].get("shieldwalk_score", 0), item[1]),
        reverse=True,
    )
    chosen, diff = candidates[0]
    chosen = dict(chosen)
    chosen["overlap_difference"] = round(diff, 4)
    return chosen


def synthesize_saved_route_marker(encoded_polyline):
    """Wrap an encoded saved polyline in a Google-Directions-shaped object so
    score_routes() can re-score it under today's conditions in the same
    pass as the live candidate routes (Epic 7.2 Plan B — single API call).

    Returns None when the polyline is empty or has fewer than 2 points.
    The synthesised route doesn't carry turn-by-turn steps (we don't
    have them server-side without a fresh Directions call), but the
    comparison view only reads aggregated metrics, so empty steps are
    fine.

    Distance comes from the polyline's haversine length; duration is a
    rough 1.4 m/s walk-speed estimate so the comparison panel's ETA chip
    has something to render.
    """
    if not encoded_polyline:
        return None
    points = decode_polyline(encoded_polyline)
    if len(points) < 2:
        return None

    total_m = int(round(_polyline_total_length_m(points)))
    walking_speed_mps = 1.4  # adult walking pace, ~5 km/h
    total_s = int(round(total_m / max(walking_speed_mps, 0.1)))

    if total_m >= 1000:
        dist_text = f"{total_m / 1000.0:.1f} km"
    else:
        dist_text = f"{total_m} m"
    minutes = max(1, int(round(total_s / 60.0)))
    dur_text = f"{minutes} min"

    return {
        "overview_polyline": {"points": encoded_polyline},
        "summary": "Saved route",
        "legs": [
            {
                "start_location": {"lat": points[0][0], "lng": points[0][1]},
                "end_location":   {"lat": points[-1][0], "lng": points[-1][1]},
                "distance": {"value": total_m, "text": dist_text},
                "duration": {"value": total_s, "text": dur_text},
                "steps": [],
            }
        ],
    }


def split_into_sections(points, target_length_m=SECTION_TARGET_LENGTH_M):
    if not points:
        return []
    if len(points) == 1:
        return [list(points)]

    sections = []
    current = [points[0]]
    acc = 0.0

    for i in range(1, len(points)):
        seg_len = haversine_m(points[i - 1][0], points[i - 1][1], points[i][0], points[i][1])
        acc += seg_len
        current.append(points[i])
        if acc >= target_length_m:
            sections.append(current)
            current = [points[i]]
            acc = 0.0

    if len(current) >= 2:
        sections.append(current)
    elif current and sections:
        sections[-1].extend(current)
    elif current:
        sections.append(current)

    return sections if sections else [list(points)]


#Spatial grid index for fast proximity filtering,sort into coarse lat/lng cells so each section only checks features in nearby cells instead of scanning the full list.
GRID_CELL_DEG = 0.002  # ~220m at Melbourne's latitude


class SpatialGrid:
    """Simple 2-D grid index over {lat, lng, ...} dicts."""

    __slots__ = ("_cells", "_cell_size")

    def __init__(self, features, cell_size=GRID_CELL_DEG):
        self._cell_size = cell_size
        self._cells = {}
        for f in features:
            key = (
                int(f["lat"] / cell_size),
                int(f["lng"] / cell_size),
            )
            bucket = self._cells.get(key)
            if bucket is None:
                bucket = []
                self._cells[key] = bucket
            bucket.append(f)

    def nearby(self, section_points, radius_m):
        """Return features in cells that overlap the section bbox + radius."""
        cs = self._cell_size
        # Pad in degrees: radius_m → degrees (rough, conservative)
        pad = radius_m / 111000.0 + cs
        lats = [p[0] for p in section_points]
        lngs = [p[1] for p in section_points]
        min_r = int((min(lats) - pad) / cs)
        max_r = int((max(lats) + pad) / cs)
        min_c = int((min(lngs) - pad) / cs)
        max_c = int((max(lngs) + pad) / cs)
        result = []
        for r in range(min_r, max_r + 1):
            for c in range(min_c, max_c + 1):
                bucket = self._cells.get((r, c))
                if bucket:
                    result.extend(bucket)
        return result


# ---------- Per-dimension raw scorers ----------
def crowd_raw_for_section(sensor_grid, section_points):
    raw = 0.0
    nearby_pedestrians = 0
    nearby_sensor_ids = set()
    for s in sensor_grid.nearby(section_points, CROWD_CORRIDOR_M):
        d = min_distance_to_polyline(s["lat"], s["lng"], section_points)
        if d <= CROWD_CORRIDOR_M:
            raw += s["count"] / max(d, MIN_DISTANCE_M)
            nearby_pedestrians += s["count"]
            nearby_sensor_ids.add(s["id"])
    return raw, nearby_pedestrians, nearby_sensor_ids


def crowd_has_coverage(sensor_grid, section_points):
    for s in sensor_grid.nearby(section_points, CROWD_COVERAGE_M):
        if min_distance_to_polyline(s["lat"], s["lng"], section_points) <= CROWD_COVERAGE_M:
            return True
    return False


def lighting_raw_for_section(light_grid, section_points):
    raw = 0.0
    for light in light_grid.nearby(section_points, LIGHTING_CORRIDOR_M):
        d = min_distance_to_polyline(light["lat"], light["lng"], section_points)
        if d <= LIGHTING_CORRIDOR_M:
            raw += 1.0 / max(d, MIN_DISTANCE_M)
    return raw


def lighting_has_coverage(light_grid, section_points):
    for light in light_grid.nearby(section_points, LIGHTING_COVERAGE_M):
        if min_distance_to_polyline(light["lat"], light["lng"], section_points) <= LIGHTING_COVERAGE_M:
            return True
    return False


def amenities_raw_for_section(toilet_grid, fountain_grid, furniture_grid, service_grid, section_points):
    raw = 0.0
    for f in toilet_grid.nearby(section_points, AMENITIES_CORRIDOR_M):
        if min_distance_to_polyline(f["lat"], f["lng"], section_points) <= AMENITIES_CORRIDOR_M:
            raw += AMENITY_SUB_WEIGHTS["toilet"]
    for f in fountain_grid.nearby(section_points, AMENITIES_CORRIDOR_M):
        if min_distance_to_polyline(f["lat"], f["lng"], section_points) <= AMENITIES_CORRIDOR_M:
            raw += AMENITY_SUB_WEIGHTS["fountain"]
    for f in furniture_grid.nearby(section_points, AMENITIES_CORRIDOR_M):
        if min_distance_to_polyline(f["lat"], f["lng"], section_points) <= AMENITIES_CORRIDOR_M:
            raw += AMENITY_SUB_WEIGHTS["furniture"]
    for svc in service_grid.nearby(section_points, AMENITIES_CORRIDOR_M):
        if not svc.get("open"):
            continue
        if min_distance_to_polyline(svc["lat"], svc["lng"], section_points) <= AMENITIES_CORRIDOR_M:
            raw += AMENITY_SUB_WEIGHTS["support_open"]
    return raw


# Phase 5b additions ---------------------------------------------------------
def eyes_raw_for_section(residential_grid, business_grid, section_points):
    """Eyes-on-street raw score: log-scaled count of dwellings + businesses
    within EYES_CORRIDOR_M of the section polyline. Logarithmic scaling
    keeps a single high-density block from dominating the per-route
    normalisation."""
    raw = 0.0
    res_count = 0
    biz_count = 0
    for r in residential_grid.nearby(section_points, EYES_CORRIDOR_M):
        if min_distance_to_polyline(r["lat"], r["lng"], section_points) <= EYES_CORRIDOR_M:
            res_count += int(r.get("dwell_count", 1) or 1)
    for b in business_grid.nearby(section_points, EYES_CORRIDOR_M):
        if min_distance_to_polyline(b["lat"], b["lng"], section_points) <= EYES_CORRIDOR_M:
            biz_count += 1

    raw = math.log1p(res_count) + math.log1p(biz_count)
    return raw, res_count, biz_count


def eyes_has_coverage(residential_grid, business_grid, section_points):
    """Eyes coverage flag — true if either grid has any feature in the
    section's expanded corridor. Eyes-on-street is structural data
    (residences and businesses don't move), so coverage is essentially
    "is there any built form near this stretch of road"."""
    for r in residential_grid.nearby(section_points, EYES_CORRIDOR_M):
        if min_distance_to_polyline(r["lat"], r["lng"], section_points) <= EYES_CORRIDOR_M:
            return True
    for b in business_grid.nearby(section_points, EYES_CORRIDOR_M):
        if min_distance_to_polyline(b["lat"], b["lng"], section_points) <= EYES_CORRIDOR_M:
            return True
    return False


def bar_risk_raw_for_section(bar_grid, section_points, time_factor):
    """Bar risk raw: capacity-weighted bar density within BAR_CORRIDOR_M,
    multiplied by a time-of-day factor (low during the day, full at
    night). Higher raw = more nearby bar pressure = lower comfort."""
    raw = 0.0
    bar_count = 0
    total_capacity = 0
    for b in bar_grid.nearby(section_points, BAR_CORRIDOR_M):
        d = min_distance_to_polyline(b["lat"], b["lng"], section_points)
        if d <= BAR_CORRIDOR_M:
            bar_count    += 1
            cap           = int(b.get("capacity", 0) or 0)
            total_capacity += cap
            raw += 1.0 + cap / 50.0
    return raw * time_factor, bar_count, total_capacity


def bar_time_factor_now() -> float:
    """Return the bar-risk time-of-day multiplier for the current Melbourne
    hour. get-customised-routes scores routes for 'now' (real-time
    pedestrian counts), so we anchor the bar weighting to the same
    moment for consistency."""
    h = datetime.now(MELBOURNE_TZ).hour
    if 6 <= h < 18:
        return BAR_TIME_FACTOR_DAY
    if 18 <= h < 22:
        return BAR_TIME_FACTOR_EVENING
    return BAR_TIME_FACTOR_NIGHT
# ---------------------------------------------------------------------------


def distance_scores_for_routes(route_distances):
    """One 0–100 score per route: 100 for the shortest, drops linearly to 0 at 2× shortest."""
    valid = [d for d in route_distances if d > 0]
    if not valid:
        return [100 for _ in route_distances]
    shortest = min(valid)
    scores = []
    for d in route_distances:
        if d <= 0:
            scores.append(100)
            continue
        ratio = shortest / d
        scores.append(_clip(max(0.0, min(1.0, (ratio - 0.5) * 2.0)) * 100))
    return scores


# ---------- Weight handling + section combiner ----------
def parse_weights_from_params(params):
    """Read the 4 user-tunable weights (lighting / crowd / distance /
    amenities) from query string, then rescale them so that the total
    weight allocation equals (1 - DEFAULT_FIXED_WEIGHTS sum). The two
    backend-fixed dimensions (eyes / bar_risk) keep their default values
    in the returned dict — see DEFAULT_FIXED_WEIGHTS for rationale.

    The returned dict therefore always has 6 keys and sums to 1.0.
    """
    user_keys = ("lighting", "crowd", "distance", "amenities")
    user_w = {}
    for k in user_keys:
        raw = params.get(f"w_{k}")
        if raw is None:
            user_w[k] = DEFAULT_USER_WEIGHTS[k]
            continue
        try:
            user_w[k] = max(0.0, float(raw))
        except (TypeError, ValueError):
            user_w[k] = DEFAULT_USER_WEIGHTS[k]

    user_total = sum(user_w.values())
    if user_total <= 0:
        # User zeroed everything — fall back to defaults.
        user_w = dict(DEFAULT_USER_WEIGHTS)
        user_total = sum(user_w.values())

    fixed_total = sum(DEFAULT_FIXED_WEIGHTS.values())   # 0.30 by default
    available   = 1.0 - fixed_total                     # 0.70 by default
    scale       = available / user_total

    return {
        **{k: user_w[k] * scale for k in user_keys},
        **DEFAULT_FIXED_WEIGHTS,
    }


def combine_section_score(dim_scores, dim_covered, weights):
    """Weighted average over covered dimensions only — uncovered dims drop
    out and remaining weights are renormalized so unknown ≠ zero.

    The bar_risk dimension is treated specially: a HIGH score means MORE
    nearby bar pressure (worse comfort), so we contribute (100 - score)
    rather than score. All other dimensions are positive (higher = better).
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


def _clip(v):
    v = int(round(v))
    return max(0, min(100, v))


# ---------- Top-level pipeline ----------
def parse_google_route(route):
    legs = route.get("legs") or []
    if not legs:
        return None
    leg0 = legs[0]
    enc = (route.get("overview_polyline") or {}).get("points")
    if not enc:
        return None

    start = leg0.get("start_location") or {}
    end = leg0.get("end_location") or {}
    dist = leg0.get("distance") or {}
    dur = leg0.get("duration") or {}

    steps = []
    for s in leg0.get("steps") or []:
        end_loc = s.get("end_location") or {}
        d = s.get("distance") or {}
        steps.append({
            "instruction": s.get("html_instructions", ""),
            "maneuver": s.get("maneuver", ""),
            "distance_value": int(d.get("value", 0)),
            "distance_text": d.get("text", ""),
            "end_lat": float(end_loc.get("lat", 0)),
            "end_lng": float(end_loc.get("lng", 0)),
        })

    return {
        "overview_encoded": enc,
        "distance_text": dist.get("text", ""),
        "distance_value": int(dist.get("value", 0)),
        "duration_text": dur.get("text", ""),
        "duration_value": int(dur.get("value", 0)),
        "summary": route.get("summary", ""),
        "start_location": {"lat": float(start.get("lat")), "lng": float(start.get("lng"))},
        "end_location": {"lat": float(end.get("lat")), "lng": float(end.get("lng"))},
        "steps": steps,
    }


def route_level_totals(sensor_grid, full_points):
    seen = set()
    total_ped = 0
    for s in sensor_grid.nearby(full_points, CROWD_CORRIDOR_M):
        d = min_distance_to_polyline(s["lat"], s["lng"], full_points)
        if d <= CROWD_CORRIDOR_M and s["id"] not in seen:
            seen.add(s["id"])
            total_ped += s["count"]
    return len(seen), total_ped


def score_routes(google_routes, sensors, lights, toilets, fountains,
                 furniture, services, bars, residences, businesses, weights):
    # Build spatial grid indexes once — all scorers query these instead of
    # scanning full lists. Eyes/Bar grids added in Phase 5b.
    sensor_grid     = SpatialGrid(sensors)
    light_grid      = SpatialGrid(lights)
    toilet_grid     = SpatialGrid(toilets)
    fountain_grid   = SpatialGrid(fountains)
    furniture_grid  = SpatialGrid(furniture)
    service_grid    = SpatialGrid(services)
    bar_grid        = SpatialGrid(bars)
    residence_grid  = SpatialGrid(residences)
    business_grid   = SpatialGrid(businesses)

    bar_time_factor = bar_time_factor_now()

    per_route = []
    all_crowd_raws    = []
    all_light_raws    = []
    all_amen_raws     = []
    all_eyes_raws     = []
    all_bar_risk_raws = []

    for gr in google_routes:
        meta = parse_google_route(gr)
        if not meta:
            continue
        full_points = decode_polyline(meta["overview_encoded"])
        if len(full_points) < 2:
            continue

        sections_pts = split_into_sections(full_points)
        section_rows = []
        for sec in sections_pts:
            crowd_raw, nearby_ped, _ = crowd_raw_for_section(sensor_grid, sec)
            crowd_cov = crowd_has_coverage(sensor_grid, sec)
            light_raw = lighting_raw_for_section(light_grid, sec)
            light_cov = lighting_has_coverage(light_grid, sec)
            amen_raw = amenities_raw_for_section(toilet_grid, fountain_grid, furniture_grid, service_grid, sec)
            eyes_raw, res_count, biz_count = eyes_raw_for_section(residence_grid, business_grid, sec)
            eyes_cov = eyes_has_coverage(residence_grid, business_grid, sec)
            bar_risk_raw, bar_count, bar_capacity = bar_risk_raw_for_section(bar_grid, sec, bar_time_factor)

            all_crowd_raws.append(crowd_raw)
            all_light_raws.append(light_raw)
            all_amen_raws.append(amen_raw)
            all_eyes_raws.append(eyes_raw)
            all_bar_risk_raws.append(bar_risk_raw)

            pts_for_enc = sec if len(sec) >= 2 else [sec[0], sec[0]]
            section_rows.append(
                {
                    "crowd_raw":         crowd_raw,
                    "crowd_covered":     crowd_cov,
                    "nearby_pedestrians": nearby_ped,
                    "light_raw":         light_raw,
                    "light_covered":     light_cov,
                    "amenities_raw":     amen_raw,
                    # Phase 5b additions
                    "eyes_raw":          eyes_raw,
                    "eyes_covered":      eyes_cov,
                    "residential_count": res_count,
                    "business_count":    biz_count,
                    "bar_risk_raw":      bar_risk_raw,
                    "bar_count":         bar_count,
                    "bar_capacity":      bar_capacity,
                    # ---
                    "encoded_polyline":  encode_polyline(pts_for_enc),
                }
            )

        nearby_sensors, total_ped_route = route_level_totals(sensor_grid, full_points)
        per_route.append(
            {
                "meta": meta,
                "section_rows": section_rows,
                "nearby_sensors": nearby_sensors,
                "total_pedestrians_near_route": total_ped_route,
            }
        )

    def _safe_max(values):
        m = max(values) if values else 0.0
        return m if m > 0 else 1.0

    crowd_gmax    = _safe_max(all_crowd_raws)
    light_gmax    = _safe_max(all_light_raws)
    amen_gmax     = _safe_max(all_amen_raws)
    eyes_gmax     = _safe_max(all_eyes_raws)
    bar_risk_gmax = _safe_max(all_bar_risk_raws)

    dist_scores = distance_scores_for_routes([p["meta"]["distance_value"] for p in per_route])

    output_routes = []

    for idx, pr in enumerate(per_route):
        distance_score = dist_scores[idx] if idx < len(dist_scores) else 0
        sec_combined = []
        sections_out = []

        for row in pr["section_rows"]:
            crowd_score    = _clip(100 * row["crowd_raw"]    / crowd_gmax)
            light_score    = _clip(100 * row["light_raw"]    / light_gmax)
            amen_score     = _clip(100 * row["amenities_raw"] / amen_gmax)
            eyes_score     = _clip(100 * row["eyes_raw"]     / eyes_gmax)
            bar_risk_score = _clip(100 * row["bar_risk_raw"] / bar_risk_gmax)

            dim_scores = {
                "lighting":  light_score,
                "crowd":     crowd_score,
                "distance":  distance_score,
                "amenities": amen_score,
                "eyes":      eyes_score,
                "bar_risk":  bar_risk_score,
            }
            dim_covered = {
                "lighting":  row["light_covered"],
                "crowd":     row["crowd_covered"],
                "distance":  True,
                "amenities": row["amenities_raw"] > 0,
                "eyes":      row["eyes_covered"],
                # bar_risk is always "covered" — even zero bars is meaningful
                # information (no nearby alcohol-related risk).
                "bar_risk":  True,
            }
            combined = combine_section_score(dim_scores, dim_covered, weights)
            uncovered_count = sum(1 for v in dim_covered.values() if not v)
            sec_combined.append(combined)
            sections_out.append(
                {
                    "encoded_polyline":   row["encoded_polyline"],
                    "shieldwalk_score":   combined,

                    "light_score":        light_score,
                    "light_covered":      row["light_covered"],

                    "crowd_score":        crowd_score,
                    "crowd_covered":      row["crowd_covered"],

                    "amenities_score":    amen_score,
                    "amenities_covered":  row["amenities_raw"] > 0,

                    "distance_score":     distance_score,

                    # Phase 5b additions ---
                    "eyes_score":         eyes_score,
                    "eyes_covered":       row["eyes_covered"],
                    "residential_count":  row["residential_count"],
                    "business_count":     row["business_count"],

                    "bar_risk_score":     bar_risk_score,
                    "bar_risk_covered":   True,
                    "bar_count":          row["bar_count"],
                    "bar_capacity":       row["bar_capacity"],
                    # ---

                    "low_confidence":     uncovered_count >= 2,
                    "nearby_pedestrians": row["nearby_pedestrians"],
                }
            )

        route_score = int(round(sum(sec_combined) / len(sec_combined))) if sec_combined else 0
        m = pr["meta"]
        output_routes.append(
            {
                "shieldwalk_score": route_score,
                "distance_text": m["distance_text"],
                "distance_value": m["distance_value"],
                "duration_text": m["duration_text"],
                "duration_value": m["duration_value"],
                "summary": m["summary"],
                "overview_polyline": m["overview_encoded"],
                "start_location": m["start_location"],
                "end_location": m["end_location"],
                "nearby_sensors": pr["nearby_sensors"],
                "total_pedestrians_near_route": pr["total_pedestrians_near_route"],
                "distance_score": distance_score,
                "sections": sections_out,
                "steps": m["steps"],
            }
        )

    output_routes.sort(key=lambda r: r["shieldwalk_score"], reverse=True)
    return output_routes


def lambda_handler(event, context):
    params = event.get("queryStringParameters") or {}
    origin = params.get("origin")
    destination = params.get("destination")
    if not origin or not destination:
        return bad_request("origin and destination are required")

    weights = parse_weights_from_params(params)
    # AC 7.2.1 — saved-route comparison flow. When set, the response
    # returns a single best alternative whose path differs from the saved
    # route by at least 20%, alongside the original route list. If no
    # candidate is meaningfully different the field is null and the
    # frontend renders the empty-state banner.
    exclude_polyline = params.get("excludeRoutePolyline") or params.get("exclude_route_polyline")

    # Epic 7.2 Plan B — when the user reloads a saved route, the frontend
    # passes the saved polyline as `extraPolyline` so the Lambda re-scores
    # it under the same per-route normalisation as today's live candidates.
    # Returned separately under `saved_route` so the comparison view can
    # render "Your saved route" vs "Best route" without a second API hop.
    extra_polyline = params.get("extraPolyline") or params.get("extra_polyline")

    api_key = os.environ.get("GOOGLE_MAPS_API_KEY", "")
    if not api_key:
        return {
            "statusCode": 500,
            "headers": {"Content-Type": "application/json"},
            "body": json.dumps({"error": "GOOGLE_MAPS_API_KEY is not configured"}),
        }

    try:
        with ThreadPoolExecutor(max_workers=3) as pool:
            fut_dir = pool.submit(fetch_directions, origin, destination, api_key)
            fut_counts = pool.submit(fetch_sensor_counts)
            fut_locs = pool.submit(fetch_sensor_locations)
            print("submitted: directions, sensor_counts, sensor_locations")
            dir_data = fut_dir.result(timeout=28)
            print("directions: done")
            counts = fut_counts.result(timeout=28)
            print(f"sensor_counts: done, locations={len(counts)}")
            locations = fut_locs.result(timeout=15)
            print(f"sensor_locations: done, count={len(locations)}")

        if dir_data.get("status") not in ("OK", "ZERO_RESULTS"):
            err = dir_data.get("error_message") or dir_data.get("status")
            return {
                "statusCode": 502,
                "headers": {"Content-Type": "application/json"},
                "body": json.dumps({"error": f"Directions API: {err}"}),
            }

        google_routes = (dir_data.get("routes") or [])[:5]

        # Plan B: append the saved polyline as a synthetic candidate so it
        # rides through the same scoring pipeline. Done BEFORE the early
        # exit so a saved route can still be re-scored even when Google
        # returns zero alternatives for the live origin/destination.
        synth_saved = synthesize_saved_route_marker(extra_polyline) if extra_polyline else None
        if synth_saved is not None:
            google_routes.append(synth_saved)

        if not google_routes:
            body = {"routes": [], "weights": weights, "message": "No walking routes found."}
            return {
                "statusCode": 200,
                "headers": {"Content-Type": "application/json"},
                "body": json.dumps(body),
            }

        # Single bbox covering all candidate routes → one spatial fetch for the full set.
        all_route_points = []
        for gr in google_routes:
            enc = (gr.get("overview_polyline") or {}).get("points")
            if enc:
                all_route_points.append(decode_polyline(enc))
        bbox = _bbox_union(all_route_points)
        print(f"fetching spatial features for bbox={bbox}")
        (lights, toilets, fountains, furniture, services,
         bars, residences, businesses) = fetch_spatial_features(bbox)
        print(
            f"spatial: lights={len(lights)} toilets={len(toilets)} "
            f"fountains={len(fountains)} furniture={len(furniture)} "
            f"services={len(services)} bars={len(bars)} "
            f"residences={len(residences)} businesses={len(businesses)}"
        )

        sensors = build_sensor_list(counts, locations)
        scored = score_routes(
            google_routes, sensors,
            lights, toilets, fountains, furniture, services,
            bars, residences, businesses,
            weights,
        )

        # Plan B continued: pull the saved-route entry out of `scored` so
        # `routes` only contains today's live candidates. Match by encoded
        # polyline — that string is the saved-route's identity. If Google
        # happens to have returned an identical path (rare but possible),
        # we still pop the first match: the data is the same either way.
        saved_route_scored = None
        if extra_polyline:
            for i, r in enumerate(scored):
                # parse_google_route stores the encoded string verbatim, so plain equality works.
                if r.get("overview_polyline") == extra_polyline:
                    saved_route_scored = scored.pop(i)
                    break

        body = {"routes": scored, "weights": weights}

        if saved_route_scored is not None:
            # Compute overlap-difference vs today's best so the frontend
            # can decide whether the comparison view is worth showing
            # without redoing the geometry math itself.
            best = scored[0] if scored else None
            best_encoded = (
                best.get("overview_polyline") if best else None
            )
            overlap_diff = None
            if best_encoded:
                saved_pts = decode_polyline(extra_polyline)
                best_pts = decode_polyline(best_encoded)
                overlap_diff = round(
                    route_overlap_difference(best_pts, saved_pts), 4
                )
            body["saved_route"] = saved_route_scored
            body["saved_vs_best_overlap_difference"] = overlap_diff
            body["saved_vs_best_meaningfully_different"] = (
                overlap_diff is not None
                and overlap_diff >= ROUTE_ALTERNATIVE_MIN_DIFFERENCE
            )

        if exclude_polyline:
            alternative = pick_alternative_route(scored, exclude_polyline)
            body["alternative"] = alternative
            body["alternative_overlap_threshold"] = ROUTE_ALTERNATIVE_MIN_DIFFERENCE

    except Exception as e:
        return {
            "statusCode": 500,
            "headers": {"Content-Type": "application/json"},
            "body": json.dumps({"error": str(e)}),
        }

    return {
        "statusCode": 200,
        "headers": {"Content-Type": "application/json"},
        "body": json.dumps(body, default=str),
    }
