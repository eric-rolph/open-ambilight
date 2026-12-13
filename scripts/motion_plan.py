"""Generate an editable choreography phrase for the current selection only."""

import json
import re

PREFIX = "Motion v1\n"
SCENES = ("intro", "groove", "build", "suspense", "drop", "breakdown", "finale", "outro")
SHAPES = {
    "breath": r"breath(?:e|es|ing)?|inhale|exhale",
    "climb": r"climb(?:ing)?|gather|rising|rise|ramp up|crescendo|build[- ]up",
    "release": r"release|unfold|burst|explode|reveal",
    "hit": r"hit|punch|impact|accent",
    "answer": r"answer|call and response|echo",
    "tide": r"tide|waves?|swell|ebb and flow",
    "spectrum": r"spectrum|rainbow|prism",
    "fall": r"fall(?:ing)?|retreat|decay|fade out|dim down",
    "still": r"still|freeze|static|hold",
}
NUMBERS = {word: str(n) for n, word in enumerate(
    ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen"]
)}
NUMBERS.update({"thirty-two": "32", "sixty-four": "64", "half": "0.5", "quarter": "0.25"})
PERCENT = r"(100|[1-9][0-9]|[0-9])"
LANES = {
    "level": (r"level|intensity|brightness|dimmer|gain", 0, 100, PERCENT),
    "travel": (r"travel|excursion", 0, 100, PERCENT),
    "phase": (r"phase", 0, 100, PERCENT),
    "spread": (r"spread", 0, 100, PERCENT),
    "iris": (r"iris(?: diameter)?|aperture", 0, 100, PERCENT),
    "frost": (r"frost|diffusion", 0, 100, PERCENT),
    "zoom": (r"zoom|beam width", 2, 60, r"(60|[1-5][0-9]|[2-9])"),
    "hue": (r"hue|tint|colou?r shift", -180, 180, r"(-?(180|1[0-7][0-9]|[1-9][0-9]|[0-9]))"),
}
LANE = r"(?:" + "|".join(spec[0] for spec in LANES.values()) + ")"
VALUE = r"([+-]?[0-9]+)(?: ?(?:percent|%|degrees?|°))?"
LENGTH = r"([+-]?(?:[0-9]*[.])?[0-9]+)"
KEY = r"(?:key(?:frame)?|key frame) *#?([0-9]+)"
GUIDE = """Design lighting choreography on the current selection. Supply exactly the requested fields.
A shape sets the phrase character, beat count, loop/once and integer depth from 0 to 100.
Use depth 85–95 for a distinct gesture, 90–100 for a dramatic hit, 35–60 for a soft gesture.
Use breath for a soft return, climb for rising tension, release for a big drop, hit for a short accent,
answer for dialogue, tide for rolling movement, spectrum for a color cycle, fall for decay and still for focus.
For each curve write exactly five integers in time order at 0%, 25%, 50%, 75% and 100% of the phrase.
Level is an intensity multiplier in percent. Travel, phase and spread are percentages. Zoom is beam width
in degrees from 2 to 60, smaller is narrower. Hue is a relative rotation from -180 to 180 degrees.
Iris is aperture diameter from 0 (smallest) to 100 (fully open). Frost is diffusion from 0 (clear) to 100 (soft).
For a reveal, open the iris while lifting the frost. Keep all changes on the requested lanes.
Use the full phrase to develop a visual idea. Let a build grow, pull back before a release, land a hit
on the first beat, or hold a still focal point in a breakdown. Use contrast and negative space.
A loop should return to its first value. A one-shot can hold its final value.
Keep the command verb, lane and all fixed numbers. Replace each ? with an integer, and choose one word
from any parenthesized alternatives. Never add targets, commands or commentary.
"""
ADJUST_GUIDE = """Refine existing lighting motion without replacing its keys or timing.
Preserve each supplied command, lane and exact number. Replace only ? with an integer.
Scale is a multiplier in percent, with 100 unchanged. Offset adds degrees on zoom and hue,
or percentage points on level, travel, spread, phase, iris and frost. For a qualitative request choose
a musical amount for this scene. Favor restrained changes for softer passages, stronger
changes for a build or drop. Never add fields, commands or commentary.
"""


def _unique(pairs):
    result = dict(pairs)
    if len(result) != len(pairs):
        raise ValueError("Duplicate field.")
    return result


def _summary(context):
    try:
        data = json.loads(context[len(PREFIX):], object_pairs_hook=_unique)
    except (ValueError, RecursionError):
        raise ValueError("Invalid choreography summary.") from None
    if (not isinstance(data, dict)
            or set(data) != {"bpm", "beats", "scene", "layerCount", "cueCount", "keys", "loop"}
            or type(data["bpm"]) not in (int, float) or not 40 <= data["bpm"] <= 240
            or type(data["beats"]) not in (int, float) or not 0.125 <= data["beats"] <= 1024
            or data["scene"] not in SCENES or type(data["loop"]) is not bool
            or type(data["layerCount"]) is not int or not 1 <= data["layerCount"] <= 12288
            or type(data["cueCount"]) is not int or not 1 <= data["cueCount"] <= 512
            or type(data["keys"]) is not int or not 0 <= data["keys"] <= 32):
        raise ValueError("Check the selected layers, cues, beat count and key count.")
    return data


def _lane(word):
    return next(k for k, spec in LANES.items() if re.fullmatch(spec[0], word))


def _value(lane, raw):
    _, low, high, _ = LANES[lane]
    if not low <= int(raw) <= high:
        raise ValueError(f"Use an integer from {low} to {high} for {lane}.")
    return str(int(raw))


def _key_rules(text, count):
    lines = {}
    for part in re.split(r"[,;\n]+|\s+and\s+|\s+then\s+", text):
        part = re.sub(r"^(?:please |then |set |adjust |change |make |the )+", "", part.strip())
        m = re.fullmatch(KEY + r"(?:'s)?[ :]+(" + LANE + r") (?:to |at |is )?" + VALUE, part)
        if m:
            index, field, raw = m.groups()
        else:
            m = re.fullmatch("(" + LANE + r") (?:to |at )?" + VALUE + r" (?:at|for|on) " + KEY, part)
            if not m:
                raise ValueError("Use a key number, lane and value, for example key 2 level 75.")
            field, raw, index = m.groups()
        i, lane = int(index), _lane(field)
        if not 1 <= i <= count:
            raise ValueError("Choose a key in the selected phrase.")
        key = f"key{i}_{lane}"
        if key in lines:
            raise ValueError("Edit each lane once per key.")
        lines[key] = f"key {i} {lane} {_value(lane, raw)}"
    return lines


def _one(values, default, label):
    values = set(values)
    if len(values) > 1:
        raise ValueError("Specify one " + label + " per phrase.")
    return next(iter(values), default)


def _beats(value):
    if not 0.125 <= value <= 1024:
        raise ValueError("Choose a phrase length from 0.125 to 1024 beats.")
    return str(round(value, 6)).removesuffix(".0").replace(".", "[.]")


def _shape(text, summary):
    explicit = re.search(r"\bshape\s+([a-z]+)\s+" + LENGTH + r"\s+(loop|once)\s+([0-9]+)\b", text)
    if explicit:
        name, beats, repeat, depth = explicit.groups()
        if name not in SHAPES:
            raise ValueError("Choose a supported choreography shape.")
        return f"shape {name} {_beats(float(beats))} {repeat} {_value('level', depth)}", repeat == "loop", (
            text[:explicit.start()] + text[explicit.end():])
    if re.search(r"\bshape [a-z]+ [+-]?[0-9]", text) or text.startswith("shape "):
        raise ValueError("Use shape, name, beats, loop or once, and integer depth.")
    length = r"(?<![\w./])" + LENGTH + r"[- ]?(beats?|bars?)\b"
    values = [float(v) * (4 if unit.startswith("bar") else 1) for v, unit in re.findall(length, text)]
    remaining = re.sub(length, "", text)
    remaining = re.sub(VALUE + r" (depth|strength|amount)\b", r"\2 \1", remaining)
    depth_pattern = r"\b(?:depth|strength|amount)(?: of| at| to)? " + VALUE
    depths = [_value("level", v) for v in re.findall(depth_pattern, remaining)]
    remaining = re.sub(depth_pattern, "", remaining)
    remaining = re.sub(r"\b(?:non[- ]looping|no loop|without looping|do not loop)\b", "once", remaining)
    loops = re.search(r"\b(?:loop(?:ing|ed)?|repeat(?:ing|ed)?|cycle|seamless)\b", remaining)
    once = re.search(r"\b(?:once|one[- ]shot|non[- ]looping|single pass)\b", remaining)
    if loops and once:
        raise ValueError("Choose loop or once.")
    names = [name for name, words in SHAPES.items() if re.search(r"\b(?:" + words + r")\b", remaining)]
    lanes = re.search(r"\b" + LANE + r"\b", remaining)
    phrase = values or depths or loops or once or names or re.search(r"\b(?:phrase|shape|choreography)\b", remaining)
    if not phrase and lanes and (summary["keys"] or "curve" in remaining):
        return None, summary["loop"], remaining
    if not (phrase or lanes or re.search(
            r"\b(?:motion|movement|design|program|draft|animate|suspense|drop|intro|groove|build|"
            r"breakdown|finale|outro|tension|dramatic|cinematic|ethereal|dance)\b", remaining)):
        raise ValueError("Describe a lighting phrase, a curve or a key edit.")
    # A single named idea can be fixed. Allow the model to choose the accent
    # when a brief combines distinct ideas, e.g. climb then release.
    shape = names[0] if len(names) == 1 else "(" + "|".join(names or SHAPES) + ")"
    beats = _beats(_one(values, summary["beats"], "beat count"))
    loop = bool(loops) if loops or once or re.search(r"\b(?:toward[s]?|into|until) (?:the )?drop\b", remaining) else summary["loop"]
    # Very low depth collapses a gesture into a flat line. Keep a visibly
    # useful range for unspecified amounts, while allowing any explicit value.
    strength = "(100|[6-9][0-9])"
    if shape == "still":
        strength = "100"
    elif re.search(r"\b(?:subtle|gentle|soft|delicate|quiet|understated)\b", text):
        strength = "([3-5][0-9]|60)"
    elif re.search(r"\b(?:bold|full strength|dramatic|powerful|intense)\b", text):
        strength = "(9[0-9]|100)"
    depth = _one(depths, strength, "depth")
    return f"shape {shape} {beats} {'loop' if loop else 'once'} {depth}", loop, remaining


def _curves(text, loop):
    lanes = {_lane(word) for word in re.findall(r"\b(" + LANE + r")\b", text)}
    samples = {lane: {} for lane in LANES if lane in lanes}
    fixed = r"\bcurve (" + LANE + r") ((?:[+-]?[0-9]+ ){4}[+-]?[0-9]+)\b"
    for field, values in re.findall(fixed, text):
        lane = _lane(field)
        if samples[lane]:
            raise ValueError("Specify each lane once.")
        samples[lane] = {i: _value(lane, v) for i, v in enumerate(values.split())}
    text = re.sub(fixed, "", text)

    def pin(field, position, raw):
        if field:
            lane = _lane(field)
        elif len(samples) == 1:
            lane = next(iter(samples))
        else:
            raise ValueError("Name the lane for each numeric request.")
        v = _value(lane, raw)
        if position in samples[lane] and samples[lane][position] != v:
            raise ValueError("Choose one value per point in a curve.")
        samples[lane][position] = v

    # Protect requested values, leaving the remaining points free to design.
    pair = r"\b(" + LANE + r") (?:curve |goes |rises |falls )?from " + VALUE + r" to " + VALUE
    for field, start, end in re.findall(pair, text):
        pin(field, 0, start)
        pin(field, 4, end)
    text = re.sub(pair, "", text)
    pair = r"\bfrom " + VALUE + r" to " + VALUE + r" (" + LANE + r")\b"
    for start, end, field in re.findall(pair, text):
        pin(field, 0, start)
        pin(field, 4, end)
    text = re.sub(pair, "", text)
    point = (r"\b(?:(" + LANE + r") )?(start(?:s|ing)?|begin(?:s|ning)?|from|peak(?:s|ing)?|"
             r"middle|end(?:s|ing)?|finish(?:es|ing)?) (?:at |with |on )?(?:(" + LANE + r") (?:at )?)?"
             + VALUE + r"(?: (" + LANE + r")\b)?")
    for before, word, middle, raw, after in re.findall(point, text):
        index = 2 if word.startswith(("peak", "middle")) else 4 if word.startswith(("end", "finish")) else 0
        pin(_one([f for f in (before, middle, after) if f], None, "lane"), index, raw)
    text = re.sub(point, "", text)
    if re.search(r"[0-9]", text):
        raise ValueError("Check the beat count, depth and lane values. Use integers for curve samples.")
    rules = {}
    for lane, points in samples.items():
        fields = [LANES[lane][-1]] * 5
        if lane == "zoom" and not points:
            # Give the decoder room to vary a tapered beam without reversing
            # the requested gesture in the middle of the approach.
            narrow = re.search(r"\b(?:narrow\w*|clos(?:e|ing)|tighten\w*|pinch\w*)\b", text)
            wide = re.search(r"\b(?:wide\w*|open\w*|broaden\w*)\b", text)
            if bool(narrow) != bool(wide):
                fields = ["(3[5-9]|[45][0-9]|60)", "(2[5-9]|3[0-4])", "(1[5-9]|2[0-4])", "([89]|1[0-4])", "[2-7]"]
                if loop:
                    fields = [fields[0], fields[2], fields[4], fields[2], fields[0]]
                    if wide:
                        fields[0], fields[2], fields[4] = fields[2], fields[0], fields[2]
                elif wide:
                    fields.reverse()
        if loop:
            if 0 in points:
                points.setdefault(4, points[0])
            elif 4 in points:
                points[0] = points[4]
        for i, value in points.items():
            fields[i] = value
        rules[lane] = f"curve {lane} " + " ".join(fields)
    return rules


def _adjustment(lane, verb, amount):
    """Return one constrained line. Explicit quantities never go to the model as choices."""
    angle = lane in ("hue", "zoom")
    if verb in ("scale", "offset"):
        op, value = verb, int(amount)
    else:
        decrease = verb in ("reduce", "decrease", "lower", "dim", "smaller", "less", "softer", "dimmer", "narrower")
        if amount in ("", "a little", "a bit", "slightly", "gently"):
            # Leave only the magnitude open. Never let an inferred amount
            # reverse the direction or turn a modest edit into a blackout.
            if angle:
                span = ("[1-4]" if amount else "[5-9]") if lane == "zoom" else (
                    "([5-9]|1[0-5])" if amount else "([23][0-9]|4[0-5])")
                return f"offset {lane} {'-' if decrease else ''}{span}"
            if amount:
                span = "(8[5-9]|9[0-5])" if decrease else "(10[5-9]|11[0-5])"
            else:
                span = "([6-7][0-9]|8[0-4])" if decrease else "(11[6-9]|1[23][0-9]|140)"
            return f"scale {lane} {span}"

        match = re.fullmatch(r"([+-]?[0-9]+) ?(%|percent|degrees?|°|(?:percentage )?points?)", amount)
        if not match:
            raise ValueError("Give the change in whole percent, percentage points or degrees.")
        raw, unit = match.groups()
        if raw.startswith(("+", "-")) and verb != "rotate":
            raise ValueError("Use an unsigned amount with an increase or decrease.")
        value = int(raw) * (-1 if decrease else 1)
        if unit in ("%", "percent") and verb != "rotate":
            op, value = "scale", 100 + value
        elif (unit.startswith("degree") or unit == "°") == angle:
            op = "offset"
        else:
            raise ValueError("Use degrees for hue or zoom and percentage points for other lane offsets.")
    limit = {"zoom": 58, "hue": 360}.get(lane, 100)
    low, high = (0, 400) if op == "scale" else (-limit, limit)
    if not low <= value <= high:
        raise ValueError(f"Use {op} {lane} values from {low} to {high}.")
    return f"{op} {lane} {value}"


def _relative_clause(text):
    text = re.sub(r"^(?:then |please |can you |could you )+", "", text.strip())
    exact = re.fullmatch(r"(scale|offset) (" + LANE + r") ([+-]?[0-9]+)", text)
    if exact:
        verb, field, amount = exact.groups()
        return _lane(field), verb, amount

    # Leave explicit transitions and the named "dim down" shape to the
    # curve/shape planner. Reducing a lane from X to Y is a new envelope.
    if re.search(r"\bdim down\b|\bfrom [+-]?[0-9]", text):
        return None
    # Direction before the lane, as in "raise zoom by 5 degrees".
    change = re.fullmatch(
        r"(?:(slightly|gently) )?(reduce|decrease|lower|increase|raise|boost|rotate|dim|brighten)"
        r"(?: (?:the )?(" + LANE + r"))?(?: (?:by )?(.+))?", text)
    if change:
        modifier, verb, field, amount = change.groups()
        if field or verb in ("dim", "brighten"):
            lane = _lane(field) if field else "level"
            if (verb == "rotate" and lane != "hue") or (verb in ("dim", "brighten") and lane != "level"):
                raise ValueError("Use dim or brighten for level and rotate for hue.")
            if modifier and amount:
                raise ValueError("Choose one amount per adjustment.")
            return lane, verb, modifier or amount or ""

    # Direction after the lane, including "make it a little softer".
    change = re.fullmatch(
        r"(?:make )?(?:(?:the )?(" + LANE + r"|it) )?"
        r"(?:(a little|a bit|slightly|gently|[+-]?[0-9]+ ?(?:%|percent|degrees?|°|(?:percentage )?points?)) )?"
        r"(smaller|larger|less|more|softer|dimmer|brighter|narrower|wider)", text)
    if change:
        field, amount, verb = change.groups()
        lane = _lane(field) if field and field != "it" else None
        if verb in ("softer", "dimmer", "brighter"):
            if lane and lane != "level":
                raise ValueError("Use smaller or larger for motion. Softer or brighter changes intensity.")
            lane = "level"
        if not lane or verb in ("narrower", "wider") and lane not in ("zoom", "spread"):
            raise ValueError("Name the lane to adjust.")
        return lane, verb, amount or ""
    return None


def _relative_rules(text):
    # Recognize the entire request before drafting. A partially understood
    # adjustment must never fall back to replacing a five-point curve.
    parts = re.split(r"[,;\n]+(?:\s*and )?|\s+and\s+|\s+then\s+", text)
    edits = [_relative_clause(part) for part in parts]
    if not any(edits) and not re.search(
            r"\b(?:scale|offset)\b|\bby [+-]?[0-9]|\b(?:reduce|decrease|increase|raise|lower|boost|rotate) "
            r"(?:the )?" + LANE + r" by\b", text):
        return None
    rules = {}
    for edit in edits:
        if not edit:
            raise ValueError("Separate relative adjustments from shapes, curves and other edits. Name each lane.")
        lane, verb, amount = edit
        if lane in rules:
            raise ValueError("Use one adjustment per lane.")
        rules[lane] = _adjustment(lane, verb, amount)
    return rules


def _rules(brief, summary):
    text = re.sub(r"[ \t]+", " ", brief.strip().lower().rstrip(".!?"))
    text = re.sub(r"\b(" + "|".join(NUMBERS) + r")(?=[ -](?:beats?|bars?)\b)", lambda m: NUMBERS[m[1]], text)
    if re.search(r"\bgobo\b", text):
        raise ValueError("Set gobo patterns on the layer. The iris lane controls beam diameter.")
    if re.search(
        r"\b(?:output|arm|unmute|mute|activate|connect|disconnect|live|network|art[- ]?net|dmx|sacn|"
        r"transmit|send|fire|launch|trigger|flash|strobe|blackout|delete|remove|select|unselected|"
        r"pyro|lasers?|fog|hazers?|repatch|patch|pan|tilt|rig|executors?|playback|"
        r"truss(?:es)?|wings?|floor|rim|ambient|overhead|backline|footlights?|center stage|side towers?|"
        r"targets?|change (?:the )?selection|switch (?:the )?selection|"
        r"(?:cue|layer|fixture|group|song|key)s? #?[0-9]+[-–]|(?:cue|layer|fixture|group|song)s? #?[0-9]+|"
        r"(?:all|other|every|first|last|next|previous|entire) (?:cue|layer|group|fixture|song|show)s?)\b", text
    ):
        raise ValueError("Choreography can only edit the current selection. Set its scope in the editor.")
    if re.search(r"\bkeys?(?: ?frames?)?\b", text):
        rules = _key_rules(text, summary["keys"])
        if len(rules) > 32:
            raise ValueError("Use up to 32 key edits.")
        return rules
    adjustments = _relative_rules(text)
    if adjustments:
        return adjustments
    shape, loop, remaining = _shape(text, summary)
    rules = {"shape": shape} if shape else {}
    rules.update(_curves(remaining, loop))
    if not rules:
        raise ValueError("Describe a phrase or a curve for this selection.")
    return rules


def suggest_motion(data, model, complete, model_error):
    summary = _summary(data["context"])
    brief = data["brief"].strip()
    rules = _rules(brief, summary)
    schema = {
        "type": "object", "additionalProperties": False,
        "properties": {k: {"type": "string", "pattern": "^" + line + "$"} for k, line in rules.items()},
        "required": list(rules),
    }
    template = []
    guide = ADJUST_GUIDE if next(iter(rules.values())).startswith(("scale ", "offset ")) else GUIDE
    for key, line in rules.items():
        words = line.split()
        if key == "shape":
            words[2] = words[2].replace("[.]", ".")
        words = ["?" if "[0-9]" in w or ("[" in w and key != "shape") else w for w in words]
        template.append(key + " = " + " ".join(words))
    response = complete({
        "model": model,
        "messages": [
            {"role": "system", "content": guide + "\n".join(template)},
            {"role": "user", "content": "Selection " + json.dumps(summary, separators=(",", ":"))
             + "\nBrief " + brief},
        ],
        "response_format": {"type": "json_schema", "json_schema": {
            "name": "motion_plan", "strict": True, "schema": schema,
        }},
        "reasoning_effort": "none", "temperature": 0.35, "max_tokens": 320 + len(rules) * 52,
        "stream": False,
    })
    if not isinstance(response, dict) or response.keys() != rules.keys():
        raise model_error("The model omitted or added a motion edit. Try a shorter brief.")
    for key, line in response.items():
        if not isinstance(line, str) or len(line) > 120 or not re.fullmatch(rules[key], line):
            raise model_error("The model changed a motion request. Review the timing and values.")
    # Join explicitly repeating generated curves without a seam. If a user
    # supplied both endpoints of a curve the two numbers stay authoritative.
    repeats = " loop " in response["shape"] if "shape" in response else summary["loop"]
    if repeats:
        for key, pattern in rules.items():
            if pattern.startswith("curve ") and "[" in pattern.split()[-1]:
                words = response[key].split()
                response[key] = " ".join([*words[:-1], words[2]])
    return {"commands": [response[k] for k in rules]}
