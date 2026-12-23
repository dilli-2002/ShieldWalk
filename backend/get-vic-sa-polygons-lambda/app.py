import json
import os
from datetime import datetime, timezone

import pg8000.dbapi

DEFAULT_RADIUS_KM = 10.0
MAX_RADIUS_KM = 25.0
SIMPLIFY_TOLERANCE = 0.0001


def db_connect():
    return pg8000.dbapi.connect(
        host=os.environ["DB_HOST"],
        port=int(os.environ.get("DB_PORT", "5432")),
        database=os.environ["DB_NAME"],
        user=os.environ["DB_USER"],
        password=os.environ["DB_PASSWORD"],
    )


def _parse_float(value, default=None):
    if value is None or value == "":
        return default
    try:
        return float(value)
    except (TypeError, ValueError):
        return default


def lambda_handler(event, context):
    headers = {"Content-Type": "application/json"}
    try:
        params = (event.get("queryStringParameters") or {}) if event else {}
        lat = _parse_float(params.get("lat"))
        lng = _parse_float(params.get("lng"))
        radius_km = _parse_float(params.get("radius_km"), DEFAULT_RADIUS_KM)

        if lat is None or lng is None:
            return {
                "statusCode": 400,
                "headers": headers,
                "body": json.dumps({"error": "lat and lng are required!"}),
            }
        if not (-90.0 <= lat <= 90.0) or not (-180.0 <= lng <= 180.0):
            return {
                "statusCode": 400,
                "headers": headers,
                "body": json.dumps({"error": "lat/lng out of range!"}),
            }
        if radius_km <= 0:
            return {
                "statusCode": 400,
                "headers": headers,
                "body": json.dumps({"error": "radius_km must be > 0"}),
            }
        radius_km = min(radius_km, MAX_RADIUS_KM)

        conn = db_connect()
        try:
            cur = conn.cursor()
            cur.execute(
                """
                SELECT
                    id,
                    "SA2_NAME21" AS name,
                    "SA3_CODE21" AS sa3_code,
                    ST_AsGeoJSON(
                        ST_SimplifyPreserveTopology(ST_Transform(geom, 4326), %s)
                    ) AS geom_json
                FROM vic_sa2_area
                WHERE ST_DWithin(
                    ST_Transform(geom, 4326)::geography,
                    ST_SetSRID(ST_MakePoint(%s, %s), 4326)::geography,
                    %s
                )
                """,
                (SIMPLIFY_TOLERANCE, lng, lat, radius_km * 1000.0),
            )
            rows = cur.fetchall()
        finally:
            conn.close()

        features = []
        for sa2_id, name, sa3_code, geom_json in rows:
            if not geom_json:
                continue
            features.append(
                {
                    "type": "Feature",
                    "id": sa2_id,
                    "properties": {"name": name, "sa3_code": sa3_code},
                    "geometry": json.loads(geom_json),
                }
            )

        body = {
            "type": "FeatureCollection",
            "center": {"lat": lat, "lng": lng},
            "radius_km": radius_km,
            "fetched_at": datetime.now(timezone.utc).isoformat(),
            "features": features,
        }

        return {
            "statusCode": 200,
            "headers": headers,
            "body": json.dumps(body),
        }

    except Exception as e:
        return {
            "statusCode": 500,
            "headers": headers,
            "body": json.dumps({"error": str(e)}),
        }
