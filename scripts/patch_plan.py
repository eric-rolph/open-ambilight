"""Constrained, selection-only patch drafts. No device or project access."""
import json
import re

PREFIX = "Patch v1\n"
GROUPS = {"truss", "wings", "center", "floor", "rim", "ambient"}
KINDS = {"strip", "moving_head", "spot", "ring", "matrix", "arch", "gable", "window", "tree", "pathway"}
# Keep the normal personality first for an unqualified model request.
FAMILIES = (
    (r"rivale(?: profile)?", ("rivale-42", "rivale-65")),
    (r"(?:proteus )?lucius", ("lucius-43", "lucius-68")),
    (r"vl[ -]?3600(?: profile)?(?: ip)?", ("vl3600-49", "vl3600-54")),
    (r"rogue[ -]r2x(?:[ -]wash)?", tuple(
        "rogue-r2x-wash-" + width for width in ("15", "17", "22", "23", "33", "33-ms", "54", "54-ms", "55", "56")
    )),
    (r"x4[ -]bar[ -]20", ("x4-bar-20-88", "x4-bar-20-89")),
    (r"jdc[ -]?1(?:[ -]easy)?", ("jdc1-easy-11",)),
    (r"strike[ -]array[ -]4", ("strike-array-4-1", "strike-array-4-4")),
)
CATALOG = {mode for _, family in FAMILIES for mode in family}
ORDER = ("mode", "patch", "label", "circuit", "circuits", "focus", "watts", "cable")
NUMBER = r"([0-9]{1,6}(?:\.[0-9]{1,3})?)"


def _unique(pairs):
    result = dict(pairs)
    if len(result) != len(pairs):
        raise ValueError("Duplicate field.")
    return result


def _summary(context):
    if not isinstance(context, str) or not context.startswith(PREFIX) or len(context) > 6000:
        raise ValueError("Use a Patch v1 selection summary.")
    try:
        data = json.loads(context[len(PREFIX):], object_pairs_hook=_unique)
    except (ValueError, RecursionError):
        raise ValueError("Invalid patch summary.") from None
    bounds = {"count": (1, 8192), "universe": (1, 32768), "channel": (1, 512),
              "universeCount": (0, 32768), "conflicts": (0, 8192)}
    if (not isinstance(data, dict) or set(data) != bounds.keys() | {"groups", "kinds", "modes"}
            or any(type(data[key]) is not int or not lo <= data[key] <= hi
                   for key, (lo, hi) in bounds.items())):
        raise ValueError("Check the selection count and patch addresses.")
    for key, allowed in (("groups", GROUPS), ("kinds", KINDS)):
        counts = data[key]
        if (not isinstance(counts, dict) or not counts.keys() <= allowed
                or any(type(n) is not int or n <= 0 for n in counts.values())
                or sum(counts.values()) != data["count"]):
            raise ValueError("Supply the groups and fixture kinds of the selection only.")
    modes = data["modes"]
    if (not isinstance(modes, list) or not all(isinstance(m, str) and m in CATALOG for m in modes)
            or len(set(modes)) != len(modes)):
        raise ValueError("Use distinct supported touring modes.")
    return data


def _mode(text, supported):
    # Never select a mode by channel count alone or use one from another family.
    if re.match(r"(?:replace|swap|change|switch|convert)\b", text):
        text = re.split(r" (?:with|to|for) ", text, maxsplit=1)[-1]
    matches = [(m, family) for pattern, family in FAMILIES
               for m in re.finditer(r"\b" + pattern + r"\b", text)]
    if len(matches) != 1:
        raise ValueError("Name one supported fixture model or catalog ID.")
    model, family = matches[0]
    suffix = text[model.end():].replace("16-bit", "").strip()
    width = re.match(r"-?([0-9]+)\b", suffix) or re.search(r"\b([0-9]+)[ -]?(?:ch|channels?)\b", text)
    extended = re.search(r"\b(?:extended|spixh|high resolution)\b", text)
    standard = re.search(r"\b(?:standard|spix)\b", text)
    if extended and (standard or len(family) == 1):
        raise ValueError("Specify one supported fixture personality.")
    mode = family[-1] if extended else family[0]
    if family[0] == "rogue-r2x-wash-15":
        ms = re.search(r"\bms\b", suffix)
        mode = "rogue-r2x-wash-" + (width[1] if width else "15") + ("-ms" if ms else "")
        if extended or (ms and standard) or mode not in family:
            raise ValueError("Specify the channel count and MS layout for the Rogue R2X Wash.")
    elif width:
        matching = next((m for m in family if m.endswith("-" + width[1])), None)
        if not matching or ((standard or extended) and matching != mode):
            raise ValueError("Check the requested channel count for this model.")
        mode = matching
    if mode not in supported:
        raise ValueError("That fixture mode is unavailable for this selection.")
    return mode


def _mode_requested(text):
    if re.match(r"(?:mode|convert|swap|replace|switch|personality|set (?:the )?mode)\b", text):
        return True
    # A mention of an existing fixture, e.g. "patch our Rivale units",
    # must not silently become a personality replacement.
    bare = r"(?:(?:ayrton|elation|chauvet(?: professional)?|glp(?: impression)?|vari-lite) )?"
    return any(re.match(bare + pattern + r"\b", text) or
               (re.match(r"(?:use|change|set|make|install)\b", text)
                and re.search(r"\b" + pattern + r"\b", text)) for pattern, _ in FAMILIES)


def _one(items, default, label):
    values = set(items)
    if len(values) > 1:
        raise ValueError("Specify one " + label + " for the selection.")
    return next(iter(values), default)


def _integer(values, default, label, lo, hi):
    n = _one((int(v) for v in values), default, label)
    if not lo <= n <= hi:
        raise ValueError(f"Choose a {label} from {lo} to {hi}.")
    return n


def _route(text, summary):
    # A packed address is one token. Keep cable lengths and channel widths
    # out of the address grammar, even in a combined selection draft.
    pairs = re.findall(r"(?<![\w.-])u?([0-9]+)[.:/]([0-9]{1,3})(?![.\w])", text)
    universes = [u for u, _ in pairs] + re.findall(r"\b(?:universe|u) *#?([0-9]+)\b(?![.])", text)
    channels = [c for _, c in pairs] + re.findall(r"\b(?:channel|ch|c) *#?([0-9]+)\b", text)
    if (re.search(r"(?<![\w.])[-+]?[0-9]+[.:/][0-9]", text) and not pairs
            or re.search(r"\b(?:universe|channel|gap|limit|from|at|patch) (?:of |to )?[+-][0-9]", text)
            or not universes and re.search(r"\b(?:re-?patch|patch) (?:(?:from|at) )?[0-9]+\b", text)):
        raise ValueError("Use a positive universe and channel, for example 3.001.")
    u = _integer(universes, summary["universe"], "universe", 1, 32768)
    c = _integer(channels, 1 if universes else summary["channel"], "channel", 1, 512)
    gaps = re.findall(r"\bgap (?:of )?([0-9]+)\b|\b([0-9]+)[ -]channels? (?:gap|spacing)\b|"
                      r"\b(?:leave|skip) ([0-9]+) (?:empty |spare |free )?channels?\b", text)
    limits = re.findall(r"\b(?:limit|max(?:imum)?)(?: (?:of|to))? ([0-9]+)\b|"
                        r"\b([0-9]+) (?:(?:fixtures|units|lights|starts) )?per universe\b", text)
    if (re.search(r"\b(?:gap|limit) (?:of |to )?[0-9]+\.[0-9]", text)
            or not gaps and re.search(r"\bgap\b", text) or not limits and re.search(r"\blimit\b", text)):
        raise ValueError("Use whole channel gaps and fixture limits.")
    gap = _integer((v for row in gaps for v in row if v), 0, "gap", 0, 511)
    limit = _integer((v for row in limits for v in row if v), 0, "limit", 0, 512)
    creative = re.search(r"\b(?:suggest|recommend|design|optimise|optimize|choose|best|efficient|tidy|"
                         r"neat|sensible|creative|clean|organize|organise|simplify|plan)\b", text)

    def select(options, fallback, label):
        selected = [key for key, words in options.items() if re.search(r"\b(?:" + words + r")\b", text)]
        return _one(selected, "(" + "|".join(options) + ")" if creative else fallback, label)

    policy = select({"pack": "pack|packed|sequential|contiguous",
                     "holes": "holes|fill (?:the )?(?:gaps|spaces)|first fit",
                     "preserve": "preserve|keep (?:existing |valid |good )+addresses|fix (?:only )?(?:collisions|conflicts)"},
                    "pack", "patch policy")
    order = select({"number": "number|numeric|fixture order|numerical",
                    "reverse": "reverse|backwards|descending",
                    "address": "address order|by address|existing order|(?:pack|holes|preserve) address",
                    "left": "left(?:[- ]to[- ]right)?|stage order",
                    "snake": "snake|serpentine|zig[- ]?zag"}, "number", "fixture order")
    grouping = select({"together": "together|combined", "separate": "separate|separately|by group|"
                       "each group|per group|split (?:by )?(?:position|groups)"}, "together", "grouping")
    return f"{u}[.]{c:03d} {policy} {order} gap {gap} limit {limit} {grouping}"


def _plain(value, length):
    value = value.strip().strip('"').strip()
    if not 1 <= len(value) <= length or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9 ._&'()-]*", value):
        raise ValueError("Use a short plain label or focus note starting with a letter or number.")
    return value.replace(".", "[.]").replace("(", "[(]").replace(")", "[)]")


def _measurement(part):
    patterns = {
        "watts": (r"(?:watts?|wattage|power|load)(?: per fixture)? (?:to |of )?" + NUMBER + r"(?: ?(?:w|watts?))?",
                  NUMBER + r" ?(?:w|watts?)"),
        "cable": (r"cable(?: length)? (?:to |of )?" + NUMBER + r"(?: ?(?:m|meters?|metres?))?",
                  NUMBER + r" ?(?:m|meters?|metres?) (?:of )?cable"),
    }
    for key, forms in patterns.items():
        for form in forms:
            m = re.fullmatch(r"(?:(?:assign|set|use|enter|record) )?(?:the )?" + form +
                             r"(?: each| per (?:fixture|unit|light))?", part)
            if m:
                if float(m[1]) > 100000:
                    raise ValueError("Keep the fixture measurement within 0–100000.")
                whole, _, fraction = m[1].partition(".")
                return key, str(int(whole)) + ("[.]" + fraction.rstrip("0") if fraction.rstrip("0") else "")
    return None


def _rules(brief, summary):
    if re.search(r"\b(?:hardware|output|enable|disable|arm|unmute|mute|activate|connect|disconnect|live|"
                 r"network|art[- ]?net|sacn|transmit|send|test|fire|launch|trigger|flash|blackout|delete|"
                 r"remove|select|unselected|other fixtures|(?:whole|entire) (?:show|rig)|fixtures? #?\d+)\b",
                 brief, re.IGNORECASE):
        raise ValueError("Use patch drafts for the current selection only. Live actions are unavailable.")
    rules = {}
    routing = []

    def add(key, expression):
        if key in rules or (key in ("circuits", "circuit") and ("circuits" in rules or "circuit" in rules)):
            raise ValueError("Use each patch edit once for the selection.")
        rules[key] = key + " " + expression

    for raw in re.split(r"[,;\r\n]+|[.!?](?=\s|$)|\s+(?:and )?then\s+|\s+and\s+(?="
                        r"(?:use|assign|set|change|swap|replace|mode|label|rename|name|circuits?|focus|"
                        r"watts?|power|cable|patch|re-?patch|readdress|pack|route|leave|limit|"
                        r"suggest|recommend|design|optimi[sz]e|separate|[0-9]+)\b)", brief, flags=re.IGNORECASE):
        part = " ".join(raw.split())
        part = re.sub(r"^(?:and |then |please )+", "", part, flags=re.IGNORECASE)
        if not part:
            continue
        text = part.lower()
        reading = _measurement(text)
        if reading:
            add(*reading)
            continue
        label = re.fullmatch(r"(?:label|rename|name)(?: (?:them|these|the selection|the selected fixtures))?"
                             r"(?: (?:as|to|prefix|with prefix))? (.+)", part, re.IGNORECASE)
        circuit = re.fullmatch(r"(?:(?:assign|use|set|group by) )?(?:the |a |a new )?circuits?(?: prefix| named)?"
                               r"(?: (?:as|to))? (.+?)(?: every ([0-9]+)(?: fixtures?| units?)?)?", part, re.IGNORECASE)
        focus = re.fullmatch(r"(?:set )?focus(?: notes?)?(?: (?:as|to))? (.+)", part, re.IGNORECASE)
        if label:
            add("label", _plain(label[1], 64))
        elif circuit:
            name = _plain(circuit[1], 64)
            if circuit[2]:
                every = _integer([circuit[2]], 1, "circuit size", 1, 8192)
                add("circuits", f"{name} every {every}")
            elif re.search(r"\bcircuits\b|\bevery\b", text):
                raise ValueError("Provide a circuit prefix and explicit fixture count, for example LX every 6.")
            else:
                add("circuit", name)
        elif focus:
            add("focus", _plain(focus[1], 120))
        elif re.search(r"\b(?:watts?|wattage|load|power|cables?|amps?|voltage|rating)\b",
                       re.sub(r"\bcable (?:runs|routing)\b", "", text)):
            raise ValueError("Give explicit watts per fixture or cable length in meters. No inferred ratings.")
        elif re.search(r"\b(?:never|without|do not|don't|avoid|except|no)\b", text):
            raise ValueError("List only the patch edits to draft.")
        elif _mode_requested(text):
            add("mode", _mode(text, summary["modes"]))
        else:
            routing.append(text)
    if routing:
        text = " ".join(routing)
        if not re.search(r"\b(?:re-?patch|patch|readdress|assign addresses|route|addressing|pack|"
                         r"fill (?:the )?(?:holes|gaps)|fix (?:only )?(?:conflicts|collisions))\b", text):
            raise ValueError("Specify a fixture mode, patch, label, circuit, focus note, watts or cable length.")
        add("patch", _route(text, summary))
    if not rules:
        raise ValueError("Describe a change for the selected fixtures.")
    return {key: rules[key] for key in ORDER if key in rules}


def suggest_patch(data, model, complete, model_error):
    """Called only after the shared planner checks the task and request size."""
    summary = _summary(data["context"])
    brief = data["brief"].strip()
    rules = _rules(brief, summary)
    # Constrain each verb separately. An array of alternatives would still
    # allow a model to repeat one edit and silently omit another required one.
    schema = {"type": "object", "additionalProperties": False,
              "properties": {key: {"type": "string", "pattern": "^" + rule + "$"}
                             for key, rule in rules.items()}, "required": list(rules)}
    template = "\n".join(rule.replace("[.]", ".").replace("[(]", "(").replace("[)]", ")")
                         for rule in rules.values())
    prompt = (
        "Draft patch desk edits for human review. Only the selected fixtures are in scope. "
        "Return one field per requested edit. Include the verb at the start of each value. Never add fixture numbers, "
        "network actions, output control or extra edits. Preserve every fixed word and number. "
        "Only for parenthesized alternatives separated by | choose ONE option and omit parentheses. "
        "Favor preserve for existing conflicts, holes for compact reuse, pack for a new contiguous plot. "
        "Choose snake for alternating rows, left for stage order, number for normal fixture order, "
        "address to keep prior patch order. Separate position groups for independent trusses or towers. "
        "Electrical details are supplied by the operator only. Never infer ratings or cable lengths.\n" + template
    )
    response = complete({
        "model": model,
        "messages": [{"role": "system", "content": prompt},
                     {"role": "user", "content": "Selection " + json.dumps(summary, separators=(",", ":"))
                      + "\nBrief " + brief}],
        "response_format": {"type": "json_schema", "json_schema": {
            "name": "patch_plan", "strict": True, "schema": schema,
        }},
        "reasoning_effort": "none", "temperature": 0.1, "max_tokens": 600, "stream": False,
    })
    if not isinstance(response, dict) or response.keys() != rules.keys():
        raise model_error("The model omitted or added a patch edit. Try a shorter brief.")
    for verb, line in response.items():
        if not isinstance(line, str) or len(line) > 240 or not re.fullmatch(rules[verb], line):
            raise model_error("The model changed the requested patch. Check the fields and try again.")
    return {"commands": [response[verb] for verb in rules]}
