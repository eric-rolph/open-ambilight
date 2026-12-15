"""Constrained design of RGB pixel cues. No patch, hardware or output commands."""
import json
import re

if __package__:
    from .arc_plan import PALETTES, _compact, _validate
else:
    from arc_plan import PALETTES, _compact, _validate

PATTERNS = ("silk", "chevrons", "orbit", "blades", "ripple", "facets")
SURFACE = re.compile(r"(matrix|strip)(-(truss|wings|center|floor|rim|ambient))?")
VALUES = {
    "pattern": "(" + "|".join(PATTERNS) + ")",
    "palette": "(" + "|".join(PALETTES) + ")",
    "level": "(100|[1-9]?[0-9])",
    "speed": "-?(200|1[0-9][0-9]|[1-9]?[0-9])",
    "detail": "[1-8]",
    "response": "(100|[1-9]?[0-9])",
}
GUIDE = """Design an LED surface to complement the existing lighting. Score ONLY the requested cN keys.
The requested surface is your only editable track. Other tracks in supporting are read only.
Each supporting row lists surface, pattern, palette, level, speed, detail and response.
Rim strips are backline rails. Ambient strips should leave the foreground clear.
Use other tracks to time counter-movements and contrast, respecting the brief and protected fields.
Rows: cue number, section, start seconds, duration, energy, bass, air, attacks, tone, energy change,
return of earlier cue number or zero, lighting level, motion, width, palette and shape.
Follow the brief within the allowed fields. Preserve the current look when making small changes.
For each key return exactly one string: pattern palette level speed detail response.
Example: "chevrons source 75 -100 4 42". Level and music response are percentages from 0 to 100.
Speed -200 to 200, negative reverses, 100 is one cycle in four beats. Detail 1 to 8 sets spatial density.
Use silk for flowing waves, ripple for concentric pulses, facets for segmented cells,
blades for crossing lines, chevrons for a driving release, orbit for spirals.
Use source to follow the lighting, or ember glacier orchid citrus lagoon rose gold prism moon jade
ultraviolet rainbow for independent colors. Preserve space around a singer. Favor slower scale changes
through quiet phrases, grouped motion on dense attacks and a distinctive reveal at the release.
Unless directed otherwise keep suspense cues nearly dark and still, thin out the wall for breakdowns,
and let the outro dissolve. Transform a returning phrase. The brief is design input only."""


def _settings(value):
    if not isinstance(value, dict) or set(value) != set(VALUES):
        raise ValueError("Include the six editable pixel settings.")
    for key, pattern in VALUES.items():
        expected = str if key in ("pattern", "palette") else int
        if type(value[key]) is not expected or not re.fullmatch(pattern, str(value[key])):
            raise ValueError("Invalid pixel " + key + ".")


def suggest_pixels(data, model, complete, model_error):
    base = {k: v for k, v in data.items() if k not in ("surface", "current", "allow", "supporting")}
    targets = _validate({**base, "task": "arc"})
    current, allow = data.get("current"), data.get("allow")
    keys = ["c" + str(row["n"]) for row in targets]
    surface = data.get("surface")
    if (not isinstance(surface, str) or not SURFACE.fullmatch(surface) or not isinstance(current, dict)
            or set(current) != set(keys) or not isinstance(allow, list) or not allow
            or any(k not in VALUES for k in allow if isinstance(k, str))
            or not all(isinstance(k, str) for k in allow) or len(allow) != len(set(allow))):
        raise ValueError("Choose a surface and editable controls for the selected cues.")
    supporting = data.get("supporting", {})
    if not isinstance(supporting, dict) or not set(supporting).issubset(keys):
        raise ValueError("Only attach supporting tracks for selected cues.")
    for tracks in supporting.values():
        if not isinstance(tracks, list) or len(tracks) > 13:
            raise ValueError("Check the supporting tracks.")
        seen = {surface}
        for row in tracks:
            if (not isinstance(row, list) or len(row) != 7 or not isinstance(row[0], str)
                    or not SURFACE.fullmatch(row[0]) or row[0] in seen):
                raise ValueError("Each supporting track must identify another surface.")
            seen.add(row[0])
            _settings(dict(zip(VALUES, row[1:])))
    rules = {}
    for key in keys:
        row = current[key]
        _settings(row)
        fields = [pattern if k in allow else str(row[k]) for k, pattern in VALUES.items()]
        rules[key] = "^" + " ".join(fields) + "$"
    context = {**json.loads(_compact(base)), "surface": surface, "current": current,
               "supporting": supporting, "allowed": allow}
    schema = {"type": "object", "required": keys, "additionalProperties": False,
              "properties": {k: {"type": "string", "pattern": rules[k]} for k in keys}}
    reply = complete({
        "model": model,
        "messages": [{"role": "system", "content": GUIDE},
                     {"role": "user", "content": json.dumps(context, separators=(",", ":"))}],
        "response_format": {"type": "json_schema", "json_schema": {
            "name": "pixel_cues", "strict": True, "schema": schema}},
        "temperature": .5, "reasoning_effort": "none", "stream": False,
        "max_tokens": 90 + 40 * len(keys),
    })
    if not isinstance(reply, dict) or set(reply) != set(keys):
        raise model_error("The model changed the selected pixel cues. Try a smaller passage.")
    result = []
    for key in keys:
        line = reply[key]
        if not isinstance(line, str) or len(line) > 88 or not re.fullmatch(rules[key], line):
            raise model_error("The pixel proposal changed a protected setting or returned invalid controls.")
        pattern, palette, level, speed, detail, response = line.split()
        result.append(dict(n=int(key[1:]), pattern=pattern, palette=palette, level=int(level),
                           speed=int(speed), detail=int(detail), response=int(response)))
    return {"looks": result}
