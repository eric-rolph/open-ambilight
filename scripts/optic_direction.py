"""Select from a single offered optical wheel. Studio validates the actual rig."""
import json
import re

if __package__:
    from .arc_plan import SECTIONS, METRICS, _int, _number
else:
    from arc_plan import SECTIONS, METRICS, _int, _number

KEYS = {"task", "brief", "section", "bpm", "duration", "music", "current", "wheel", "family",
        "choices", "drive", "stepped"}
WHEELS = ("indexedGobo", "fixedGobo", "secondGobo", "prism1", "prism2")
INTENTS = ("reveal", "punctuate", "suspend", "widen", "echo", "clear")
GUIDE = """Direct one optical wheel for a concert cue. Use only the positions offered in the list.
Slot 0 opens the wheel. A stationary look uses rest at 0, index sets an orientation from 0 to 100,
and forward or reverse is continuous rotation at 1 to 100 percent. Read the brief first.
Choose a concrete insert when an image or motion is requested. Relate motion to the supplied
musical features, which may include estimates. Leave space in a quiet passage.
Choose an intent and the musical feature influencing your choice. Never issue raw device commands."""


def _validate(data):
    if (set(data) != KEYS or data["wheel"] not in WHEELS or data["task"] != "wheel"
            or not isinstance(data["brief"], str) or not 1 <= len(data["brief"].strip()) <= 1600
            or re.search(r"[\x00-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff]", data["brief"])
            or data["section"] not in SECTIONS or not _number(data["bpm"], 40, 240)
            or not _number(data["duration"], 0.000001, 86400)
            or type(data["drive"]) is not bool or type(data["stepped"]) is not bool
            or data["stepped"] and not data["drive"]
            or data["wheel"] == "fixedGobo" and data["drive"]
            or data["family"] != ("prism" if data["wheel"].startswith("prism") else "gobo")
            or not isinstance(data["current"], str) or not re.fullmatch(
                r"patch|macro(?:[1-9]|1[0-6])|\d{1,2}(?:@(?:index|(?:step)?(?:forward|reverse))\d{1,3})?", data["current"])
            or not isinstance(data["music"], dict) or set(data["music"]) != set(METRICS)
            or not all(_int(v, -100 if k == "rise" else 0, 100) for k, v in data["music"].items())
            or not isinstance(data["choices"], list) or not 2 <= len(data["choices"]) <= 12):
        raise ValueError("Check the selected wheel, brief and musical context.")
    slots = []
    for item in data["choices"]:
        if (not isinstance(item, dict) or set(item) != {"slot", "mask", "label"}
                or item["slot"] != str(len(slots))
                or item["mask"] not in ("", "open", "dots", "petals", "iris", "prism", "bars")
                or not isinstance(item["label"], str) or not 1 <= len(item["label"]) <= 80
                or not item["label"].isprintable()):
            raise ValueError("Choose positions on the listed wheel.")
        slots.append(item["slot"])
    return slots


def _options(data, slots):
    text = " ".join(data["brief"].casefold().split())
    motion = ["rest", "index", "forward", "reverse"] if data["drive"] else ["rest"]
    if data["stepped"]:
        motion += ["stepforward", "stepreverse"]
    # Resolve literal position and drive pins before a small model interprets mood.
    pins = set(re.findall(r"\b(?:slot|position)\s*#?([0-9]{1,3})\b", text))
    directions = set(re.findall(r"\b((?:step(?:ped)? )?(?:reverse|forward)|index)\b", text))
    direct = not re.search(r"\b(?:not|no|never|avoid|instead|without|don't|don’t)\b", text)
    if direct and len(pins) == 1:
        pin = pins.pop()
        if pin not in slots:
            raise ValueError("That slot is unavailable on the selected wheel.")
        slots = [pin]
    speed = None
    if direct and len(directions) == 1:
        pin = directions.pop()
        direction = pin.replace("stepped ", "step").replace("step ", "step")
        if direction not in motion or slots == ["0"]:
            raise ValueError("That motion is unavailable on this wheel or slot.")
        motion = [direction]
        slots = [v for v in slots if v != "0"]
        amount = re.search(r"\b" + re.escape(pin) + r"(?: (?:at|to))? (\d{1,3})\s*(?:%|percent\b)", text)
        if amount:
            speed = int(amount[1])
            if not _int(speed, 0 if direction == "index" else 1):
                raise ValueError("Use a supported motor percentage.")
    if slots == ["0"]:
        motion = ["rest"]
    if motion == ["rest"]:
        speed = 0
    return slots, motion, speed


def suggest_wheel(data, model, complete, model_error):
    slots, motion, speed = _options(data, _validate(data))
    fields = {
        "slot": {"type": "string", "enum": slots},
        "direction": {"type": "string", "enum": motion},
        "amount": {"type": "integer", "enum": [speed]} if speed is not None else
                  {"type": "integer", "minimum": 0, "maximum": 100},
        "intent": {"type": "string", "enum": list(INTENTS)},
        "signal": {"type": "string", "enum": METRICS},
    }
    schema = {"type": "object", "properties": fields, "required": list(fields), "additionalProperties": False}
    response = complete({
        "model": model, "messages": [{"role": "system", "content": GUIDE},
                                     {"role": "user", "content": json.dumps(data, separators=(",", ":"))}],
        "response_format": {"type": "json_schema", "json_schema": {
            "name": "optical_direction", "strict": True, "schema": schema}},
        "temperature": .35, "reasoning_effort": "none", "stream": False, "max_tokens": 190,
    })
    if (not isinstance(response, dict) or set(response) != set(fields)
            or any(response[k] not in fields[k]["enum"] for k in ("slot", "direction", "intent", "signal"))
            or not _int(response["amount"], 0, 100)
            or speed is not None and response["amount"] != speed
            or response["direction"] == "rest" and response["amount"]
            or response["direction"] != "rest" and response["slot"] == "0"
            or response["direction"] not in ("rest", "index") and not response["amount"]):
        raise model_error("The suggestion does not fit the selected wheel. Previous edits kept.")
    return response
