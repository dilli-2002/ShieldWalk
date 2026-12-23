import json
import os
import pg8000.dbapi
from datetime import datetime
from zoneinfo import ZoneInfo

MELB_TZ = ZoneInfo("Australia/Melbourne")

# Monday=0 through Sunday=6, matching Python's weekday()
DAY_COLS = [
    "svc_hours_monday",
    "svc_hours_tuesday",
    "svc_hours_wednesday",
    "svc_hours_thursday",
    "svc_hours_friday",
    "svc_hours_saturday",
    "svc_hours_sunday",
]

# Staffed stations provide lighting, CCTV, and human presence at night.
# Managed in code rather than a DB column to avoid schema changes.
STAFFED_STATIONS = [
    "Flinders Street Railway Station",
    "Melbourne Central Railway Station",
    "Southern Cross Railway Station",
    "Parliament Railway Station",
    "North Melbourne Railway Station",
    "Flagstaff Railway Station",
]

CATEGORY_TO_TYPE = {
    "Accommodation": "shelter",
    "Hospitals / Emergency": "hospital",
}


def db_connect():
    return pg8000.dbapi.connect(
        host=os.environ["DB_HOST"],
        port=int(os.environ.get("DB_PORT", "5432")),
        database=os.environ["DB_NAME"],
        user=os.environ["DB_USER"],
        password=os.environ["DB_PASSWORD"],
    )


def is_open_now(hours_raw, current_mins):
    """Check if a service is open given its hours JSON and the current time in minutes since midnight.

    Hours are stored as a JSON array of [start, end] pairs e.g. [["09:00","17:00"]].
    Values like "25:00" mean 1am the following day (midnight overflow).
    A span of 00:00-23:59 is treated as all-day open.
    """
    if not hours_raw:
        return False
    try:
        slots = json.loads(hours_raw)
    except Exception:
        return False
    for slot in slots:
        start_h, start_m = map(int, slot[0].split(":"))
        end_h, end_m = map(int, slot[1].split(":"))
        start = start_h * 60 + start_m
        end = end_h * 60 + end_m
        # Treat 00:00-23:59 as all-day (24/7 entries in the dataset)
        if start == 0 and end == 1439:
            return True
        if end > 1440:
            # slot crosses midnight, e.g. 22:00 - 25:00 (1am next day)
            if current_mins >= start or current_mins < end - 1440:
                return True
        else:
            if start <= current_mins < end:
                return True
    return False


def bad_request(msg):
    return {
        "statusCode": 400,
        "headers": {"Content-Type": "application/json"},
        "body": json.dumps({"error": msg}),
    }


def lambda_handler(event, context):
    params = event.get("queryStringParameters") or {}

    lat_raw = params.get("lat")
    lng_raw = params.get("lng")
    if not lat_raw or not lng_raw:
        return bad_request("lat and lng are required")

    try:
        lat = float(lat_raw)
        lng = float(lng_raw)
    except ValueError:
        return bad_request("lat and lng must be numeric")

    radius_m = float(params.get("radius_m", 1000))

    # Build a WKT geometry for the search area.
    # If waypoints are provided we use a linestring covering the full route,
    # otherwise just a single point at the user's location.
    waypoints_raw = params.get("waypoints")
    if waypoints_raw:
        try:
            waypoints = json.loads(waypoints_raw)
            coords = ", ".join(f"{p['lng']} {p['lat']}" for p in waypoints)
            route_wkt = f"LINESTRING({coords})"
        except Exception:
            route_wkt = f"POINT({lng} {lat})"
    else:
        route_wkt = f"POINT({lng} {lat})"

    now = datetime.now(MELB_TZ)
    day_col = DAY_COLS[now.weekday()]
    current_mins = now.hour * 60 + now.minute

    # --- Query 1: shelters and hospitals from support_service ---
    # day_col is always one of the hardcoded column names above, safe to interpolate
    support_query = f"""
        SELECT
            'svc_' || svc_id::text  AS id,
            svc_name                AS name,
            svc_category_1          AS category,
            svc_address_1           AS address,
            svc_suburb              AS suburb,
            svc_phone               AS phone,
            svc_website             AS website,
            svc_latitude            AS latitude,
            svc_longitude           AS longitude,
            {day_col}               AS hours_raw,
            ROUND(
                ST_Distance(
                    geom::geography,
                    ST_SetSRID(ST_GeomFromText(%s), 4326)::geography
                )::numeric, 0
            ) AS distance_m
        FROM support_service
        WHERE svc_category_1 IN ('Accommodation', 'Hospitals / Emergency')
          AND ST_DWithin(
                geom::geography,
                ST_SetSRID(ST_GeomFromText(%s), 4326)::geography,
                %s
          )
        ORDER BY distance_m
    """

    # --- Query 2: staffed transport stations from landmark ---
    # Staffed station names are hardcoded, no DB schema change required.
    # DISTINCT ON removes duplicate landmark entries for the same station name.
    station_placeholders = ", ".join(["%s"] * len(STAFFED_STATIONS))
    landmark_query = f"""
        SELECT DISTINCT ON (lm_name)
            'lm_' || lm_id::text  AS id,
            lm_name               AS name,
            ST_Y(geom)            AS latitude,
            ST_X(geom)            AS longitude,
            ROUND(
                ST_Distance(
                    geom::geography,
                    ST_SetSRID(ST_GeomFromText(%s), 4326)::geography
                )::numeric, 0
            ) AS distance_m
        FROM landmark
        WHERE lm_sub_theme = 'Railway Station'
          AND lm_name IN ({station_placeholders})
          AND ST_DWithin(
                geom::geography,
                ST_SetSRID(ST_GeomFromText(%s), 4326)::geography,
                %s
          )
        ORDER BY lm_name, distance_m
    """

    conn = db_connect()
    try:
        cur = conn.cursor()

        cur.execute(support_query, (route_wkt, route_wkt, radius_m))
        support_rows = cur.fetchall()
        support_cols = [d[0] for d in cur.description]

        cur.execute(
            landmark_query,
            (route_wkt, *STAFFED_STATIONS, route_wkt, radius_m),
        )
        landmark_rows = cur.fetchall()
        landmark_cols = [d[0] for d in cur.description]
    finally:
        conn.close()

    results = []

    # Process shelters and hospitals, apply time filter
    for row in support_rows:
        record = dict(zip(support_cols, row))
        hours_raw = record.pop("hours_raw")
        category = record.pop("category")

        if not is_open_now(hours_raw, current_mins):
            continue

        try:
            record["hours_today"] = json.loads(hours_raw) if hours_raw else []
        except Exception:
            record["hours_today"] = []

        record["type"] = CATEGORY_TO_TYPE.get(category, "support")
        record["distance_m"] = int(record["distance_m"]) if record["distance_m"] is not None else None
        results.append(record)

    # Process transport stations, always included (24/7 by nature)
    for row in landmark_rows:
        record = dict(zip(landmark_cols, row))
        record["type"] = "transport"
        record["address"] = None
        record["suburb"] = None
        record["phone"] = None
        record["website"] = None
        record["hours_today"] = None  # staffed 24/7, no hours to show
        record["distance_m"] = int(record["distance_m"]) if record["distance_m"] is not None else None
        results.append(record)

    # Sort combined results by distance
    results.sort(key=lambda r: r["distance_m"] or 0)

    body = {"results": results}
    if not results:
        body["message"] = "No help locations are currently open near this route."

    return {
        "statusCode": 200,
        "headers": {"Content-Type": "application/json"},
        "body": json.dumps(body, default=str),
    }
