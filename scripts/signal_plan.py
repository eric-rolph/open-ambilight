"""Generate editable preview mappings. No model-authored code or device instructions."""
import json
import re

SOURCES = "kick bass melody x y down cc note osc".split()
TARGETS = {"stage": "gain hue pan tilt zoom iris frost".split(),
           "wall": "gain hue composition detail amount mix".split()}
ZONES = "all truss wings center rim ambient floor".split()
GUIDE = """Design 1 to 8 preview mappings in the requested order, one per intended result. Use only the permitted values.
Sources: kick, bass, melody (midrange), x and y (touch or hand movement), down (touch pressure on/off), cc or note (MIDI), osc (an external normalized sensor such as audience noise, applause or movement).
Use secondary 'none' unless the brief asks for two inputs on ONE result. A second input multiplies the first (e.g. clap level scales the kick). Never duplicate a source on the same result. Use number for MIDI controller or pitch, otherwise 1.
Group: all unless specified, truss = overhead, wings = side towers, rim = backline, floor = footlights. Shape: follow for continuous changes, gate for sustained threshold, pulse for one shot. Attack and release are milliseconds. Use gentle 250/850 for movement, 35/240 for rhythmic changes.
Low and high are endpoints. Hue is a relative shift in degrees (-180..180); ALL other controls are 0..100 percent. Pan and tilt center at 50, use small travel. Gain scales cue intensity, mix adds external media, composition crossfades patterns, amount is music response. Preserve explicit numbers and direction. Never generate device operations or unsupported parameters."""


def suggest_signals(data, model, complete, model_error):
    surface, zones, directions = (data.get(k) for k in ("surface", "zones", "directions"))
    if (set(data) != {"task", "surface", "zones", "directions"}
            or not isinstance(directions, list) or not 1 <= len(directions) <= 8
            or not isinstance(surface, str) or surface not in TARGETS
            or not isinstance(zones, list) or not 1 <= len(zones) <= len(ZONES)
            or "all" not in zones or any(z not in ZONES for z in zones)
            or len(set(zones)) != len(zones) or (surface == "wall" and zones != ["all"])):
        raise ValueError("Enter an interaction brief and select available groups.")
    choices = dict(source=SOURCES, secondary=["none", *SOURCES], target=TARGETS[surface],
                   zone=zones, shape=["follow", "pulse", "gate"])
    ranges = dict(low=(-180, 180), high=(-180, 180), attack=(0, 3000), release=(0, 5000),
                  number=(0, 127))
    fields = {k: dict(type="string", enum=v) for k, v in choices.items()}
    fields.update({k: dict(type="integer", minimum=a, maximum=b) for k, (a, b) in ranges.items()})
    # Explicit instructions never need to pass through text generation. Only
    # expose the remaining decisions as fields in each model response slot.
    slots, properties = {}, {}
    size = 0
    for i, request in enumerate(directions):
        if (not isinstance(request, dict) or set(request) != {"phrase", "locked"}
                or not isinstance(request["phrase"], str) or not request["phrase"].strip()
                or not isinstance(request["locked"], dict)):
            raise ValueError("Check the requested direction.")
        size += len(request["phrase"])
        lock = request["locked"]
        if (size > 800 or not set(lock) <= set(fields) - {"attack", "release"}
                or any(lock[k] not in opts for k, opts in choices.items() if k in lock)
                or any(type(lock[k]) is not int or not lo <= lock[k] <= hi
                       for k, (lo, hi) in ranges.items() if k in lock)
                or (lock.get("target") != "hue" and any(k in lock and not 0 <= lock[k] <= 100
                                                        for k in ("low", "high")))):
            raise ValueError("Choose an available control and range.")
        key = f"r{i+1}"
        slots[key] = request
        editable = {k: spec for k, spec in fields.items() if k not in lock}
        if lock.get("target") != "hue":
            for k in ("low", "high"):
                if k in editable:
                    editable[k] = dict(type="integer", minimum=0, maximum=100)
        properties[key] = dict(type="object", additionalProperties=False, required=list(editable),
                               properties=editable)
    schema = dict(type="object", additionalProperties=False, required=list(slots), properties=properties)
    result = complete({
        "model": model, "stream": False, "temperature": .15, "reasoning_effort": "none",
        "messages": [{"role": "system", "content": GUIDE + " Return exactly one mapping per numbered direction. Hand height is y, horizontal is x. Use follow for continuous movement. Audience claps scaling a kick means source kick and secondary osc."},
                     {"role": "user", "content": json.dumps(dict(surface=surface, zones=zones,
                        targets=TARGETS[surface], directions=slots))}],
        "response_format": {"type": "json_schema", "json_schema": {
            "name": "signal_mappings", "schema": schema, "strict": True}},
        "max_tokens": 1280,
    })
    if not isinstance(result, dict) or result.keys() != slots.keys():
        raise model_error("Expected one interaction per direction.")
    mappings = []
    for k, request in slots.items():
        if not isinstance(result[k], dict) or result[k].keys() != properties[k]["properties"].keys():
            raise model_error("The model changed a protected control.")
        row = {**request["locked"], **result[k]}
        if (row.keys() != fields.keys()
                or any(row[k] not in options for k, options in choices.items())
                or any(type(row[k]) is not int or not a <= row[k] <= b for k, (a, b) in ranges.items())
                or row["source"] == row["secondary"]
                or (row["target"] != "hue" and not (0 <= row["low"] <= 100 and 0 <= row["high"] <= 100))):
            raise model_error("The model returned an unavailable input, target or range. Try a simpler brief.")
        if row["low"] == row["high"] and "low" not in request["locked"]:
            raise model_error("The model returned a flat range. Try specifying two endpoints.")
        mappings.append(row)
    return {"mappings": mappings}


EDIT_LIMITS = {"strength": (0, 150), "smooth": (0, 100), "shift": (-1000, 1000),
               "snap": (0, 100), "offset": (-100, 100)}
NEUTRAL = {"strength": 100, "smooth": 0, "shift": 0, "snap": 0, "offset": 0}
REVISION_GUIDE = """Revise recorded preview gestures. Return one edit per provided track index in input order.
Apply the brief only to the relevant tracks. Keep all other settings neutral: strength 100, smooth 0, shift 0, snap 0, offset 0.
strength = percent of current influence (0..150). Half strength is 50. 20 percent stronger is 120.
smooth = soften jitter (0..100 percent). snap = pull toward nearest quarter beat (0..100 percent).
shift = timing in integer milliseconds (-1000..1000). Earlier is negative, later or delayed is positive.
offset = add percentage points to the value, or degrees for hue (-100..100). This is separate from strength.
Copy explicit percentages and timing precisely. For example 'smooth 35% and advance 60 ms' means strength 100, smooth 35, shift -60, snap 0 and offset 0. Do not invent changes to unrelated parameters. Use subtle values for unspecified amounts. Never invent tracks, keyframes, commands or device controls."""


def _number(value, lo, hi):
    # A bounded comparison also rejects NaN and infinity. Booleans are not measurements.
    return type(value) in (int, float) and lo <= value <= hi


def _gesture_indices(data):
    surface, brief, tracks = (data.get(k) for k in ("surface", "brief", "tracks"))
    if (set(data) != {"task", "surface", "brief", "bpm", "tracks"}
            or not isinstance(surface, str) or surface not in TARGETS
            or not isinstance(brief, str) or not brief.strip() or len(brief) > 600
            or not _number(data["bpm"], 20, 400)
            or not isinstance(tracks, list) or not 1 <= len(tracks) <= 16):
        raise ValueError("Describe a revision for 1–16 selected gesture tracks and check the tempo.")
    indices = []
    for track in tracks:
        if (not isinstance(track, dict)
                or set(track) != {"index", "target", "zone", "keys", "min", "max", "meanMix", "seconds"}):
            raise ValueError("Send only the selected gesture summaries.")
        low, high = (-180, 180) if track["target"] == "hue" else (0, 100)
        if (type(track["index"]) is not int or not 0 <= track["index"] <= 15 or track["index"] in indices
                or track["target"] not in TARGETS[surface] or track["zone"] not in ZONES
                or (surface == "wall" and track["zone"] != "all")
                or type(track["keys"]) is not int or not 2 <= track["keys"] <= 120000
                or not _number(track["min"], low, high) or not _number(track["max"], track["min"], high)
                or not _number(track["meanMix"], 0, 100) or not _number(track["seconds"], 0, 86400)):
            raise ValueError("Check the selected gesture indices, controls, groups, values and timing.")
        indices.append(track["index"])
    return indices


def _literal_control(text):
    """Recognize a single unambiguous control, leaving creative phrasing to the model."""
    pct = r"([+-]?\d+)\s*(?:%|percent)"
    match = re.fullmatch(r"(strength|influence|smooth(?:ing)?|snap|quantize|quantise)\s*" + pct, text)
    if match:
        name = {"influence": "strength", "smoothing": "smooth", "quantize": "snap", "quantise": "snap"}
        return name.get(match[1], match[1]), int(match[2])
    match = re.fullmatch(pct + r"\s*(softer|weaker|less intense|stronger|more intense|brighter)", text)
    if match:
        sign = -1 if match[2] in ("softer", "weaker", "less intense") else 1
        return "strength", 100 + sign * int(match[1])
    match = re.fullmatch(r"(reduce|weaken|soften|boost|strengthen)\s*" + pct, text)
    if match:
        sign = -1 if match[1] in ("reduce", "weaken", "soften") else 1
        return "strength", 100 + sign * int(match[2])
    match = re.fullmatch(r"(?:(advance|delay|shift|move|push)\s*)?([+-]?\d+)\s*(?:ms|milliseconds?)"
                         r"(?:\s*(earlier|later|ahead|sooner|late|early))?", text)
    if match:
        amount = int(match[2])
        if match[1] == "advance" or match[3] in ("earlier", "ahead", "sooner", "early"):
            amount = -abs(amount)
        return "shift", amount
    match = re.fullmatch(r"(?:move )?(offset|rotate|add|raise|lower|up|down)\s*([+-]?\d+)\s*"
                         r"(?:degrees?|°|points?|pp)?", text)
    if match:
        return "offset", int(match[2]) * (-1 if match[1] in ("lower", "down") else 1)


def _literal_edits(data, indices):
    # Small local models can invert the sign of a delay or change strength while
    # smoothing. For literal control lists keep the operator's exact values and
    # leave unspecified controls neutral. Never guess the scope of free prose.
    targets = TARGETS[data["surface"]]
    scope = re.compile(r"\b(" + "|".join(targets + ZONES) + r")\b")
    selected = indices
    edits = {i: {} for i in indices}
    literal = True
    brief = data["brief"].lower().replace("−", "-").strip(" .")
    for clause in re.split(r"[,;]|\.(?=\s)|\band\b", brief):
        if not clause.strip():
            continue
        names = set(scope.findall(clause))
        controls, groups = names.intersection(targets), names.intersection(ZONES)
        if names:
            selected = [t["index"] for t in data["tracks"]
                        if (not controls or t["target"] in controls)
                        and (not groups or "all" in groups or t["zone"] in groups)]
        text = re.sub(r"\b(?:the|it|this|these|selected|gestures?|set|make|by|to|at|on|for|only|please|then|both|tracks?)\b",
                      " ", scope.sub(" ", clause))
        control = _literal_control(" ".join(text.split()))
        if not control or not selected or len(controls) > 1 or len(groups) > 1:
            literal = False
            continue
        key, value = control
        if key == "offset" and ("degree" in text or "°" in text):
            selected = [t["index"] for t in data["tracks"] if t["index"] in selected and t["target"] == "hue"]
            if not selected:
                raise ValueError("Select a hue gesture to offset by degrees.")
        lo, hi = EDIT_LIMITS[key]
        if not lo <= value <= hi:
            raise ValueError(f"Keep {key} between {lo} and {hi}.")
        for i in selected:
            if edits[i].get(key, value) != value:
                raise ValueError(f"Specify one {key} value per track.")
            edits[i][key] = value
    if literal and any(edits.values()):
        return {i: {**NEUTRAL, **row} for i, row in edits.items()}
    return edits


def suggest_gesture_revision(data, model, complete, model_error):
    indices = _gesture_indices(data)
    locks = _literal_edits(data, indices)
    fields = {"index": dict(type="integer", enum=indices)}
    fields.update({k: dict(type="integer", minimum=a, maximum=b) for k, (a, b) in EDIT_LIMITS.items()})
    row = dict(type="object", additionalProperties=False, properties=fields, required=list(fields))
    schema = dict(type="object", additionalProperties=False, required=["edits"], properties={
        "edits": dict(type="array", minItems=len(indices), maxItems=len(indices), items=row)})
    result = complete({
        "model": model, "stream": False, "temperature": 0, "reasoning_effort": "none",
        "messages": [{"role": "system", "content": REVISION_GUIDE},
                     {"role": "user", "content": json.dumps({k: data[k] for k in
                         ("surface", "bpm", "tracks", "brief")}, allow_nan=False)}],
        "response_format": {"type": "json_schema", "json_schema": {
            "name": "gesture_revision", "schema": schema, "strict": True}},
        "max_tokens": 192 + len(indices) * 90,
    })
    if (not isinstance(result, dict) or set(result) != {"edits"} or not isinstance(result["edits"], list)
            or len(result["edits"]) != len(indices)):
        raise model_error("Expected exactly one edit for each selected gesture track.")
    by_index = {}
    for edit in result["edits"]:
        if (not isinstance(edit, dict) or edit.keys() != fields.keys() or type(edit["index"]) is not int
                or edit["index"] not in indices or edit["index"] in by_index
                or any(type(edit[k]) is not int or not a <= edit[k] <= b for k, (a, b) in EDIT_LIMITS.items())):
            raise model_error("The model changed a gesture index or returned an invalid edit.")
        by_index[edit["index"]] = edit
    proposed = [{**by_index[i], **locks[i]} for i in indices]
    if (all(by_index[i] == dict(index=i, **NEUTRAL) for i in indices)
            or all(edit == dict(index=edit["index"], **NEUTRAL) for edit in proposed)):
        raise model_error("The model proposed no gesture changes. Try a specific timing or strength.")
    return {"edits": proposed}
