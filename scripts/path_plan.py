"""Constrained drafting of one stage focus path for the rehearsal editor."""

import json
import re

PREFIX = "Focus path v1\n"
DISTANCE = "[0-9]{1,4}([.][0-9]{1,3})?"
OFFSET = "(left|right|upstage|downstage|raise|lower) " + DISTANCE + " m"
TIME = DISTANCE + " (beats|s)"
KEY = "(%s( %s){2}|%s|%s|%s)" % (
    "to " + DISTANCE, DISTANCE, OFFSET, "(at|earlier|later) " + TIME, "smooth|linear|hold",
)
SIZE = "(widen|narrow|expand|shrink|deepen|shallow) [1-9][0-9]?%"
EDITS = [OFFSET, SIZE, "over " + TIME, "mirror", "mirror depth", "reverse", "smooth", "linear", "fit cue"]

GUIDE = """Draft focus motion on one existing layer. Return only the requested changes, in order.
Each command is a single lowercase string. Do not add commentary or extra edits.
Stage size and mark positions are metres [across, height above floor, depth from audience].
Each marks entry is [key number, seconds, across, height, depth, outgoing curve].
Numbers are one-based for keys. Left decreases across, upstage increases depth.
Never move outside the stage or across an adjacent key in time. A larger duration is slower.
Keep explicit distances, directions and times accurate. A small refinement is typically 5–10%.
Use smooth for gentle starts and arrivals. Prefer small changes to recorded blocking.
"""


def _unique(pairs):
    values = dict(pairs)
    if len(values) != len(pairs):
        raise ValueError("Duplicate summary field.")
    return values


def _number(value, low, high):
    return type(value) in (int, float) and low <= value <= high


def _summary(context):
    try:
        data = json.loads(context[len(PREFIX):], object_pairs_hook=_unique)
    except (ValueError, RecursionError):
        raise ValueError("Invalid focus path summary.") from None
    if (not isinstance(data, dict) or set(data) != {"bpm", "duration", "size", "count", "selected", "marks"}
            or not _number(data["bpm"], 40, 240) or not _number(data["duration"], 0, 3600)
            or not isinstance(data["size"], list) or len(data["size"]) != 3
            or not all(_number(n, 1, 1000) for n in data["size"])
            or type(data["count"]) is not int or not 2 <= data["count"] <= 128
            or not isinstance(data["marks"], list) or not 2 <= len(data["marks"]) <= 25
            or (data["selected"] is not None and type(data["selected"]) is not int)):
        raise ValueError("Check the stage, cue length, tempo and marks.")
    ids = []
    previous = -1
    for row in data["marks"]:
        if (not isinstance(row, list) or len(row) != 6
                or type(row[0]) is not int or not (ids[-1] if ids else 0) < row[0] <= data["count"]
                or not _number(row[1], previous + .01 - 1e-9, 3600)
                or not all(_number(p, 0, bound + 1e-9) for p, bound in zip(row[2:5], data["size"]))
                or row[5] not in ("linear", "smooth", "hold")):
            raise ValueError("Invalid mark, time, coordinates or curve.")
        ids.append(row[0])
        previous = row[1]
    if (ids[0] != 1 or ids[-1] != data["count"] or data["marks"][0][1] != 0
            or data["selected"] is not None and data["selected"] not in ids):
        raise ValueError("Include both endpoints and the selected mark.")
    return data


def _anchor(position):
    """Pin named endpoints on the audience-facing plan."""
    words = position.replace("-", " ").split()
    x = 15 if "left" in words else 85 if "right" in words else 50
    z = 85 if any(w in words for w in ("upstage", "back")) else (
        15 if any(w in words for w in ("downstage", "front")) else 50)
    return f"{x}/{z}"


def _trace(text):
    """Constrain the middle marks to a corridor through the requested landmarks.
    The model controls curvature within each corridor, not the fixed endpoints.
    """
    position = r"((?:(?:upstage|downstage|back|front)[ -])?(?:left|right|center)|upstage|downstage)\b"
    first = re.search(r"\b(?:from|start(?:ing)? (?:at|on)) (?:the )?" + position, text)
    last = re.search(r"\b(?:to|towards?|end(?:ing)? (?:at|on)) (?:the )?" + position, text)
    entrance = re.search(r"\b(enter|entrance|walk on|reveal)\b", text)
    start = _anchor(first[1]) if first else "50/85" if entrance else "15/35"
    finish = _anchor(last[1]) if last else "50/15" if entrance else "85/35"
    middle = None
    if re.search(r"\b(?:through|via|pause at|hold at) center\b", text):
        middle = "50/50"
    elif re.search(r"\b(?:arc|arch)\b", text):
        middle = "50/25" if "downstage" in text else "50/75"

    def pair(s):
        return tuple(map(int, s.split("/")))

    def average(a, b):
        return tuple(round((u + v) / 2) for u, v in zip(a, b))

    def choices(p):
        def axis(n):
            return "(" + "|".join(str(n + i) for i in (-6, 0, 6) if 5 <= n + i <= 95) + ")"
        return axis(p[0]) + "/" + axis(p[1])

    a, b = pair(start), pair(finish)
    center = pair(middle) if middle else average(a, b)
    mid = middle or choices(center)
    before, after = average(a, center), average(center, b)
    if re.search(r"\b(loop|round trip|circle|return to (?:the )?start)\b", text):
        finish = start
        mid = middle or choices(pair("75/65") if a[0] < 50 else pair("25/35"))
        before, after = (a[0], 65 if a[1] < 50 else 35), (75 if a[0] < 50 else 25, a[1])
    elif "zigzag" in text:
        before, after = (before[0], 75), (after[0], 75)
        mid = middle or choices((50, 25))
    template = " ".join(["trace", start, choices(before), mid, choices(after), finish])
    return template, (
        "Design one stage route. Replace each group such as (15|21|27) with one listed number. "
        f"Preserve all fixed numbers and slashes. Use this exact pattern: {template}\n"
        "Each across/depth pair uses stage percentages. Marks occur at 0%, 25%, 50%, 75% and 100%. "
        "Shape a smooth progression across the five marks with a contrasting middle position."
    )


def _adjustment(text, duration):
    amount = re.search(r"\b(\d{1,2}) ?(?:%|percent)", text)
    percent = amount[1] if amount else "(5|10|15|20|25)"
    for word, pattern in (("narrow", r"narrow(?:er)?"), ("widen", r"wid(?:er|en)"),
                          ("shrink", "smaller|shrink|tighter"), ("expand", "bigger|expand|larger")):
        if re.search(r"\b(" + pattern + r")\b", text):
            return word + " " + percent + "%"
    if re.search(r"\b(slower|faster|speed up|slow down)\b", text):
        sign = 1 if "slow" in text else -1
        spans = [round(duration * (1 + sign * step), 3) for step in (.1, .2, .3)]
        options = [str(t).replace(".", "[.]") for t in spans if .01 <= t <= 3600 and (t - duration) * sign > 0]
        if not options:
            raise ValueError("That would exceed the time limits for a path.")
        return "over (" + "|".join(options) + ") s"
    if re.search(r"\b(gentler|gentle|softer|soften|smoother|smoothly)\b", text):
        return "smooth"
    return "(" + "|".join(EDITS) + ")"


def _rule(text, summary):
    if re.search(r"\b(activate|connect|unmute|launch|osc|dmx|sacn|art[- ]?net|outputs?|drivers?|"
                 r"pyro|lasers?|network|repatch|blackout|trigger|devices?|fixtures?|executors?|"
                 r"layers? #?\d+|cues? #?\d+|all cues|whole show)\b", text):
        raise ValueError("Ask for a movement change on the selected layer.")
    # In "move the first mark 0.8 metres", 0.8 is a distance, not a key ID.
    key = r"\b(?:key(?:frame)?|mark) #?(\d+)\b(?![.]\d|\s*(?:m|metres?|meters?|s|beats?)\b)"
    keys = {int(n) for n in re.findall(key, text)}
    if re.search(r"\bselected\b", text):
        keys.add(summary["selected"])
    if re.search(r"\b(first|opening) (key|mark|point)\b", text):
        keys.add(1)
    if re.search(r"\b(last|final|ending) (key|mark|point)\b", text):
        keys.add(summary["count"])
    if keys and (not keys.issubset({mark[0] for mark in summary["marks"]}) or len(keys) > 1):
        raise ValueError("Describe one key at a time or use a list of direct commands.")
    prefix = f"key {next(iter(keys))} " if keys else ""
    shift = re.search(r"\b(earlier|later)\b", text)
    if keys and shift:
        clock = re.search(r"(\d+(?:[.]\d+)?) ?(beats?|seconds?|s)\b", text)
        if clock:
            interval = clock[1].replace(".", "[.]") + (" beats" if clock[2].startswith("b") else " s")
        else:
            interval = "(0[.]25|0[.]5|1) beats"
        return prefix + shift[1] + " " + interval, (
            f"Move {prefix}{shift[1]}. Preserve the requested interval, "
            "otherwise choose 0.25, 0.5 or 1 beats."
        )
    refining = re.search(
        r"\b(slower|faster|gentler|softer|smoother|narrower|wider|deeper|smaller|bigger|larger|higher|"
        r"lower|raise|shift|speed up|slow down|soften|widen|narrow|shrink|expand|adjust|edit|refine)\b", text)
    if not keys and not refining and re.search(
            r"\b(create|design|new|replace|draw|plan|compose|cross(?:es|ing)?|arc|sweep(?:ing)?|"
            r"circl(?:e|ing)|loop|trip|return|zigzag|entrance|enter|exit|journey|trac(?:e|ing)|"
            r"start(?:s|ing)? (at|from|on)|weav(?:e|ing)|walk|reveal|spiral|wander|dance)\b", text):
        return _trace(text)
    for word, phrase in (("raise", "raise|higher|lift"), ("lower", "lower|drop"),
                         ("upstage", "upstage|backward"), ("downstage", "downstage|forward"),
                         ("left", "left"), ("right", "right")):
        if re.search(r"\b(" + phrase + r")\b", text):
            value = re.search(r"([0-9]+(?:[.][0-9]+)?) ?(?:m|meters?|metres?)\b", text)
            amount = value[1].replace(".", "[.]") if value else "(0[.]1|0[.]25|0[.]5|1)"
            return prefix + word + " " + amount + " m", (
                f"Use exactly {prefix}{word} DISTANCE m. Respect exact distances. "
                "For a subtle shift choose 0.1 or 0.25. For a strong move choose 0.5 or 1."
            )
    if keys:
        return prefix + KEY, (
            f"Change one mark. Begin with '{prefix}'. Choose a direction and distance in m, "
            "time (at, earlier or later in beats or s), curve (smooth, linear, hold) "
            "or position (to X Y Z in metres)."
        )
    return _adjustment(text, summary["marks"][-1][1]), (
        "Choose one command for the entire current path. Examples include smooth, linear, mirror, "
        "mirror depth, reverse, fit cue, over 8 beats, over 5 s, left 1 m, raise 0.2 m, "
        "widen 10%, narrow 10%, deepen 10%, shallow 10%, expand 10%, shrink 10%. "
        "Use positive numbers. Scale is a relative percentage from 1 to 99."
    )


def suggest_path(data, model, complete, model_error):
    summary = _summary(data["context"])
    brief = data["brief"].strip()
    text = brief.lower().replace("centre", "center")
    pattern, help_text = _rule(text, summary)
    schema = {
        "type": "object", "additionalProperties": False, "required": ["command"],
        "properties": {"command": {"type": "string", "pattern": "^" + pattern + "$"}},
    }
    response = complete({
        "model": model,
        "messages": [
            {"role": "system", "content": GUIDE + help_text},
            {"role": "user", "content": "Path " + json.dumps(summary, separators=(",", ":")) + "\nBrief " + brief},
        ],
        "response_format": {"type": "json_schema", "json_schema": {
            "name": "focus_path", "strict": True, "schema": schema,
        }},
        "reasoning_effort": "none", "temperature": .3, "max_tokens": 256, "stream": False,
    })
    if (not isinstance(response, dict) or set(response) != {"command"}
            or not isinstance(response["command"], str) or len(response["command"]) > 120
            or not re.fullmatch(pattern, response["command"])):
        raise model_error("The model changed the requested scope. Try one movement at a time.")
    command = response["command"]
    if command.startswith("trace "):
        points = command.split()
        if re.search(r"\b(pause|hold|linger|stop)\b", text):
            points.insert(3, points[3])
        command = " ".join(points)
        duration = re.search(r"\b(?:over|across|in) ([0-9]+(?:[.][0-9]+)?) ?(beats?|s|seconds?)\b", text)
        if duration:
            unit = "beats" if duration[2].startswith("b") else "s"
            return {"commands": [command, f"over {duration[1]} {unit}"]}
    return {"commands": [command]}
