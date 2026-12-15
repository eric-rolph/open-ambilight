"""Generate editable preview mappings. No model-authored code or device instructions."""
import json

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
