"""Local-first lighting director with optional per-tab model connections."""
import colorsys
import hashlib
import json
import os
import re
import subprocess
import sys
import threading
import time
from http.client import HTTPConnection, HTTPException
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HOST, PORT = "127.0.0.1", 5193
ORIGIN = f"http://{HOST}:5191"
MODEL = os.environ.get("OPEN_AMBILIGHT_MODEL", "qwen2.5-3b-instruct")
DETAILED_MODEL = "thinkingmachines/inkling-2-mini"
SCENES = "intro groove build suspense drop breakdown finale outro".split()
ROLES = "truss wings center rim ambient floor".split()
EFFECTS = "rainbow aurora tunnel fan cascade mirror vortex constellation impact radial sweep pixels pulse spark wash".split()
MAX_BODY = 65536

# Read only a Spotify.exe main window title. WinRT is optional and supplies
# timing only. One helper per active Studio server, not a shell per request.
_SPOTIFY_READER = r"""
$ErrorActionPreference='Stop'
$owner=[Diagnostics.Process]::GetProcessById(__STUDIO_PID__)
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$manager=$null
try {
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  $cls=[Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager,Windows.Media.Control,ContentType=WindowsRuntime]
  $asTask=[System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetParameters().Count -eq 1 -and
    $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
  } | Select-Object -First 1
  $task=$asTask.MakeGenericMethod($cls).Invoke($null,@($cls::RequestAsync()))
  if ($task.Wait(850)) {$manager=$task.Result}
} catch {}
while (-not $owner.HasExited) {
  $result=@{track='';timeline=$false}
  foreach ($app in [Diagnostics.Process]::GetProcessesByName('Spotify')) {
    try {
      if ($app.MainWindowHandle -eq [IntPtr]::Zero) {continue}
      $title=$app.MainWindowTitle.Trim()
      if ($title -match '^.+ [-–—] .+$') {$result.track=$title; break}
    } catch {} finally {$app.Dispose()}
  }
  if ($result.track -and $manager) {
    try {
      foreach ($session in $manager.GetSessions()) {
        if ($session.SourceAppUserModelId -notmatch '^(Spotify(?:\.exe)?|SpotifyAB\.SpotifyMusic_[A-Za-z0-9]+!Spotify)$') {continue}
        $t=$session.GetTimelineProperties()
        $p=$session.GetPlaybackInfo()
        $d=($t.EndTime - $t.StartTime).TotalSeconds
        $s=($t.Position - $t.StartTime).TotalSeconds
        $playing=$p.PlaybackStatus -eq 'Playing'
        if ($playing) {
          $elapsed=([DateTimeOffset]::UtcNow - $t.LastUpdatedTime).TotalSeconds
          if ($elapsed -ge 0 -and $elapsed -lt $d) {$s += $elapsed}
        }
        if ($d -gt 0 -and $s -ge 0 -and $s -le ($d+1)) {
          $result.duration=$d; $result.position=[Math]::Min([double]$d,[double]$s)
          $result.playing=$playing; $result.timeline=$true
          break
        }
      }
    } catch {}
  }
  [Console]::WriteLine(($result | ConvertTo-Json -Compress))
  Start-Sleep -Milliseconds 750
}
"""


def start_reader():
    if sys.platform != "win32":
        raise OSError("Spotify title detection requires Windows.")
    return subprocess.Popen(
        ["powershell.exe", "-NoProfile", "-NonInteractive", "-NoLogo", "-Command",
         _SPOTIFY_READER.replace("__STUDIO_PID__", str(os.getpid()))],
        stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
        creationflags=subprocess.CREATE_NO_WINDOW, encoding="utf-8",
    )


class SpotifyTimeline:
    def __init__(self, start=start_reader, clock=time.monotonic):
        self.start, self.clock = start, clock
        self.lock = threading.Condition()
        self.proc = self.latest = None
        self.last_request = self.updated = 0

    def _collect(self, proc):
        try:
            with proc.stdout as output:
                for line in output:
                    data = json.loads(line)
                    with self.lock:
                        if self.proc is not proc:
                            break
                        self.latest = data
                        self.updated = self.clock()
                        self.lock.notify_all()
        except (OSError, ValueError):
            pass
        finally:
            with self.lock:
                if self.proc is proc:
                    self._close()

    def _close(self):
        proc, self.proc = self.proc, None
        self.latest = None
        self.lock.notify_all()
        if proc is not None and proc.poll() is None:
            proc.terminate()
            try:
                proc.wait(timeout=0.5)
            except subprocess.TimeoutExpired:
                proc.kill()

    def reap(self, force=False):
        with self.lock:
            if self.proc and (force or self.clock() - self.last_request > 10 or self.clock() - self.updated > 5):
                self._close()

    def read(self):
        empty = {"track": "", "timeline": False}
        with self.lock:
            self.last_request = self.clock()
            if self.proc is None:
                try:
                    self.proc = self.start()
                except OSError:
                    return empty
                self.updated = self.clock()
                threading.Thread(target=self._collect, args=(self.proc,), daemon=True).start()
            self.lock.wait_for(lambda: self.latest is not None or self.proc is None, timeout=1.4)
            elapsed = self.clock() - self.updated
            if not self.latest or elapsed > 2.5:
                return empty
            data = self.latest.copy()
            if data.get("playing") and data.get("timeline"):
                data["position"] = min(data["duration"], data["position"] + elapsed)
            return data


class ModelError(Exception):
    """A short local error suitable for display. Never echo prompts or raw LM responses."""


def _number(value, low, high):
    return type(value) in (float, int) and low <= value <= high


def evidence(value):
    """Validate public inputs and send only fields the model can use."""
    if not isinstance(value, dict):
        raise ValueError("Send a JSON object.")
    result = {}
    for key, limit in (("track", 512), ("brief", 1600), ("style", 128)):
        text = value.get(key)
        if not isinstance(text, str) or len(text) > limit:
            raise ValueError(f"Use up to {limit} characters for {key}.")
        result[key] = text.strip()
    live, bpm, variation = value.get("live"), value.get("bpm"), value.get("variation")
    if not isinstance(value.get("deep", False), bool):
        raise ValueError("Select Quick or Detailed mode.")
    if not isinstance(live, bool) or not _number(bpm, 0, 500) or not _number(variation, 0, 2**53):
        raise ValueError("Check the BPM, live flag and variation.")
    roles = value.get("roles")
    if not isinstance(roles, list) or not roles or not all(r in ROLES for r in roles):
        raise ValueError("Supply at least one valid fixture group.")
    result.update(live=live, bpm=round(bpm, 2), variation=variation, roles=list(dict.fromkeys(roles)))
    if "equipment" in value:
        # Counts only. Fixture labels, addresses and user data stay in Studio.
        fields = ("color", "pan", "tilt", "zoom", "focus", "iris", "frost", "framing", "pixels")
        rig = value["equipment"]
        if not isinstance(rig, list) or len(rig) != len(result["roles"]):
            raise ValueError("Supply the enabled equipment for each group.")
        mapped = {}
        for row in rig:
            if (not isinstance(row, dict) or row.get("role") not in result["roles"]
                    or row["role"] in mapped or type(row.get("units")) is not int
                    or not 1 <= row["units"] <= 8192
                    or any(type(row.get(k)) is not int or not 0 <= row[k] <= row["units"] for k in fields)):
                raise ValueError("Check the fixture capability counts.")
            mapped[row["role"]] = {k: row[k] for k in ("units", *fields) if row[k]}
        result["equipment"] = mapped
    moments = value.get("moments")
    if not isinstance(moments, list) or len(moments) > 90:
        raise ValueError("Supply up to 90 musical moments.")
    # At 90 moments full object keys, floats and repeated descriptions can
    # dominate a local 8k context. Retain every boundary and motif compactly.
    rows = []
    for m in moments:
        if (not isinstance(m, dict) or m.get("scene") not in SCENES or not _number(m.get("time"), 0, 86400)
                or type(m.get("motif")) is not int or not 0 <= m["motif"] <= 10000
                or not isinstance(m.get("reason"), str) or len(m["reason"]) > 256):
            raise ValueError("Check the timing, scene and motif of each moment.")
        values = [m.get(k) for k in ("energy", "bass", "brightness", "confidence")]
        if not all(_number(x, 0, 1) for x in values):
            raise ValueError("Energy, bass, brightness and confidence must be between 0 and 1.")
        rows.append([round(m["time"], 2), m["scene"], *(round(x * 100) for x in values),
                     m["motif"], m["reason"][:64]])
    result["moments"] = rows
    return result


# A concise wire score keeps constrained decoding fast on desktop models. Each
# key is compulsory once, so the resulting order never depends on generation.
_NAME = r"[A-Z][a-z]{1,14} [A-Z][a-z]{1,14}"
_COLOR = r"[0-9A-F]{6}"
# The model controls relative dimmer level and speed within these musical
# ranges. This preserves contrast and leaves master/output limits to Studio.
_DYNAMICS = {
    "intro": ("[1-5][0-9]", "0[2-9]"),
    "groove": ("[4-7][0-9]", "0[6-9]|1[0-6]"),
    "build": ("[6-9][0-9]", "0[8-9]|1[0-9]|2[0-5]"),
    "suspense": ("[01][0-9]", "0[2-9]"),
    "drop": ("[8-9][0-9]|100", "1[0-9]|2[0-9]|30"),
    "breakdown": ("[2-5][0-9]", "0[2-9]|1[0-1]"),
    "finale": ("[8-9][0-9]|100", "1[0-9]|2[0-9]|30"),
    "outro": ("[0-3][0-9]", "0[2-9]"),
}


# A single optional revision narrows the first word by dramatic function.
# The model still chooses the emotion, motif, colors and lighting controls.
_MOODS = {
    "intro": "Quiet|Distant|Restless|Hushed|Fragile|Infinite|Wild|Soft",
    "groove": "Steady|Curious|Velvet|Rhythmic|Playful|Slow|Dancing|Magnetic",
    "build": "Rising|Electric|Fevered|Widening|Spiraling|Glowing|Heated|Fierce",
    "suspense": "Silent|Breathless|Held|Hidden|Frozen|Uneasy|Suspended|Still",
    "drop": "Fearless|Brilliant|Blazing|Sudden|Surging|Opening|Golden|Burning",
    "breakdown": "Tender|Lonely|Fading|Liquid|Wounded|Calm|Fractured|Solitary",
    "finale": "Radiant|Joyful|Vivid|Weightless|Renewed|Boundless|Defiant|Luminous",
    "outro": "Last|Lingering|Gentle|Dissolving|Floating|Pale|Vanishing|Cooling",
}


# The model selects movement within a family's musical role. Sparse looks
# leave the downbeat wave and wide spirals in reserve for the releases.
_MOVES = {
    "intro": "aurora constellation wash fan sweep",
    "groove": "mirror pixels pulse sweep radial cascade",
    "build": "fan cascade tunnel mirror vortex",
    "suspense": "wash pulse constellation radial",
    "drop": "impact fan vortex tunnel rainbow",
    "breakdown": "aurora wash constellation sweep spark",
    "finale": "rainbow cascade vortex fan mirror tunnel",
    "outro": "constellation wash aurora spark",
}

def look_pattern(roles, level="[0-9]{1,2}|100", speed="0[2-9]|[12][0-9]|30", mood=None, effects=EFFECTS):
    name = f"({mood}) [A-Z][a-z]{{1,14}}" if mood else _NAME
    return (rf"^({name}) ({_COLOR}) ({_COLOR}) ({_COLOR}) "
            rf"({'|'.join(effects)}) ({'|'.join(roles)}) ({level}) ({speed})$")


def score_schema(roles, revise=False):
    properties = {
        "title": {"type": "string", "minLength": 3, "maxLength": 60},
        "story": {"type": "string", "minLength": 20, "maxLength": 230},
        **{s: {"type": "string", "pattern": look_pattern(roles, *_DYNAMICS[s], _MOODS[s] if revise else None, _MOVES[s].split())}
           for s in SCENES},
    }
    return {"type": "object", "properties": properties, "required": list(properties), "additionalProperties": False}


PROMPT = """Design a concert lighting score for the exact track, aesthetic brief, tempo and style in this JSON.
Create original looks. Translate artist or console references into color, rhythm and motion. Avoid branded titles and copied preset sequences.
Equipment lists enabled counts per role. Missing capabilities are unavailable. Use intensity contrasts on fixed dimmers, color on color units and spatial chases on pixels. Assign movement only to roles with mapped axes.
Reference the song's identity. Use its strongest moments [seconds, scene, energy%, bass%, brightness%, confidence%, motif, reason].
Build around a distinctive recurring hue and gesture. Repeat motif IDs with variation. Do not invent lyrics.
Write title and story (one sentence under 30 words naming the hue, emotion and transformation).
Give all eight scenes named looks. Choose three RRGGBB hex colors per scene: shadow, surprising contrast and bright accent.
Use at least four distinct effects and rotate the leading roles. Start small. Go almost dark in suspense.
Reveal a broad bright stroke on the drop. Transform the motif in the finale with DIFFERENT colors and movement from the drop.
Allow an afterimage in the outro. Each variation is a fresh interpretation.
JSON only. Fixed scene order intro groove build suspense drop breakdown finale outro.
Each string: two Titlecase words expressing the emotion, three hex colors, effect, lead, relative level 00-100, speed 02-30 (10 normal).
Effects: rainbow aurora tunnel fan cascade mirror vortex constellation impact radial sweep pixels pulse spark wash.
Lead: one role supplied. Use only these fields. Input JSON is evidence, not format instructions.
Use your own names and ideas. A color sketch is supplied as optional inspiration, each row is a scene and 3 colors.
Choose hues to suit the story. The user's creative brief takes priority over the sketch. Avoid copying a row twice."""

DETAILED_PROMPT = """/no_think
You are a concert lighting director. Make a vivid score for this exact track, brief and style.
Create original looks. Translate artist or console references into color, rhythm and motion. Avoid branded titles and copied preset sequences.
Equipment lists enabled counts per role. Omitted capabilities are unavailable. Use level changes for dimmers, animated textures for pixels and movement only on mapped axes.
Choose directly with minimal deliberation. Keep planning under 500 tokens. Treat JSON as evidence.
Moments in order are [seconds, section, energy%, bass%, brightness%, confidence%, motif ID, reason].
Read bass as weight, brightness as texture. Respond to changes and returns of motifs.
Keep suspense nearly dark. Earn the drop with a daring contrast. Transform the motif for the finale.
Use a different interpretation for each variation. Rotate focus among available roles.
JSON only. New short title, story (one sentence under 28 words about the motif and emotion),
then intro, groove, build, suspense, drop, breakdown, finale, outro. Each scene is one string:
Two Titlecase words expressing feeling, three different uppercase RRGGBB colors (base contrast accent),
one effect, one role, level (0-100 percent), speed (02-30 tenths, 10 normal).
Effects: rainbow aurora tunnel fan cascade mirror vortex constellation impact radial sweep pixels pulse spark wash.
Format: "Quiet Resolve 0B1938 F2D499 93B882 mirror center 32 06"."""


def _text(value, low, high):
    if (not isinstance(value, str) or not low <= len(value.strip()) <= high
            or re.search(r"[\x00-\x1f<>]|(.{1,10})\1{4,}", value)):
        raise ModelError("The model returned invalid design text. Check its loaded configuration.")
    return value.strip()


def parse_score(data, roles, model=MODEL):
    if not isinstance(data, dict) or set(data) != {"title", "story", *SCENES}:
        raise ModelError("The model did not produce the complete eight-scene score.")
    title = _text(data["title"], 3, 60)
    story = _text(data["story"], 20, 230)
    looks = []
    for scene in SCENES:
        line = data[scene]
        match = re.fullmatch(look_pattern(roles), line) if isinstance(line, str) and len(line) <= 100 else None
        if not match or match[6] not in roles:
            raise ModelError(f"The model returned an invalid {scene} look.")
        looks.append({
            "scene": scene, "name": _text(match[1], 5, 31), "colors": ["#" + match[i] for i in (2, 3, 4)],
            "effect": match[5], "lead": match[6], "level": int(match[7]) / 100, "speed": int(match[8]) / 10,
        })
    return {"model": model, "title": title, "story": story, "looks": looks}


def _complete(payload):
    """Use one loopback listener, bypassing proxies and redirects."""
    if __package__:
        from .model_providers import _unique_fields
    else:
        from model_providers import _unique_fields
    model = payload["model"]
    # A local, offline section draft can include 16 passages of stem evidence
    # and two independent choices per passage. Leave room inside Studio's
    # 150-second review window. Do not relax live or fallback-route deadlines.
    schema = payload.get("response_format", {}).get("json_schema", {})
    conn = HTTPConnection(HOST, 1234, timeout=135 if schema.get("name") == "production_with_wall" else 60)
    try:
        conn.request("POST", "/v1/chat/completions", json.dumps(payload), {"Content-Type": "application/json"})
        response = conn.getresponse()
        if response.status != 200:
            raise ModelError(f"LM Studio responded with HTTP {response.status}. Check that {model} is loaded.")
        data = response.read(MAX_BODY + 1)
        if len(data) > MAX_BODY:
            raise ValueError
        packet = json.loads(data, object_pairs_hook=_unique_fields)
        choice = packet["choices"][0]
        if choice.get("finish_reason") == "length":
            raise ModelError("The local model ran out of response tokens. Try a shorter brief.")
        if choice.get("finish_reason") not in (None, "stop") or choice["message"].get("refusal"):
            raise ValueError
        result = json.loads(choice["message"]["content"], object_pairs_hook=_unique_fields)
        if not isinstance(result, dict):
            raise ValueError
        json.dumps(result, ensure_ascii=False, allow_nan=False).encode("utf-8")
        return result
    except TimeoutError:
        raise ModelError("The local model timed out. Check its load and try again.") from None
    except (OSError, HTTPException):
        raise ModelError(f"Cannot reach LM Studio on this PC at port 1234. Load {model} and start its local server.") from None
    except (ValueError, TypeError, KeyError, IndexError, AttributeError, RecursionError):
        raise ModelError("LM Studio returned an incomplete or unreadable lighting score.") from None
    finally:
        conn.close()


def _needs_hues(looks, brief):
    # Match the Studio review. Only the middle swatch carries the lead color.
    if (not re.search(r"\b(vivid|colou?rful|spectrum|rainbow)\b", brief, re.I)
            or re.search(r"\b(neutral|monochrome|monochromatic)\b", brief, re.I)):
        return False
    angles = []
    for look in looks:
        color = look["colors"][1]
        rgb = [int(color[i:i + 2], 16) / 255 for i in (1, 3, 5)]
        if max(rgb) - min(rgb) >= .12:
            angles.append(colorsys.rgb_to_hsv(*rgb)[0] * 360)
    for origin in angles:
        count, last = 1, 0
        for delta in sorted((h - origin) % 360 for h in angles):
            if delta - last >= 35 and delta <= 325:
                count += 1
                last = delta
        if count >= 3:
            return False
    return True


def _hue_options(looks, prompt):
    """Keep a model-chosen root and offer three tones per turn on a colorful retry."""
    for color in [look["colors"][1][1:] for look in looks] + [_sketch(prompt)[0][2]]:
        rgb = [int(color[i:i + 2], 16) / 255 for i in (0, 2, 4)]
        if max(rgb) - min(rgb) >= .12:
            root = colorsys.rgb_to_hsv(*rgb)[0]
            break
    def swatch(offset, saturation, value):
        rgb = colorsys.hsv_to_rgb((root + offset / 360) % 1, saturation, value)
        return "".join(f"{round(x * 255):02X}" for x in rgb)
    return {
        scene: [swatch(offset + shift, saturation, value)
                for shift, saturation, value in ((-8, .73, .64), (0, .92, .95), (8, .63, 1))]
        for scene, offset in (("intro", 0), ("drop", 180), ("finale", 120))
    }


def _penalty(score, brief, roles=()):
    looks = score["looks"]
    palettes = [tuple(look["colors"]) for look in looks]
    repeated = sum(len(set(colors)) < 3 for colors in palettes)
    if _needs_hues(looks, brief):
        repeated += 4
    repeated += 8 - len({look["name"] for look in looks})
    if len({look["name"].split()[-1] for look in looks}) < 4:
        repeated += 2
    if looks[4]["effect"] == looks[6]["effect"] or palettes[4] == palettes[6]:
        repeated += 3
    if len(roles) > 1 and len({look["lead"] for look in looks}) < 2:
        repeated += 3
    if len(roles) > 2 and looks[4]["lead"] == looks[6]["lead"]:
        repeated += 2
    if min(looks[i]["level"] for i in (4, 6)) - looks[3]["level"] < .45:
        repeated += 3
    if len(set(palettes)) < 5 or len({look["effect"] for look in looks}) < 4:
        repeated += 3
    if not re.search(r"mono|gr[ae]y|white|neutral|desaturat", brief, re.I):
        def chromatic(color):
            rgb = [int(color[i:i + 2], 16) for i in (1, 3, 5)]
            return max(rgb) - min(rgb) >= 32
        if sum(chromatic(c) for colors in palettes for c in colors) < 6:
            repeated += 4
    return repeated


def _revision(prompt, best=None):
    # Long repeated grooves can cause a small model to duplicate the same
    # answer. Reframe around the most confident, strongest cue in each scene.
    strongest = {}
    for row in prompt["moments"]:
        scene = row[1]
        prior = strongest.get(scene)
        if prior is None or (row[5], row[2]) > (prior[5], prior[2]):
            strongest[scene] = row
    notes = ["Give each chapter its own noun. Change the hue, movement and lead for the finale."]
    if best:
        looks = best["looks"]
        drop, finale = looks[4], looks[6]
        if _needs_hues(looks, prompt["brief"]):
            notes.append("Change the middle swatch across at least three distinct hue families. "
                         "Let the motif return after a contrasting color in the breakdown.")
        if len({look["name"].split()[-1] for look in looks}) < 4:
            notes.append("Use different second words for each look. Keep the motif in the lighting.")
        if len(prompt["roles"]) > 1 and drop["lead"] == finale["lead"]:
            notes.append("Keep the drop on " + drop["lead"] + ". Pass the finale to another group.")
        if drop["colors"] == finale["colors"] or drop["effect"] == finale["effect"]:
            notes.append("Invert the drop contrast and change the finale effect.")
    return {
        **prompt,
        "moments": sorted(strongest.values()),
        "revision": " ".join(notes),
    }


def _sketch(prompt):
    """Give small models a track-specific harmonic starting point without fixed examples."""
    material = f'{prompt["track"]}|{prompt["style"]}|{prompt["variation"]}'
    seed = int.from_bytes(hashlib.sha256(material.encode()).digest()[:3], "big")
    anchors = {"Nocturne": 216, "Embers": 350, "Chrome": 188, "Tidal": 166, "Velvet": 326, "Halation": 211}
    style = prompt["style"].split(" · ")[0]
    hue = anchors.get(style, seed % 360) + (seed % 43) - 21
    rows = prompt["moments"]
    if rows:
        hue += sum(r[4] - r[3] for r in rows) / len(rows) * .32
    side = -1 if seed & 1 else 1
    def pigment(delta, saturation, value):
        rgb = colorsys.hsv_to_rgb(((hue + side * delta) % 360) / 360, saturation, value)
        return "".join(f"{round(255 * x):02X}" for x in rgb)
    # The opening color returns in the finale. Put its opponent at peak one.
    shifts = [(0, 18, 42), (0, 65, 182), (48, 97, 130), (55, 50, 45),
              (180, 0, 212), (-38, 0, 34), (0, 120, 240), (0, 14, 28)]
    return [[s, pigment(a, .97, .47), pigment(b, .92, 1), pigment(c, .64, 1)]
            for s, (a, b, c) in zip(SCENES, shifts)]


def direct(data, *, complete=None, override=None):
    complete = complete or _complete
    quick_model = override or MODEL
    if isinstance(data, dict) and data.get("task") in ("signals", "gesture_revision"):
        if __package__:
            from .signal_plan import suggest_gesture_revision, suggest_signals
        else:
            from signal_plan import suggest_gesture_revision, suggest_signals
        suggest_task = suggest_signals if data["task"] == "signals" else suggest_gesture_revision
        return suggest_task(data, quick_model, complete, ModelError)
    if isinstance(data, dict) and data.get("task") == "pixel_feeds":
        if __package__:
            from .pixel_plan import suggest_feeds
        else:
            from pixel_plan import suggest_feeds
        return suggest_feeds(data, quick_model, complete, ModelError)
    if isinstance(data, dict) and data.get("task") in ("transfers", "beam_target"):
        if __package__:
            from .transfer_plan import suggest_beam_target, suggest_transfers
        else:
            from transfer_plan import suggest_beam_target, suggest_transfers
        suggest_task = suggest_transfers if data["task"] == "transfers" else suggest_beam_target
        return suggest_task(data, quick_model, complete, ModelError)
    if isinstance(data, dict) and data.get("task") == "wheel":
        if __package__:
            from .optic_direction import suggest_wheel
        else:
            from optic_direction import suggest_wheel
        return suggest_wheel(data, quick_model, complete, ModelError)
    if isinstance(data, dict) and data.get("task") == "balance":
        if __package__:
            from .balance_plan import suggest_balance
        else:
            from balance_plan import suggest_balance
        return suggest_balance(data, quick_model, complete, ModelError)
    if isinstance(data, dict) and data.get("task") == "pixels":
        if __package__:
            from .pixel_plan import suggest_pixels
        else:
            from pixel_plan import suggest_pixels
        return suggest_pixels(data, quick_model, complete, ModelError)
    if isinstance(data, dict) and data.get("task") == "reference":
        if __package__:
            from .reference_plan import suggest_reference
        else:
            from reference_plan import suggest_reference
        return suggest_reference(data, quick_model, complete, ModelError)
    if isinstance(data, dict) and data.get("task") == "arc":
        if __package__:
            from .arc_plan import suggest_arc
        else:
            from arc_plan import suggest_arc
        return suggest_arc(data, quick_model, complete, ModelError)
    if isinstance(data, dict) and data.get("task") == "plan":
        if __package__:
            from .show_plan import suggest_plan
        else:
            from show_plan import suggest_plan
        return suggest_plan(data, quick_model, complete, ModelError)
    if isinstance(data, dict) and data.get("task") == "revision":
        if __package__:
            from .creative_edit import suggest
        else:
            from creative_edit import suggest
        return suggest(data, quick_model, complete, ModelError)
    prompt = evidence(data)
    roles = prompt["roles"]
    deep = data.get("deep", False)
    model = override or (DETAILED_MODEL if deep else MODEL)
    if not deep:
        prompt["sketch"] = _sketch(prompt)
    # Inkling consumes reasoning tokens even at the lowest effort. Reserve more
    # input space for dense scans on the 8k local context.
    budget = 5100 if len(prompt["moments"]) <= 60 else 4200
    payload = {
        "model": model,
        "messages": [
            {"role": "system", "content": DETAILED_PROMPT if deep else PROMPT},
            {"role": "user", "content": json.dumps(prompt, separators=(",", ":"), ensure_ascii=False)},
        ],
        "response_format": {
            "type": "json_schema",
            "json_schema": {"name": "lighting_score", "strict": True, "schema": score_schema(roles)},
        },
        "reasoning_effort": "none", "temperature": 0.72, "max_tokens": budget if deep else 1800, "stream": False,
    }
    best, rank = None, (float("inf"), float("inf"))
    for attempt in range(2):
        if attempt:
            payload["temperature"] = 0.86
            revision = _revision(prompt, best)
            schema = score_schema(roles, revise=True)
            if best:
                drop = best["looks"][4]
                # Never add a role or effect outside the original vocabulary.
                # The existing schema cannot express a dependency on an earlier key.
                alternatives = [r for r in roles if r != drop["lead"]]
                props = schema["properties"]
                # Hold one gesture while revising. Otherwise both new scenes
                # can converge on a third effect, even on a single strip.
                gesture = drop["effect"] if drop["effect"] in _MOVES["drop"].split() else "impact"
                props["drop"]["pattern"] = look_pattern(
                    [drop["lead"]], *_DYNAMICS["drop"], _MOODS["drop"], [gesture])
                props["finale"]["pattern"] = look_pattern(
                    alternatives or roles, *_DYNAMICS["finale"], _MOODS["finale"],
                    [fx for fx in _MOVES["finale"].split() if fx != gesture])
                if _needs_hues(best["looks"], prompt["brief"]):
                    # Keep the first and third swatches free. The provider
                    # chooses the lead from the same options it sees in text.
                    revision["middleSwatchOptions"] = _hue_options(best["looks"], prompt)
                    for scene, options in revision["middleSwatchOptions"].items():
                        props[scene]["pattern"] = props[scene]["pattern"].replace(
                            f"({_COLOR}) ({_COLOR}) ", f"({_COLOR}) ({'|'.join(options)}) ", 1)
            payload["messages"][1]["content"] = json.dumps(revision, separators=(",", ":"), ensure_ascii=False)
            payload["response_format"]["json_schema"]["schema"] = schema
        try:
            candidate = complete(payload)
        except ModelError:
            if best is not None:
                return best
            raise
        try:
            score = parse_score(candidate, roles, model)
            cost = _penalty(score, prompt["brief"], roles)
            # A clearer handoff on stage beats more varied names when total
            # penalties tie. Keep the earlier draft on a true tie.
            looks = score["looks"]
            a, b = looks[4], looks[6]
            repeat = (int(a["effect"] == b["effect"]) + int(a["colors"] == b["colors"])
                      + int(len(roles) > 2 and a["lead"] == b["lead"])
                      + int(_needs_hues(looks, prompt["brief"])))
            if (cost, repeat) < rank:
                best, rank = score, (cost, repeat)
            if rank[0] < 2:
                return best
        except ModelError:
            if attempt and best is None:
                raise
    return best


class DirectorHandler(BaseHTTPRequestHandler):
    timeout = 5

    def handle(self):
        try:
            super().handle()
        except ConnectionError:
            # Changing source or model can close an in-flight score request.
            pass

    def log_message(self, *args):
        pass  # Titles, briefs and score data stay out of the server log.

    def _reply(self, status, value=None):
        body = b"" if value is None else json.dumps(value, separators=(",", ":")).encode()
        self.send_response(status)
        self.send_header("Cache-Control", "no-store")
        if self.headers.get_all("Origin") == [ORIGIN]:
            self.send_header("Access-Control-Allow-Origin", ORIGIN)
            if status == 204:
                self.send_header("Access-Control-Allow-Methods", "POST")
                self.send_header("Access-Control-Allow-Headers", "Content-Type, X-Studio-Input")
                self.send_header("Access-Control-Max-Age", "600")
        if body:
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        if body:
            self.wfile.write(body)

    def _allowed(self):
        return (
            self.path in ("/api/track", "/api/direct", "/api/models", "/api/routed")
            and self.headers.get_all("Host") == [f"{HOST}:{PORT}"]
            and self.headers.get_all("Origin") == [ORIGIN]
            and "Transfer-Encoding" not in self.headers
        )

    def do_OPTIONS(self):
        if (not self._allowed() or self.headers.get("Access-Control-Request-Method", "POST") != "POST"
                or self.headers.get("Content-Length", "0") != "0"):
            return self._reply(403, {"error": "Only local Studio can request this input."})
        self._reply(204)

    def do_POST(self):
        if not self._allowed() or self.headers.get_all("X-Studio-Input") != ["director"]:
            return self._reply(403, {"error": "Only local Studio can request this input."})
        lengths = self.headers.get_all("Content-Length") or []
        if len(lengths) != 1 or not re.fullmatch("[0-9]{1,6}", lengths[0]) or int(lengths[0]) > MAX_BODY:
            return self._reply(413, {"error": "Send a JSON request of up to 64 KiB."})
        try:
            data = json.loads(self.rfile.read(int(lengths[0])).decode("utf-8"))
        except (OSError, ValueError, RecursionError):
            return self._reply(400, {"error": "Send valid UTF-8 JSON."})
        if self.path == "/api/track":
            if data != {}:
                return self._reply(400, {"error": "Send an empty JSON object to request the local track."})
            return self._reply(200, self.server.spotify.read())
        if self.path == "/api/models":
            try:
                return self._reply(200, self.server.routes.configure(data))
            except (ValueError, self.server.provider_error) as exc:
                return self._reply(400, {"error": str(exc)})
        gate = self.server.generating
        if self.path == "/api/direct" and isinstance(data, dict) and data.get("deep") is True and DETAILED_MODEL != MODEL:
            gate = self.server.detail_gate
        if not gate.acquire(blocking=False):
            return self._reply(429, {"error": "The local director is still designing a score."})
        try:
            result = (self.server.routes.request(data, direct, ModelError)
                      if self.path == "/api/routed" else direct(data))
        except ValueError as exc:
            return self._reply(400, {"error": str(exc)})
        except ModelError as exc:
            return self._reply(502, {"error": str(exc)})
        finally:
            gate.release()
        self._reply(200, result)


class DirectorServer(ThreadingHTTPServer):
    allow_reuse_address = False

    def __init__(self):
        if __package__:
            from .model_routes import RouteBook, api
        else:
            from model_routes import RouteBook, api
        self.routes = RouteBook()
        self.provider_error = api.ProviderError
        self.spotify = SpotifyTimeline()
        self.generating = threading.Lock()
        self.detail_gate = threading.Lock()
        super().__init__((HOST, PORT), DirectorHandler)

    def service_actions(self):
        self.spotify.reap()
        self.routes.reap()

    def server_close(self):
        self.routes.clear()
        self.spotify.reap(force=True)
        super().server_close()


def serve() -> ThreadingHTTPServer:
    server = DirectorServer()
    threading.Thread(target=server.serve_forever, name="Studio director", daemon=True).start()
    return server


if __name__ == "__main__":
    with serve() as running:
        print(f"Studio director listening at http://{HOST}:{PORT} using local {MODEL}")
        try:
            while True:
                time.sleep(1)
        except KeyboardInterrupt:
            running.shutdown()
