"""Draft video column assignments from bounded, anonymous cue and deck measurements."""

import json

PREFIX = "Video deck v1\n"
SCENES = frozenset("intro groove build suspense drop breakdown finale outro unknown".split())
TAGS = frozenset((
    "warm cool red amber gold yellow green cyan blue purple pink white black dark bright calm "
    "build pulse impact abstract texture intro outro drop space water fire glitch motion quiet flash"
).split())

PROMPT = """You are a concert video designer preparing a draft for operator review.
Return one JSON object with only the columns array. Give one integer per cue in input order.
Use actual deck column numbers, never array offsets or cue numbers. Zero holds the current picture
without retriggering it. An explicit column number starts that column even if it repeats.
Deck rows are [column number, filled clip count, visual tags]. Tags are hints, not footage.
Cue rows are [cue number, scene, duration in tenths of a second, energy percent, lighting hue
in degrees (-1 unknown), previous assignment for that cue (0 hold)].
Honor the brief first. For targeted edits preserve unrelated assignments when available.
Look ahead across cues. Find a recurring visual motif. Use tempo and duration to let it breathe.
Match color or contrast it deliberately. Hue 0 red, 60 yellow, 120 green, 180 cyan, 240 blue,
300 magenta. Build motion toward a drop and reserve an impact for that moment. Release tension
in a breakdown. Prefer a hold over a needless restart. Prefer filled columns to empty ones.
Do not invent deck content or control playback. Return just the requested column choices."""


def _unique(pairs):
    result = dict(pairs)
    if len(result) != len(pairs):
        raise ValueError("Repeated deck field.")
    return result


def _integer(value, low, high):
    # bool is an int subclass in Python. False must never silently become hold.
    return type(value) is int and low <= value <= high


def _summary(context):
    if not isinstance(context, str) or not context.startswith(PREFIX) or len(context) > 6000:
        raise ValueError("Use a Video deck v1 summary.")
    try:
        data = json.loads(context[len(PREFIX):], object_pairs_hook=_unique)
    except (ValueError, RecursionError):
        raise ValueError("Invalid video deck summary.") from None
    if (not isinstance(data, dict) or set(data) != {"bpm", "columns", "cues"}
            or not _integer(data["bpm"], 1, 400)
            or not isinstance(data["columns"], list) or not 1 <= len(data["columns"]) <= 32
            or not isinstance(data["cues"], list) or not 1 <= len(data["cues"]) <= 32):
        raise ValueError("Supply a tempo, 1–32 deck columns and 1–32 cues.")
    columns = set()
    for row in data["columns"]:
        if (not isinstance(row, list) or len(row) != 3
                or not _integer(row[0], 1, 4096) or row[0] in columns
                or not _integer(row[1], 0, 4096)
                or not isinstance(row[2], list) or len(row[2]) > 5
                or any(not isinstance(tag, str) or tag not in TAGS for tag in row[2])):
            raise ValueError("Check column numbers, clip counts and visual tags.")
        columns.add(row[0])
    cues = set()
    for row in data["cues"]:
        if (not isinstance(row, list) or len(row) != 6
                or not _integer(row[0], 1, 512) or row[0] in cues
                or not isinstance(row[1], str) or row[1] not in SCENES
                or not _integer(row[2], 1, 864000) or not _integer(row[3], 0, 100)
                or not _integer(row[4], -1, 359) or not _integer(row[5], 0, 4096)):
            raise ValueError("Check cue numbers, scenes, durations, energy, hue and previous assignments.")
        cues.add(row[0])
    return data


def suggest_video(data, model, complete, model_error):
    """Called only after the shared draft and brief checks in show_plan."""
    summary = _summary(data["context"])
    count = len(summary["cues"])
    allowed = [0] + [row[0] for row in summary["columns"]]
    choices = {"type": "array", "minItems": count, "maxItems": count,
               "items": {"type": "integer", "enum": allowed}}
    schema = {"type": "object", "additionalProperties": False,
              "properties": {"columns": choices}, "required": ["columns"]}
    response = complete({
        "model": model,
        "messages": [
            {"role": "system", "content": PROMPT},
            {"role": "user", "content": "Measurements " + json.dumps(summary, separators=(",", ":"))
             + "\nReturn " + str(count) + " choices.\nBrief " + data["brief"].strip()},
        ],
        "response_format": {"type": "json_schema", "json_schema": {
            "name": "video_deck", "strict": True, "schema": schema,
        }},
        "reasoning_effort": "none", "temperature": 0.2, "max_tokens": 256, "stream": False,
    })
    # Recheck the full schema even if the provider claims strict constrained decoding.
    result = response.get("columns") if isinstance(response, dict) and set(response) == {"columns"} else None
    if (not isinstance(result, list) or len(result) != count
            or any(type(value) is not int or value not in allowed for value in result)):
        raise model_error("Expected one existing video column or zero to hold for each cue.")
    return {"columns": result}
