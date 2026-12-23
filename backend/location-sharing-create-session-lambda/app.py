import json
import os
import secrets
from datetime import datetime, timedelta, timezone

import pg8000.dbapi


DEFAULT_SESSION_MINUTES = 60
MAX_SESSION_MINUTES = 24 * 60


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


def get_frontend_base_url():
    return os.environ.get("FRONTEND_BASE_URL", "").strip().rstrip("/")


def build_share_url(token):
    frontend_base_url = get_frontend_base_url()
    if not frontend_base_url:
        return None
    return f"{frontend_base_url}/#/live/{token}"


def clamp_ttl_minutes(value):
    if value is None:
        return int(os.environ.get("LOCATION_SHARE_DEFAULT_MINUTES", DEFAULT_SESSION_MINUTES))
    try:
        ttl = int(value)
    except (TypeError, ValueError):
        raise ValueError("ttl_minutes must be an integer")
    if ttl < 1 or ttl > MAX_SESSION_MINUTES:
        raise ValueError(f"ttl_minutes must be between 1 and {MAX_SESSION_MINUTES}")
    return ttl


def rows_as_dicts(cur):
    col_names = [d[0] for d in cur.description]
    return [dict(zip(col_names, row)) for row in cur.fetchall()]


def insert_session(cur, token, walker_label, ttl_minutes):
    expires_at = datetime.now(timezone.utc) + timedelta(minutes=ttl_minutes)
    cur.execute(
        """
        INSERT INTO location_share_session (
            share_token,
            walker_label,
            status,
            started_at,
            expires_at
        )
        VALUES (%s, %s, 'active', CURRENT_TIMESTAMP, %s)
        RETURNING id, share_token, walker_label, status, started_at, expires_at
        """,
        (token, walker_label, expires_at),
    )
    return rows_as_dicts(cur)[0]


def lambda_handler(event, context):
    try:
        body = parse_body(event)
    except ValueError as exc:
        return response(400, {"error": str(exc)})

    walker_label = body.get("walker_label")
    if walker_label is not None:
        walker_label = str(walker_label).strip() or None

    try:
        ttl_minutes = clamp_ttl_minutes(body.get("ttl_minutes"))
    except ValueError as exc:
        return response(400, {"error": str(exc)})

    conn = db_connect()
    try:
        cur = conn.cursor()
        session = None
        for _ in range(5):
            token = secrets.token_urlsafe(24)
            try:
                session = insert_session(cur, token, walker_label, ttl_minutes)
                conn.commit()
                break
            except Exception as exc:
                conn.rollback()
                if "location_share_session_share_token_key" not in str(exc):
                    raise
        if session is None:
            raise RuntimeError("Failed to allocate a unique share token")
    except Exception as exc:
        return response(500, {"error": str(exc)})
    finally:
        conn.close()

    token = session["share_token"]
    return response(
        201,
        {
            "session": {
                "id": session["id"],
                "share_token": token,
                "walker_label": session["walker_label"],
                "status": session["status"],
                "started_at": session["started_at"],
                "expires_at": session["expires_at"],
                "ttl_minutes": ttl_minutes,
                "share_path": f"/#/live/{token}",
                "share_url": build_share_url(token),
            }
        },
    )
