"""Offline Windows REAPER qualification with a second, generated arrangement."""

import argparse
import hashlib
import json
import math
from pathlib import Path
import shutil
import struct
import subprocess
import tempfile
import wave
from check_reaper_native import INI, ROOT, native, require, studio


def prepare(folder):
    (folder / "device/Empty").mkdir(parents=True)
    (folder / "device/reaper.ini").write_text(INI, encoding="ascii")
    shutil.copyfile(ROOT / "scripts/reaper_arrangement.lua", folder / "check.lua")
    for file, frequency in [("Pulse.wav", 220), ("Chords.wav", 330)]:
        with wave.open(str(folder / file), "wb") as sound:
            sound.setparams((1, 2, 48000, 0, "NONE", "not compressed"))
            second = b"".join(
                struct.pack("<h", round(4000 * math.sin(math.tau * frequency * n / 48000)))
                for n in range(48000)
            )
            sound.writeframes(second * 12)
    studio(folder, "arrange")


def verify(folder):
    labels = [
        f"[OA {i}] {cue['name']}"
        for i, cue in enumerate(json.loads((folder / "adjusted.json").read_text(encoding="utf8"))["cues"], 1)
    ]
    baseline = {}
    for name in ["studio", "edited", "reopened"]:
        rows = [s.split("\t") for s in (folder / (name + ".rpp.tsv")).read_text(encoding="utf8").splitlines()]
        require(rows[-1] == ["DONE", ""], "Missing completion record")

        def kind(key):
            return [v[1:] for v in rows if v[0] == key]

        def stable(key, data):
            require(baseline.setdefault(key, data) == data, "Native revision changed " + key)

        (clock,) = kind("CLOCK")
        stable("clock", clock)
        require(
            clock[0] and float(clock[1]) == 3600 and float(clock[2]) == 30 and clock[3] == "false",
            "Expected the one-hour ruler and 30 fps non-drop frame rate",
        )
        tempos = kind("TEMPO")
        require(
            [list(map(float, t[:4])) for t in tempos] == [[0, 120, 4, 4], [4, 120, 3, 4], [7, 90, 6, 8]]
            and all(t[4] == "false" for t in tempos),
            "Tempo or meter change",
        )
        tracks, sends, items = kind("TRACK"), kind("SEND"), kind("ITEM")
        stable("tracks", tracks)
        stable("sends", sends)
        require(len(tracks) == 3 and [float(t[2]) for t in tracks] == [0, 0, 1], "Track routing changed")
        require([list(map(float, s[1:])) for s in sends] == [[0.25, -0.5], [0.5, 0.5]], "Send changed")
        stable("takes", [i[:2] for i in items])
        require(
            [i[2] for i in items] == ["pulse.wav", "chords.wav" if name == "studio" else "new harmony.wav"]
            and all(list(map(float, i[3:])) == [0, 12, 48000, 1] for i in items),
            "Incorrect or missing take",
        )
        marks = kind("MARK")
        require(
            len(marks) == 9 and len({m[1] for m in tracks + items + marks if m[1]}) == 14,
            "Missing or duplicate identity",
        )
        stable("markers", sorted(m[:4] + m[6:] for m in marks))
        regions = [m for m in marks if float(m[3])]
        require(
            [m[0] for m in regions] == ["Overture", "Waltz", "Return"]
            and [list(map(float, m[4:6])) for m in regions] == [[0, 4], [4, 7], [7, 12]]
            and all(float(m[6]) for m in regions),
            "Region changed",
        )
        times = [0, 2.2, 4, 6 if name == "studio" else 6.25, 8, 10]
        require(
            [(m[0], float(m[4]), float(m[5])) for m in marks if not float(m[3])]
            == [(label, t, t) for label, t in zip(labels, times)],
            "Cue time or label changed",
        )
    crossings = kind("CROSS")
    require(
        [c[0] for c in crossings] == labels
        and [c[2] for c in crossings] == ["Overture", "Overture", "Waltz", "Waltz", "Return", "Return"],
        "Wrong active cue or region",
    )
    lag = [float(c[1]) - t for c, t in zip(crossings, times)]
    require(min(lag) >= 0 and max(lag) < 0.25, "Missing or late transport observation")
    end, peak = map(float, kind("PLAY")[0])
    require(11.6 <= end <= 12 and 0 < peak < 1, "Missing transport or bus audio")
    return dict(
        version=clock[0],
        nativePasses=3,
        device="Dummy Audio",
        masterMuted=True,
        tracks=3,
        audioSends=2,
        mediaRelinked=1,
        mediaMissingBeforeRelink=1,
        regions=3,
        tempoPoints=3,
        retainedIdentities=14,
        crossedCues=6,
        studioSeconds=times,
        offsetSeconds=3600,
        fps=30,
        dropFrame=False,
        transportEnd=end,
        busPeak=peak,
        maxObservationLagMs=round(max(lag) * 1000, 3),
        idempotent=True,
        unsupportedHeaderRejected=True,
        invalidRelinkRejected=True,
    )


def qualify(app, output):
    require(app.is_file() and app.name.lower() == "reaper.exe", "Select the installed REAPER executable")
    require(not output.is_relative_to(ROOT), "Use private storage outside the repository")
    output.mkdir(parents=True, exist_ok=True)
    folder = Path(tempfile.mkdtemp(dir=output, prefix="arrangement-"))
    print(folder, flush=True)
    prepare(folder)
    pids = [native(folder, app, "studio")]
    original = folder / "Chords.wav"
    moved = folder / "Media/New harmony.wav"
    moved.parent.mkdir()
    pcm_digest = hashlib.sha256(original.read_bytes()).digest()
    original.rename(moved)
    require(
        not original.exists() and hashlib.sha256(moved.read_bytes()).digest() == pcm_digest,
        "Could not simulate the moved WAV",
    )
    studio(folder, "arrange-copy")
    for phase in ("edited", "reopened"):
        pids.append(native(folder, app, phase))
    studio(folder, "arrange-return")
    report = dict(
        native=verify(folder),
        processIds=pids,
        sha256={
            p.name: hashlib.sha256(p.read_bytes()).hexdigest()
            for p in sorted(folder.glob("*.rpp*"))
            if p.suffix.lower() in (".rpp", ".tsv")
        },
    )
    (folder / "report.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf8")
    return report


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--reaper", required=True, type=Path)
    cli.add_argument("--output", required=True, type=Path)
    args = cli.parse_args()
    try:
        print(json.dumps(qualify(args.reaper.resolve(), args.output.resolve()), indent=2))
    except subprocess.CalledProcessError as error:
        raise SystemExit(error.stderr or str(error)) from None
