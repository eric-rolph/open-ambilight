"""Exercise the real Director and timeline player without any device transport."""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import tempfile
import time
import wave

if __package__:
    from . import ai_director
else:
    import ai_director

ROOT = Path(__file__).resolve().parents[1]
REHEARSALS = {"theatre": "Tidal Switch.wav", "strip": "Solar Relay.wav"}


def studio(task, work, **data):
    result = subprocess.run(
        ["node", "node_modules/jiti/lib/jiti-cli.mjs", "scripts/qualify_direction.ts", task, str(work)],
        input=json.dumps(data), text=True, encoding="utf-8", capture_output=True, cwd=ROOT, timeout=150)
    if result.returncode:
        raise ValueError(result.stderr.replace(str(ROOT), ".")[:850])
    return json.loads(result.stdout)


def recordings(source, work):
    audio = {}
    if source:
        for name, filename in REHEARSALS.items():
            with wave.open(str(source / filename), "rb") as track:
                if track.getsampwidth() != 2 or track.getnchannels() != 2 or track.getcomptype() != "NONE":
                    raise ValueError("Use stereo PCM16 rehearsal recordings.")
                rate, length = track.getframerate(), track.getnframes()
                if not 3000 <= rate <= 192000 or not 0 < length <= rate * 1800:
                    raise ValueError("Check the rehearsal duration or sample rate.")
                raw = track.readframes(length)
                if len(raw) != 4 * length:
                    raise ValueError("Truncated recording.")
            (work / (name + ".pcm")).write_bytes(raw)
            with (source / filename).open("rb") as f:
                file_hash = hashlib.file_digest(f, "sha256").hexdigest()
            audio[name] = dict(rate=rate, channels=2, digest=hashlib.sha256(raw).hexdigest(), fileHash=file_hash)
    return audio


def trial(case, model, audio, work, output):
    attempts = []
    candidate = dict(id=model or "baseline", attempts=attempts)
    label = "model" if model else "baseline"
    start = time.monotonic()

    def complete(payload):
        attempt = dict(prompt=payload["messages"][1]["content"], temperature=payload["temperature"])
        attempts.append(attempt)
        try:
            result = ai_director._complete(payload)
            attempt["answer"] = result
            return result
        except ai_director.ModelError as exc:
            attempt["error"] = str(exc)
            raise

    try:
        raw = ai_director.direct(case["request"], override=model, complete=complete) if model else None
        candidate["seconds"] = round(time.monotonic() - start, 3)
        if model and (not raw or raw.get("model") != model or not attempts):
            raise ValueError("Missing model response or unexpected provider.")
        candidate["selected"] = raw
        measured = studio("score", work, id=case["id"], raw=raw, label=label, audio=audio)
        name = measured["showName"]
        content = (work / name).read_bytes()
        with (output / name).open("xb") as f:
            f.write(content)
        candidate["showSha256"] = hashlib.sha256(content).hexdigest()
        candidate.update(measured)
    except (ai_director.ModelError, ValueError, OSError, subprocess.TimeoutExpired) as exc:
        candidate["error"] = str(exc)
    candidate["elapsed"] = round(time.monotonic() - start, 3)
    return candidate


def run(output, source=None, model=None):
    if model is not None and (not model.strip() or model == "baseline"):
        raise ValueError("Select a loaded model identifier.")
    revision = subprocess.check_output(["git", "rev-parse", "HEAD"], text=True, cwd=ROOT).strip()
    dirty = subprocess.check_output(["git", "status", "--porcelain"], text=True, cwd=ROOT).splitlines()
    output.mkdir(parents=True, exist_ok=False)
    with tempfile.TemporaryDirectory(prefix="oa-scan-") as tmp:
        work = Path(tmp)
        audio = recordings(source, work)
        cases = studio("context", work, ids=["nightfall", "mix", *audio], audio=audio)
        report = dict(protocol=1, revision=revision, changed=dirty, cases=cases)
        failed = 0
        for case in cases:
            case["wavSha256"] = audio[case["id"]]["fileHash"] if case["id"] in audio else case["digest"]
            case["candidates"] = []
            for route in ([None, model] if model else [None]):
                result = trial(case, route, audio, work, output)
                case["candidates"].append(result)
                failed += int("error" in result)
                stats = result.get("metrics", {})
                print(case["id"], result["id"], result["elapsed"], len(result["attempts"]), stats.get("frames"),
                      result.get("issues"), stats.get("pairs"), result.get("error", ""), flush=True)
        report["failed"] = failed
        with (output / "report.json").open("x", encoding="utf-8") as f:
            json.dump(report, f, allow_nan=False, separators=(",", ":"))
    return failed


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", required=True, type=Path, help="New directory for private evidence and editable shows.")
    parser.add_argument("--recordings", type=Path, help="Folder with both optional private PCM16 rehearsal files.")
    parser.add_argument("--model", help="LM Studio identifier on localhost:1234. Omit for baseline only.")
    args = parser.parse_args()
    if run(args.output.resolve(), args.recordings, args.model):
        raise SystemExit("One or more trials failed. See the private report.")
