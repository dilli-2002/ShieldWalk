import json
import os
from datetime import datetime, timezone

import pg8000.dbapi


def db_connect():
    return pg8000.dbapi.connect(
        host=os.environ["DB_HOST"],
        port=int(os.environ.get("DB_PORT", "5432")),
        database=os.environ["DB_NAME"],
        user=os.environ["DB_USER"],
        password=os.environ["DB_PASSWORD"],
    )


def response(status_code, body):
    return {
        "statusCode": status_code,
        "headers": {"Content-Type": "application/json"},
        "body": json.dumps(body, default=str),
    }


def parse_body(event):
    raw_body = event.get("body")
    if not raw_body:
        return {}
    if event.get("isBase64Encoded"):
        raise ValueError("Base64 request bodies are not supported")
    try:
        return json.loads(raw_body)
    except (TypeError, ValueError):
        raise ValueError("Request body must be valid JSON")


def rows_as_dicts(cur):
    col_names = [d[0] for d in cur.description]
    return [dict(zip(col_names, row)) for row in cur.fetchall()]


def parse_float(value, field_name, minimum=None, maximum=None):
    try:
        parsed = float(value)
    except (TypeError, ValueError):
        raise ValueError(f"{field_name} must be a number")
    if minimum is not None and parsed < minimum:
        raise ValueError(f"{field_name} must be >= {minimum}")
    if maximum is not None and parsed > maximum:
        raise ValueError(f"{field_name} must be <= {maximum}")
    return parsed


def parse_timestamp(raw):
    if raw in (None, ""):
        return datetime.now(timezone.utc)
    if not isinstance(raw, str):
        raise ValueError("recorded_at must be an ISO-8601 string")
    normalized = raw.strip().replace("Z", "+00:00")
    try:
        parsed = datetime.fromisoformat(normalized)
    except ValueError as exc:
        raise ValueError("recorded_at must be a valid ISO-8601 timestamp") from exc
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


def expire_if_needed(cur, session):
    expires_at = session["expires_at"]
    if session["status"] == "active" and expires_at and expires_at <= datetime.now(timezone.utc):
        cur.execute(
            """
            UPDATE location_share_session
            SET status = 'expired'
            WHERE id = %s
            RETURNING id, share_token, status, expires_at
            """,
            (session["id"],),
        )
        return rows_as_dicts(cur)[0]
    return session


def lambda_handler(event, context):
    try:
        body = parse_body(event)
    except ValueError as exc:
        return response(400, {"error": str(exc)})

    token = str(body.get("token") or "").strip()
    if not token:
        return response(400, {"error": "Field 'token' is required"})

    try:
        latitude = parse_float(body.get("latitude"), "latitude", -90, 90)
        longitude = parse_float(body.get("longitude"), "longitude", -180, 180)
        heading = None
        if body.get("heading") not in (None, ""):
            heading = parse_float(body.get("heading"), "heading", 0, 360)
        accuracy_m = None
        if body.get("accuracy_m") not in (None, ""):
            accuracy_m = parse_float(body.get("accuracy_m"), "accuracy_m", 0, None)
        recorded_at = parse_timestamp(body.get("recorded_at"))
    except ValueError as exc:
        return response(400, {"error": str(exc)})

    conn = db_connect()
    try:
        cur = conn.cursor()
        cur.execute(
            """
            SELECT id, share_token, status, expires_at
            FROM location_share_session
            WHERE share_token = %s
            FOR UPDATE
            """,
            (token,),
        )
        sessions = rows_as_dicts(cur)
        if not sessions:
            conn.rollback()
            return response(404, {"error": "Location sharing session not found"})

        session = expire_if_needed(cur, sessions[0])
        if session["status"] != "active":
            conn.commit()
            return response(
                409,
                {
                    "error": f"Location sharing session is {session['status']}",
                    "status": session["status"],
                },
            )

        cur.execute(
            """
            INSERT INTO location_share_update (
                session_id,
                latitude,
                longitude,
                heading,
                accuracy_m,
                recorded_at
            )
            VALUES (%s, %s, %s, %s, %s, %s)
            """,
            (session["id"], latitude, longitude, heading, accuracy_m, recorded_at),
        )
        cur.execute(
            """
            UPDATE location_share_session
            SET last_latitude = %s,
                last_longitude = %s,
                last_heading = %s,
                last_accuracy_m = %s,
                last_recorded_at = %s
            WHERE id = %s
            RETURNING id, share_token, status, last_latitude, last_longitude,
                      last_heading, last_accuracy_m, last_recorded_at
            """,
            (latitude, longitude, heading, accuracy_m, recorded_at, session["id"]),
        )
        updated_session = rows_as_dicts(cur)[0]
        conn.commit()
    except Exception as exc:
        return response(500, {"error": str(exc)})
    finally:
        conn.close()

    return response(
        200,
        {
            "session": {
                "id": updated_session["id"],
                "share_token": updated_session["share_token"],
                "status": updated_session["status"],
            },
            "latest_position": {
                "latitude": updated_session["last_latitude"],
                "longitude": updated_session["last_longitude"],
                "heading": updated_session["last_heading"],
                "accuracy_m": updated_session["last_accuracy_m"],
                "recorded_at": updated_session["last_recorded_at"],
            },
        },
    )
