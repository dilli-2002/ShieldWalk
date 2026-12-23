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


def lambda_handler(event, context):
    try:
        conn = db_connect()
        try:
            cur = conn.cursor()
            cur.execute(
                "SELECT ST_AsGeoJSON(geom) AS geojson "
                "FROM city_of_melbourne_boundary "
                "WHERE name = %s "
                "LIMIT 1",
                ("City of Melbourne",),
            )
            row = cur.fetchone()
        finally:
            conn.close()

        if not row or not row[0]:
            return {
                "statusCode": 404,
                "headers": {"Content-Type": "application/json"},
                "body": json.dumps({"error": "Boundary not found"}),
            }

        geojson = json.loads(row[0])

        return {
            "statusCode": 200,
            "headers": {"Content-Type": "application/json"},
            "body": json.dumps({"boundary": geojson}),
        }

    except Exception as e:
        return {
            "statusCode": 500,
            "headers": {"Content-Type": "application/json"},
            "body": json.dumps({"error": str(e)}),
        }
