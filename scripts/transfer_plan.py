"""Scoped fixture and beam proposals for CAD review. The model never writes a cue."""
import json
import re
import sys

CONTROLS = re.compile(r'(level|color|pan|tilt|zoom|iris|frost|gobo|fixedGobo|indexedGobo|secondGobo|prism[12]|'
                      r'blade[1-4][ab]|moduleturn|cell:[1-9][0-9]{0,5}:(level|color))')
GUIDE = """Choose receiving lighting fixtures for a change of equipment.
Follow the user's brief where compatible. Give every non-fixed key one fixture number from its
own list. Fixed passages have already been chosen by the designer and must be omitted.
A passage can link multiple playbacks. Main cues are playback 0. Cue numbers are labels.
Spans show the entry section and strength (0 to 100, measured analysis or cue levels).
Positions are offsets in metres [X,height,depth] from the source. Default to small moves.
Keep continuous looks together unless the brief or musical contrast calls for a change.
Iris controls the aperture and frost controls diffusion. Keep them with the same beam where possible.
If a direction specifies one starting cue it only applies to the passage starting there.
Do not extend it to later entries on the same control. Check exceptions before returning JSON."""


def check(ok):
    if not ok:
        raise ValueError("Reopen the comparison and select compatible fixtures.")


def number(n, low=0, high=100000):
    return type(n) in (int, float) and low <= n <= high


BEAM_GUIDE = """Propose one editable light position on a flat stage deck.
Return only x, depth and diameter as absolute numbers in metres. Never output a command.
The origin is the front corner on the audience's left. X increases towards audience right.
Depth increases upstage towards the back. Downstage means towards the audience.
Use current for relative changes and keep unspecified values exactly. Original is the source
beam before equipment transfer. Match it only where requested. Diameter is the full beam
width across its axis. A diameter of 0 follows the animated cue. Keep 0 for a position-only
change if current is 0. For a relative size change from 0, use the original diameter as base.
If canSize is false, always return diameter 0. Stay inside the deck bounds."""


def _beam_point(point, width, depth):
    return (isinstance(point, dict) and set(point) == {"x", "depth", "diameter"}
            and number(point["x"], 0, width) and number(point["depth"], 0, depth)
            and number(point["diameter"], 0, sys.float_info.max))


def suggest_beam_target(data, model, complete, model_error):
    """Limit disclosure to two marks and the deck. Studio verifies the resulting motor pose."""
    allowed = {"task", "brief", "width", "depth", "canSize", "original", "current"}
    if (not isinstance(data, dict) or data.get("task") != "beam_target"
            or set(data) not in (allowed, allowed | {"lens"})):
        raise ValueError("Reopen the beam comparison to draft a target.")
    brief = data["brief"].strip() if isinstance(data["brief"], str) else ""
    if not 1 <= len(brief) <= 600:
        raise ValueError("Describe the beam target in 1–600 characters.")
    width, depth, can_size = data["width"], data["depth"], data["canSize"]
    if (type(can_size) is not bool
            or not all(number(n, 0, sys.float_info.max) and n > 0 for n in (width, depth))
            or not _beam_point(data["current"], width, depth)
            or not _beam_point(data["original"], width, depth) or data["original"]["diameter"] == 0):
        raise ValueError("Check both deck positions, the original diameter and the stage dimensions.")
    fields = {
        "x": {"type": "number", "minimum": 0, "maximum": width},
        "depth": {"type": "number", "minimum": 0, "maximum": depth},
        "diameter": {"type": "number", "minimum": 0} if can_size else {"type": "number", "enum": [0]},
    }
    schema = {"type": "object", "properties": fields, "required": list(fields), "additionalProperties": False}
    context = {"width": width, "depth": depth, "canSize": can_size, "original": data["original"],
               "current": data["current"], "brief": brief}
    guide = BEAM_GUIDE
    if "lens" in data:
        window = data["lens"]
        if (not can_size or not isinstance(window, dict)
                or set(window) != {"secondsFromGo", "limitDegPerSecond", "minDiameter", "maxDiameter"}
                or not number(window["secondsFromGo"], 0, 3600)
                or not number(window["limitDegPerSecond"], .01, 3600)
                or not number(window["minDiameter"], 0, data["current"]["diameter"])
                or window["minDiameter"] <= 0
                or not number(window["maxDiameter"], data["current"]["diameter"], sys.float_info.max)):
            raise ValueError("Check the width window for this zoom limit.")
        context["lens"] = window
        guide += (" For a timed lens edit only adjust diameter. Preserve current x and depth exactly."
                  " Stay between lens.minDiameter and lens.maxDiameter in metres. The limit is an operator estimate.")
        for key in ("x", "depth"):
            fields[key] = {"type": "number", "enum": [data["current"][key]]}
        fields["diameter"] = {"type": "number", "minimum": window["minDiameter"], "maximum": window["maxDiameter"]}
    result = complete({
        "model": model, "messages": [{"role": "system", "content": guide},
                                     {"role": "user", "content": json.dumps(context, allow_nan=False)}],
        "response_format": {"type": "json_schema", "json_schema": {
            "name": "beam_target", "strict": True, "schema": schema}},
        "temperature": 0, "reasoning_effort": "none", "stream": False, "max_tokens": 192,
    })
    if not _beam_point(result, width, depth) or (not can_size and result["diameter"] != 0):
        raise model_error("The proposed beam target is outside the allowed controls. The draft is unchanged.")
    if "lens" in data and not window["minDiameter"] <= result["diameter"] <= window["maxDiameter"]:
        raise model_error("That diameter exceeds the zoom travel available at this mark.")
    if "lens" in data:
        result = {**data["current"], "diameter": result["diameter"]}
    return {**result, "model": model}


def choices(data):
    check(set(data) == {"task", "brief", "source", "positions", "passages"})
    check(data["source"] in ("analysis", "cue levels"))
    check(isinstance(data["brief"], str) and data["brief"].strip() and len(data["brief"]) <= 600)
    positions = data["positions"]
    check(isinstance(positions, dict) and 1 <= len(positions) <= 576)
    for xyz in positions.values():
        check(isinstance(xyz, list) and len(xyz) == 3 and all(number(n, -1000, 1000) for n in xyz))
    passages = data["passages"]
    check(isinstance(passages, list) and 1 <= len(passages) <= 48)
    fields, used, count = {}, set(), 0
    for i, p in enumerate(passages, 1):
        check(isinstance(p, dict) and set(p) == {"key", "control", "fixed", "fixtures", "spans"})
        check(p["key"] == f"r{i}" and type(p["fixed"]) is bool)
        check(isinstance(p["control"], str) and CONTROLS.fullmatch(p["control"]))
        options = p["fixtures"]
        check(isinstance(options, list) and 1 <= len(options) <= (1 if p["fixed"] else 12))
        check(all(type(n) is int and 1 <= n <= 1000000 and str(n) in positions for n in options))
        check(len(set(options)) == len(options))
        used.update(map(str, options))
        check(isinstance(p["spans"], list) and p["spans"])
        count += len(p["spans"])
        check(count <= 48)
        for s in p["spans"]:
            check(isinstance(s, dict) and type(s.get("playback")) is int and 0 <= s["playback"] <= 100000)
            keys = {"playback", "start", "end"}
            if not s["playback"]:
                keys |= {"scene", "strength"}
                check(s.get("scene") in ("intro", "groove", "build", "drop", "breakdown",
                                         "suspense", "finale", "outro"))
                check(type(s.get("strength")) is int and 0 <= s["strength"] <= 100)
            check(set(s) == keys and number(s["start"], .001) and number(s["end"], .001))
        if not p["fixed"]:
            fields[p["key"]] = {"type": "integer", "enum": options}
    check(used == set(positions) and fields)
    return fields


def suggest_transfers(data, model, complete, model_error):
    fields = choices(data)
    schema = {"type": "object", "properties": fields, "required": list(fields), "additionalProperties": False}
    # Put the labels and selection in one short line per group. Repeated
    # control names with a different entrance are independent decisions.
    lines = []
    for p in data["passages"]:
        entries = []
        for s in p["spans"]:
            if s["playback"]:
                entries.append(f"playback {s['playback']} step {s['start']}")
            else:
                entries.append(f"cue {s['start']} ({s['scene']} {s['strength']}%)")
        choices_text = ", ".join(f"#{n}" for n in p["fixtures"])
        action = "already held on" if p["fixed"] else "choose one of"
        lines.append(f"{p['key']} {p['control']} starting at {' and '.join(entries)} — {action} {choices_text}")
    context = (f"Fixture offsets {json.dumps(data['positions'], separators=(',', ':'))}\n"
               f"Strength source {data['source']}\n" + "\n".join(lines) +
               "\n\nDirector's instruction\n" + data["brief"])
    result = complete({
        "model": model, "messages": [{"role": "system", "content": GUIDE},
                                     {"role": "user", "content": context}],
        "response_format": {"type": "json_schema", "json_schema": {
            "name": "transfer_fixtures", "strict": True, "schema": schema}},
        "temperature": 0, "reasoning_effort": "none", "stream": False, "max_tokens": 128 + 15 * len(fields),
    })
    if (not isinstance(result, dict) or set(result) != set(fields)
            or any(type(n) is not int or n not in fields[k]["enum"] for k, n in result.items())):
        raise model_error("The suggested transfer does not fit this rig. No choices changed.")
    return result
