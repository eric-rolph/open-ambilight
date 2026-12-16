"""Opt-in native Windows REAPER marker, copy, reload and playback qualification.

Use --reaper with a local REAPER installation. Only generated projects are
opened. A new test directory, private INI and (by default) synthetic silence
are used. --private-wav checks the Nightfall master with muted Dummy Audio.
"""

import argparse
import hashlib
import json
import math
import os
from pathlib import Path
import re
import shutil
import struct
import subprocess
import tempfile
import wave

ROOT = Path(__file__).resolve().parents[1]
INI = """[REAPER]
audioopenwarn=0
audioallowstop=0
showlastproject=0
verchk=0
midiins=0
midiouts=0
vstpath64=Empty
[audioconfig]
mode=4
dummy_srate=48000
dummy_blocksize=256
"""


def require(condition, message):
    if not condition:
        raise ValueError(message)


def same(actual, expected):
    return math.isclose(float(actual), expected, abs_tol=1e-8, rel_tol=0)


def read_master(wav):
    # Input is read-only. Rebuild a private PCM-only working copy to exclude
    # path and metadata chunks. Tail padding lets the transport cross 182.72 s.
    with wave.open(str(wav), "rb") as source:
        require(source.getparams()[:5] == (2, 2, 48000, 8770560, "NONE"), "Expected Nightfall stereo PCM")
        pcm = source.readframes(8770560)
        require(len(pcm) == 8770560 * 4, "Incomplete audio")
        return pcm


def prepare(folder, wav=None):
    device = folder / "device"
    device.mkdir()
    (device / "Empty").mkdir()
    (device / "reaper.ini").write_text(INI, encoding="ascii")
    shutil.copyfile(ROOT / "scripts/reaper_native.lua", folder / "check.lua")
    if wav:
        pcm = read_master(wav)
        with wave.open(str(folder / "private.wav"), "wb") as sound:
            sound.setparams((2, 2, 48000, 0, "NONE", "not compressed"))
            sound.writeframes(pcm + bytes((183 * 48000 - 8770560) * 4))
        return
    with wave.open(str(folder / "silence.wav"), "wb") as sound:
        sound.setparams((1, 2, 48000, 0, "NONE", "not compressed"))
        sound.writeframes(bytes(48000 * 2 * 183))


def studio(folder, step):
    result = subprocess.run(
        ["node", ROOT / "node_modules/jiti/lib/jiti-cli.mjs", ROOT / "scripts/reaper_native.ts", step],
        cwd=folder,
        check=True,
        timeout=60,
        capture_output=True,
        text=True,
        encoding="utf-8",
    )
    if step == "verify":
        return json.loads(result.stdout)


def native(folder, app, name):
    # Absolute paths and -newinst prevent forwarding the script to an open session.
    # Never send input to a dialog. A blocked instance must fail the check.
    path = folder / (name + ".rpp")
    log = folder / (name + ".rpp.tsv")
    require(path.is_file() and not log.exists(), "Expected a fresh project and test directory.")
    startup = subprocess.STARTUPINFO()
    startup.dwFlags |= subprocess.STARTF_USESHOWWINDOW
    startup.wShowWindow = subprocess.SW_HIDE
    child = subprocess.Popen(
        [
            app,
            "-newinst",
            "-cfgfile",
            folder / "device/reaper.ini",
            "-noactivate",
            "-nosplash",
            path,
            folder / "check.lua",
        ],
        cwd=folder,
        startupinfo=startup,
    )
    try:
        code = child.wait(timeout=250 if name == "reopened" else 120)
    finally:
        if child.poll() is None:
            child.terminate()
            child.wait(timeout=10)
    require(code == 0 and log.is_file(), "No native results from " + name)
    rows = log.read_text(encoding="utf-8").splitlines()
    require(rows[-1:] == ["DONE\t"], f"Native probe failed for {name}: {rows[-1:]}")
    return child.pid


def check_audio(rows, wav):
    pcm = read_master(wav)
    require(len(rows) == 183, "Expected one decoded audio window for each second")
    peak_l = peak_r = active = 0
    for second, row in enumerate(rows):
        index, position, checksum, *levels = row
        require(
            int(index) == second and second + 0.25 <= float(position) < second + 1,
            "Missing, delayed or unordered audio observation",
        )
        start = (second * 48000 + 12000) * 4
        # Order-sensitive 32-bit checksum over interleaved signed samples,
        # using the same quantization as our ReaScript audio accessor.
        expected = 0
        for (sample,) in struct.iter_unpack("<h", pcm[start : start + 4096]):
            expected = (expected * 31 + sample) & 0xFFFFFFFF
        require(int(checksum) == expected, f"Decoded audio mismatch at {second}.25 s")
        peaks = list(map(float, levels))
        require(
            len(peaks) == 4 and all(math.isfinite(p) and 0 <= p <= 1.01 for p in peaks),
            "Invalid track or pre-mute meter reading",
        )
        peak_l = max(peak_l, peaks[0])
        peak_r = max(peak_r, peaks[1])
        active += min(peaks[:2]) > 0
    require(active >= 180, "Missing stereo meter activity during playback")
    return dict(
        masterMuted=True,
        sourceSeconds=182.72,
        stereoWindows=len(rows),
        framesPerWindow=1024,
        activeStereoObservations=active,
        maxObservedTrackPeak=[peak_l, peak_r],
        pcmSha256=hashlib.sha256(pcm).hexdigest(),
    )


def read_results(folder, wav=None):
    version = None
    seen, tempos, media = {}, {}, {}
    playback = None
    crossed = []
    audio = []
    for file, phases in [
        ("studio", ("export", "native")),
        ("edited", ("edited",)),
        ("reopened", ("reopened",)),
    ]:
        rows = (folder / (file + ".rpp.tsv")).read_text(encoding="utf-8").splitlines()
        require(rows[-1:] == ["DONE\t"], "Incomplete native report")
        header = rows[0].split("\t")
        require(
            len(header) == 4 and header[0] == "REAPER" and header[2:] == ["Dummy Audio", "48000"],
            "Wrong REAPER device or sample rate",
        )
        require(header[1] and (version is None or header[1] == version), "Missing or mixed REAPER version")
        version = header[1]
        for row in rows[1:-1]:
            kind, phase, *data = row.split("\t")
            if kind == "AUDIO":
                require(wav and file == "reopened" and len(data) == 6, "Unexpected audio observation")
                audio.append((phase, *data))
                continue
            if kind == "CROSS":
                require(file == "reopened" and len(data) == 3, "Unexpected marker crossing")
                crossed.append((phase, float(data[0]), float(data[1]), data[2]))
                continue
            if kind == "PLAY":
                require(playback is None and file == "reopened", "Unexpected playback")
                playback = [float(t) for t in [phase, *data]]
                continue
            require(phase in phases, "Unexpected native pass")
            if kind == "TEMPO":
                require(phase not in tempos and len(data) == 4 and data[1:3] == ["4", "4"], "Wrong meter")
                tempos[phase] = float(data[0])
            elif kind == "MEDIA":
                require(
                    phase not in media
                    and data[0] == "Clock check"
                    and data[2:] == ["0", "183", "48000", "2" if wav else "1"],
                    "Changed track or media item",
                )
                media[phase] = data[1]
            else:
                require(kind == "MARK" and len(data) == 8, "Unexpected evidence record")
                region, number, start, end, name, guid, color, lane = data
                require(
                    region in ("0", "1")
                    and re.fullmatch(r"\{[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\}", guid, re.I | re.ASCII),
                    "Bad marker identity",
                )
                markers = seen.setdefault(phase, {})
                require(name not in markers, "Repeated marker name")
                markers[name] = (region, int(number), float(start), float(end), guid, int(color), int(lane))
    require(
        set(media) == {"native", "edited", "reopened"} and len(set(media.values())) == 1 and media["native"],
        "Native track identity changed",
    )
    return version, seen, tempos, playback, crossed, check_audio(audio, wav) if wav else None


def verify(folder, wav=None):
    version, seen, tempos, playback, crossed, audio = read_results(folder, wav)
    original = json.loads((folder / "show.json").read_text(encoding="utf-8"))
    cues = original["cues"]
    require(
        len(cues) == 32 and len(original["fixtures"]) == 400, "Expected the 400-fixture Nightfall rehearsal"
    )
    identity = {}
    for phase in ("export", "native", "edited", "reopened"):
        require(same(tempos[phase], original["bpm"]), "Native tempo changed")
        markers = seen[phase]
        require(len(markers) == {"export": 32, "native": 33}.get(phase, 34), "Missing or unexpected markers")
        require(len({m[4] for m in markers.values()}) == len(markers), "Duplicate marker GUID")
        for i, cue in enumerate(cues, start=1):
            name = f"[OA {i}] {cue['name']}"
            if phase == "native" and i == 3:
                require(name not in markers, "Expected native removal")
                continue
            edited = phase in ("edited", "reopened")
            number = 72 if edited and i == 3 else i
            region, actual, start, end, guid, color, lane = markers[name]
            expect = 8.0 if phase == "native" and i == 2 else cue["time"] + (0.125 if i > 1 and edited else 0)
            require(
                region == "0" and number == actual and same(start, expect) and same(end, expect),
                f"Unexpected native marker for cue {i} at {phase}",
            )
            require(
                identity.setdefault(number, (guid, color, lane)) == (guid, color, lane),
                "Marker metadata changed",
            )
        if phase != "export":
            for name, fixed in [("Reference", ("1", 1, 6, 10)), ("Spot check", ("0", 71, 12.5, 12.5))]:
                record = markers[name]
                require(
                    record[:4] == fixed and record[5] != 0 and record == seen["native"][name],
                    "Unrelated region or point changed",
                )
    require(
        playback and len(playback) == 5 and all(math.isfinite(t) for t in playback),
        "Missing playback evidence",
    )
    target, first, before, after, end = playback
    require(
        same(target, cues[1]["time"] + 0.125)
        and 0 <= first < 1 < before < target <= after < 10 < 182.72 <= end <= 183,
        "REAPER did not traverse the song and revised cue inside the media item",
    )
    points = sorted((m[2], name) for name, m in seen["reopened"].items() if m[0] == "0")
    require(len(crossed) == len(points), "Missing marker crossings")
    for i, (name, at, position, region) in enumerate(crossed):
        last = end if i == len(points) - 1 else points[i + 1][0]
        require(
            (at, name) == points[i]
            and at <= position < last
            and region == ("Reference" if 6 <= position < 10 else "-"),
            "Wrong active marker or region during playback",
        )
    return {
        "version": version,
        "device": "Dummy Audio",
        "sampleRate": 48000,
        "nativePasses": 3,
        "markerGUIDsRetained": 31,
        "markerReinserted": 3,
        "unrelatedPointAndRegionPreserved": True,
        "crossedPointMarkers": len(crossed),
        "crossedCues": len(crossed) - 1,
        "syntheticTrackRetained": not wav,
        **({"privateAudio": audio} if wav else {}),
        "playback": dict(zip(("target", "first", "before", "after", "end"), playback)),
    }


def qualify(app, output, wav=None):
    require(
        os.name == "nt" and app.is_file() and app.name.lower() == "reaper.exe",
        "Select an installed REAPER executable on Windows.",
    )
    if wav:
        require(not output.resolve().is_relative_to(ROOT), "Use private storage outside the repository")
        require(
            not Path(tempfile.gettempdir()).resolve().is_relative_to(ROOT),
            "Use a private TEMP outside the repository",
        )
    output.mkdir(parents=True, exist_ok=True)
    folder = Path(tempfile.mkdtemp(dir=output, prefix="reaper-"))
    print(folder, flush=True)
    if wav:
        # Keep generated copies and DAW waveform caches in a disposable directory.
        with tempfile.TemporaryDirectory(prefix="oa-private-audio-") as temp:
            run = Path(temp)
            report = rehearse(run, app, wav)
            for path in run.glob("*.rpp.tsv"):
                shutil.copyfile(path, folder / path.name)
    else:
        report = rehearse(folder, app, None)
    (folder / "report.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    return report


def rehearse(folder, app, wav):
    prepare(folder, wav)
    studio(folder, "start")
    pids = [native(folder, app, "studio")]
    studio(folder, "copy")
    for phase in ("edited", "reopened"):
        pids.append(native(folder, app, phase))
    return {
        "native": verify(folder, wav),
        "studio": studio(folder, "verify"),
        "processIds": pids,
        "sha256": {
            p.name: hashlib.sha256(p.read_bytes()).hexdigest()
            for p in sorted(folder.glob("*.rpp*"))
            if p.suffix.lower() in (".rpp", ".tsv")
        },
    }


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    cli.add_argument("--reaper", required=True, type=Path, help="Installed REAPER 7.86 x64 executable")
    cli.add_argument(
        "--private-wav", type=Path, help="Test the 182.72 second stereo PCM Nightfall arrangement"
    )
    cli.add_argument(
        "--output", required=True, type=Path, help="Parent directory for isolated qualification runs"
    )
    args = cli.parse_args()
    try:
        print(json.dumps(qualify(args.reaper.resolve(), args.output.resolve(), args.private_wav), indent=2))
    except subprocess.CalledProcessError as error:
        raise SystemExit(error.stderr or str(error)) from None
    except (
        OSError,
        ValueError,
        wave.Error,
        EOFError,
        subprocess.TimeoutExpired,
        KeyError,
        IndexError,
    ) as error:
        raise SystemExit(f"REAPER qualification failed: {error}") from None
