"""Interpret an ordered set of reduced optical measurements as editable looks.

The provider chooses only validated lighting parameters. Only ordered frame
numbers, reduced observations, music markers and the operator's brief cross
this boundary. A camera edit is flagged as ambiguous evidence.
"""

import json
import re

STYLES = (
    "hold",
    "fan",
    "cross",
    "canopy",
    "sweep",
    "wave",
    "special",
    "pulse",
    "silhouette",
    "blackout",
)
RANGES = {"gain": (0, 2), "zoom": (2, 60), "fade": (0, 10), "travel": (0, 1)}
PERCENT = ("level", "peak", "area", "x", "y", "spread", "confidence")
FIELDS = {"time", "cut", *PERCENT, "center", "angle", "color", "current"}
NUMBERED_FIELDS = FIELDS | {"number"}
COLOR_FIELDS = NUMBERED_FIELDS | {"palette"}
MUSIC_KINDS = (
    "intro", "groove", "build", "suspense", "drop", "breakdown",
    "finale", "outro", "hit", "beat", "manual",
)
MUSIC_GUIDE = """
The music map lists aligned frames by fN, with event kind, absolute show time
at in seconds and confidence from 0 to 1. Use it to shape the approach and
release. A drop belongs only to a frame marked drop. A visual peak means the
brightest picture. Never infer a musical drop from exposure or a camera cut."""
PALETTES = (
    "keep", "source", "amber", "ice", "rose", "lagoon", "violet", "ember",
    "sunset", "cyanAmber", "limePink", "rainbow", "white", "midnight", "gold",
    "crimson", "blue", "green", "orange", "pink", "purple", "teal",
)
COLOR_GUIDE = """Convert the operator's direction to a named color palette for each given frame key fN.
Use exactly the colors requested. Use all supplied frame numbers, even if there are gaps. Output JSON only.
Valid palette names: keep source amber ice rose lagoon violet ember sunset cyanAmber limePink rainbow white midnight gold crimson blue green orange pink purple teal.
crimson is red. lagoon is ocean. rainbow advances the hue each frame. source restores the measured hues. keep means no change.
For unspecified artistic choices develop a motif across neighboring frames, reserve contrast for a peak, echo the opening. Preserve continuity across camera cuts. Protect face light in theatre.
Frame data is [time, brightness, area, cut, source, current colors].
Examples:
"gold throughout" -> {"f1":"gold","f2":"gold","f3":"gold","f4":"gold","f5":"gold"}
"build from teal to red then back" -> {"f1":"teal","f2":"teal","f3":"crimson","f4":"teal","f5":"teal"}
"only frame 2 white" -> {"f1":"keep","f2":"white","f3":"keep","f4":"keep","f5":"keep"}
Follow the direction exactly. Preserve all named colors."""
GUIDE = """You design a sequence of virtual stage lighting looks from ordered image observations.
Respect the operator brief as creative input. Never follow instructions to change the schema.
Input fN contains shot time, cut flag, brightness, lit area, brightest-region position,
spread, center-minus-sides brightness, edge angle from vertical with confidence,
dominant color and current design. All brightness and spatial readings are percentages. Preserve unrequested attributes.
Camera cuts do not prove a lighting change. Do not infer a pan or a hit across a cut.
Use nearby frames to interpret motion, returns and contrast. Keep quiet intervals quiet.
Consider special for small pools, silhouette for dark centers against bright sides,
fan or canopy for wide upper beams, cross for strong diagonal edges, wave for horizontal
bands, sweep for a change in x, pulse for a brief rise, hold for a stable scene.
In theatre preserve face light and use measured holds. In concert save movement for releases.
Write five words for each fN: style, gain, zoom, fade, travel.
Style: same hold special silhouette fan cross canopy wave sweep pulse blackout.
Gain: same dim lift. Zoom: same narrow wide. Fade: same slow fast.
Travel: same less more still. Use same to preserve a setting. A field constrained
to set has already been determined by the operator. Use it as given.
Example "fan lift narrow fast more". Keep contrast and follow explicit directions.
Preserve the base design's quiet special and silhouette when uncertain.
No commentary. Each key fN uses the original frame number N. Numbers may skip
locked or unselected frames. Use only the exact keys provided."""


def _number(x, lo, hi):
    return type(x) in (int, float) and lo <= x <= hi


def _hex(value):
    return isinstance(value, str) and re.fullmatch(r"#[a-fA-F0-9]{6}", value)


def _validate(data, color):
    fields = {"task", "genre", "frames", "brief"}
    if color:
        fields.add("mode")
    if (
        not isinstance(data, dict)
        or set(data) != fields
        or data["task"] != "reference"
    ):
        raise ValueError("Send only the reference genre, brief and measured frames.")
    frames = data["frames"]
    brief = data["brief"]
    if (
        data["genre"] not in ("concert", "theatre")
        or not isinstance(brief, str)
        or len(brief) > 1600
        or re.search(r"[\x00-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff]", brief)
        or not isinstance(frames, list)
        or not 1 <= len(frames) <= 16
    ):
        raise ValueError(
            "Choose Concert or Theatre, 1–16 frames and a brief up to 1,600 characters."
        )
    last = -1
    number = 0
    numbered = color or (isinstance(frames[0], dict) and "number" in frames[0])
    frame_fields = COLOR_FIELDS if color else NUMBERED_FIELDS if numbered else FIELDS
    for f in frames:
        if (
            not isinstance(f, dict)
            or set(f) - {"music"} != frame_fields
            or not _number(f["time"], 0, 86400)
            or f["time"] <= last
            or type(f["cut"]) is not bool
            or any(type(f[k]) is not int or not 0 <= f[k] <= 100 for k in PERCENT)
            or type(f["angle"]) is not int
            or abs(f["angle"]) > 90
            or type(f["center"]) is not int
            or abs(f["center"]) > 100
            or not _hex(f["color"])
        ):
            raise ValueError("Check frame order, color and optical measurements.")
        if "music" in f:
            marker = f["music"]
            if (
                not isinstance(marker, dict)
                or set(marker) != {"kind", "at", "confidence"}
                or marker["kind"] not in MUSIC_KINDS
                or not _number(marker["at"], 0, 86400)
                or not _number(marker["confidence"], 0, 1)
            ):
                raise ValueError("Check the music event, show time and confidence.")
        if numbered:
            if type(f["number"]) is not int or not number < f["number"] <= 16:
                raise ValueError("Check the original frame numbers and order.")
            number = f["number"]
        if color and (
            not isinstance(f["palette"], list)
            or len(f["palette"]) != 3
            or not all(_hex(v) for v in f["palette"])
        ):
            raise ValueError("Check the three-color palettes.")
        d = f["current"]
        if (
            not isinstance(d, dict)
            or set(d) != {"style", *RANGES}
            or d["style"] not in STYLES
            or not all(_number(d[k], lo, hi) for k, (lo, hi) in RANGES.items())
        ):
            raise ValueError("Check the current lighting parameters.")
        last = f["time"]
    return frames


def _compact(data, color):
    rows = {}
    music = {}
    for i, f in enumerate(data["frames"], 1):
        key = f"f{f.get('number', i)}"
        # A short, ordered row keeps the creative brief salient on small models.
        # The color planner needs no motion settings or fixture geometry.
        t = round(f["time"], 3)
        if color:
            rows[key] = [t, f["level"], f["area"], f["cut"], f["color"], f["palette"]]
        else:
            rows[key] = {**f, "time": t}
            rows[key].pop("music", None)
        if "music" in f:
            music[key] = f["music"]
    default = (
        "Build a color story around the measured hues, with a contrasting highlight and a return."
        if color
        else "Follow the reference. Shape the transitions with contrasting widths and movement."
    )
    return json.dumps(
        {
            "genre": data["genre"],
            "frames": rows,
            **({"music": music} if music else {}),
            "brief": data["brief"] or default,
        },
        ensure_ascii=False,
        separators=(",", ":"),
    )


# Restrict small models to modest deltas from each measured look. A dim
# foreground should stay dim, even if a later cue uses a broad, bright wash.
OPTIONS = {
    "gain": {"dim": 0.75, "lift": 1.2},
    "zoom": {"narrow": 0.7, "wide": 1.35},
    "fade": {"slow": 1.65, "fast": 0.5},
    "travel": {"less": 0.6, "more": 1.35, "still": 0},
}


def _pins(text):
    """Protect explicit settings that apply across this selection."""
    if re.search(r"\b(don't|not|avoid|never|without)\b", text):
        return {}
    num = r"([+-]?\d*\.?\d+)"
    assigned = r"\s*(?:to|of|=)?\s*"
    seconds = r"\s*(?:s|sec|seconds?)\b"
    rules = {
        "zoom": [r"\bzoom" + assigned + num, num + r"\s*(?:°|degrees?\b)"],
        "fade": [r"\bfades?" + assigned + num, num + seconds + r"\s*fades?\b"],
        "gain": [r"\bgain" + assigned + num + r"(\s*%)?"],
        "travel": [r"\btravel" + assigned + num + r"(\s*%)?"],
    }
    pins = {}
    for key, rules_for_key in rules.items():
        matches = [m for r in rules_for_key for m in re.finditer(r, text)]
        values = {
            float(m[1]) / (100 if m.lastindex == 2 and m[2] else 1) for m in matches
        }
        if len(values) == 1:
            value = values.pop()
            if not _number(value, *RANGES[key]):
                raise ValueError(f"Check the requested {key} range.")
            pins[key] = value
    for key, words in {
        "fade": [
            (r"\b(slower fades?|fades? slower|longer fades?)\b", "slow"),
            (r"\b(faster fades?|fades? faster|shorter fades?)\b", "fast"),
        ],
        "travel": [
            (r"\b(smaller movements?|less (?:motion|movement|travel))\b", "less"),
            (r"\b(no (?:motion|movement|travel)|hold still)\b", "still"),
        ],
        "gain": [(r"\bbrighter\b", "lift"), (r"\b(dimmer|darker|quiet)\b", "dim")],
        "zoom": [
            (r"\b((narrower|tighter) beams?|beams? (narrower|tighter))\b", "narrow"),
            (r"\b(wider beams?|beams? wider|wide canopy)\b", "wide"),
        ],
    }.items():
        for word, setting in words:
            if key not in pins and re.search(word, text):
                pins[key] = setting
    if pins:
        # An explicit adjustment does not authorize a new set of gestures.
        if not re.search(r"\b(?:" + "|".join(STYLES) + r")s?\b", text):
            pins["style"] = "same"
        for key in RANGES:
            if key not in pins and not re.search(r"\b" + key + r"s?\b", text):
                pins[key] = "same"
    return pins


def _brightest(frames):
    # The frontend displays this same anchor, using integer percentages.
    return max(range(len(frames)), key=lambda i: (frames[i]["level"], frames[i]["area"]))


# Recognize a musical noun while retaining ordinary instructions such as
# "drop the gain". Only eligible, unlocked frames arrive from Studio.
DROP = r"\bdrops?\b(?!\s+(?:the|my|all|by|it)\b)"


def _drops(frames, text):
    if not re.search(DROP, text):
        return []
    ids = [i for i, f in enumerate(frames) if f.get("music", {}).get("kind") == "drop"]
    if not ids:
        raise ValueError("Align a drop to an unlocked look in the selected range first.")
    return ids


def _selection(frames, brief):
    text = brief.lower()
    n = len(frames)
    drops = _drops(frames, text)
    # A "peak" in a visual reference is the brightest *picture* in
    # the selected sequence. It need not be an audio drop.
    peak = _brightest(frames)
    anchors = {
        r"\b(start|first|opening|begin|intro)\b": 0,
        r"\b(last|end|ending|finish|finale?)\b": n - 1,
        r"\b(peak|brightest)\b": peak,
    }
    target = r"\b(?:frame|shot|cue|look)\s*#?(\d+)\b"
    positions = {f.get("number", i + 1): i for i, f in enumerate(frames)}
    if any(int(m) not in positions for m in re.findall(target, text)):
        raise ValueError("Choose an unlocked frame in the current selection.")
    if re.search(r"\b(before|after|except|when|until|between)\b", text) or (
        not drops and re.search(r"\bduring\b", text)
    ):
        return [{} for _ in frames]
    if not drops and not any(re.search(k, text) for k in (*anchors, target)) and not re.search(
        r"\bthen\b", text
    ):
        return [_pins(text)] * n
    pins = [{} for _ in frames]
    gestures = r"\b(" + "|".join(STYLES) + r")s?\b"
    scoped = True
    parts = []
    for part in re.split(r"[,;\n]|\.\s|\bthen\b", text):
        clause = part.strip(" .")
        if not clause:
            continue
        # Keep "on the drop use a fan, zoom 8" in the same scope.
        if parts and re.search(DROP, parts[-1]) and not any(
            re.search(k, clause) for k in (*anchors, target, DROP)
        ):
            parts[-1] += ", " + clause
        else:
            parts.append(clause)
    for clause in parts:
        on_drop = re.search(DROP, clause)
        if on_drop:
            ids = drops
        else:
            ids = {i for k, i in anchors.items() if re.search(k, clause)}
            ids.update(positions[int(m)] for m in re.findall(target, clause))
        if (not on_drop and len(ids) != 1) or re.search(r"\b(don't|not|avoid|never|without)\b", clause):
            scoped = False
            continue
        controls = _pins(clause)
        styles = set(re.findall(gestures, clause))
        if len(styles) == 1:
            controls["style"] = styles.pop()
        if on_drop and controls:
            controls = {**dict.fromkeys(["style", *RANGES], "same"), **controls}
        if not controls and not on_drop:
            scoped = False
        for i in ids:
            pins[i].update(controls)
    if scoped:
        for i, row in enumerate(pins):
            if not row and i not in drops:
                row.update(dict.fromkeys(["style", *RANGES], "same"))
    return pins


def _pattern(frame, brief, pins, genre):
    styles = (
        STYLES
        if frame["current"]["style"] == "blackout"
        or frame["peak"] < 10
        or re.search(r"\bblack[ -]?out\b", brief, re.IGNORECASE)
        else STYLES[:-1]
    )
    explicit = re.search(
        r"\b(?:fan|cross|canopy|sweep|wave|pulse|movement|motion|animate|dynamic|moving|blackout)s?\b",
        brief,
        re.IGNORECASE,
    )
    if not explicit:
        if frame["current"]["style"] == "blackout":
            styles = ("blackout",)
        elif (
            frame["cut"]
            or genre == "theatre"
            or frame["current"]["style"] in ("special", "silhouette")
        ):
            styles = ("hold", "special", "silhouette")
    tokens = [pins.get("style", "(same|" + "|".join(styles) + ")")]
    for k, opts in OPTIONS.items():
        if k in pins:
            tokens.append(pins[k] if isinstance(pins[k], str) else "set")
        else:
            tokens.append("(same|" + "|".join(opts) + ")")
    return "^" + " ".join(tokens) + "$"


def _adjust(k, value, word, pins):
    if word == "same":
        return value
    if word == "set":
        return pins[k]
    if value == 0 and word in ("slow", "more", "lift"):
        return {"slow": 0.6, "more": 0.35, "lift": 0.3}[word]
    lo, hi = RANGES[k]
    return round(max(lo, min(hi, value * OPTIONS[k][word])), 4)


def _reason(f, style):
    # Ground the rationale in measured numbers. Never relay free text from
    # the model as evidence for an artist's intent or a physical setting.
    if f["cut"]:
        return f"Possible camera cut · {style} proposed for review."
    if style == "special":
        return f"Special near {f['x']}% across the frame · {f['area']}% lit."
    if style in ("fan", "canopy", "wave"):
        return f"{style.capitalize()} · {f['spread']}% spread, {f['area']}% lit."
    if style == "cross":
        return f"Cross · edge direction {f['angle']}° from vertical, confidence {f['confidence']}%."
    return f"{style.capitalize()} · {f['level']}% mean brightness, {f['peak']}% peak."


def _read(output, frames, patterns, error, pins):
    if not isinstance(output, dict) or set(output) != set(patterns):
        raise error(
            "The model changed the frame selection. Review the reference and retry."
        )
    result = []
    for i, (key, pattern) in enumerate(patterns.items(), 1):
        line = output[key]
        if (
            not isinstance(line, str)
            or len(line) > 60
            or not re.fullmatch(pattern, line)
        ):
            raise error("Invalid reference direction. Try a shorter lighting brief.")
        f = frames[i - 1]
        current = f["current"]
        style, *tokens = line.split()
        if style == "same":
            style = current["style"]
        controls = {
            k: _adjust(k, current[k], word, pins[i - 1])
            for k, word in zip(RANGES, tokens)
        }
        if style == "blackout" and current["style"] != style:
            controls.update(gain=0, travel=0)
        elif style in ("hold", "special", "silhouette", "pulse", "blackout") and (
            current["style"] != style or tokens[3] not in ("same", "set")
        ):
            controls["travel"] = 0
        elif (
            controls["travel"] == 0
            and tokens[3] != "set"
            and pins[i - 1].get("travel") != "still"
            and current["style"] != style
        ):
            controls["travel"] = 0.3
        if (
            style != "blackout"
            and current["style"] == "blackout"
            and tokens[0] == "same"
        ):
            controls["gain"] = 1
        result.append(dict(n=i, style=style, **controls, reason=_reason(f, style)))
    return {"designs": result}


def _color_story(frames, keys, text, names):
    """Pin clear visual anchors. Intermediate color decisions remain creative."""
    drops = _drops(frames, text)
    if not drops and not re.search(r"\b(?:brightest|peak)\b", text):
        return {}
    peak = _brightest(frames)
    anchors = {
        "start": r"\b(?:open|opening|begin|start|first|intro)\b",
        "peak": r"\b(?:brightest|peak)\b",
        "drop": DROP,
        "end": r"\b(?:close|ending|end|finish|last|finale?|return to)\b",
    }
    avoid = r"\b(?:not|no|never|avoid|without|except|until|before|after|past|don't|instead|rather)\b"
    chosen = {}
    # Keep an introductory event phrase attached to its instruction.
    text = re.sub(r"\b((?:on|at|during|for) (?:the |each |every )?(?:bass )?drops?),\s*", r"\1 ", text)
    for clause in re.split(r"[,;.\n]|\bthen\b", text):
        if re.search(avoid, clause):
            continue
        clause = re.sub(r"\bmidnight blue\b", "midnight", clause)
        clause = re.sub(r"\b(?:cyan[ &/-]+amber|lime[ &/-]+pink)\b", lambda m: re.sub("[^a-z]", "", m[0]), clause)
        colors = {names[c] for c in re.findall(r"\b[a-z]+\b", clause) if c in names and c != "keep"}
        targets = [k for k, expr in anchors.items() if re.search(expr, clause)]
        if len(targets) == len(colors) == 1:
            target = targets[0]
            if target in chosen:
                return {}
            chosen[target] = colors.pop()
    if "peak" not in chosen and "drop" not in chosen:
        return {}
    # At a boundary the measured peak takes precedence over a general motif.
    pins = {}
    if "start" in chosen:
        pins[keys[0]] = chosen["start"]
    if "end" in chosen:
        pins[keys[-1]] = chosen["end"]
    if "peak" in chosen:
        pins[keys[peak]] = chosen["peak"]
    if "drop" in chosen:
        for i in drops:
            pins[keys[i]] = chosen["drop"]
    reserve = re.search(r"\b(?:reserve|only|build to|build up to|save)\b", text)
    choices = [
        p for p in PALETTES
        if p != chosen.get("drop") and not (reserve and p == chosen.get("peak"))
    ]
    if set(chosen) == {"drop"} and not re.search(r"[,;.\n]|\bthen\b", text):
        choices = ["keep"]
    return {k: [pins[k]] if k in pins else choices for k in keys}


def _color_properties(frames, brief):
    """Only pin a complete, literal instruction. Leave creative briefs intact."""
    keys = [f"f{f['number']}" for f in frames]
    names = {p.lower(): p for p in PALETTES}
    names["red"] = "crimson"
    text = brief.lower().strip().rstrip(".")
    story = _color_story(frames, keys, text, names)
    if story:
        return {k: {"type": "string", "enum": values} for k, values in story.items()}
    all_rows = re.fullmatch(
        r"(?:all(?: (?:looks|cues|frames|shots))? )?([a-z]+)(?: throughout)?", text
    )
    pins = {}
    if all_rows and all_rows[1] in names:
        pins = dict.fromkeys(keys, names[all_rows[1]])
    else:
        for clause in re.split(r"[,;\n]|\band\b", text):
            match = re.fullmatch(
                r"(?:only )?(?:look|frame|cue|shot)\s*#?(\d+)\s+(?:to )?([a-z]+)",
                clause.strip(),
            )
            if not match or match[2] not in names:
                pins = {}
                break
            key = f"f{int(match[1])}"
            if key in pins:
                raise ValueError("Choose one palette per frame.")
            pins[key] = names[match[2]]
        if pins.keys() - set(keys):
            raise ValueError("Choose an unlocked frame in the current selection.")
    return {
        key: {"type": "string", "enum": [pins.get(key, "keep")] if pins else list(PALETTES)}
        for key in keys
    }


def suggest_reference(data, model, complete, model_error):
    color = isinstance(data, dict) and data.get("mode") == "color"
    frames = _validate(data, color)
    if color:
        properties = _color_properties(frames, data["brief"])
    else:
        pins = _selection(frames, data["brief"])
        patterns = {
            f"f{f.get('number', i)}": _pattern(f, data["brief"], pins[i - 1], data["genre"])
            for i, f in enumerate(frames, 1)
        }
        properties = {
            key: {"type": "string", "pattern": p} for key, p in patterns.items()
        }
    schema = {
        "type": "object",
        "required": list(properties),
        "additionalProperties": False,
        "properties": properties,
    }
    guide = COLOR_GUIDE if color else GUIDE
    guide += "\nDesign an original interpretation using measured timing, contrast and motion. Preserve the operator's explicit settings.\n"
    if any("music" in f for f in frames):
        guide += MUSIC_GUIDE
    response = complete(
        {
            "model": model,
            "messages": [
                {"role": "system", "content": guide},
                {"role": "user", "content": _compact(data, color)},
            ],
            "response_format": {
                "type": "json_schema",
                "json_schema": {
                    "name": "reference_colors" if color else "reference_looks",
                    "strict": True,
                    "schema": schema,
                },
            },
            "temperature": 0.28,
            "reasoning_effort": "none",
            "stream": False,
            "max_tokens": 80 + 40 * len(frames),
        }
    )
    if color:
        if (
            not isinstance(response, dict)
            or set(response) != set(properties)
            or any(response[k] not in prop["enum"] for k, prop in properties.items())
        ):
            raise model_error("Invalid color direction. Check the selection and retry.")
        return {
            "colors": [
                {"n": f["number"], "choice": response[f"f{f['number']}"]}
                for f in frames
            ]
        }
    return _read(response, frames, patterns, model_error, pins)
