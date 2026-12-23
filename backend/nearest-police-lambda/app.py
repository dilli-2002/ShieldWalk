import json
import os
import pg8000.dbapi


def db_connect():
    return pg8000.dbapi.connect(
        host=os.environ["DB_HOST"],
        port=int(os.environ.get("DB_PORT", "5432")),
        database=os.environ["DB_NAME"],
        user=os.environ["DB_USER"],
        password=os.environ["DB_PASSWORD"],
    )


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

    # Use geography type so ST_Distance returns metres, not degrees
    query = """
        SELECT
            lm_id,
            lm_name,
            ST_Y(geom) AS latitude,
            ST_X(geom) AS longitude,
            ROUND(
                ST_Distance(
                    geom::geography,
                    ST_SetSRID(ST_Point(%s, %s), 4326)::geography
                )::numeric, 0
            ) AS distance_m
        FROM landmark
        WHERE lm_sub_theme = 'Police Station'
        ORDER BY distance_m
        LIMIT 1
    """

    conn = db_connect()
    try:
        cur = conn.cursor()
        cur.execute(query, (lng, lat))
        row = cur.fetchone()
        col_names = [d[0] for d in cur.description]
    finally:
        conn.close()

    if not row:
        return {
            "statusCode": 404,
            "headers": {"Content-Type": "application/json"},
            "body": json.dumps({"error": "No police stations found"}),
        }

    result = dict(zip(col_names, row))
    result["distance_m"] = int(result["distance_m"])

    return {
        "statusCode": 200,
        "headers": {"Content-Type": "application/json"},
        "body": json.dumps(result, default=str),
    }
