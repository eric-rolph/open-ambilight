"""Draft cue transitions. The editor selects cues and applies reviewed commands."""

import json
import re
from decimal import Decimal

if __package__:
    from .motion_plan import NUMBERS, SCENES
else:
    from motion_plan import NUMBERS, SCENES

PREFIX = "Timing v1\n"
PRESETS = ("classic", "drift", "sweep", "split", "bloom", "chase", "snap", "settle", "score")
ORDERS = ("together", "left", "right", "center", "edges", "forward", "reverse")
GROUPS = ("truss", "wings", "center", "floor", "rim", "ambient")
LANES = ("up", "down", "color", "position", "beam")
EASE = r"linear|smooth|in|out|hold"
NUMBER = r"(?:[0-9]+(?:[.][0-9]{1,4})?|[.][0-9]{1,4})"
PCT = r"(" + NUMBER + r")(?: ?(?:%|percent))?"
DURATION = re.compile(r"(?<![\w./+-])(" + NUMBER + r")[- ]?(seconds?|secs?|s|beats?)\b")
FIELDS = {
    "up": r"up|bring up (?:the )?intensity|(?:level|intensity) up|brighten|rising intensity",
    "down": r"down|bring down (?:the )?intensity|(?:level|intensity) down|dim|falling intensity",
    "color": r"colou?r",
    "position": r"position|move|motion|pan and tilt|pan tilt",
    "beam": r"beam|zoom and gobo",
    "truss": r"truss|overhead",
    "wings": r"wings|side towers",
    "center": r"cent(?:er|re)(?: stage)?",
    "floor": r"floor|footlights",
    "rim": r"rim|backline",
    "ambient": r"ambient",
}
DIRECTIONS = {
    "together": r"together|simultaneously",
    "left": r"left(?: to right)?",
    "right": r"right(?: to left)?",
    "center": r"cent(?:er|re)(?: out(?:ward)?| to edges)?",
    "edges": r"edges(?: in(?:ward)?| to cent(?:er|re))?",
    "forward": r"forward|(?:forward )?patch order",
    "reverse": r"reverse(?: patch order)?",
}
GUIDE = """Compose timing for the existing cue selection. Return each provided field once.
Copy the exact verb, target, unit and numbers. For every (a|b|c) choose one listed option.
A preset replaces the whole transition. Score interprets the music per cue. Favor drift or
settle in quiet sections, bloom to reveal a build, sweep for momentum, snap or chase for a drop.
Fade is total duration. A wave starts at its named edge, center or edges. Forward follows
patch numbering. Its percentage staggers fixtures within the fade. Keep the stage legible.
Lane and group values are start and end percentages of that fade. Up brightens, down dims,
position combines pan and tilt, beam combines zoom and gobo. Prefer smooth for soft moves,
in for gathering energy and out for a decisive arrival. Never add commands or commentary.
"""


def _summary(context):
    def unique(pairs):
        data = dict(pairs)
        if len(data) != len(pairs):
            raise ValueError("Duplicate field.")
        return data

    try:
        data = json.loads(context[len(PREFIX):], object_pairs_hook=unique)
    except (ValueError, RecursionError):
        raise ValueError("Invalid transition timing summary.") from None
    if (not isinstance(data, dict) or set(data) != {"bpm", "count", "scene", "fade", "order", "stagger"}
            or type(data["bpm"]) not in (float, int) or not 40 <= data["bpm"] <= 240
            or type(data["count"]) is not int or not 1 <= data["count"] <= 512
            or type(data["fade"]) not in (float, int) or not 0 <= data["fade"] <= 120
            or type(data["stagger"]) not in (float, int) or not 0 <= data["stagger"] <= 90
            or data["order"] not in ORDERS or data["scene"] not in SCENES):
        raise ValueError("Check the selected cues, musical section, tempo, fade, wave direction and stagger.")
    return data


def _number(raw, limit):
    value = Decimal(raw)
    if not 0 <= value <= limit:
        raise ValueError(f"Choose a value from 0 to {limit}.")
    return format(value, "f").replace(".", "[.]")


def _field(words):
    words = words.removeprefix("the ")
    for name, pattern in FIELDS.items():
        if re.fullmatch(pattern, words):
            return name
    raise ValueError("Name one lane or group. Use intensity up for brighter and intensity down for dimmer.")


class _Draft:
    """Each entry is both the permitted model grammar and its reply validator."""

    def __init__(self, summary):
        self.summary = summary
        self.lines = {}

    def add(self, key, line):
        if key in self.lines:
            raise ValueError("Set each transition property, lane or group only once.")
        self.lines[key] = line

    def window(self, target, start, end, ease=None):
        if Decimal(start) > Decimal(end):
            raise ValueError("A time window must finish at or after its start.")
        span = _number(start, 100) + " " + _number(end, 100)
        if target in GROUPS:
            if ease:
                raise ValueError("Groups use start and end times only. Choose easing on a lane.")
            self.add("group_" + target, f"group {target} {span}")
        else:
            self.add("lane_" + target, f"lane {target} {span} " + (ease or "(linear|smooth|in|out)"))

    def wave(self, direction, stagger):
        if direction not in ORDERS:
            raise ValueError("Choose the starting direction of the wave.")
        if stagger is not None:
            amount = _number(stagger, 90)
        elif direction == "together":
            amount = "0"
        else:
            amount = "(15|20|25|30|35|40|45|50|55|60)"
        self.add("wave", f"wave {direction} {amount}")

    def parse(self, part):
        part = re.sub(r"^(?:please |then )+", "", part.strip())
        # Parse literal commands before prose. No free text enters a schema.
        cmd = part.split()
        if len(cmd) == 2 and cmd[0] == "preset" and cmd[1] in PRESETS:
            self.add("preset", "preset " + cmd[1])
            return
        if len(cmd) == 3 and cmd[0] == "wave" and re.fullmatch(NUMBER, cmd[2]):
            self.wave(cmd[1], cmd[2])
            return
        lane = len(cmd) == 5 and cmd[0] == "lane" and cmd[1] in LANES and re.fullmatch(EASE, cmd[4])
        group = len(cmd) == 4 and cmd[0] == "group" and cmd[1] in GROUPS
        if (lane or group) and all(re.fullmatch(NUMBER, v) for v in cmd[2:4]):
            self.window(*cmd[1:])
            return

        # The duration belongs to the entire transition. Keep beats in the
        # draft so the editor can convert them using the same show tempo.
        duration = DURATION.search(part)
        if duration:
            value, unit = duration.groups()
            beats = unit.startswith("beat")
            limit = Decimal(str(self.summary["bpm"])) * 2 if beats else 120
            self.add("fade", f"fade {_number(value, limit)} " + ("beats" if beats else "seconds"))
            before = re.sub(r"\b(?:over|for|in|at|to|of|lasting) $", "", part[:duration.start()])
            part = (before + part[duration.end():]).strip()
            part = re.sub(r" +", " ", part)
            if re.fullmatch(r"(?:(?:use|set|make) )?(?:(?:a|the) )?(?:fade|crossfade|transition)?", part):
                return

        part = re.sub(r"^(?:(?:set|use|apply) (?:a |the )?)", "", part)
        if part.removesuffix(" preset") in PRESETS:
            self.add("preset", "preset " + part.removesuffix(" preset"))
            return
        design = re.fullmatch(
            r"(?:(?:design|compose|create|make|score) )?(?:a |an )?"
            r"(?:(gentle|soft|slow|subtle|dramatic|fast|bold|punchy|cinematic) )?"
            r"(transition|crossfade|fade)(?: for (?:the )?(?:" + "|".join(SCENES) + r"))?", part)
        if design:
            mood, category = design.groups()
            quiet = mood in ("gentle", "soft", "slow", "subtle")
            bold = mood in ("dramatic", "fast", "bold", "punchy")
            if category == "transition" or part.startswith(("design ", "create ", "compose ", "score ")):
                choices = "drift|bloom|settle" if quiet else "sweep|split|chase|snap" if bold else "|".join(PRESETS)
                self.add("preset", "preset " + ("score" if part.startswith("score ") else f"({choices})"))
            if not duration:
                length = "(4|6|8|12|16)" if quiet else "(1|2|3|4)" if bold else "(2|4|6|8)"
                self.add("fade", f"fade {length} beats")
            return

        stagger = re.fullmatch(r"(?:stagger(?: by| at| to)? " + PCT + r"|" + PCT + r" stagger)", part)
        if stagger:
            self.wave(self.summary["order"], stagger[1] or stagger[2])
            return
        sweep = re.fullmatch(
            r"(?:sweep|wave|stagger|start|go)(?: from)? (.+?)(?: with " + PCT + r" stagger)?", part)
        if sweep:
            for direction, pattern in DIRECTIONS.items():
                if re.fullmatch(pattern, sweep[1]):
                    self.wave(direction, sweep[2])
                    return

        sequence = re.fullmatch(r"(.+?) first then (.+)", part)
        if sequence:
            self.window(_field(sequence[1]), "0", "50")
            self.window(_field(sequence[2]), "50", "100")
            return

        ease = None
        suffix = re.search(r" (?:with )?(" + EASE + r")(?: easing)?$", part)
        if suffix:
            ease = suffix[1]
            part = part[:suffix.start()]
        span = re.fullmatch(r"(.+?) from " + PCT + r" to " + PCT, part)
        if span:
            self.window(_field(span[1]), span[2], span[3], ease)
            return
        delayed = re.fullmatch(r"(delay|start|finish|snap) (.+?) (?:until|at|by) " + PCT, part)
        if delayed:
            action, words, point = delayed.groups()
            target = _field(words)
            if action == "snap":
                if ease and ease != "hold":
                    raise ValueError("Snaps use a single time point.")
                self.window(target, point, point, "hold" if target in LANES else None)
            elif action == "finish":
                self.window(target, "0", point, ease)
            else:
                self.window(target, point, "100", ease)
            return
        segment = re.fullmatch(
            r"(?:bring )?(.+?)(?: in)? (?:over|during|in) (?:the )?(first|last) (half|quarter)", part)
        if segment:
            length = 50 if segment[3] == "half" else 25
            start = 0 if segment[2] == "first" else 100 - length
            self.window(_field(segment[1]), str(start), str(start + length), ease)
            return
        raise ValueError("Describe a transition, fade time, wave direction or a lane or group timing window.")


def _rules(brief, summary):
    text = re.sub(r"[ \t]+", " ", brief.lower().strip().rstrip(".!?"))
    text = re.sub(r"\b(" + "|".join(NUMBERS) + r")(?=[ -](?:beats?|seconds?|secs?)\b)",
                  lambda m: NUMBERS[m[1]], text)
    text = re.sub(r"\bfirst,? (?:and )?then\b", "first then", text)
    text = re.sub(r", (?=(?:" + EASE + r")(?: easing)?(?:$|[,;\n]))", " ", text)
    text = text.replace("pan and tilt", "pan tilt").replace("zoom and gobo", "beam")
    draft = _Draft(summary)
    for part in re.split(r"[,;\n]+(?: *and )?| and ", text):
        draft.parse(part)
    if not draft.lines:
        raise ValueError("Describe the timing to change.")
    # A preset resets the timer. Always apply it before specific edits.
    return {k: draft.lines[k] for k in sorted(draft.lines, key=lambda k: k != "preset")}


def suggest_timing(data, model, complete, model_error):
    summary = _summary(data["context"])
    brief = data["brief"].strip()
    rules = _rules(brief, summary)
    schema = {
        "type": "object", "additionalProperties": False, "required": list(rules),
        "properties": {k: {"type": "string", "pattern": "^" + v + "$"} for k, v in rules.items()},
    }
    template = "\n".join(k + " = " + v.replace("[.]", ".") for k, v in rules.items())
    response = complete({
        "model": model,
        "messages": [
            {"role": "system", "content": GUIDE + template},
            {"role": "user", "content": "Selection " + json.dumps(summary, separators=(",", ":"))
             + "\nBrief " + brief},
        ],
        "response_format": {"type": "json_schema", "json_schema": {
            "name": "timing_plan", "strict": True, "schema": schema,
        }},
        "reasoning_effort": "none", "temperature": 0.35, "max_tokens": 240 + len(rules) * 48,
        "stream": False,
    })
    if not isinstance(response, dict) or response.keys() != rules.keys():
        raise model_error("The model omitted or added a timing edit. Try a shorter brief.")
    for key, line in response.items():
        if not isinstance(line, str) or len(line) > 100 or not re.fullmatch(rules[key], line):
            raise model_error("The model changed a timing request. Review the values and timing windows.")
    return {"commands": [response[k] for k in rules]}
