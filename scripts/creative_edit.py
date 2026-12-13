"""Sparse lighting edits for the launcher's existing loopback model and request gate."""
import json
import re


OPTIONS = {
    "movement": ("auto hold fan circle figure8 ballyhoo sweep wave cross pendulum diamond "
                 "corkscrew canopy lattice rake zipper search wavefront flyout").split(),
    "effect": ("wash pulse sweep pixels solid spark concert sound radial rainbow aurora tunnel fan "
               "cascade mirror vortex constellation impact marquee curtain blocks blinders tracer").split(),
    "signal": "bass mid treble kickOnset snareOnset hihatOnset overall buildTension dropImpact off".split(),
    "blend": "normal add screen multiply".split(),
    "gobo": "open iris prism bars petals dots".split(),
}
LIMITS = {
    "level": (0, 1), "levelFactor": (0, 4), "speed": (0, 4), "speedFactor": (0, 4),
    "travel": (0, 1), "phase": (0, 1), "spread": (0, 1), "amount": (0, 1),
    "zoom": (2, 60), "fade": (0, 120), "iris": (0, 1), "frost": (0, 1),
}
BASE = {"colors", "effect", "signal", "blend", "level", "speed", "spread", "amount", "fade"}
HEX = "^#[a-fA-F0-9]{6}$"
# A short list keeps the model free to name controls in brief order. Optional
# object keys in LM Studio's grammar instead forced schema order, which caused
# omitted changes and unintended overrides when applying edits to many layers.
_FIELDS = [k + " (" + "|".join(v) + ")" for k, v in OPTIONS.items()]
_FIELDS += [
    "(" + "|".join(LIMITS) + r") [0-9]{1,3}(\.[0-9]{1,3})?",
    "colors #[0-9A-Fa-f]{6} #[0-9A-Fa-f]{6} #[0-9A-Fa-f]{6}",
]
CHANGE = "^(" + "|".join(_FIELDS) + ")$"
MAX_CHANGES = 4
SCHEMA = {
    "type": "object", "additionalProperties": False,
    "properties": {"changes": {"type": "array", "maxItems": MAX_CHANGES,
                               "items": {"type": "string", "pattern": CHANGE}}},
    "required": ["changes"],
}
PROMPT = """You convert lighting instructions into a minimal list of changed controls. Only change what was requested.
Never output settings the user wants preserved. For unsupported instructions output an empty list.
Each change is "key value". Do not copy current controls. Every change applies to all selected layers.
For relative edits use multipliers levelFactor (dimmer, brighter), speedFactor (slower, faster) instead of absolute level and speed.
colors uses three #RRGGBB: shadows, primary, highlight. For a mood brief, invent a fitting palette and movement.
signal is the music trigger (snare = snareOnset, kick = kickOnset), amount audio response, travel motion depth, zoom beam angle, fade seconds.
iris controls aperture diameter (1 open, 0 minimum). frost or diffusion controls softness (0 clear, 1 full). Divide percentages by 100.
The gobo named iris is a ring pattern. Only choose gobo iris for an explicit pattern request.
canopy is an opening fan, lattice scissors, rake a side sweep, search searchlights and wavefront a tilt wave.
""" + json.dumps({**OPTIONS, **LIMITS}, separators=(",", ":")) + """
Prefer one or two changes per request. Stop as soon as the specified controls are complete. Never repeat a key. Omit all unrequested controls.
Named colors: red #FF0000 amber #FFB000 yellow #FFFF00 forest #046931 teal #00BEB7 purple #9000FF cyan #00FFFF white #FFFFFF.
{reference}
Examples:
"25% dimmer and pulse on bass" => {"changes":["levelFactor 0.75","effect pulse","signal bass"]}
"Open the iris to 80% with 25% diffusion" => {"changes":["iris 0.8","frost 0.25"]}
"Half speed" => {"changes":["speedFactor 0.5"]}
"Twice as fast with a solid red wash" => {"changes":["speedFactor 2","effect wash","colors #FF0000 #FF0000 #FF0000"]}
"Bright red and gold fan" => {"changes":["colors #FF0000 #FFD700 #FF0000","movement fan"]}
"Orange and blue ripple pulsing on the drums" => {"changes":["signal kickOnset","effect radial","colors #FF7200 #004CFF #FF7200"]}
"Purple and orange" => {"changes":["colors #8000FF #FF8000 #8000FF"]}
"Atmospheric northern lights" => {"changes":["colors #06143A #0CED8A #D460FF","effect aurora","movement wave"]}
"Listen for the snare drum, 10% brighter" => {"changes":["signal snareOnset","levelFactor 1.1"]}
"Tropical fire" => {"changes":["colors #390007 #F83B05 #FFCF60","movement ballyhoo"]}
"""


def valid(values):
    """Never rely on the model runtime enforcing its schema."""
    if not isinstance(values, dict) or not values:
        return False
    for key, value in values.items():
        if key in LIMITS:
            lo, hi = LIMITS[key]
            if type(value) not in (int, float) or not lo <= value <= hi:
                return False
        elif key in OPTIONS:
            if value not in OPTIONS[key]:
                return False
        elif key == "colors":
            if not isinstance(value, list) or len(value) != 3 or not all(
                isinstance(c, str) and re.fullmatch(HEX, c) for c in value
            ):
                return False
        else:
            return False
    return not any(k in values and k + "Factor" in values for k in ("speed", "level"))


def _revision(result):
    if not isinstance(result, dict) or set(result) != {"changes"}:
        return
    changes = result["changes"]
    if not isinstance(changes, list) or len(changes) > MAX_CHANGES:
        return
    revision = {}
    for change in changes:
        if not isinstance(change, str) or not re.fullmatch(CHANGE, change):
            return
        field, raw = change.split(" ", 1)
        if field in revision:
            return
        if field in LIMITS:
            revision[field] = float(raw)
        elif field == "colors":
            revision[field] = raw.split(" ")
        else:
            revision[field] = raw
    if valid(revision):
        return revision


def suggest(data, model, complete, model_error):
    if set(data) != {"task", "brief", "count", "current"} or data["task"] != "revision":
        raise ValueError("Supply only the edit brief, selection size and current controls.")
    brief, count, current = data["brief"], data["count"], data["current"]
    if not isinstance(brief, str) or not brief.strip() or len(brief) > 1600:
        raise ValueError("Describe the edit in 1 to 1,600 characters.")
    if type(count) is not int or not 1 <= count <= 512 * 24:
        raise ValueError("Choose the layers to edit first.")
    if not valid(current) or not BASE.issubset(current):
        raise ValueError("Check the selected layer's lighting controls.")
    # Only enumerated controls, numeric values and hex colors enter the reference.
    reference = f"Example controls from {count} selected layers: " + json.dumps(current, separators=(",", ":"))
    result = complete({
        "model": model,
        "messages": [
            {"role": "system", "content": PROMPT.replace("{reference}", reference)},
            {"role": "user", "content": brief.strip()},
        ],
        "response_format": {"type": "json_schema", "json_schema": {
            "name": "lighting_revision", "strict": True, "schema": SCHEMA,
        }},
        "reasoning_effort": "none", "temperature": 0.05, "max_tokens": 384, "stream": False,
    })
    revision = _revision(result)
    if not revision:
        raise model_error("The model returned no usable lighting changes. Try one specific edit.")
    return {"model": model, "revision": revision}
