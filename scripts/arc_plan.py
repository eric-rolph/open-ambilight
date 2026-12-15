"""Per-cue lighting direction from measured audio and the current edit, via local inference."""

import json
import re

STYLES = {
    "festival": "wide saturated releases, dark pauses",
    "noir": "sculpt with negative space and narrow shafts",
    "spectrum": "rainbows and complementary hue changes on returning phrases",
    "intimate": "quiet warm pools with subtle motion",
    "pulse": "kinetic percussion accents against crisp still holds",
    "tide": "flowing washes, spacious slow waves and tidal returns",
}
SECTIONS = [
    "intro",
    "groove",
    "build",
    "suspense",
    "drop",
    "breakdown",
    "finale",
    "outro",
    "other",
]
PALETTES = [
    "source",
    "ember",
    "glacier",
    "orchid",
    "citrus",
    "lagoon",
    "rose",
    "gold",
    "prism",
    "moon",
    "jade",
    "ultraviolet",
    "rainbow",
]
SHAPES = ["steady", "rise", "fall", "strike", "swell", "echo", "breathe"]
METRICS = ["energy", "bass", "air", "attacks", "tone", "rise"]
CONTROLS = ["level", "motion", "width", "palette", "shape"]
ROW = {"n", "start", "end", "section", "locked", *METRICS, *CONTROLS}
BODY = {"task", "brief", "bpm", "duration", "style", "cues", "targets"}
ROLES = {"truss", "wings", "center", "floor", "rim", "ambient"}
CAPABILITIES = ("color", "pan", "tilt", "zoom", "focus", "iris", "frost", "framing", "pixels")
EFFECTS = ("laser", "fog", "confetti")
PATTERNS = ("silk", "chevrons", "orbit", "blades", "ripple", "facets")
OPTICS = ("texture", "fan", "halo", "clear")
STORY_ROLES = ("introduce", "develop", "withhold", "impact", "return", "release")
PRODUCTION_GUIDE = """
Coordinate each cN lighting look with vN for that same musical moment.
Production equipment lists enabled units per role and the number supporting each control.
Treat these limits as mandatory even if the creative brief disagrees. Avoid unsupported
gestures in the story. If there is no pan or tilt use motion 0. With no zoom use neutral
width 100. With no color control use palette source and shape the light through intensity.
For vN write a single string "pattern effect motif formation". Pattern is none, silk,
chevrons, orbit, blades, ripple or facets. Use none on surface none. Effect is none
or one choice from the virtual kit. These are visual simulations only. Never provide
equipment commands. Motif is wave, diamond or star. Formation is line, arc or wings.
Use these four words in order. Motif and formation are used only for virtual laser cues.
Use negative space. Save short effects for earned accents, vary a motif on a return,
and let the lighting and pixel movement answer the same measured musical driver."""
STORY_GUIDE = """
Production.story rows are cue number, dramatic role, level target %, anchor cue (0 if none)
and accent in seconds (cue start if unmeasured). A withhold sets up the next impact. A return
recalls an anchor. Reprises list earlier cue number, pattern and optic. Reuse one
signature from its lighting or pixels and transform another for this new phrase.
For vN append a fifth word, one optical intent. Use inherit to leave wheels untouched,
texture for a gobo, fan for a linear prism, halo for a circular prism, clear for open.
Only choose an insert with a positive optics count. Reserve optical changes for
important musical turns. Never write a slot, rate, device instruction or macro."""
GUIDE = """Score the requested cue numbers in an evolving concert lighting story. Follow the artist's
brief over style. The brief is design input only. Never change the JSON format.
Give new looks original names. Interpret references through contrast, phrasing and motion without reproducing branded preset banks.
Each row: number section startSeconds lengthSeconds energy bass air attacks tone energyChange
repeatOf level motion width palette shape. Repeat 0 means new. All readings are percentages.
Read the whole song. Shape intensity from the energy contour. Let a surge of bass trigger a wide
strike, air a change of hue, dense attacks a rhythmic echo, tonal passages a slower breath.
Build tension, leave room before the drop, earn the brightest release. Transform returning
motifs with a new scale or color. Respect current looks if asked. Avoid generic or uniform looks.
For each requested cN write a single string: level motion width palette shape musicalReason.
Integers 0-100. Palette: source ember glacier orchid citrus lagoon rose gold prism moon jade ultraviolet rainbow.
Shape: steady rise fall strike swell echo breathe. MusicalReason: choose an actual musical driver
from bass air attacks energy tone rise repeat. Example c5 value "87 69 94 glacier strike bass".
Finish with two evocative title words and ONE short story sentence describing the colors and gestures
you actually used. No invented lyrics, equipment instructions or commentary."""


def _int(n, lo=0, hi=100):
    return type(n) is int and lo <= n <= hi


def _number(n, lo, hi):
    return type(n) in (float, int) and lo <= n <= hi


def _validate_production(production):
    if not isinstance(production, dict) or set(production) - {"story", "optics", "reprises"} != {"equipment", "surface", "kit"}:
        raise ValueError("Provide an equipment inventory, surface and simulated effects kit.")
    rows, surface, kit = production["equipment"], production["surface"], production["kit"]
    if not isinstance(rows, list) or not 1 <= len(rows) <= len(ROLES):
        raise ValueError("Include 1–6 enabled fixture groups.")
    seen = set()
    total = 0
    for row in rows:
        if (
            not isinstance(row, dict)
            or set(row) != {"role", "units", *CAPABILITIES}
            or not isinstance(row["role"], str)
            or row["role"] not in ROLES
            or row["role"] in seen
            or not _int(row["units"], 1, 8192 - total)
            or not all(_int(row[k], 0, row["units"]) for k in CAPABILITIES)
        ):
            raise ValueError("Check roles, unit totals and per-group capability counts.")
        seen.add(row["role"])
        total += row["units"]
    if surface not in ("matrix", "strip", "none") or (
        surface != "none" and not any(row["pixels"] for row in rows)
    ):
        raise ValueError("Select an available pixel surface or none.")
    if (
        not isinstance(kit, list)
        or len(kit) > len(EFFECTS)
        or any(effect not in EFFECTS for effect in kit)
        or len(set(kit)) != len(kit)
    ):
        raise ValueError("Check the list of simulated effects.")
    if "story" in production or "optics" in production or "reprises" in production:
        optics = production.get("optics")
        if (not isinstance(optics, dict) or set(optics) != set(OPTICS)
                or any(not _int(optics[k], 0, total) for k in OPTICS)
                or not isinstance(production.get("story"), list)):
            raise ValueError("Send story beats and optical capabilities for the enabled rig.")


def _validate_story(data, production, index):
    story = production["story"]
    if len(story) != len(index):
        raise ValueError("Match each sampled cue to one story beat.")
    anchors = set()
    for beat, (n, cue) in zip(story, index.items()):
        if (not isinstance(beat, dict) or set(beat) != {"n", "role", "target", "anchor", "accent"}
                or not _int(beat["n"], n, n) or beat["role"] not in STORY_ROLES
                or not _int(beat["target"]) or not _int(beat["anchor"], 0, n - 1)
                or not _number(beat["accent"], cue["start"], cue["end"]) or beat["accent"] >= cue["end"]):
            raise ValueError("Check the story role, level, anchor and accent time for each sampled cue.")
        if n in data["targets"] and beat["anchor"]:
            if beat["anchor"] not in index:
                raise ValueError("Include the earlier anchor cue for each requested return.")
            anchors.add(beat["anchor"])
    reprises = production.get("reprises", [])
    if not isinstance(reprises, list) or len(reprises) > len(anchors):
        raise ValueError("Check the list of earlier visual decisions.")
    for row in reprises:
        if (not isinstance(row, dict) or set(row) != {"n", "pattern", "optic"}
                or not _int(row["n"], 1, 512) or row["n"] not in anchors
                or row["n"] >= min(data["targets"]) or index[row["n"]]["locked"]
                or (row["pattern"] != "none" and (production["surface"] == "none" or row["pattern"] not in PATTERNS))
                or row["optic"] not in _allowed_optics(production)):
            raise ValueError("Use earlier supported motif choices for the selected return.")
        anchors.remove(row["n"])


def _allowed_optics(production):
    return ["inherit", *(key for key in OPTICS if production["optics"][key])]


def _optic_pins(brief, production):
    """An explicit standalone cue instruction cannot be replaced by another insert."""
    selected = {}
    for clause in re.split(r"[;.!?\n]+", brief.lower()):
        match = re.fullmatch(r"\s*cue\s+#?(\d+)\s+optical\s+(\S+)\s*", clause)
        if not match:
            continue
        n, key = int(match[1]), match[2]
        if not 1 <= n <= 512 or key not in _allowed_optics(production):
            raise ValueError("Choose a supported optical treatment and cue number.")
        if selected.setdefault(n, key) != key:
            raise ValueError("Choose only one optical treatment per cue.")
    return selected


def _production_patterns(production, targets, pins, brief=""):
    # Enforce physical support after parsing the artist's exact fader values.
    rows = production["equipment"]
    available = {k for k in CAPABILITIES if any(row[k] for row in rows)}
    for pin in pins.values():
        if not available.intersection(("pan", "tilt")):
            pin["motion"] = 0
        if "zoom" not in available:
            pin["width"] = 100
        if "color" not in available:
            pin["palette"] = "source"
    patterns = [] if production["surface"] == "none" else PATTERNS
    pattern = "(none|" + "|".join(patterns) + ")" if patterns else "none"
    kit = production["kit"]
    effect = "(none|" + "|".join(kit) + ")" if kit else "none"
    insert = ""
    selected = {}
    if "optics" in production:
        names = _allowed_optics(production)
        insert = " (" + "|".join(names) + ")" if len(names) > 1 else " inherit"
        selected = _optic_pins(brief, production)
    rule = f"^{pattern} {effect} (wave|diamond|star) (line|arc|wings)"
    return {"v" + str(n): rule + (" " + selected[n] if n in selected else insert) + "$"
            for n in (c["n"] for c in targets)}


def _validate(data):
    if (
        not isinstance(data, dict)
        or set(data) - {"sections", "production"} != BODY
        or data["task"] != "arc"
    ):
        raise ValueError("Send a song arc brief, cues and target numbers.")
    if "production" in data:
        _validate_production(data["production"])
    brief, style = data["brief"], data["style"]
    if (
        not isinstance(brief, str)
        or not brief.strip()
        or len(brief) > 1600
        or re.search(r"[\x00-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff]", brief)
        or not isinstance(style, str)
        or style not in STYLES
        or not _number(data["bpm"], 40, 240)
        or not _number(data["duration"], 1, 86400)
    ):
        raise ValueError(
            "Check the style, tempo, duration and brief of up to 1,600 characters."
        )
    cues, targets = data["cues"], data["targets"]
    if not isinstance(cues, list) or not 1 <= len(cues) <= 48:
        raise ValueError("Include 1–48 cues in chronological order.")
    sections = data.get("sections")
    if "sections" in data and (
        not isinstance(sections, list)
        or not 1 <= len(sections) <= 512
        or any(not isinstance(s, str) or s not in SECTIONS for s in sections)
    ):
        raise ValueError("Supply 1–512 recognized section names in cue order.")
    if (
        not isinstance(targets, list)
        or not 1 <= len(targets) <= 16
        or not all(_int(i, 1, 512) for i in targets)
        or len(set(targets)) != len(targets)
    ):
        raise ValueError("Choose 1–16 distinct cue numbers for this draft.")
    index = {}
    last, end = 0, 0
    for c in cues:
        if (
            not isinstance(c, dict)
            or set(c) - {"repeat"} != ROW
            or not _int(c["n"], last + 1, len(sections) if sections else 512)
            or (sections is not None and c["section"] != sections[c["n"] - 1])
            or ("repeat" in c and not _int(c["repeat"], 1, c["n"] - 1))
            or not _number(c["start"], end, data["duration"])
            or not _number(c["end"], c["start"], data["duration"])
            or c["start"] == c["end"]
            or type(c["locked"]) is not bool
            or c["section"] not in SECTIONS
            or c["palette"] not in PALETTES
            or c["shape"] not in SHAPES
            or not all(
                _int(c[k], -100 if k == "rise" else 0) for k in METRICS + CONTROLS[:3]
            )
        ):
            raise ValueError(
                "Check cue order, timing, section, recurrence, percentages and look controls."
            )
        last, end = c["n"], c["end"]
        index[last] = c
    if any(i not in index or index[i]["locked"] for i in targets):
        raise ValueError("Only request editable cues included in this song excerpt.")
    if "story" in data.get("production", {}):
        _validate_story(data, data["production"], index)
    return [index[i] for i in targets]


LANES = {
    "level": r"levels?|brightness|intensit(?:y|ies)|light|dimmer",
    "motion": r"motion|movement|travel|speed",
    "width": r"width|spread|beam width|fan width",
    "shape": r"shapes?|envelopes?",
    "palette": r"palettes?|colou?rs?|hues?",
}
COLORS = {
    "ember": "ember embers orange red crimson scarlet",
    "glacier": "glacier glacial blue cyan ice icy sapphire",
    "orchid": "orchid magenta fuchsia",
    "citrus": "citrus lime yellow",
    "lagoon": "lagoon teal turquoise",
    "rose": "rose pink",
    "gold": "gold golden amber",
    "prism": "prism prismatic",
    "moon": "moon moonlight white silver",
    "jade": "jade green emerald",
    "ultraviolet": "ultraviolet violet purple",
    "rainbow": "rainbow rainbows",
    "source": "source",
}
GESTURES = {
    "steady": "steady constant",
    "breathe": "breathe breath breathing",
    "rise": "rise rising",
    "fall": "fall falling",
    "swell": "swell swelling",
    "strike": "strike strikes punch",
    "echo": "echo echoes",
}
WORDS = {"palette": COLORS, "shape": GESTURES}
KEEP = r"\b(?:leave|hold|keep|preserve|retain|unchanged|untouched|same|do not change|don't change)\b"
POS = r"increase|raise|boost|brighten|widen|expand|add|more|faster|brighter|wider"
NEG = (
    r"reduce|lower|decrease|dim|narrow|cut|subtract|less|slower|dimmer|narrower|softer"
)
UNIT = r"(?:percentage points?|points?|percent|%)"
AMOUNT = r"([+-]?[0-9]+) *(" + UNIT + r")?"
FADER = "(" + "|".join(LANES[k] for k in CONTROLS[:3]) + ")"
PAIR = re.compile(
    r"\b"
    + FADER
    + r"\b *(?:at |to |by |of |[:=] *)?"
    + AMOUNT
    + r"|(?<![\w.])"
    + AMOUNT
    + r"\s*"
    + FADER
    + r"\b"
)
SECTIONS_RE = re.compile(
    r"\b(?:(first|second|third|last|final|opening|1st|2nd|3rd) +)?"
    r"(intro|groove|build|suspense|drop|breakdown|break|finale|outro|peak|chorus|verse|bridge|opening|ending|cue)s?\b"
)
NUMBERED = re.compile(
    r"\bcues? *#?(\d+)(?!\d| *(?:%|percent))(?: *(?:through|to|-|–) *#?(\d+))?\b"
)
ORDINAL = {
    "first": 0,
    "1st": 0,
    "opening": 0,
    "second": 1,
    "2nd": 1,
    "third": 2,
    "3rd": 2,
    "final": -1,
    "last": -1,
}


def _scope(part, cues):
    # Count passages against the song index, or the excerpt on older clients.
    match = NUMBERED.search(part)
    if match:
        a = int(match[1])
        b = (
            int(match[2])
            if match[2] and (match[0].startswith("cues") or "to" not in match[0])
            else a
        )
        if not 1 <= a <= b <= 512:
            raise ValueError("Choose an ascending range from cue 1 to cue 512.")
        return set(range(a, b + 1))
    if re.search(
        r"\b(?:all cues|every cue|throughout|across the song|everywhere|whole song|selected)\b",
        part,
    ):
        return {c["n"] for c in cues}
    if re.search(r"\b(?:returns?|reprises?|repeats?)\b", part):
        return {c["n"] for c in cues if "repeat" in c}
    match = SECTIONS_RE.search(part)
    if not match:
        if re.search(r"^(?:start|begin|open)\b", part):
            return {c["n"] for c in cues if c["section"] == "intro"} or {cues[0]["n"]}
        if re.search(r"^(?:end|finish|close)\b", part):
            return {cues[-1]["n"]}
        return None
    ordinal, section = match.groups()
    # In "build a story" the first word is a verb.
    if section == "build" and part[match.end() :].startswith(
        (" a ", " an ", " the ", " from ")
    ):
        return None
    names = {
        "peak": ["drop", "finale"],
        "drop": ["drop", "finale"],
        "break": ["breakdown"],
        "cue": SECTIONS,
        "chorus": ["drop"],
        "verse": ["groove"],
        "bridge": ["breakdown"],
        "opening": ["intro"],
        "ending": ["outro"],
    }.get(section, [section])
    items = [c["n"] for c in cues if c["section"] in names]
    if not ordinal:
        return set(items)
    # A section may span multiple cues. Count each uninterrupted passage once,
    # including locked rows and rows outside this batch. Gaps in sparse context
    # cannot establish continuity. An explicit cue still means one event.
    runs = []
    for n in items:
        if section == "cue" or not runs or n != runs[-1][-1] + 1:
            runs.append([])
        runs[-1].append(n)
    index = ORDINAL[ordinal]
    return set(runs[index]) if -len(runs) <= index < len(runs) else set()


def _parts(text):
    """Split compact edits at control boundaries in either value order.

    In '96% light and motion 85%' the first value is already spoken for.
    In 'light and motion at 85%' both controls share a single value.
    """

    def shared(m):
        lead = NUMBERED.sub("", text[: m.start()]).rstrip()
        if re.search(AMOUNT + "$", lead):
            return m[0]
        return f"{m[1]} {m[3]} and {m[2]} {m[3]}"

    text = re.sub(
        r"\b" + FADER + " and " + FADER + " ((?:at |to |by )?" + AMOUNT + ")",
        shared,
        text,
    )
    for piece in re.split(
        r"[,;\n!?]+|(?<!\d)\.|\.(?!\d)|\b(?:and|but|then|while|with)\b", text
    ):
        # A numeric cue selector must not consume the next fader name.
        masked = NUMBERED.sub(lambda m: " " * len(m[0]), piece)
        pairs = list(PAIR.finditer(masked))
        start = 0
        for pair in pairs[1:]:
            yield piece[start : pair.start()]
            start = pair.start()
        yield piece[start:]


def _amount(part, prior):
    """Return an explicit edit or None. Relative percent scales, points add."""
    lane = None
    for name in CONTROLS[:3]:
        if re.search(r"\b(?:" + LANES[name] + r")\b", part):
            lane = name
            break
    verb = re.search(r"\b(" + POS + "|" + NEG + r")\b", part)
    if verb and not lane:
        lane = next(
            (
                k
                for k, words in {
                    "level": "brighten dim brighter dimmer softer",
                    "motion": "slower faster",
                    "width": "widen narrow wider narrower",
                }.items()
                if verb[1] in words.split()
            ),
            None,
        )
    if re.search(r"[0-9]*\.[0-9]+ *" + UNIT, part) or (
        lane and re.search(r"\d+\.\d+", part)
    ):
        raise ValueError("Use whole percentages or percentage points.")
    if len(re.findall(r"\d+ *" + UNIT, part)) > 1:
        raise ValueError(
            "Give each percentage a separate control, such as 95% light and 80% motion."
        )
    value = re.search(r"([+-]?[0-9]+) *(" + UNIT + ")", part)
    if not value and lane:
        value = re.search(
            r"\b(?:" + LANES[lane] + r") *(?:to |at |by |of |[:=] *)?" + AMOUNT, part
        )
        if not value:
            value = re.search(
                AMOUNT + r"\s*(?:" + LANES[lane] + r")\b", NUMBERED.sub("", part)
            )
    if not value:
        return None
    if not lane:
        if SECTIONS_RE.search(part) or re.search(
            r"\b(?:set|make|at|to|light|selected)\b", part
        ):
            lane = "level"
        else:
            raise ValueError("Name the level, motion or width for this percentage.")
    raw, units = value.groups()
    amount = int(raw)
    absolute = (
        re.search(r"\b(?:to|at|of) *" + re.escape(raw), part)
        or verb
        and verb[1] == "dimmer"
        and part.startswith("dimmer ")
    )
    relative = not absolute and (
        verb or raw[0] in "+-" or " by " in part or "point" in (units or "")
    )
    if not relative:
        if not 0 <= amount <= 100:
            raise ValueError("Use a level, motion or width from 0 to 100 percent.")
        return lane, lambda _: amount, None
    direction = (-1 if re.fullmatch(NEG, verb[1]) else 1) if verb else prior
    if raw[0] in "+-":
        sign = -1 if raw[0] == "-" else 1
        if verb and sign != direction:
            raise ValueError("Use a single direction for the percentage change.")
        direction = sign
    if not direction or not 0 <= abs(amount) <= (
        300 if direction > 0 and "point" not in (units or "") else 100
    ):
        raise ValueError("Specify a bounded increase or reduction.")
    delta = abs(amount) * direction

    def adjust(current):
        value = (
            current + delta
            if "point" in (units or "")
            else (current * (100 + delta) + 50) // 100
        )
        return min(100, max(0, value))

    return lane, adjust, direction


def _adjectives(part, cue, skip):
    """Give qualitative edits space to vary inside the requested direction."""
    options = {}
    for key, tiny, small, large in (
        (
            "level",
            "blackout|black out|pitch black",
            "dark|dim|hushed|low light",
            "bright|blazing",
        ),
        (
            "motion",
            "still|motionless|no movement|no motion|static",
            "slow|gentle|restrained",
            "fast|kinetic",
        ),
        ("width", "closed", "tight|narrow|pinpoint", "wide|open wide|full width|broad"),
    ):
        for words, value in (
            (tiny, 0),
            (small, "([0-9]|1[0-9])"),
            (large, "(8[0-9]|9[0-9]|100)"),
        ):
            if key != skip and re.search(r"\b(?:" + words + r")\b", part):
                options[key] = value
                break
    if skip != "width" and re.search(r"\bwiden\b|\bwider\b", part):
        base = cue["width"]
        options["width"] = (
            "("
            + "|".join(
                str(i) for i in range(min(100, base + 5), min(100, base + 25) + 1)
            )
            + ")"
        )
    return options


# Each section has a signature and four alternatives for bass, high air,
# sharp attacks and sustained tone. A bright kick and a held chord can
# therefore call for different colors at the same measured energy.
HARMONIES = {
    "intro": ("moon", "ultraviolet", "glacier", "jade", "orchid"),
    "groove": ("jade", "ultraviolet", "lagoon", "rose", "orchid"),
    "build": ("ember", "rose", "citrus", "prism", "orchid"),
    "suspense": ("moon", "ultraviolet", "jade", "lagoon", "glacier"),
    "drop": ("prism", "ember", "rainbow", "citrus", "ultraviolet"),
    "breakdown": ("lagoon", "rose", "glacier", "moon", "jade"),
    "finale": ("rainbow", "gold", "prism", "ember", "citrus"),
    "outro": ("moon", "orchid", "glacier", "jade", "rose"),
    "other": ("orchid", "ultraviolet", "glacier", "ember", "jade"),
}
# In SECTIONS order. The model chooses among these and the sonic alternatives.
ACCENTS = {
    "festival": (
        "glacier",
        "ember",
        "citrus",
        "moon",
        "gold",
        "rose",
        "gold",
        "glacier",
        "prism",
    ),
    "noir": (
        "orchid",
        "ember",
        "ultraviolet",
        "lagoon",
        "rose",
        "moon",
        "citrus",
        "jade",
        "moon",
    ),
    "spectrum": (
        "jade",
        "rose",
        "prism",
        "ultraviolet",
        "rainbow",
        "orchid",
        "rainbow",
        "lagoon",
        "citrus",
    ),
    "intimate": (
        "rose",
        "gold",
        "ember",
        "orchid",
        "gold",
        "rose",
        "ember",
        "moon",
        "gold",
    ),
    "pulse": (
        "ultraviolet",
        "prism",
        "rose",
        "moon",
        "citrus",
        "lagoon",
        "prism",
        "jade",
        "ember",
    ),
    "tide": (
        "glacier",
        "jade",
        "orchid",
        "lagoon",
        "ultraviolet",
        "moon",
        "prism",
        "glacier",
        "lagoon",
    ),
}


def _palettes(data):
    """Build small overlapping choices from the entire context, before batching."""
    alternatives = {}
    memory = {}
    previous = None
    phase = 0
    anchors = {beat["n"]: beat["anchor"] for beat in data.get("production", {}).get("story", [])}
    recalled = {row["n"] for row in data.get("production", {}).get("reprises", [])}
    programmed = {}
    for c in data["cues"]:
        n, section = c["n"], c["section"]
        programmed[n] = c["palette"]
        phase = phase + 1 if previous == (n - 1, section) else 0
        previous = (n, section)
        signature, *inks = HARMONIES[section]
        accent = ACCENTS[data["style"]][SECTIONS.index(section)]
        signals = (c["bass"], c["air"], c["attacks"], c["tone"])
        ranked = sorted(range(4), key=signals.__getitem__, reverse=True)
        # Answer a long groove with the secondary sound, then return to its
        # signature. Never force a change on a held or explicitly named color.
        lead, second, third, tail = [inks[i] for i in ranked]
        options = (
            [signature, accent, lead, second]
            if phase % 2 == 0
            else [second, third, tail]
        )
        if c.get("repeat") in memory:
            options.append(memory[c["repeat"]])
        anchor = anchors.get(n)
        if anchor in programmed:
            options.append(programmed[anchor] if anchor in recalled else memory[anchor])
        # Prevent one model preference from flattening three adjacent cues.
        # Keep two or more musical options even when sections share accents.
        held = set(alternatives.get(n - 1, ())).intersection(
            alternatives.get(n - 2, ())
        )
        options = [p for p in dict.fromkeys(options) if p not in held]
        if len(options) < 2:
            options += [p for p in inks if p not in options and p not in held][:2]
        if len(options) < 2:
            options += [p for p in PALETTES[1:] if p not in options and p not in held][
                :2
            ]
        alternatives[n] = options
        # A single-color input should not seed every recurrence with that hue.
        # Recall a compatible swatch or use this passage's signature as a motif.
        memory[n] = (
            c["palette"] if c["palette"] in options or c["locked"] else options[0]
        )
    return alternatives


def _directions(data, targets):
    """Bind unambiguous percentages and named controls before generation.
    A focused edit leaves the rest of the existing score intact. A creative
    brief can still specify hard constraints inside a wider redesign.
    """
    text = data["brief"].strip().lower().replace("’", "'")
    text = re.sub(r"[ \t]+", " ", text)
    fixed = {c["n"]: {} for c in targets}
    rules = {c["n"]: {} for c in targets}
    exclusions = {c["n"]: set() for c in targets}
    amounts = {}
    named = set()
    scope, direction = None, None
    previous = None
    hold = False
    # The complete index is for addressing only. Keep measurements and
    # repeat links on the supplied rows. Never send the index to the model.
    scope_rows = data["cues"]
    if "sections" in data:
        known = {c["n"]: c for c in scope_rows}
        scope_rows = [
            known.get(n, {"n": n, "section": section})
            for n, section in enumerate(data["sections"], 1)
        ]
    for raw in _parts(text):
        part = raw.strip()
        if not part:
            continue
        section = SECTIONS_RE.search(part)
        if section:
            previous = section[2]
        elif previous:
            part = re.sub(
                r"\b(first|second|last|final)\b(?! +cue)", r"\1 " + previous, part
            )
        ids = _scope(part, scope_rows)
        if ids is not None:
            scope = ids
        affected = [c for c in targets if scope is None or c["n"] in scope]
        local = scope is not None and len(scope) < len(scope_rows)
        exact = _amount(part, direction)
        for c in affected:
            hints = _adjectives(part, c, exact[0] if exact else None)
            rules[c["n"]].update(hints)
            named.update(hints)
        if exact:
            lane, adjust, direction = exact
            named.add(lane)
            for c in affected:
                key = (c["n"], lane, local)
                value = adjust(c[lane])
                if key in amounts and amounts[key] != value:
                    raise ValueError("Choose one percentage per control and cue.")
                amounts[key] = value
                rules[c["n"]][lane] = value
        if re.search(KEEP, part):
            hold = True
        elif exact or re.search(
            r"\b(?:make|set|use|switch|give|change|turn|paint)\b", part
        ):
            hold = False
        if hold:
            for lane, pattern in LANES.items():
                if not re.search(r"\b(?:" + pattern + r")\b", part) or (
                    exact and lane == exact[0]
                ):
                    continue
                for c in affected:
                    fixed[c["n"]][lane] = c[lane]
        for lane, aliases in WORDS.items():
            tokens = set(re.findall("[a-z]+", part))
            choices = {k for k, words in aliases.items() if set(words.split()) & tokens}
            if len(choices) != 1:
                continue
            value = choices.pop()
            if lane == "palette":
                if re.search(r"\b(?:no|avoid|without|never)\b", part):
                    for c in affected:
                        exclusions[c["n"]].add(value)
                    continue
                if local and re.search(r"\b(?:save|reserve|only|until|except)\b", part):
                    for c in targets:
                        if c["n"] not in scope:
                            exclusions[c["n"]].add(value)
            if re.search(r"\bbefore\b", part):
                continue
            # 'Rising energy' and 'falling bass' describe the evidence.
            if lane == "shape" and re.search(
                r"\b(?:rising|falling) (?:energy|bass|music)\b", part
            ):
                continue
            named.add(lane)
            for c in affected:
                target = rules[c["n"]] if local else fixed[c["n"]]
                if lane in target and target[lane] != value and local:
                    raise ValueError("Choose one palette and shape per section.")
                target[lane] = value
    story = re.search(
        r"\b(?:story|journey|arc|design|score|transform|evolve|cinematic|dramatic|contrast|"
        r"tension|release|imagine|surprise|atmosphere|show|dream|scene|reveal|reimagine|"
        r"save|reserve|each return|start|finish|storm|explode|sunrise|sunset)\b",
        text,
    )
    preserve = re.search(
        r"\b(?:only change|nothing else|everything else|all else|rest unchanged|"
        r"keep the rest|keep the earlier|leave the rest)\b",
        text,
    )
    focused = named and (not story or preserve)
    result = {}
    choices = _palettes(data)
    for c in targets:
        n = c["n"]
        original = {k: c[k] for k in CONTROLS} if focused else {}
        result[n] = {**original, **fixed[n], **rules[n]}
        # "Keep the rest" also protects a pre-existing use of a reserved
        # color. Without that instruction, reserve it for the requested run.
        if "palette" not in result[n] or (
            not preserve and result[n]["palette"] in exclusions[n]
        ):
            allowed = [p for p in choices[n] if p not in exclusions[n]]
            if not allowed:
                allowed = [p for p in PALETTES[1:] if p not in exclusions[n]]
            if not allowed:
                raise ValueError("Leave at least one palette available for the score.")
            result[n]["palette"] = "(" + "|".join(allowed) + ")"
    return result


# Broad musical ranges constrain the small model without dictating its
# individual fader values. The artist's explicit requests take precedence.
def _band(center):
    first, last = max(0, int(center // 10) - 1), min(9, int(center // 10) + 1)
    terms = [str(t) + "[0-9]" if t else "[0-9]" for t in range(first, last + 1)]
    if last == 9:
        terms.append("100")
    return "(" + "|".join(terms) + ")"


def _ranges(c, style, beat=None):
    section = c["section"]
    energy = 0.55 * c["energy"] + 0.23 * c["bass"] + 0.22 * c["attacks"]
    level = 23 + 0.65 * energy + 0.09 * c["rise"]
    motion = 12 + 0.53 * c["attacks"] + 0.2 * c["bass"] + 0.12 * energy
    width = 20 + 0.34 * energy + 0.24 * c["air"] + 0.12 * c["tone"]
    shapes = ["swell", "echo", "steady", "breathe"]
    if section in ("drop", "finale"):
        level = max(70, 65 + 0.3 * energy)
        motion += 10
        width = 57 + 0.4 * energy
        shapes = ["strike", "echo", "swell"]
        if c.get("repeat") or section == "finale":
            width += 9
            level += 7
    elif section == "suspense":
        level, motion, width = 8, 5, 14
        shapes = ["fall", "steady", "breathe"]
    elif section == "build":
        level, motion, width = (
            44 + 0.39 * energy,
            42 + 0.45 * c["attacks"],
            22 + 0.3 * c["air"],
        )
        shapes = ["rise", "echo", "swell"]
    elif section in ("intro", "outro", "breakdown"):
        level, motion = 19 + 0.42 * energy, 7 + 0.32 * c["attacks"]
        shapes = (
            ["fall", "breathe"]
            if section == "outro"
            else ["breathe", "rise", "swell", "steady"]
        )
    if style in ("noir", "intimate"):
        motion *= 0.48 if style == "intimate" else 0.7
        width *= 0.73
        level *= 0.85
    if style == "tide":
        motion *= 0.72
    if style == "pulse":
        motion += 10
    if beat:
        # The whole-song contour can identify a deliberate pause inside
        # an energetic section. Explicit operator pins still win in _pattern.
        level = beat["target"]
        role = beat["role"]
        if role == "withhold":
            shapes = ["fall", "steady", "breathe"]
            motion = min(motion, 12)
            width = min(width, 25)
        elif role == "impact":
            shapes = ["strike", "echo", "swell"]
        elif role == "release":
            shapes = ["fall", "steady", "breathe", "swell"]
            motion *= 0.65
        elif role == "return":
            shapes = ["echo", "rise", "swell", "breathe"]
    return {
        "level": _band(level),
        "motion": _band(motion),
        "width": _band(width),
        "shape": "(" + "|".join(shapes) + ")",
    }


def _compact(data):
    def row(c):
        duration = c["end"] - c["start"]
        return [
            c["n"],
            c["section"],
            round(c["start"], 3),
            round(duration, 3),
            *(c[k] for k in METRICS),
            c.get("repeat", 0),
            *(c[k] for k in CONTROLS),
        ]

    production = data.get("production")
    if production and "story" in production:
        production = {
            **production,
            "story": [[b["n"], b["role"], b["target"], b["anchor"], round(b["accent"], 3)]
                      for b in production["story"]],
            "reprises": [[r["n"], r["pattern"], r["optic"]] for r in production.get("reprises", [])],
        }
    return json.dumps(
        {
            "brief": data["brief"].strip(),
            "style": data["style"] + " " + STYLES[data["style"]],
            "bpm": round(data["bpm"], 2),
            "duration": round(data["duration"], 3),
            "song": [row(c) for c in data["cues"]],
            "locked": [c["n"] for c in data["cues"] if c["locked"]],
            **({"production": production} if production else {}),
            "write": [
                prefix + str(i)
                for i in data["targets"]
                for prefix in ("cv" if "production" in data else "c")
            ],
        },
        separators=(",", ":"),
        ensure_ascii=False,
    )


def _pattern(cue, style, pins, beat=None):
    choices = {
        "palette": "(" + "|".join(PALETTES[1:]) + ")",
        **_ranges(cue, style, beat),
        **pins,
    }
    evidence = sorted(METRICS[:-1], key=cue.get, reverse=True)[:2]
    if abs(cue["rise"]) >= 20:
        evidence.insert(0, "rise")
    if "repeat" in cue:
        evidence = ["repeat"]
    return (
        "^"
        + " ".join(str(choices[k]) for k in CONTROLS)
        + " ("
        + "|".join(evidence)
        + ")$"
    )


def _reason(c, label, palette, shape, level):
    # The model chooses a musical driver. Render it with the actual reading,
    # so the explanation cannot invent a lyric, a timestamp or an audio value.
    if label == "repeat":
        fact = "Cue " + str(c["repeat"]) + " returns"
    elif label == "rise":
        fact = f"Energy {c['rise']:+d} pts"
    else:
        fact = label.capitalize() + " " + str(c[label]) + "%"
    color = "the original colors" if palette == "source" else palette
    phrase = {
        "strike": "Hit the downbeat in {}",
        "echo": "Echo the beat in {}",
        "steady": "Hold {} at " + str(level) + "%",
        "rise": "Build {} through the phrase",
        "fall": "Fade {} toward the next cue",
        "breathe": "Let {} breathe with the phrase",
        "swell": "Let {} crest halfway through",
    }[shape]
    return (
        fact + " · " + (phrase.format(color) if level else "Leave a pocket of darkness")
    )


def _read(response, patterns, targets, error):
    if not isinstance(response, dict) or set(response) != set(patterns):
        raise error("The model omitted or added a cue. Retry the selected passage.")
    for key, pattern in patterns.items():
        line = response[key]
        if (
            not isinstance(line, str)
            or len(line) > 180
            or not re.fullmatch(pattern, line)
            or re.search(r"(.{1,12})\1{4,}", line)
        ):
            raise error(
                "The model returned invalid song direction. Review the brief and retry."
            )
    looks = []
    for cue in targets:
        n = cue["n"]
        level, motion, width, palette, shape, note = response["c" + str(n)].split(
            " ", 5
        )
        looks.append(
            {
                "n": n,
                "level": int(level),
                "motion": int(motion),
                "width": int(width),
                "palette": palette,
                "shape": shape,
                "reason": _reason(cue, note, palette, shape, int(level)),
            }
        )
    return {
        "title": response["title"].strip(),
        "story": response["story"].strip(),
        "looks": looks,
    }


def suggest_arc(data, model, complete, model_error):
    targets = _validate(data)
    pins = _directions(data, targets)
    production = data.get("production")
    beats = {b["n"]: b for b in (production or {}).get("story", [])}
    visual = _production_patterns(production, targets, pins, data["brief"]) if production else {}
    patterns = {
        **{
            "c" + str(c["n"]): _pattern(c, data["style"], pins[c["n"]], beats.get(c["n"])) for c in targets
        },
        **visual,
        "title": "^[A-Z][A-Za-z]{1,18} [A-Z][A-Za-z]{1,18}$",
        "story": "^[A-Z][A-Za-z]{0,15}( [a-zA-Z][a-zA-Z]{0,14}){4,24}[.]$",
    }
    schema = {
        "type": "object",
        "additionalProperties": False,
        "required": list(patterns),
        "properties": {
            k: {"type": "string", "pattern": v} for k, v in patterns.items()
        },
    }
    response = complete(
        {
            "model": model,
            "messages": [
                {"role": "system", "content": GUIDE + (PRODUCTION_GUIDE if production else "") + (STORY_GUIDE if beats else "")},
                {"role": "user", "content": _compact(data)},
            ],
            "response_format": {
                "type": "json_schema",
                "json_schema": {
                    "name": "song_arc",
                    "strict": True,
                    "schema": schema,
                },
            },
            "temperature": 0.64,
            "reasoning_effort": "none",
            "stream": False,
            "max_tokens": 160 + 36 * len(targets) + (22 if beats else 18) * len(visual),
        }
    )
    result = _read(response, patterns, targets, model_error)
    if production:
        decisions = []
        for cue in targets:
            pattern, effect, motif, formation, *optic = response["v" + str(cue["n"])].split()
            decisions.append({
                "n": cue["n"], "pattern": pattern, "effect": effect,
                "motif": motif, "formation": formation,
                **({"optic": optic[0]} if beats else {}),
            })
        result["production"] = decisions
    return result
