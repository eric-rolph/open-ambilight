"""Draft eight color anchors from anonymous chapter measurements. No live actions."""

import colorsys
import json
import re

PREFIX = "Color arc v1\n"
SCENES = ("intro", "groove", "build", "suspense", "drop", "breakdown", "finale", "outro")
ALIASES = {"opening": "intro", "suspension": "suspense", "climax": "finale", "afterglow": "outro"}
ZONES = ["all", "truss", "wings", "center", "floor", "rim", "ambient", "heads", "moving", "spots", "pixels", "matrix", "strip", "other"]
ANGLE = r"(0|[1-9][0-9]?|[12][0-9]{2}|3[0-5][0-9])"
HUES = {
    "red": 0, "orange": 30, "amber": 40, "gold": 50, "yellow": 60, "lime": 90, "green": 120,
    "teal": 170, "cyan": 180, "azure": 210, "blue": 240, "violet": 270, "purple": 280,
    "magenta": 300, "pink": 330, "crimson": 348,
}
PROMPT = """Design one concert color progression for operator review. Return exactly one commands entry.
Write arc followed by eight integer HSV hue angles, 0 through 359, separated by single spaces.
The positions always mean intro, groove, build, suspense, drop, breakdown, finale, outro, in that order.
Each number is a target hue. The measured tint is the current mean hue. Null means neutral or absent.
Give all eight positions even for count zero. Honor explicit chapter colors and angles first.
Use the measured palette as a starting point unless the brief asks for a new one.
Choose a recognizable opening motif. For a sustained groove use nearby hues, about 15 to 35 degrees apart.
Tighten the build toward suspense. Save complementary contrast (180 degrees) for a drop or use a triad
(120 degrees) for two distinct peaks. Let the breakdown breathe. Resolve the outro toward the opening.
Adapt contrast to tempo and the brief. Treat 359 and 0 as neighboring hues. Return only the color draft.
"""


def _unique(pairs):
    result = dict(pairs)
    if len(result) != len(pairs):
        raise ValueError("Duplicate field.")
    return result


def _summary(context):
    if not isinstance(context, str) or not context.startswith(PREFIX) or len(context) > 6000:
        raise ValueError("Use a Color arc v1 summary.")
    try:
        data = json.loads(context[len(PREFIX):], object_pairs_hook=_unique)
    except (ValueError, RecursionError):
        raise ValueError("Invalid color arc summary.") from None
    if (not isinstance(data, dict) or set(data) != {"zone", "bpm", "chapters"}
            or data["zone"] not in ZONES or type(data["bpm"]) is not int or not 40 <= data["bpm"] <= 240
            or not isinstance(data["chapters"], list) or len(data["chapters"]) != len(SCENES)):
        raise ValueError("Supply a balance zone, tempo and eight chapters.")
    for scene, row in zip(SCENES, data["chapters"]):
        if (not isinstance(row, dict) or set(row) != {"scene", "count", "tint"} or row["scene"] != scene
                or type(row["count"]) is not int or not 0 <= row["count"] <= 512
                or (row["tint"] is not None and (not row["count"] or type(row["tint"]) is not int
                                                or not 0 <= row["tint"] < 360))):
            raise ValueError("Check chapter order, counts and measured tints.")
    return data


def _pattern(brief):
    # Constrain complete literal clauses only. Leave metaphors, relative shifts
    # and other creative requests to the model without guessing their scope.
    scene = "(" + "|".join((*SCENES, *ALIASES)) + ")"
    color = "(" + "|".join(HUES) + r"|#[0-9a-f]{6}|[0-9]{1,3}°?)"
    locked = {}
    for part in re.split(r"[,;\n]|[.!?](?=\s|$)|\b(?:and|then)\b", brief.lower()):
        part = " ".join(part.strip(" .!").split())
        part = re.sub(r"^(?:please )?(?:(?:set|make|use) )?(?:(?:a|an|the) )?", "", part)
        direct = re.fullmatch(scene + r"(?: *[:=] *| (?:to |at |in |is |hue )?)(?:an? )?" + color, part)
        reverse = re.fullmatch(color + r" (?:(?:for|on|at|in) )?(?:(?:a|an|the) )?" + scene, part)
        if not direct and not reverse:
            continue
        name, value = direct.groups() if direct else reverse.groups()[::-1]
        name = ALIASES.get(name, name)
        if value.startswith("#"):
            rgb = bytes.fromhex(value[1:])
            if max(rgb) == min(rgb):
                raise ValueError("Choose a chromatic color for a chapter hue.")
            angle = round(colorsys.rgb_to_hsv(*(x / 255 for x in rgb))[0] * 360) % 360
        else:
            angle = HUES[value] if value in HUES else int(value.rstrip("°"))
        if angle > 359 or (name in locked and locked[name] != angle):
            raise ValueError("Choose one hue from 0 to 359 for each chapter.")
        locked[name] = angle
    return "^arc " + " ".join(str(locked.get(name, ANGLE)) for name in SCENES) + "$"


def suggest_arc(data, model, complete, model_error):
    """Called after the shared show planner validates the brief and task."""
    summary = _summary(data["context"])
    brief = data["brief"].strip()
    pattern = _pattern(brief)
    commands = {"type": "array", "minItems": 1, "maxItems": 1,
                "items": {"type": "string", "pattern": pattern}}
    schema = {"type": "object", "additionalProperties": False,
              "properties": {"commands": commands}, "required": ["commands"]}
    response = complete({
        "model": model,
        "messages": [
            {"role": "system", "content": PROMPT + "Hue guide " + json.dumps(HUES)},
            {"role": "user", "content": "Measurements " + json.dumps(summary, separators=(",", ":"))
             + "\nBrief " + brief},
        ],
        "response_format": {"type": "json_schema", "json_schema": {
            "name": "color_arc", "strict": True, "schema": schema,
        }},
        "reasoning_effort": "none", "temperature": 0.2, "max_tokens": 128, "stream": False,
    })
    lines = response.get("commands") if isinstance(response, dict) and set(response) == {"commands"} else None
    if (not isinstance(lines, list) or len(lines) != 1 or not isinstance(lines[0], str)
            or not re.fullmatch(pattern, lines[0])):
        raise model_error("The model returned an invalid color arc. Try one hue per chapter.")
    return {"commands": lines}
