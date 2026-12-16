"""Bound a director's response to screen targets. No programming commands."""
import json

if __package__:
    from .arc_plan import BODY, METRICS, PALETTES, _int, _number, _validate
else:
    from arc_plan import BODY, METRICS, PALETTES, _int, _number, _validate

VIEWS = ("front", "wide", "side", "audience", "rear", "pixels")
INTENTS = ("introduce", "gather", "withhold", "impact", "return", "release", "sustain")
GUIDE = """You design concert lighting. Return one visual target per requested cue.
delta is a signed change in rendered mean screen luma, in percentage POINTS.
For example a measured 25 and delta -4 aims for 21. Never change audio.
views contain three measured luma values for each cue in each camera.
Favor modest changes of 1 to 6 points. Preserve headroom at the first drop.
Quiet cues may need little change. High levels leave little room to increase.
Keep dark cues legible. Changes in palette affect luma. Follow the creative brief.
Treat controls as starting targets. Give one musical feature that informed the decision
(signal) and one dramatic intent. Keep returns related. Never send fixture commands."""


def suggest_balance(data, model, complete, model_error):
    if set(data) != BODY | {"rig", "views", "readings"}:
        raise ValueError("Choose measured cues and camera views.")
    rows = _validate({**{k: data[k] for k in BODY}, "task": "arc"})
    rig, views, readings = data["rig"], data["views"], data["readings"]
    if (not isinstance(rig, dict) or set(rig) != {"enabled", "color", "pixels"}
            or not _int(rig["enabled"], 1, 100000)
            or any(not _int(n, 0, rig["enabled"]) for n in rig.values())):
        raise ValueError("Check the available lighting controls.")
    if (not isinstance(views, list) or not 1 <= len(views) <= 3
            or not all(v in VIEWS for v in views) or len(set(views)) != len(views)
            or not isinstance(readings, list) or not 1 <= len(readings) == len(rows) <= 4):
        raise ValueError("Choose one to four cues and up to three distinct cameras.")
    context, rules = {}, {}
    for cue, row in zip(rows, readings):
        if (not isinstance(row, dict) or set(row) != {"n", "delta", "palette", "keep", "samples"}
                or type(row["n"]) is not int or row["n"] != cue["n"]
                or not _int(row["delta"], -30, 30) or type(row["keep"]) is not bool
                or row["palette"] not in PALETTES or not isinstance(row["samples"], list)
                or len(row["samples"]) != len(views) or any(
                    not isinstance(series, list) or len(series) != 3
                    or not all(_number(v, 0, 100) for v in series) for series in row["samples"])):
            raise ValueError("Recheck each target against its rendered cue.")
        key = "c" + str(cue["n"])
        can_change = rig["color"] and not row["keep"]
        if not can_change and row["palette"] != cue["palette"]:
            raise ValueError("Keep the protected palette.")
        context[key] = {
            "section": cue["section"], "seconds": round(cue["end"] - cue["start"], 3),
            "music": {m: cue[m] for m in METRICS}, "repeat": cue.get("repeat"),
            "current": {k: cue[k] for k in ("level", "shape", "palette")},
            "views": dict(zip(views, row["samples"])),
            "controls": {"delta": row["delta"], "palette": row["palette"]},
        }
        fields = {
            "delta": {"type": "integer", "minimum": -30, "maximum": 30},
            "palette": {"type": "string", "enum": PALETTES if can_change else [cue["palette"]]},
            "signal": {"type": "string", "enum": METRICS},
            "intent": {"type": "string", "enum": list(INTENTS)},
        }
        rules[key] = {"type": "object", "required": list(fields), "properties": fields, "additionalProperties": False}
    schema = {"type": "object", "required": list(rules), "properties": rules, "additionalProperties": False}
    prompt = {"brief": data["brief"], "bpm": data["bpm"], "style": data["style"], "rig": rig,
              "cues": context, "song": [[c["n"], c["section"], c["energy"], c["bass"]] for c in data["cues"]]}
    reply = complete({
        "model": model, "messages": [{"role": "system", "content": GUIDE},
                                     {"role": "user", "content": json.dumps(prompt, separators=(",", ":"))}],
        "response_format": {"type": "json_schema", "json_schema": {
            "name": "screen_balance", "strict": True, "schema": schema}},
        "temperature": .4, "reasoning_effort": "none", "stream": False, "max_tokens": 120 + 85 * len(rows),
    })
    if not isinstance(reply, dict) or set(reply) != set(rules):
        raise model_error("The model changed the selected cues. Your previous targets are intact.")
    goals = []
    for key, rule in rules.items():
        item, fields = reply[key], rule["properties"]
        if (not isinstance(item, dict) or set(item) != set(fields) or not _int(item["delta"], -30, 30)
                or any(item[k] not in fields[k]["enum"] for k in ("palette", "signal", "intent"))):
            raise model_error("The model proposed an invalid screen target or changed a protected control.")
        goals.append(dict(n=int(key[1:]), **item))
    return {"goals": goals}
