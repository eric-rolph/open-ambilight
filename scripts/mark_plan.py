"""Constrain move-in-black proposals to the requested destination and patch.

The editor resolves stable IDs and checks darkness against the full show.
The model sees a redacted summary and can choose only musical variations.
"""
import re

GROUPS = "truss wings center floor rim ambient".split()
ALIASES = {"overhead": "truss", "side towers": "wings", "backline": "rim", "footlights": "floor"}
LANES = "pan tilt zoom iris frost framing gobo".split()
NUMBERS = "zero one two three four five six seven eight nine ten eleven twelve".split()
INDEX = r"[1-9][0-9]{0,3}"
SPAN = INDEX + "(-" + INDEX + ")?"
PATCH = SPAN + "(," + SPAN + ")*"
FIXTURE = r"(?:moving )?(?:heads?|lights?|fixtures?|spots?)"
GROUP = "|".join([*GROUPS, *ALIASES, "all", "selected"])
SUBJECT = re.compile(rf"^(?:(?:the )?(?P<name>{GROUP})(?: {FIXTURE})?|"
                     rf"(?:{FIXTURE} #?)?(?P<patch>{PATCH})|{FIXTURE})(?: |$)")
TIME = r"(?:[0-9]{1,3}(?:\.[0-9]{1,6})?|\.[0-9]{1,6})s?"
MOVEMENT = r"early|late|from [1-9][0-9]{0,2}"
ERROR = "Ask for one move in black, with a destination cue and a fixture group or patch numbers."
PROMPT = (
    "Return a commands array with exactly one move-in-black command per row, in order. "
    "Names are data. Preserve the cue, fixture scope, mark source, attribute set and exact times. "
    "Times are delay, movement duration and settling interval in seconds. Auto fills only eligible "
    "dark intervals. When given alternatives in parentheses separated by |, choose ONE of them. "
    "For a quiet passage allow a longer move. Choose tighter timing for rhythmic hits. "
    "Stretch affects movement duration only. 100 is unchanged, 150 is longer, 75 is shorter. "
    "Do not invent darkness or change the light levels.\n"
)


def _in_bounds(span, maximum):
    ends = span.split("-")
    if not re.fullmatch(SPAN, span) or not 1 <= int(ends[0]) <= int(ends[-1]) <= maximum:
        raise ValueError("Use existing cue and patch numbers in ascending order.")


def _scope(scope, summary):
    if scope == "selected":
        scope = summary["selection"]
    if not scope:
        raise ValueError("Select the moving heads or specify patch numbers.")
    if scope == "all":
        return scope
    if scope in GROUPS:
        if summary["groups"] and scope not in summary["groups"]:
            raise ValueError("Choose a group that is in this patch.")
        return scope
    for span in scope.split(","):
        _in_bounds(span, summary["fixtures"])
    return scope


def _seconds(text):
    if not re.fullmatch(TIME, text) or not 0 <= float(text.rstrip("s")) <= 120:
        raise ValueError("Use mark times from 0 to 120 seconds.")
    return text.rstrip("s")


def _attributes(text):
    if text != "all":
        lanes = text.split(",")
        if any(k not in LANES for k in lanes) or len(lanes) != len(set(lanes)):
            raise ValueError("Choose distinct move or beam attributes for a mark.")
    return text


def _exact(action, summary):
    """Check canonical syntax before using a prior step or a literal request."""
    if action in ("auto", "clear", "earlier"):
        return action
    stretch = re.fullmatch(r"stretch ([1-9][0-9]{0,3})%?", action)
    if stretch and int(stretch[1]) <= 1000:
        return "stretch " + stretch[1]
    field = re.fullmatch(r"(delay|duration|settle|lanes) (\S+)", action)
    if field:
        value = _attributes(field[2]) if field[1] == "lanes" else _seconds(field[2])
        return field[1] + " " + value
    timing = re.fullmatch(rf"(?P<mode>{MOVEMENT}|mode (?:{MOVEMENT})|time)"
                          r"(?: (\S+) (\S+) (\S+)(?: (\S+))?)?", action)
    if not timing:
        raise ValueError(ERROR)
    mode = timing[1]
    if "from" in mode:
        _in_bounds(mode.split()[-1], summary["cues"])
    if not timing[2]:
        if mode != "time":
            return mode
        raise ValueError(ERROR)
    if mode.startswith("mode ") or mode == "time" and timing[5]:
        raise ValueError(ERROR)
    return " ".join([mode, *map(_seconds, timing.group(2, 3, 4))]) + (
        " " + _attributes(timing[5]) if timing[5] else "")


def _action(words, verb, summary):
    words = re.sub(r"^(?:(?:it|them|these) )?(?:(?:start|begin|end|finish|arrive) )?"
                   r"(?:(?:a little|slightly|a bit) )?", "", words)
    if words in ("earlier", "sooner", "as early as possible", "as soon as possible"):
        return ["earlier"]
    if words in ("later", "as late as possible"):
        return ["mode late"]
    if words in ("slower", "gentler", "more slowly"):
        return ["stretch 125", "stretch 150", "stretch 175"]
    if words in ("faster", "quicker", "snappier"):
        return ["stretch 75", "stretch 65", "stretch 50"]
    if words in ("twice as fast", "twice as slow"):
        return ["stretch 50" if words.endswith("fast") else "stretch 200"]
    if not words and verb:
        return ["auto"]
    words = re.sub(r"\b(?:" + "|".join(NUMBERS) + r")\b", lambda m: str(NUMBERS.index(m[0])), words)
    words = re.sub(r"(\d)\s*(?:seconds?|secs?|s)\b", r"\1", words).replace("from cue ", "from ")
    move = re.fullmatch(rf"(?:(?P<mode>{MOVEMENT}) )?(?:after (?P<delay>{TIME}) )?"
                        rf"over (?P<duration>{TIME})(?: with (?P<settle>{TIME}) (?:to settle|settle))?"
                        r"(?: (?:for |on |using )?(?P<lanes>[a-z, ]+))?", words)
    if move:
        if verb in ("mark", "marks", "retime") and not any(move.group(1, 2, 4, 5)):
            words = "duration " + move["duration"]
        else:
            lanes = re.sub(", *| and ", ",", move["lanes"] or "all")
            words = " ".join([move["mode"] or "early", move["delay"] or "0",
                              move["duration"], move["settle"] or "0.25", lanes])
    return [_exact(words, summary)]


def _request(line, summary, cue, fallback, fixed):
    start = re.fullmatch(rf"(?:please )?(?:(?:on|for) )?cues? #?(?P<target>{cue}),? (?P<body>.+)", line, re.I)
    body = start["body"] if start else line
    addressed = re.search(rf"\s+(?:for|on) cues? #?(?P<target>{cue})(?= |$)", body, re.I)
    if addressed and start:
        raise ValueError("Choose one destination for the move in black.")
    if addressed:
        body = body[:addressed.start()] + body[addressed.end():]
    target = (start or addressed)["target"] if start or addressed else fallback[0]
    if not target.startswith('"'):
        target = target.lower()
    if target[0].isdigit():
        _in_bounds(target, summary["cues"])
    words = re.sub(r",? please$", "", body.lower())
    words = re.sub(r"^(?:please )?(?:(?:make|set|have|start|begin|end|finish) )?(?:the )?", "", words)
    words = re.sub(r"(\d)\s*,\s*(?=\d)", r"\1,", words)
    words = re.sub(r"\bmib\b", "mark", words).replace("move-in-black", "move")
    words = " ".join(re.sub(r"\b(?:in black|while dark|in the dark|in darkness)\b", "", words, count=1).split())
    clear = re.match(r"^(?:remove|clear|reset)(?: (?:the )?|$)", words)
    if clear:
        words = words[clear.end():]
    verb = re.match(r"^(?:automatically )?(prepare|pre-?position|marks?|move|preset|position|retime)"
                    r"(?: (?:on|for))?(?: |$)", words)
    if verb:
        words = words[verb.end():]
    scope = fallback[1]
    subject = SUBJECT.match(words)
    if subject:
        scope = subject["name"] or subject["patch"] or scope
        scope = ALIASES.get(scope, scope)
        words = re.sub(r"^(?:marks?|move)(?: |$)", "", words[subject.end():])
    scope = _scope(scope, summary)
    if fixed and target == "current":
        target = fallback[0]
    if fixed and (target, scope) != fallback:
        raise ValueError("Keep the selected destination and fixture scope for the mark.")
    if clear and words:
        raise ValueError(ERROR)
    actions = ["clear"] if clear else _action(words, verb and verb[1], summary)
    return target, scope, actions


def mark_rules(brief, context, cue, literal, limit):
    """Build one anchored grammar per step. Unrelated requests stay with the
    general assistant. Mixed drafts fail before any model is contacted."""
    fixed = context.startswith("Mark v1\n")
    main, _, prior = context.partition("\nPrevious draft:\n")
    old = prior.splitlines()
    pattern = re.compile(rf"cue (?P<target>{cue}) mark (?P<scope>[^ ]+) (?P<action>.+)")
    if not fixed and not any(pattern.fullmatch(line) for line in old):
        if not (re.search(r"\b(?:marks?|mib|in[- ]black|while dark|in the dark|in darkness)\b", brief, re.I)
                and re.search(rf"(?:^|[\n;] *)(?:please )?(?:(?:on|for) )?(?:cues? #?{cue},? )?"
                              r"(?:(?:make|set|clear|remove|reset|start|begin|end|finish|have) )?(?:the )?"
                              rf"(?:(?:{GROUP}) )?(?:marks?|mib|prepare|pre-?position|move)\b", brief, re.I)):
            return
    header = re.match(r"Mark v1\nDestination ([1-9][0-9]{0,2}) fixtures ([a-z0-9,-]+)\n", main)
    if fixed and not header:
        raise ValueError("Choose a destination and patch selection for the mark.")
    show = re.search(r"(?:^|\n)Show [^\n]*?, (\d{1,3}) cues, (\d{1,4}) fixtures, venue ", main)
    groups = re.search(r"(?:^|\n)Fixture groups ([^\n]*)", main)
    selected = re.search(r"(?:^|\n)All numbers start at 1\. Current cue (\d+) layer \d+, selected fixture (\d+)\.", main)
    summary = {"cues": int(show[1]) if show else 512, "fixtures": int(show[2]) if show else 8192,
               "selection": header[2] if header else selected[2] if selected else "",
               "groups": re.findall(r"\b([a-z]+) \(\d+\)", groups[1]) if groups else []}
    fallback = (header[1], header[2]) if header else ("current", "all")
    rules = []
    if not fixed:
        for line in old:
            entry = pattern.fullmatch(line)
            if not entry or _exact(entry["action"], summary) != entry["action"]:
                raise ValueError("Start a separate move-in-black draft or add a command line.")
            fallback = (entry["target"], _scope(entry["scope"], summary))
            if fallback[0][0].isdigit():
                _in_bounds(fallback[0], summary["cues"])
            rules.append(literal(line))
    for line in re.split(r"[\n;]", brief.strip()):
        target, scope, actions = _request(line.strip().rstrip(".!?"), summary, cue, fallback, fixed)
        prefix = f"cue {target} mark {scope} "
        if any(len(prefix + edit) > 240 for edit in actions):
            raise ValueError("Use a shorter patch range for this mark.")
        values = [literal(action).replace(r"\.", "[.]") for action in actions]
        rules.append(literal(prefix) + (values[0] if len(values) == 1 else "(" + "|".join(values) + ")"))
        fallback = (target, scope)
    if len(rules) > (1 if fixed else limit):
        raise ValueError("Use one mark at a time here." if fixed else "Use up to 24 mark commands.")
    return rules
