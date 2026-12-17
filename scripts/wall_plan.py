"""One bounded visual choice per operator-selected, unlocked wall shot."""
import json
import re

PREFIX = "Wall shots v1\n"
LOOKS = ["Eclipse", "Arcade", "Gold dust", "Gravity", "Skyline", "Aurora", "Silk", "Battens",
         "Slipstream", "Rotor", "Blades", "Prism", "Umbra", "Vault", "Duplex", "Crown"]
PALETTES = ["keep", "stage", "ember", "glacier", "orchid", "citrus", "lagoon", "rose", "gold",
            "prism", "moon", "jade", "ultraviolet", "silver"]
SECTIONS = "intro groove build suspense drop breakdown finale outro other".split()
TRANSITIONS = ["keep", "cut", "dip", "hit"]

PROMPT = """You direct concert video. Compose one treatment per named shot in the given JSON object.
The brief takes priority over the current settings. Open at the intro, end at the outro after the finale.
Match requested imagery: Umbra = horizon, Silk = veil, Vault = architecture, Crown = radiating petals,
Duplex = split pulses, Rotor = spinning spokes, Blades = sharp crossings, Battens = bars.
Match requested palette: gold = warm amber, ember = fire, glacier = cold blue, silver = steel,
lagoon = teal, rose = pink, ultraviolet = purple, jade = green, prism = rainbow, stage = lead light colors.
On a whole song, choose palette and movement for every shot, building to a climax and returning to the
opening motif at the end. Let quiet passages breathe. Cut on strong attacks or choose hit to fade out
the previous image and bring this shot in at full intensity.
On a specific edit, retain unrelated fields with keep or -1 for numbers. Keep the transition after a pin.
Gain is 0–100 percent. Speed is 0–200 percent, 100 at tempo. Never issue commands or operate devices."""


def _integer(n, lo, hi):
    return type(n) is int and lo <= n <= hi


def _unique(pairs):
    data = dict(pairs)
    if len(data) != len(pairs):
        raise ValueError("Duplicate wall property.")
    return data


def _summary(context):
    try:
        data = json.loads(context[len(PREFIX):], object_pairs_hook=_unique)
    except (ValueError, RecursionError):
        raise ValueError("Invalid wall shot summary.") from None
    if (not isinstance(data, dict) or set(data) not in ({"bpm", "shots"}, {"bpm", "shots", "sequence", "previous"})
            or not _integer(data["bpm"], 40, 240)
            or not isinstance(data["shots"], list) or not 1 <= len(data["shots"]) <= 24):
        raise ValueError("Choose a tempo and 1–24 editable shots.")
    if "sequence" in data:
        span, tail = data["sequence"], data["previous"]
        if (not isinstance(span, list) or len(span) != 2 or not _integer(span[0], 0, 511)
                or span[0] % 24 or not _integer(span[1], 25, 512)
                or len(data["shots"]) != min(24, span[1] - span[0])
                or not isinstance(tail, list) or len(tail) != (5 if span[0] else 0)
                or (tail and (tail[0] not in LOOKS or not _integer(tail[3], 0, 100)
                              or not _integer(tail[4], 0, 200)
                              or any(not isinstance(c, str) or not re.fullmatch("#[0-9A-Fa-f]{6}", c)
                                     for c in tail[1:3])))):
            raise ValueError("Check the wall sequence and previous visual treatment.")
    previous, time = 0, -1
    for row in data["shots"]:
        if (not isinstance(row, list) or len(row) != 14 or not _integer(row[0], previous + 1, 512)
                or not _integer(row[1], time + 1, 86400000) or not _integer(row[2], 0, 86400000)
                or row[3] not in SECTIONS or row[4] not in LOOKS
                or any(not isinstance(row[k], str) or not re.fullmatch("#[0-9A-Fa-f]{6}", row[k])
                       for k in (5, 6, 11, 12))
                or not _integer(row[7], 0, 100) or not _integer(row[8], 0, 200)
                or row[9] not in ("auto", "dip", "cut", "hit") or type(row[10]) is not bool
                or not isinstance(row[13], list) or len(row[13]) not in (0, 4)
                or any(not _integer(v, 0, 100) for v in row[13])):
            raise ValueError("Check wall shot timing, generator and music data.")
        previous, time = row[:2]
    return data


def suggest_wall(data, model, complete, model_error):
    summary = _summary(data["context"])
    count = len(summary["shots"])
    enum = {"look": ["keep", *LOOKS], "palette": PALETTES, "transition": TRANSITIONS}
    props = {k: {"type": "string", "enum": v} for k, v in enum.items()}
    for k, maximum in [("gain", 100), ("speed", 200)]:
        props[k] = {"type": "integer", "minimum": -1, "maximum": maximum}
    treatment = {"type": "object", "additionalProperties": False, "properties": props, "required": list(props)}
    # Explicit named keys prevent a missing or reordered row from shifting
    # the remaining edits onto other shots. Names are generated locally.
    reference = {}
    for row in summary["shots"]:
        shot, start, length, section, look, ink, flare, gain, speed, transition, fixed, body, accent, stems = row
        key = f"{section}_{shot}"
        reference[key] = (f"{start/1000:g}s for {length/1000:g}s, {look} {ink} {flare}, "
                          f"gain {gain}, speed {speed}, {transition}, lead {body} {accent}" +
                          (f", kick/bass/vocal/other peaks {stems}" if stems else "") +
                          (", after pin" if fixed else ""))
    offset, total = summary.get("sequence", (0, count))
    sequence = ""
    if "sequence" in summary:
        sequence = f"\nEditable shots {offset + 1}–{offset + count} of {total}. Compose only these rows."
        if summary["previous"]:
            sequence += "\nPrevious treatment (generator, colors, gain, speed): " + json.dumps(summary["previous"])
    schedule = []
    for index, (name, row) in enumerate(zip(reference, summary["shots"])):
        section = row[3]
        if total > 1 and offset + index == 0:
            section += " (opening)"
        if total > 1 and offset + index == total - 1:
            section += " (ending)"
        schedule.append(name + " = " + section)
    schema = {"type": "object", "additionalProperties": False, "required": list(reference),
              "properties": {name: treatment for name in reference}}
    result = complete({
        "model": model,
        "messages": [
            {"role": "system", "content": PROMPT},
            {"role": "user", "content": f"Current visuals at {summary['bpm']} BPM\n" +
             json.dumps(reference, indent=1) + sequence + "\nOrder: " + ", ".join(schedule) +
             "\nUse keep or -1 for controls the operator did not ask to change." +
             f"\nReturn {count} choices in order for this brief.\n" + data["brief"].strip()},
        ],
        "response_format": {"type": "json_schema", "json_schema": {
            "name": "wall_shots", "strict": True, "schema": schema,
        }},
        "reasoning_effort": "none", "temperature": .1, "max_tokens": 96 + count * 56, "stream": False,
    })
    shots = [result[key] for key in reference] if isinstance(result, dict) and set(result) == set(reference) else None
    if (not isinstance(shots, list) or len(shots) != count
            or any(not isinstance(item, dict) or set(item) != set(props)
                   or any(item[k] not in choices for k, choices in enum.items())
                   or not _integer(item["gain"], -1, 100) or not _integer(item["speed"], -1, 200)
                   for item in shots)):
        raise model_error("Expected one valid generator treatment per wall shot.")
    return {"shots": shots}
