"""Build a private key and a standalone, blinded lighting comparison.

python scripts/direction_ballot.py report.json new-output-directory
python scripts/direction_ballot.py --decode key.json response.json new-results.csv

Give each reviewer a fresh ballot.html only. Keep key.json and the input private.
Brief and scene text are reviewer-facing. Check them for identifying prose before
distribution. Reviewers see RGB samples and optional paired venue stills.
This does not qualify output latency or attached hardware. No autoplay, uploads, analytics or persistence.
Every recorded alternative for a case must have identical sample timestamps.
For a single 120-pixel strip, include a pixels field on every frame to show
the individual cells. RGB is six lowercase hex digits per pixel in wiring order.
The rgb field still carries the rounded arithmetic mean. Other rigs show one
mean per fixture. A moving playhead overlays the static strip history.
An optional case.wavSha256 enables a reviewer to attach the exact recording
locally using the SHA-256 of the entire WAV or MP3 file. Supply lowercase hex only.
No audio bytes, names or paths are embedded. Omit the digest if the recording
must remain unidentifiable to someone who possesses a copy. Silence is the
default. No listening history or file details go into the response.

Use a new output folder for each reviewer. Keep the matching original HTML
next to its key when decoding. CSV results include both assignments, choices
and notes. A tie, an unsure vote and an unrated comparison all leave the winner
blank, with distinct decision labels. Missing candidates are listed privately
in key.json under skipped. The key and original HTML hashes detect mix-ups.
They do not authenticate reviewers or prove a human supplied the answers.
"""

import argparse
import base64
import csv
import hashlib
from itertools import combinations
import json
import math
from pathlib import Path
import re
import secrets


def require(condition, message):
    if not condition:
        raise ValueError(message)


def number(value, lo, hi):
    require(
        type(value) in (float, int) and lo <= value <= hi and math.isfinite(value),
        f"Expected a finite number from {lo} to {hi}.",
    )
    return value


def identifier(row):
    value = row.get("id")
    require(isinstance(value, str) and value.strip(), "Expected a nonempty ID.")
    return value


def present(text, hidden):
    require(isinstance(text, str), "Expected brief or scene text.")
    for label in hidden:
        text = re.sub(r"(?<!\w)" + re.escape(label) + r"(?!\w)", "[blinded]", text, flags=re.I)
    return text


def timeline(rows, duration):
    last = -1
    for row in rows:
        t = number(row["time"], 0, duration)
        require(t > last, "Times must increase strictly within each timeline.")
        last = t
        yield t, row


def check_strip(pixels, mean):
    require(
        isinstance(pixels, str) and re.fullmatch("[0-9a-f]{720}", pixels),
        "Expected 120 ordered RGB pixels on each strip frame.",
    )
    channels = bytes.fromhex(pixels)
    # Match Math.round for nonnegative components, including exact half steps.
    expected = bytes((sum(channels[i::3]) + 60) // 120 for i in range(3))
    require(expected.hex() == mean, "Strip pixels and reported average RGB disagree.")


def attach_venue(ballot, key, directory):
    """Add paired, measured Studio stills without paths or source labels."""
    manifest = json.loads((directory / "captures.json").read_text(encoding="utf8"))
    require(manifest["reportSha256"] == key["reportSha256"], "Venue rehearsal belongs to a different report.")
    require(manifest["records"] and not manifest["errors"], "Incomplete venue rehearsal.")
    lookup = {}
    for pair in ballot["pairs"]:
        record = key["pairs"][pair["id"]]
        for side in ("A", "B"):
            lookup[record["case"], record[side]] = (pair[side], pair["stage"])
    photos = {}
    for row in manifest["records"]:
        sample, stage = lookup[row["case"], row["model"]]
        require(re.fullmatch(r"view-[0-9]{4}\.jpg", row["file"]), "Unexpected capture name.")
        path = directory / row["file"]
        require(path.parent == directory and path.is_file() and not path.is_symlink()
                and path.suffix.lower() == ".jpg" and path.stat().st_size <= 2_000_000, "Invalid venue still.")
        data = path.read_bytes()
        require(hashlib.sha256(data).hexdigest() == row["sha256"] and data.startswith(b"\xff\xd8")
                and data.endswith(b"\xff\xd9"), "Mismatched venue still.")
        stamp = row["stamp"]
        require(re.fullmatch(r"\d{2}:\d{2}\.\d{2}", stamp) and float(stamp[3:]) < 60, "Invalid stage time.")
        seconds = int(stamp[:2]) * 60 + float(stamp[3:])
        number(seconds, 0, ballot["stages"][stage]["duration"])
        sequence = photos.setdefault(sample, {})
        require(stamp not in sequence, "Repeated venue still.")
        sequence[stamp] = base64.b64encode(data).decode("ascii")
    for pair in ballot["pairs"]:
        require(photos.get(pair["A"], {}).keys() == photos.get(pair["B"], {}).keys(),
                "Venue stills must cover the same instants on both sides.")
    ballot["photos"] = photos


def prepare(report):
    """Whitelist display fields and keep the randomized side assignment private."""
    rng = secrets.SystemRandom()
    reference = secrets.token_hex(16)
    ballot = dict(reference=reference, pairs=[], stages={}, samples={})
    key = dict(reference=reference, pairs={}, skipped=[])
    case_ids = set()
    for case in report["cases"]:
        name = identifier(case)
        require(name not in case_ids, "Repeated case ID.")
        case_ids.add(name)
        choices = {}
        hidden = set()
        for candidate in case["candidates"]:
            label = identifier(candidate)
            require(label not in hidden, "Repeated candidate ID.")
            hidden.add(label)
            frames = candidate.get("frames")
            if candidate.get("error") or not frames:
                reason = "Failed candidate" if candidate.get("error") else "No frames"
                key["skipped"].append(dict(case=name, candidate=label, reason=reason))
                continue
            require(isinstance(frames, list), "Expected a frame list.")
            require(candidate.get("caseId", name) == name, "Candidate belongs to another case.")
            if isinstance(candidate.get("metrics"), dict) and "frames" in candidate["metrics"]:
                require(
                    candidate["metrics"]["frames"] == len(frames),
                    "Reported frame count differs from samples.",
                )
            choices[label] = frames
        if len(choices) < 2:
            key["skipped"].append(dict(case=name, reason="Fewer than two recorded alternatives"))
            continue
        for c in case["candidates"]:
            for k in ("model", "modelId", "provider", "label"):
                if isinstance(c.get(k), str) and c[k].strip():
                    hidden.add(c[k])
        hidden = sorted((s for s in hidden if len(s) > 1), key=len, reverse=True)
        duration = number(case["duration"], 0, 86400)
        require(duration > 0, "Duration must be positive.")
        layout = [[number(f[k], 0, 1) for k in ("x", "y", "depth")] for f in case["fixtures"]]
        require(1 <= len(layout) <= 400, "Use 1 to 400 fixtures.")
        moments = [[t, present(m["scene"], hidden)] for t, m in timeline(case["moments"], duration)]
        strip = any("pixels" in frame for frames in choices.values() for frame in frames)
        require(not strip or len(layout) == 1, "Strip samples require exactly one fixture.")
        stage = secrets.token_hex(12)
        ballot["stages"][stage] = dict(
            brief=present(case["brief"], hidden),
            duration=duration,
            fixtures=layout,
            moments=moments,
            pixelCount=120 if strip else 0,
        )
        if "wavSha256" in case:
            digest = case["wavSha256"]
            require(
                isinstance(digest, str) and re.fullmatch("[a-f0-9]{64}", digest),
                "Expected a lowercase SHA-256 digest of the original WAV or MP3.",
            )
            ballot["stages"][stage]["wavSha256"] = digest
        code = {}
        times = None
        for label, frames in choices.items():
            sample = code[label] = secrets.token_hex(12)
            series = []
            for t, frame in timeline(frames, duration):
                require(
                    frame.get("candidateId", label) == label and frame.get("caseId", name) == name,
                    "Frame belongs to another candidate or case.",
                )
                rgb = frame["rgb"]
                require(
                    isinstance(rgb, str) and len(rgb) == len(layout) * 6 and re.fullmatch("[0-9a-f]+", rgb),
                    "Expected six lowercase hexadecimal RGB digits per fixture.",
                )
                if strip:
                    check_strip(frame.get("pixels"), rgb)
                    rgb = frame["pixels"]
                series.append([t, rgb])
            current = [row[0] for row in series]
            require(times is None or current == times, "Candidate timestamps differ within one case.")
            times = current
            ballot["samples"][sample] = series
        for a, b in combinations(choices, 2):
            if rng.getrandbits(1):
                a, b = b, a
            token = secrets.token_hex(12)
            ballot["pairs"].append(dict(id=token, stage=stage, A=code[a], B=code[b]))
            key["pairs"][token] = dict(case=name, A=a, B=b)
    require(ballot["pairs"], "No cases with two valid sampled alternatives.")
    rng.shuffle(ballot["pairs"])
    return ballot, key


def commitment(key):
    # Secret salt prevents guessing a key for a two-candidate test. This
    # detects accidental edits and mixed files, it does not sign responses.
    data = json.dumps({k: v for k, v in key.items() if k != "htmlSha256"}, sort_keys=True).encode()
    return hashlib.sha256(data).hexdigest()


def build(source, target, venue=None):
    raw = source.read_bytes()
    ballot, key = prepare(json.loads(raw.decode("utf-8-sig")))
    key["reportSha256"] = hashlib.sha256(raw).hexdigest()
    if venue is not None:
        attach_venue(ballot, key, venue)
        key["venueSha256"] = hashlib.sha256((venue / "captures.json").read_bytes()).hexdigest()
    key["salt"] = secrets.token_hex(32)
    ballot["commitment"] = commitment(key)
    template = Path(__file__).with_suffix(".html").read_text(encoding="utf8")
    # Sorted random keys conceal the generator's original candidate order.
    data = json.dumps(ballot, sort_keys=True, separators=(",", ":")).replace("<", "\\u003c")
    html = template.replace("__BLIND_DATA__", data)
    key["htmlSha256"] = hashlib.sha256(html.encode("utf8")).hexdigest()
    target.mkdir(parents=True, exist_ok=False, mode=0o700)
    (target / "key.json").write_text(json.dumps(key, indent=2) + "\n", encoding="utf8")
    (target / "ballot.html").write_bytes(html.encode("utf8"))
    return len(ballot["pairs"]), len(key["skipped"])


def cell(value):
    """Neutralize spreadsheet formulas even behind whitespace and invisible controls."""
    visible = re.sub(r"[\s\x00-\x1f\x7f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]", "", value)
    if value.startswith(("\r", "\n", "\t")) or visible.startswith(
        ("=", "+", "-", "@", "＝", "＋", "－", "＠")
    ):
        return "'" + value
    return value


def decode(keyfile, response, output):
    key = json.loads(keyfile.read_bytes())
    record = json.loads(response.read_bytes())
    require(
        record.get("format") == "oa-blind-rgb/1"
        and record.get("reference") == key.get("reference")
        and re.fullmatch("[a-f0-9]{32}", key["reference"]),
        "Response and key do not match.",
    )
    page = keyfile.with_name("ballot.html").read_bytes()
    require(hashlib.sha256(page).hexdigest() == key["htmlSha256"], "The original ballot changed.")
    chunk = page.split(b'id="data">', 1)
    require(len(chunk) == 2, "Missing ballot data.")
    public = json.loads(chunk[1].split(b"</script>", 1)[0])
    require(public["commitment"] == commitment(key), "Key content differs from the original ballot.")
    pairs = key["pairs"]
    require(
        isinstance(pairs, dict)
        and pairs
        and public["reference"] == key["reference"]
        and set(pairs) == {p["id"] for p in public["pairs"]}
        and len(pairs) == len(public["pairs"]),
        "Missing or unknown pair in key.",
    )
    # One sample series must always describe the same case and candidate.
    owners, reverse = {}, {}
    for pair in public["pairs"]:
        row = pairs[pair["id"]]
        require(
            set(row) == {"case", "A", "B"}
            and row["A"] != row["B"]
            and all(isinstance(v, str) and v.strip() for v in row.values()),
            "Malformed pair in key.",
        )
        for side in ("A", "B"):
            series = pair[side]
            candidate = (row["case"], row[side])
            require(
                owners.setdefault(series, candidate) == candidate
                and reverse.setdefault(candidate, series) == series,
                "Inconsistent assignment in key.",
            )
    answers = {}
    categories = ("timing", "palette", "rhythm", "arc")
    require(isinstance(record.get("answers"), list), "Expected answers.")
    for answer in record["answers"]:
        token = answer["id"]
        require(token in pairs and token not in answers, "Duplicate or unknown pair in response.")
        require(answer.get("winner") in ("A", "B", "tie", "unsure", None), "Unexpected decision.")
        notes = answer.get("notes", {})
        require(
            isinstance(notes, dict)
            and all(
                k in categories and isinstance(v, str) and len(v) <= 1500 and "\0" not in v
                for k, v in notes.items()
            ),
            "Invalid category or note.",
        )
        answers[token] = answer
    rated = sum(a.get("winner") is not None for a in answers.values())
    require(record.get("complete") is (rated == len(pairs)), "Completion flag disagrees with answers.")
    with output.open("x", encoding="utf-8-sig", newline="") as handle:
        writer = csv.writer(handle, quoting=csv.QUOTE_ALL)
        writer.writerow(("reference", "pair", "case", "A", "B", "decision", "winner", *categories))
        for token, row in pairs.items():
            answer = answers.get(token, {})
            decision = answer.get("winner") or "unrated"
            notes = answer.get("notes", {})
            writer.writerow(
                map(
                    cell,
                    (
                        key["reference"],
                        token,
                        row["case"],
                        row["A"],
                        row["B"],
                        decision,
                        row[decision] if decision in ("A", "B") else "",
                        *(notes.get(k, "") for k in categories),
                    ),
                )
            )
    return rated, len(pairs)


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    cli.add_argument("--venue", type=Path, help="Optional Studio stills directory containing captures.json")
    cli.add_argument("--decode", action="store_true", help="Join a private key with one exported response.")
    cli.add_argument("source", type=Path, help="Report JSON or key.json beside the original ballot.html")
    cli.add_argument("destination", type=Path, help="New folder or exported response JSON when decoding")
    cli.add_argument("csv", type=Path, nargs="?", help="New CSV path, only when decoding")
    args = cli.parse_args()
    try:
        if args.decode:
            require(args.csv is not None, "Supply key.json, response.json and a new CSV path.")
            done, total = decode(args.source, args.destination, args.csv)
            print(f"{done} of {total} responses rated. Unrated pairs have no winner.")
        else:
            require(args.csv is None, "For decoding use --decode.")
            count, skipped = build(args.source, args.destination, args.venue)
            print(
                f"{count} pairs, {skipped} skipped entries. Give reviewers ballot.html only. Keep key.json private."
            )
    except (OSError, ValueError, KeyError, TypeError, AttributeError, OverflowError) as error:
        cli.error(str(error))
