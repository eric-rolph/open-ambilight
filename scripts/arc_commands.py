"""Scope Song arc edits before asking the local model for a design choice."""

import re

if __package__:
    from .arc_plan import PALETTES, SHAPES
else:
    from arc_plan import PALETTES, SHAPES


# Keep direct color words consistent with the Song arc editor in arcWords.ts.
_COLORS = {
    "blue": "glacier",
    "ice": "glacier",
    "icy": "glacier",
    "violet": "ultraviolet",
    "purple": "ultraviolet",
    "red": "ember",
    "orange": "ember",
    "green": "jade",
    "white": "moon",
    "amber": "gold",
    "teal": "lagoon",
    "pink": "rose",
    "original": "source",
}
_MOODS = {
    "warm": "(ember|gold|rose)",
    "cool": "(glacier|lagoon|moon)",
    "dreamy": "(orchid|moon|glacier)",
    "tropical": "(lagoon|citrus|jade)",
    "colorful": "(prism|rainbow)",
}
_LANES = {
    "level": "level",
    "light": "level",
    "brightness": "level",
    "intensity": "level",
    "motion": "motion",
    "movement": "motion",
    "width": "width",
    "spread": "width",
}
_ACTIONS = {
    "protect": "lock",
    "lock": "lock",
    "pin": "lock",
    "keep": "lock",
    "preserve": "lock",
    "release": "unlock",
    "unlock": "unlock",
    "unpin": "unlock",
    "unprotect": "unlock",
    "follow": "unlock",
    "reset": "reset",
    "clear": "reset",
}
_ROLE = r"lead|truss|wings|center|floor|rim|ambient"
_NAMED = r'(?:"[^"\r\n]+"|#?\d+(?:-\d+)?|all|current|selected)'
_SECTION = (
    r"(?:(?:first|second|last|final)[ -]drop|intro|opening|groove|build|suspense|"
    r"suspension|drop|breakdown|finale|outro)s?|climax(?:es)?"
)
_CUE = (
    rf"cues? (?P<id>{_NAMED}|{_SECTION})|(?P<scope>all|every|each|current|selected) cues?|"
    rf"(?:(?:all|every|each) (?:the )?)?(?P<section>{_SECTION})(?: cues?)?"
)
_LAYER = (
    rf"layers? (?P<id>{_NAMED}|{_ROLE})|(?P<scope>all|every|each|current|selected) layers?|"
    rf"(?:(?:all|every|each) (?:the )?)?(?P<role>{_ROLE})(?: layers?)?"
)
_EXECUTOR = r"(?:executor|playback|slot) #?(\d+)"
_STEP = r"steps? #?(\d+|all)|(all|every|each) steps?"
_ARC = r"\b(?:(?:song|color|lighting) )?arcs?\b"
_QUOTED = r'"[^"\r\n]*"'
_FILLER = re.compile(
    r"please|set|make|let|have|change|use|give|adjust|apply|a|an|the|my|to|of|on|for|in|at|with|and|instead|across"
)


def requests_arc(brief):
    """Keep quoted names, ordinary cue triggers and shared palette edits out of this mode."""
    words = re.sub(_QUOTED, " ", brief.lower().replace("“", '"').replace("”", '"'))
    return bool(
        re.search(_ARC, words)
        or (
            re.search(r"\b(?:protect|lock|pin|keep|preserve|unpin|unlock|unprotect|release)\b", words)
            and re.search(r"\bcolou?rs?\b", words)
            and re.search(rf"\b(?:{_ROLE}|layers?)\b", words)
        )
    )


def _extract(text, expression, noun, limit):
    # Consume quoted names atomically so a name like "Final drop" never changes scope.
    pattern = rf"{_QUOTED}|(?<!\S)(?:{expression})(?!\S)"
    matches = [m for m in re.finditer(pattern, text, re.IGNORECASE) if not m[0].startswith('"')]
    if not matches:
        return text, None
    if len(matches) > 1:
        raise ValueError(f"Choose one {noun} selector per Song arc edit.")
    match = matches[0]
    raw = next(g for g in match.groups() if g)
    if raw.startswith('"'):
        if len(raw) > 98 or not raw[1:-1].strip() or re.search(r"[\x00-\x1f;]", raw):
            raise ValueError(f"Choose one short quoted {noun} name.")
        # Literal characters in the constrained decoder's regex.
        value = re.sub(r"([\\.^$*+?{}\[\]|()])", r"\\\1", raw)
    else:
        value = raw.lower().lstrip("#")
        if value[0].isdigit():
            ends = list(map(int, value.split("-")))
            if not 1 <= ends[0] <= ends[-1] <= limit:
                raise ValueError(f"Choose {noun} numbers from 1 to {limit} in ascending order.")
            value = "-".join(map(str, ends))
        elif noun == "cue" and re.fullmatch(_SECTION, value):
            value = value.replace(" ", "-").replace("final-", "last-").replace("climaxes", "climax").removesuffix("s")
            value = {"opening": "intro", "suspension": "suspense", "climax": "finale"}.get(value, value)
        else:
            value = {"each": "all", "every": "all", "selected": "current"}.get(value, value)
    return text[: match.start()] + " " + text[match.end() :], value


def _fields(words):
    fields = {}

    def put(key, value):
        if key in fields:
            raise ValueError(f"Choose one Song arc {key} per edit.")
        fields[key] = value

    i = 0
    while i < len(words):
        word = words[i]
        if word in PALETTES or word in _COLORS or word in _MOODS:
            put("palette", _MOODS.get(word, _COLORS.get(word, word)))
        elif word in SHAPES:
            put("shape", word)
        elif word in _LANES or re.fullmatch(r"\d+%?", word):
            pair = words[i : i + 2]
            if word not in _LANES:
                pair.reverse()
            if len(pair) != 2 or pair[0] not in _LANES or not re.fullmatch(r"\d{1,3}%?", pair[1]):
                raise ValueError("Give light, motion or width and a whole percentage from 0 to 100.")
            value = int(pair[1].rstrip("%"))
            if value > 100:
                raise ValueError("Use a percentage from 0 to 100.")
            put(_LANES[pair[0]], str(value))
            i += 1
        elif word not in ("color", "colors", "palette", "shape"):
            raise ValueError("Unknown Song arc direction. Try “On the drops set the arc to glacier strike, 90% light”.")
        i += 1
    if (
        not fields
        or ("shape" in words and "shape" not in fields)
        or ({"color", "colors", "palette"}.intersection(words) and "palette" not in fields)
    ):
        raise ValueError("Choose a named Song arc palette, shape, light, motion or width.")
    return fields


def _render(fields):
    parts = [fields[k] for k in ("palette", "shape") if k in fields]
    parts.extend(key + " " + fields[key] for key in ("level", "motion", "width") if key in fields)
    return " ".join(parts)


def _normalize(match):
    part = match[0]
    if part.startswith('"'):
        return part
    part = re.sub(r"[\s,]+", " ", part.lower().replace("colour", "color"))
    part = re.sub(r"(\d+)\s*percent\b", r"\1%", part)
    return re.sub(r"\b(cues|layers) #?(\d+) (?:through|to) #?(\d+)\b", r"\1 \2-\3", part)


def arc_rule(raw, *, in_set=False, previous=None):
    """Translate a whole clause. Unconsumed text is an error, never an implicit wider scope."""
    text = raw.strip().rstrip(".!?").replace("“", '"').replace("”", '"')
    if text.count('"') % 2:
        raise ValueError("Close each quoted name.")
    text = re.sub(_QUOTED + r'|[^"]+', _normalize, text)
    text, executor = _extract(text, _EXECUTOR, "executor", 64)
    text, step = _extract(text, _STEP, "step", 32)
    text, cue = _extract(text, _CUE, "cue", 512)
    text, layer = _extract(text, _LAYER, "layer", 24)
    if executor or step:
        if in_set or not (executor and step) or cue or layer == "current":
            raise ValueError("Choose one executor and a step number or all steps in the Show assistant.")
        prefix = f"executor {executor} step {step}"
    else:
        if in_set and (cue in (None, "current") or layer == "current"):
            raise ValueError("Choose a cue number or musical section in each song. Name a layer for color edits.")
        prefix = "cue " + (cue or "current")
    if '"' in text:
        raise ValueError("Put each quoted name immediately after cue or layer.")
    has_arc = bool(re.search(_ARC, text))
    text = re.sub(_ARC, " ", text)
    words = [w for w in text.split() if not _FILLER.fullmatch(w)]
    if previous and (((cue or executor) and prefix != previous[0]) or layer or any(w in _ACTIONS for w in words)):
        raise ValueError("Finish the previous draft before changing the Song arc target or lock.")
    if layer:
        verbs = [w for w in words if w not in ("color", "colors")]
        if verbs == ["follow"] and has_arc:
            action = "follow arc"
        elif len(verbs) == 1 and len(words) == 2 and _ACTIONS.get(verbs[0]) in ("lock", "unlock"):
            action = "keep color" if _ACTIONS[verbs[0]] == "lock" else "follow arc"
        else:
            raise ValueError("Choose keep color or follow arc for the layer. Edit the cue arc separately.")
        return f"{prefix} layer {layer} {action}"
    if has_arc and len(words) == 1 and words[0] in ("reset", "clear", "lock", "protect", "unlock", "unprotect"):
        return prefix + " arc " + _ACTIONS[words[0]]
    if not has_arc and not previous:
        raise ValueError("Choose the layer whose color should be kept or released.")
    fields = _fields(words)
    if previous:
        prefix, old = previous
        fields = {**_fields(old.split()), **fields}
    return prefix + " arc " + _render(fields)


def show_arc_rules(brief, context, limit):
    previous = context.partition("\nPrevious draft:\n")[2].strip()
    if previous:
        # A correction can change values on one earlier arc without losing
        # untouched controls or retargeting the artist's pending edit.
        match = re.fullmatch(r'(cue (?:"[^"\r\n]+"|[\w-]+)|executor \d+ step (?:\d+|all)) arc ([a-z0-9 ]+)', previous)
        if not match and not requests_arc(brief) and not requests_arc(previous):
            return None
        if not match or match[2] in ("reset", "lock", "unlock"):
            raise ValueError("Finish the previous draft before starting a new Song arc edit.")
        # Revalidate names and limits, including any regex characters in a
        # quoted selector, before reusing the previous target in a pattern.
        return [arc_rule(brief, previous=arc_rule(previous).rsplit(" arc ", 1))]
    if not requests_arc(brief):
        return None
    rows = [row.strip() for row in brief.splitlines() if row.strip()]
    if not 1 <= len(rows) <= limit:
        raise ValueError(f"Use up to {limit} Song arc edits, one per line.")
    return [arc_rule(row) for row in rows]
