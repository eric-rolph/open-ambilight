"""Translate Classic's hosted cue sheets into Studio section scores, locally."""

import colorsys
import hashlib
import json
import math
import re

ID = "cue_worker"
ENV = "OPEN_AMBILIGHT_CUE_WORKER_URL"
DEFAULT_MODEL = "@cf/meta/llama-3.1-8b-instruct-fast"
SCOPE_ERROR = "The cue worker scores sections only. Choose a fallback for individual cues and editing."


def _clean(text, limit):
    # Avoid sending links or file paths pasted into the creative brief.
    text = re.sub(r"(?i)(?:\w+://|[a-z]:[\\/]|\\\\|(?<!\w)/)\S+", " ", text)
    return " ".join(text.split())[:limit]


def request(model, prompt):
    # Keep playback metadata, music analysis, prior scores and equipment here.
    # Studio appends continuity and stem notes to the user-authored brief.
    brief = re.split(
        r' Develop the next act from "| Section peaks 0-9 ',
        " " + prompt["brief"],
        maxsplit=1,
    )[0]
    mood = _clean(prompt["style"], 96)
    if prompt["bpm"]:
        mood += f" · {round(prompt['bpm'])} BPM"
    body = {
        "artist": "",
        "mood": mood,
        "directive": _clean(brief, 800),
        "model": model,
        "compactness": "balanced",
        "customPrompt": "",
        "forceRefresh": False,
    }
    # Classic caches by title. Different instructions, model or variation
    # must not accidentally select the previous sheet. Never hash the title.
    key = json.dumps([body, prompt["variation"]], sort_keys=True).encode()
    return {**body, "track": "Studio sketch " + hashlib.sha256(key).hexdigest()[:16]}


# Aliases used by Classic. Two distinct drop cues can inform the first
# release and the later finale. A single drop gets a local reprise instead.
_ALIASES = {
    "verse": "groove",
    "chorus": "drop",
    "climax": "drop",
    "bridge": "breakdown",
}
_PALETTES = {  # Classic named colors when no custom triplet is supplied
    "red_rocks": "FF4D1A 25186B FFCF70",
    "cyber_laser": "00F0FF 7C00FF FFFFFF",
    "odesza_gold": "FFB326 1449A8 FF5C7C",
    "bass_temple": "39FF14 6B00D7 E8FFFF",
    "blood_tungsten": "FF1224 FFB86B C7D9FF",
    "outrun_neon": "FF008C 00D9FF FFD43B",
    "arctic_beam": "66D9FF 1D4ED8 FFFFFF",
    "molten_solar": "FF2400 FF9500 FFF5D6",
    "emerald_forest": "00E676 0B4F4A FFD166",
    "royal_velvet": "9D4EDD F72585 FFE5EC",
    "acoustic_hearth": "FF9436 7F3314 FFE1B5",
    "festival_prism": "00F5D4 FF2E93 FEE440",
}
# Section, preferred related section, name, movement options, dimmer and speed limits.
_LOOKS = {
    "intro": (
        "breakdown",
        "Prelude",
        "aurora wash constellation sweep fan",
        10,
        48,
        2,
        9,
    ),
    "groove": (
        "build",
        "Pulse",
        "pulse pixels mirror cascade radial sweep",
        40,
        79,
        6,
        16,
    ),
    "build": ("groove", "Ascent", "cascade vortex tunnel mirror fan", 60, 99, 8, 25),
    "suspense": ("build", "Stillness", "constellation wash pulse radial", 8, 18, 2, 9),
    "drop": ("finale", "Impact", "impact tunnel fan vortex rainbow", 80, 100, 10, 30),
    "breakdown": (
        "intro",
        "Drift",
        "wash spark aurora constellation sweep",
        20,
        55,
        2,
        11,
    ),
    "finale": (
        "drop",
        "Crescendo",
        "rainbow vortex cascade fan mirror tunnel",
        80,
        100,
        10,
        30,
    ),
    "outro": ("breakdown", "Afterglow", "spark wash constellation aurora", 8, 32, 2, 9),
}
_PHASERS = {
    "squeeze_fanout": "fan",
    "melody_comet": "sweep",
    "truss_rocket": "cascade",
    "daft_matrix": "pixels",
    "bpm_chase": "cascade",
    "kick_shockwave": "impact",
    "bass_clash": "radial",
    "color_bump": "pulse",
    "vocal_ribbons": "aurora",
    "orchestral_swell": "wash",
    "firework_bursts": "spark",
    "psychedelic_prism": "rainbow",
}


def _number(value, low, high):
    if (
        type(value) not in (float, int)
        or not low <= value <= high
        or not math.isfinite(value)
    ):
        raise ValueError
    return value


def _palette(item):
    values = item.get("customPalette")
    if values is None:
        return _PALETTES.get(item.get("palette"), "").split()
    if not isinstance(values, list) or len(values) != 3:
        raise ValueError
    if any(
        not isinstance(c, str) or not re.fullmatch(r"#[0-9a-fA-F]{6}", c)
        for c in values
    ):
        raise ValueError
    return [c[1:].upper() for c in values]


def _rgb(color):
    return tuple(bytes.fromhex(color))


def _develop(colors, index):
    # For repeated palettes preserve the first pigment and shape its shadow
    # and highlight. Neutral source material stays neutral.
    def mix(color, target, amount):
        return "".join(
            f"{round(v * (1 - amount) + target * amount):02X}" for v in _rgb(color)
        )

    a, b, c = colors
    return [
        mix(a, 0, 0.12 + index * 0.09),
        mix(b, 146, 0.24 + index * 0.06),
        mix(c, 255, 0.23 + index * 0.075),
    ]


def _hue(color):
    hue, saturation, value = colorsys.rgb_to_hsv(*(v / 255 for v in _rgb(color)))
    if saturation < 0.14 or value < 0.06:
        return "Pearl" if value > 0.5 else "Slate"
    return "Crimson Amber Gold Lime Emerald Mint Cyan Azure Indigo Violet Magenta Rose".split()[
        round(hue * 12) % 12
    ]


def score(model, prompt, packet):
    """Consume only finite numbers, colors and allowlisted tokens. Never forward commands."""
    if (
        packet.get("model", model) != model
        or type(packet.get("cached", False)) is not bool
    ):
        raise ValueError
    sheet = packet.get("cueSheet", packet)
    cues = sheet["cues"]
    if not isinstance(cues, list) or not 1 <= len(cues) <= 32:
        raise ValueError
    base = _palette(sheet)
    slots = {}
    for row in sorted(cues, key=lambda c: _number(c.get("atSec", 0), 0, 86400)):
        section = row["section"].lower().strip()
        scene = _ALIASES.get(section, section)
        if scene not in _LOOKS:
            continue
        colors = _palette(row) or base
        if not colors:
            continue
        if scene == "drop" and "drop" in slots:
            scene = "finale"
        slots[scene] = row, colors
    if len(slots) < 2:
        raise ValueError
    result = {}
    used = set()
    leads = {}
    moves = {}
    adapted = 0
    for i, (scene, (related, noun, effects, lo, hi, slow, fast)) in enumerate(
        _LOOKS.items()
    ):
        row, colors = slots.get(scene, slots.get(related, next(iter(slots.values()))))
        if scene not in slots or len(set(colors)) < 3 or tuple(colors) in used:
            adapted += 1
            colors = _develop(colors, i)
            if len(set(colors)) < 3 or tuple(colors) in used:
                # Even a single black/white pigment gets three distinct stops.
                anchor = colors[0]
                for n in range(9):
                    colors = _develop([anchor] * 3, (i + n) % 9)
                    if tuple(colors) not in used:
                        break
        used.add(tuple(colors))
        allowed = effects.split()
        suggestion = _PHASERS.get(row.get("phaser"))
        if scene == "finale":
            allowed = [effect for effect in allowed if effect != moves["drop"]]
        effect = suggestion if scene in slots and suggestion in allowed else allowed[0]
        groups = row.get("groups", [])
        if not isinstance(groups, list):
            raise ValueError
        roles = prompt["roles"]
        candidates = [r for r in roles if r in groups] or roles
        rig = prompt.get("equipment", {})
        if scene == "finale" and len(roles) > 1:
            different = [r for r in roles if r != leads["drop"]]
            candidates = [r for r in candidates if r in different] or different
        if effect == "pixels" and rig:
            pixels = [r for r in roles if rig[r].get("pixels")]
            if pixels:
                candidates = pixels
            else:
                effect = "pulse"
        if effect in {"sweep", "fan", "vortex", "tunnel", "mirror"} and rig:
            movers = [r for r in candidates if rig[r].get("pan") or rig[r].get("tilt")]
            if movers:
                candidates = movers
            else:
                effect = {
                    "intro": "wash",
                    "groove": "pulse",
                    "build": "cascade",
                    "drop": "impact",
                    "breakdown": "spark",
                    "finale": "rainbow"
                    if moves.get("drop") != "rainbow"
                    else "cascade",
                }[scene]
        lead = candidates[i % len(candidates)]
        leads[scene], moves[scene] = lead, effect
        strength = _number(row.get("contrast", 0.6), 0, 1)
        speed = _number(row.get("speed", 1), 0, 3)
        level = round(lo + (hi - lo) * strength)
        pace = round(slow + (fast - slow) * min(1, speed / 2))
        result[scene] = (
            f"{_hue(colors[0])} {noun} {' '.join(colors)} {effect} {lead} {level:02d} {pace:02d}"
        )
    source = "Cached worker" if packet.get("cached") else "Worker"
    return {
        **result,
        "title": f"{result['intro'].split()[0]} to {result['finale'].split()[0]}",
        "story": f"{source} cues informed {len(slots)} sections. Studio arranged eight looks, "
        f"including {8 - len(slots)} inferred sections and {adapted} adapted palettes. Timing stays local.",
    }
