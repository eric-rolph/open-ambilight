"""Constrained, preview-only cue start edits. Studio validates final cue and event timing."""

import json
import re

if __package__:
    from .motion_plan import NUMBERS, SCENES
else:
    from motion_plan import NUMBERS, SCENES

PREFIX = "Sync v1\n"
RATES = {"23.976": 24000 / 1001, "24": 24, "25": 25,
         "29.97": 30000 / 1001, "29.97df": 30000 / 1001, "30": 30}
TAGS = dict(zip(SCENES, "igbsdrfo", strict=True))
ALIASES = {"opening": "intro", "verse": "groove", "rise": "build", "suspension": "suspense",
           "climax": "finale", "climaxes": "finale", "afterglow": "outro"}
NUMBER = r"(?:[0-9]{1,7}(?:\.[0-9]{1,9})?|\.[0-9]{1,9})"
SHIFT = (r"(shift|move|nudge|delay|advance) (.+?) (?:(earlier|later) )?(?:by )?"
         r"([+-]?" + NUMBER + r") ?(frames?|beats?|seconds?|secs?|s|milliseconds?|ms)(?: (earlier|later))?")
GUIDE = """Draft cue time corrections for review. Copy the fixed selector, verb, unit and amount exactly.
Only when given a choice of (1|2|3) choose one integer number of frames for a subtle adjustment.
Keep the attack close to the beat. At high tempos favor one frame. Keep all other lines exact.
The operator controls ripple and linked tracks. Do not add actions or commentary.
"""


def _unique(pairs):
    obj = dict(pairs)
    if len(obj) != len(pairs):
        raise ValueError("Duplicate field.")
    return obj


def _day(rate):
    return 2589408 if rate == "29.97df" else round(RATES[rate]) * 86400


def _summary(context):
    try:
        s = json.loads(context[len(PREFIX):], object_pairs_hook=_unique)
    except (ValueError, RecursionError):
        raise ValueError("Invalid timecode summary.") from None
    if (not isinstance(s, dict)
            or set(s) != {"bpm", "duration", "rate", "origin", "ripple", "linkFx", "linkTake", "selected", "roles"}
            or type(s["bpm"]) not in (int, float) or not 40 <= s["bpm"] <= 240
            or type(s["duration"]) not in (int, float) or not 1 <= s["duration"] <= 86400
            or not isinstance(s["rate"], str) or s["rate"] not in RATES
            or type(s["origin"]) is not int or not 0 <= s["origin"] < _day(s["rate"])
            or any(type(s[k]) is not bool for k in ("linkFx", "linkTake", "ripple"))
            or not isinstance(s["roles"], str) or not re.fullmatch("[igbsdrfo-]{1,512}", s["roles"])
            or not isinstance(s["selected"], list)
            or any(type(i) is not int or not 2 <= i <= len(s["roles"]) for i in s["selected"])
            or s["selected"] != sorted(set(s["selected"]))):
        raise ValueError("Check the rate, origin, selected cues and timecode link settings.")
    return s


def _target(raw, s):
    value = re.sub(r"^cues? | cues?$", "", raw.removeprefix("the "))
    value = re.sub(r" (?:to|through) ", "-", value)
    match = re.fullmatch(r"([1-9][0-9]{0,2})(?:-([1-9][0-9]{0,2}))?", value)
    if match:
        first, last = int(match[1]), int(match[2] or match[1])
        if not 2 <= first <= last <= len(s["roles"]):
            raise ValueError("Cue 1 stays at zero. Use an ascending range from cue 2.")
        return value, set(range(first, last + 1))
    if value in ("selected", "selection", "it", "current"):
        return "selected", set(s["selected"])
    if value == "all":
        return "all", set(range(2, len(s["roles"]) + 1))
    if value != "peaks":
        if value not in TAGS and value not in ALIASES:
            value = value.removesuffix("s")
        value = ALIASES.get(value, value)
        if value not in TAGS:
            raise ValueError("Name a cue, range, musical section or the selected cues.")
    tags = "df" if value == "peaks" else TAGS[value]
    return value, {i for i, tag in enumerate(s["roles"], 1) if i > 1 and tag in tags}


def _timecode(label, s):
    rate = s["rate"]
    drop = rate == "29.97df"
    nominal = round(RATES[rate])
    h, m, sec, frame = map(int, re.split("[:;]", label))
    if (h > 23 or m > 59 or sec > 59 or frame >= nominal or drop != (";" in label)
            or (drop and m % 10 and sec == 0 and frame < 2)):
        raise ValueError("Use a valid timecode for this frame rate and a semicolon only for drop-frame.")
    minutes = h * 60 + m
    index = (minutes * 60 + sec) * nominal + frame
    if drop:
        index -= 2 * (minutes - minutes // 10)
    elapsed = (index - s["origin"]) % _day(rate)
    if not 0 < elapsed / RATES[rate] < s["duration"]:
        raise ValueError("Move a cue after the origin and before the end of the show.")


def _line(text, s):
    text = re.sub(r"[ \t]+", " ", text.lower().strip().rstrip(".!?")).removeprefix("please ")
    text = re.sub(r"\b(?:a|one) (?=(?:half|quarter) )", "", text)
    text = re.sub(r"\b(half|quarter) (?:of )?a (beat|second)\b", r"\1 \2", text)
    text = re.sub(r"\b([a-z]+)(?=[ -](?:frames?|beats?|seconds?|milliseconds?|ms)\b)",
                  lambda m: NUMBERS.get(m[1], m[1]), text)
    text = re.sub(r"([0-9])-(?=(?:frames?|beats?|seconds?|milliseconds?)\b)", r"\1 ", text)
    at = re.fullmatch(r"(?:move|set|place) (.+?) (?:to |at )?([0-9]{2}:[0-9]{2}:[0-9]{2}[:;][0-9]{2})", text)
    if at:
        key, ids = _target(at[1], s)
        if len(ids) != 1 or key in ("all", "peaks") or "-" in key:
            raise ValueError("Choose one cue for an absolute timecode.")
        _timecode(at[2], s)
        return f"move {key} {at[2]}", ids
    snap = re.fullmatch(r"(?:snap|align) (.+?) (?:to )?(?:the )?(?:nearest )?(beat|frame|marker|attack|transient)s?", text)
    if snap:
        key, ids = _target(snap[1], s)
        mode = "attack" if snap[2] == "transient" else snap[2]
        return f"snap {key} {mode}", ids
    small = re.fullmatch(r"nudge (.+?) (?:slightly |a little )?(earlier|later)", text)
    if small:
        key, ids = _target(small[1], s)
        sign = "-" if small[2] == "earlier" else ""
        return f"shift {key} {sign}(1|2|3) frames", ids
    match = re.fullmatch(SHIFT, text)
    if not match:
        raise ValueError("Describe a timecode move, a beat or frame snap, or a shift with a direction.")
    verb, name, before, raw, unit, after = match.groups()
    key, ids = _target(name, s)
    direction = before or after
    fixed = verb in ("delay", "advance")
    signed = raw.startswith(("+", "-"))
    if (before and after) or (direction and fixed) or (signed and (direction or fixed)):
        raise ValueError("Specify one direction per shift.")
    if not (direction or fixed or signed or text == f"shift {key} {raw} {unit}"):
        raise ValueError("Choose earlier or later, or supply a signed shift.")
    unit = ("ms" if unit.startswith(("ms", "millisecond")) else "seconds" if unit.startswith("s")
            else "frames" if unit.startswith("f") else "beats")
    if unit == "frames" and not float(raw).is_integer():
        raise ValueError("Shift by whole frames.")
    sign = "-" if direction == "earlier" or verb == "advance" else ""
    return f"shift {key} {sign}{raw.removeprefix('+')} {unit}", ids


def suggest_sync(data, model, complete, model_error):
    s = _summary(data["context"])
    brief = data["brief"].strip()
    clauses = re.split(r",\s*(?:and )?|\r?\n| and ", brief, flags=re.IGNORECASE)
    if not 1 <= len(clauses) <= 24:
        raise ValueError("Use 1–24 cue adjustments.")
    taken, rules = set(), {}
    for i, part in enumerate(clauses):
        line, ids = _line(part, s)
        if not ids or taken & ids:
            raise ValueError("Choose existing movable cues and target each cue only once.")
        taken.update(ids)
        rules[f"edit{i + 1}"] = line
    schema = {
        "type": "object", "additionalProperties": False, "required": list(rules),
        "properties": {key: {"type": "string", "pattern": "^" + line.replace(".", "[.]") + "$"}
                       for key, line in rules.items()},
    }
    response = complete({
        "model": model, "messages": [
            {"role": "system", "content": GUIDE + "\n".join(f"{k} = {v}" for k, v in rules.items())},
            {"role": "user", "content": "Selection " + json.dumps(s, separators=(",", ":")) + "\nBrief " + brief},
        ],
        "response_format": {"type": "json_schema", "json_schema": {
            "name": "sync_plan", "strict": True, "schema": schema,
        }},
        "reasoning_effort": "none", "temperature": 0.25, "max_tokens": 200 + 40 * len(rules), "stream": False,
    })
    if not isinstance(response, dict) or response.keys() != rules.keys():
        raise model_error("The model omitted or added a timing edit. Try a shorter request.")
    for key, rule in rules.items():
        value = response[key]
        if not isinstance(value, str) or len(value) > 100 or not re.fullmatch(rule.replace(".", "[.]"), value):
            raise model_error("The model changed the cue, direction or timing. Review the request.")
    return {"commands": [response[k] for k in rules]}
