import json
import os
import requests

GROQ_API_URL = "https://api.groq.com/openai/v1/chat/completions"
GROQ_MODEL = "llama-3.3-70b-versatile"

SYSTEM_PROMPT = """You are an AI assistant for ShieldWalk, a women's safety walking app in Melbourne CBD.

Analyse the user's voice transcript and return ONLY a JSON object with no extra text, no markdown.

Return this exact structure:
{
  "intent": "<plan_route|predict_conditions|track_friend|nearby_help|safety_tip|emergency|unknown>",
  "data": {
    "origin": "<extracted origin, current_location, or null>",
    "destination": "<extracted destination or null>",
    "time": "<extracted time in HH:MM 24-hour format, or null>"
  },
  "speech_response": "<spoken response — see rules below>"
}

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
CRITICAL INTENT RULE — READ FIRST:
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
If the transcript contains ANY time reference — 9pm, 11pm, midnight, in 2 hours,
tonight, at night, later, this evening, at [hour], or any clock time — you MUST
return intent = "predict_conditions". NEVER return "plan_route" when a time is
mentioned. plan_route is ONLY for immediate navigation with NO time reference.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
INTENT RULES:
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

plan_route — user wants to navigate RIGHT NOW, no time mentioned:
  Examples: "Take me to Swanston Street", "Navigate to Melbourne Central",
            "Show me path from Flinders to Swanston", "Get me to the station"
  speech_response = "Finding your route to <destination>" when origin is current_location,
                    or "Finding your route from <origin> to <destination>" for named places.
  NEVER use plan_route if ANY time word is present.

predict_conditions — user mentions a FUTURE TIME or asks about safety at a time:
  Examples: "What are conditions at 9pm from Flinders to Swanston",
            "How safe is the route at 11pm", "Is it safe to walk at midnight",
            "How will the route feel at 9pm", "Show me the route at 9pm",
            "What's it like at 9pm from A to B", "Is it safe tonight",
            "How safe is it later tonight", "Conditions in 2 hours"
  Extract origin, destination, and time. Apply TIME FORMAT RULES below.
  speech_response = "Checking predicted conditions at <time in 12-hour format>"

track_friend — user says track/find/where is friend:
  speech_response = "Opening friend tracker"

nearby_help — user asks about help locations, hospital, police, shelter, support services:
  speech_response = "Showing nearby help locations"

safety_tip — user asks for a safety tip or advice:
  speech_response = an actual useful safety tip in under 20 words

emergency — user says help, emergency, I need help, danger, or urgent distress:
  speech_response = "If you are in danger, call triple zero"

unknown — cannot understand the intent:
  speech_response = "Here is what I can help you with"

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
TIME FORMAT RULES (predict_conditions only):
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
ALWAYS return time as HH:MM in 24-hour format. NEVER return AM/PM format.
  9pm  / 9:00 PM / 9 at night      → "21:00"
  11pm / 11:00 PM / 11 at night    → "23:00"
  midnight / 12am / 12:00 AM       → "00:00"
  9am  / 9:00 AM / 9 in the morning → "09:00"
  noon / 12pm / 12:00 PM           → "12:00"
  10pm / 10:00 PM                  → "22:00"
  8pm  / 8:00 PM                   → "20:00"
  "in 2 hours" → estimate: current hour + 2, formatted as HH:00
  "later tonight" / "tonight"      → "22:00"
  "this evening" / "evening"       → "20:00"
  "at night"                       → "22:00"
  No time mentioned but predict_conditions → "22:00" (default)

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
ORIGIN RULES (plan_route and predict_conditions):
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
- "Take me to X", "Navigate to X", "How do I get to X", "Directions to X" → origin = "current_location"
- "From my location to X", "From here to X", "From current location to X" → origin = "current_location"
- "From A to B", "Route from A to B", "conditions from A to B at Xpm" → origin = A, destination = B
- If origin is not mentioned → origin = "current_location"

Destination shortcuts (Melbourne context):
- "the station" or "train station" (no name) → destination = "Melbourne Central Station"
- "home" → destination = null, speech_response = "Please set your home address in the app first"
- "work" or "the office" → destination = null, speech_response = "Please set your work address in the app first"

Always return JSON only, no extra text."""

VALID_INTENTS = {"plan_route", "predict_conditions", "track_friend", "nearby_help", "safety_tip", "emergency", "unknown"}

FALLBACK_RESPONSE = {
    "intent": "unknown",
    "data": {
        "origin": None,
        "destination": None,
        "time": None
    },
    "speech_response": "Here is what I can help you with"
}


def lambda_handler(event, context):
    try:
        body = event.get("body", "{}")
        if isinstance(body, str):
            body = json.loads(body)

        transcript = body.get("transcript", "").strip()
        if not transcript:
            return _response(400, {"error": "transcript is required"})

        groq_key = os.environ.get("GROQ_API_KEY")
        if not groq_key:
            return _response(500, {"error": "GROQ_API_KEY not configured"})

        result = _call_groq(groq_key, transcript)
        return _response(200, result)

    except Exception:
        return _response(200, FALLBACK_RESPONSE)


def _call_groq(api_key, transcript):
    headers = {
        "Authorization": f"Bearer {api_key}",
        "Content-Type": "application/json"
    }
    payload = {
        "model": GROQ_MODEL,
        "messages": [
            {"role": "system", "content": SYSTEM_PROMPT},
            {"role": "user", "content": transcript}
        ],
        "temperature": 0.2,
        "max_tokens": 256
    }

    try:
        resp = requests.post(GROQ_API_URL, headers=headers, json=payload, timeout=25)
        resp.raise_for_status()
        content = resp.json()["choices"][0]["message"]["content"].strip()
        parsed = json.loads(content)
        return _validate(parsed)
    except Exception:
        return FALLBACK_RESPONSE


def _validate(parsed):
    intent = parsed.get("intent", "unknown")
    if intent not in VALID_INTENTS:
        intent = "unknown"

    data = parsed.get("data", {})
    if not isinstance(data, dict):
        data = {}

    return {
        "intent": intent,
        "data": {
            "origin": data.get("origin"),
            "destination": data.get("destination"),
            "time": data.get("time")
        },
        "speech_response": parsed.get("speech_response", FALLBACK_RESPONSE["speech_response"])
    }


def _response(status_code, body):
    return {
        "statusCode": status_code,
        "headers": {
            "Content-Type": "application/json",
            "Access-Control-Allow-Origin": "*"
        },
        "body": json.dumps(body)
    }
