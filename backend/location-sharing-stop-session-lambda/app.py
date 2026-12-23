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


def expire_if_needed(cur, session):
    expires_at = session["expires_at"]
    if session["status"] == "active" and expires_at and expires_at <= datetime.now(timezone.utc):
        cur.execute(
            """
            UPDATE location_share_session
            SET status = 'expired'
            WHERE id = %s
            RETURNING id, share_token, status, started_at, expires_at, ended_at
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

    conn = db_connect()
    try:
        cur = conn.cursor()
        cur.execute(
            """
            SELECT id, share_token, status, started_at, expires_at, ended_at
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
        if session["status"] == "active":
            cur.execute(
                """
                UPDATE location_share_session
                SET status = 'ended',
                    ended_at = CURRENT_TIMESTAMP
                WHERE id = %s
                RETURNING id, share_token, status, started_at, expires_at, ended_at
                """,
                (session["id"],),
            )
            session = rows_as_dicts(cur)[0]
        conn.commit()
    except Exception as exc:
        return response(500, {"error": str(exc)})
    finally:
        conn.close()

    return response(
        200,
        {
            "session": {
                "id": session["id"],
                "share_token": session["share_token"],
                "status": session["status"],
                "started_at": session["started_at"],
                "expires_at": session["expires_at"],
                "ended_at": session["ended_at"],
                "is_active": session["status"] == "active",
            }
        },
    )
