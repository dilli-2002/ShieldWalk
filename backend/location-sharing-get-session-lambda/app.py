import json
import os
from datetime import datetime, timezone

import pg8000.dbapi


DEFAULT_PATH_LIMIT = 100
MAX_PATH_LIMIT = 500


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


def rows_as_dicts(cur):
    col_names = [d[0] for d in cur.description]
    return [dict(zip(col_names, row)) for row in cur.fetchall()]


def expire_if_needed(cur, session):
    expires_at = session["expires_at"]
    if session["status"] == "active" and expires_at and expires_at <= datetime.now(timezone.utc):
        cur.execute(
            """
            UPDATE location_share_session
            SET status = 'expired'
            WHERE id = %s
            RETURNING id, share_token, walker_label, status, started_at, expires_at,
                      ended_at, last_latitude, last_longitude, last_heading,
                      last_accuracy_m, last_recorded_at
            """,
            (session["id"],),
        )
        return rows_as_dicts(cur)[0]
    return session


def get_limit(raw):
    if raw is None:
        return DEFAULT_PATH_LIMIT
    try:
        limit = int(raw)
    except (TypeError, ValueError):
        raise ValueError("path_limit must be an integer")
    if limit < 1 or limit > MAX_PATH_LIMIT:
        raise ValueError(f"path_limit must be between 1 and {MAX_PATH_LIMIT}")
    return limit


def lambda_handler(event, context):
    params = event.get("queryStringParameters") or {}
    token = (params.get("token") or "").strip()
    if not token:
        return response(400, {"error": "Query parameter 'token' is required"})

    try:
        path_limit = get_limit(params.get("path_limit"))
    except ValueError as exc:
        return response(400, {"error": str(exc)})

    conn = db_connect()
    try:
        cur = conn.cursor()
        cur.execute(
            """
            SELECT id, share_token, walker_label, status, started_at, expires_at,
                   ended_at, last_latitude, last_longitude, last_heading,
                   last_accuracy_m, last_recorded_at
            FROM location_share_session
            WHERE share_token = %s
            """,
            (token,),
        )
        sessions = rows_as_dicts(cur)
        if not sessions:
            conn.rollback()
            return response(404, {"error": "Location sharing session not found"})

        session = expire_if_needed(cur, sessions[0])
        cur.execute(
            """
            SELECT latitude, longitude, heading, accuracy_m, recorded_at
            FROM location_share_update
            WHERE session_id = %s
            ORDER BY recorded_at DESC
            LIMIT %s
            """,
            (session["id"], path_limit),
        )
        recent_path = list(reversed(rows_as_dicts(cur)))
        conn.commit()
    except Exception as exc:
        return response(500, {"error": str(exc)})
    finally:
        conn.close()

    latest_position = None
    if session["last_latitude"] is not None and session["last_longitude"] is not None:
        latest_position = {
            "latitude": session["last_latitude"],
            "longitude": session["last_longitude"],
            "heading": session["last_heading"],
            "accuracy_m": session["last_accuracy_m"],
            "recorded_at": session["last_recorded_at"],
        }

    return response(
        200,
        {
            "session": {
                "id": session["id"],
                "share_token": session["share_token"],
                "walker_label": session["walker_label"],
                "status": session["status"],
                "started_at": session["started_at"],
                "expires_at": session["expires_at"],
                "ended_at": session["ended_at"],
                "is_active": session["status"] == "active",
            },
            "latest_position": latest_position,
            "recent_path": recent_path,
        },
    )
