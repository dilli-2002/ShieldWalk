import json
import os
import pg8000.dbapi
from urllib.request import urlopen, Request
from urllib.parse import urlencode

SENSOR_API_BASE = (
    "https://data.melbourne.vic.gov.au/api/explore/v2.1/catalog/datasets/"
    "pedestrian-counting-system-past-hour-counts-per-minute/exports/json"
    "?where=sensing_datetime%20%3E%3D%20now(hours%3D-1)"
)


def db_connect():
    return pg8000.dbapi.connect(
        host=os.environ["DB_HOST"],
        port=int(os.environ.get("DB_PORT", "5432")),
        database=os.environ["DB_NAME"],
        user=os.environ["DB_USER"],
        password=os.environ["DB_PASSWORD"],
    )


def fetch_sensor_counts():
    req = Request(SENSOR_API_BASE, headers={"Accept": "application/json"})
    with urlopen(req, timeout=30) as resp:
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
        except Exception:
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
        if sensing_dt and (not existing["sensing_datetime"] or sensing_dt > existing["sensing_datetime"]):
            existing["sensing_datetime"] = sensing_dt

    return aggregated


def fetch_sensor_locations():
    """Get active sensor location metadata from the database."""
    conn = db_connect()
    try:
        cur = conn.cursor()
        cur.execute(
            "SELECT sensor_id, sensor_description, sensor_latitude, sensor_longitude FROM pedestrian_sensor"
        )
        rows = cur.fetchall()
        col_names = [d[0] for d in cur.description]
    finally:
        conn.close()

    locations = {}
    for row in rows:
        record = dict(zip(col_names, row))
        locations[record["sensor_id"]] = record
    return locations


def lambda_handler(event, context):
    try:
        counts = fetch_sensor_counts()
        locations = fetch_sensor_locations()

        results = []
        for loc_id, count_data in counts.items():
            loc = locations.get(loc_id)
            if not loc:
                continue
            results.append({
                "location_id": loc_id,
                "sensing_datetime": count_data["sensing_datetime"],
                "total_of_directions": count_data["total_of_directions"],
                "sensor_description": loc["sensor_description"],
                "latitude": float(loc["sensor_latitude"]),
                "longitude": float(loc["sensor_longitude"]),
            })

        body = {"results": results}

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
