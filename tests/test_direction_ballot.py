"""Synthetic fixtures only. No network, audio, model service or browser required."""

import hashlib
import csv
import json
import random
import sys
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import direction_ballot as ballot


def fixture():
    def case(n):
        return {
            "id": "private-case-" + str(n),
            "brief": "Quiet opening into a broad wash. </script><script>throw 9</script>",
            "duration": 12,
            "fixtures": [
                dict(x=(j % 22) / 22, y=(j // 22) / 21, depth=(j % 5) / 5, id="Private device")
                for j in range(n)
            ],
            "moments": [dict(time=0, scene="Start"), dict(time=6, scene="Lift")],
            "candidates": [
                dict(
                    id="private-variant-" + str(k),
                    model="private-model",
                    private="secret",
                    frames=[
                        dict(time=t, rgb=rgb * n, label="private-note")
                        for t, rgb in [(0, color), (6, "202060"), (12, "302000")]
                    ],
                )
                for k, color in enumerate(["3ce9ba", "ba7799", "ffcc55"])
            ]
            + [dict(id="private-failed", error="missing")],
        }

    return {"cases": [case(n) for n in [1, 36, 400]], "author": "private-owner"}


def moving_strip():
    """Two opposite chases with identical means at every measured instant."""
    case = fixture()["cases"][0]
    case["brief"] = "Pass the warm pulse from left to right."
    case["candidates"] = case["candidates"][:2]
    for side, c in enumerate(case["candidates"]):
        rows = []
        for i in range(61):
            pos = round(100 * i / 60)
            if side:
                pos = 100 - pos
            pixels = "000000" * pos + "ff783c" * 20 + "000000" * (100 - pos)
            rows.append(dict(time=i / 5, rgb="2b140a", pixels=pixels))
        c["frames"] = rows
        c["metrics"] = {"frames": len(rows)}
    return {"cases": [case]}


class TestBallot(unittest.TestCase):
    def test_only_local_audio_fingerprint_enters_the_matching_case(self):
        report = fixture()
        digest = hashlib.sha256(b"original bytes").hexdigest()
        first = report["cases"][0]
        first.update(wavSha256=digest, filename="private-track.wav", rawAudio="private-PCM")
        public, _ = ballot.prepare(report)
        self.assertEqual([s["wavSha256"] for s in public["stages"].values() if "wavSha256" in s], [digest])
        self.assertNotIn("private", json.dumps(public))
        for invalid in [digest.upper(), digest[:-1], None, "<script>", 12]:
            first["wavSha256"] = invalid
            with self.assertRaisesRegex(ValueError, "SHA-256"):
                ballot.prepare(report)

    def test_opposite_chases_do_not_collapse_into_identical_means(self):
        report = moving_strip()
        public, key = ballot.prepare(report)
        (pair,) = public["pairs"]
        self.assertEqual(public["stages"][pair["stage"]]["pixelCount"], 120)
        original = {c["id"]: c for c in report["cases"][0]["candidates"]}
        series = []
        for side in ("A", "B"):
            source = original[key["pairs"][pair["id"]][side]]["frames"]
            actual = public["samples"][pair[side]]
            self.assertEqual(actual, [[f["time"], f["pixels"]] for f in source])
            series.append(actual)
        self.assertNotEqual(series[0][0][1], series[1][0][1])
        self.assertEqual(series[0][30], series[1][30])
        self.assertEqual(series[0][0][1], series[1][-1][1])

    def test_reject_partial_samples_mismatched_means_and_mismatched_timebases(self):
        failed = fixture()
        failed["cases"][0]["candidates"][1]["error"] = "Simulation interrupted."
        public, key = ballot.prepare(failed)
        self.assertEqual(len(public["pairs"]), 7)
        self.assertEqual(len(key["skipped"]), 4)
        for key, value in [
            ("pixels", "ff0000" * 119),
            ("pixels", "ff0000" * 121),
            ("pixels", None),
            ("pixels", "x" * 720),
            ("rgb", "000000"),
            ("time", 0.21),
            ("candidateId", "wrong"),
            ("caseId", "wrong"),
        ]:
            with self.subTest(key=key):
                data = moving_strip()
                data["cases"][0]["candidates"][1]["frames"][1][key] = value
                with self.assertRaises(ValueError):
                    ballot.prepare(data)
        data = moving_strip()
        first, second = data["cases"][0]["candidates"]
        del second["frames"][0]["pixels"]
        with self.assertRaisesRegex(ValueError, "120 ordered"):
            ballot.prepare(data)
        second["frames"].pop(0)
        with self.assertRaisesRegex(ValueError, "frame count"):
            ballot.prepare(data)
        second.pop("metrics")
        with self.assertRaisesRegex(ValueError, "timestamps"):
            ballot.prepare(data)
        second["id"] = first["id"]
        with self.assertRaisesRegex(ValueError, "Repeated candidate"):
            ballot.prepare(data)
        data = fixture()
        data["cases"][1]["candidates"][0]["frames"][0]["pixels"] = "010101" * 120
        with self.assertRaisesRegex(ValueError, "one fixture"):
            ballot.prepare(data)

    def test_pair_generation(self):
        data = fixture()
        with patch.object(ballot.secrets, "SystemRandom", return_value=random.Random(2874)):
            public, key = ballot.prepare(data)
        self.assertEqual(public["reference"], key["reference"])
        self.assertEqual(len(public["pairs"]), 9)
        self.assertEqual(len(key["skipped"]), 3)
        self.assertNotIn("private", json.dumps(public).lower())
        self.assertNotIn("secret", json.dumps(public))
        self.assertEqual(len({p["id"] for p in public["pairs"]}), 9)
        expected = {(c["id"], a, b) for c in data["cases"] for a, b in [(0, 1), (1, 2), (0, 2)]}
        seen = set()
        order = set()
        for p in public["pairs"]:
            row = key["pairs"][p["id"]]
            case = next(c for c in data["cases"] if c["id"] == row["case"])
            a, b = (int(row[s][-1]) for s in ("A", "B"))
            seen.add((case["id"], min(a, b), max(a, b)))
            order.add(a > b)
            for side, i in [("A", a), ("B", b)]:
                self.assertEqual(public["samples"][p[side]][0][1], case["candidates"][i]["frames"][0]["rgb"])
        self.assertEqual(expected, seen)
        self.assertEqual(order, {True, False})

    def test_verified_stills_follow_blind_sides_and_detect_mismatches(self):
        import base64
        with TemporaryDirectory() as folder:
            root = Path(folder)
            public, key = ballot.prepare(moving_strip())
            key["reportSha256"] = "bound"
            rows = []
            for index in (0, 1):
                data = b"\xff\xd8" + bytes([index]) + b"\xff\xd9"
                file = f"view-{index:04d}.jpg"
                (root / file).write_bytes(data)
                rows.append(dict(file=file, model=f"private-variant-{index}", case="private-case-1",
                                 stamp="00:09.00", sha256=hashlib.sha256(data).hexdigest()))
            manifest = dict(reportSha256="bound", records=rows, errors=[])
            def attach():
                (root / "captures.json").write_text(json.dumps(manifest), encoding="utf8")
                ballot.attach_venue(public, key, root)
            attach()
            pair = public["pairs"][0]
            for side in ("A", "B"):
                image = base64.b64decode(public["photos"][pair[side]]["00:09.00"])
                self.assertEqual(image[2], int(key["pairs"][pair["id"]][side][-1]))
            self.assertNotIn("private", json.dumps(public))
            rows[-1]["stamp"] = "00:09.02"
            with self.assertRaisesRegex(ValueError, "same instants"):
                attach()
            rows[-1]["sha256"] = "different"
            with self.assertRaisesRegex(ValueError, "Mismatched venue"):
                attach()
            manifest["reportSha256"] = "changed"
            with self.assertRaisesRegex(ValueError, "different report"):
                attach()

    def test_review_and_key_are_separate(self):
        with TemporaryDirectory() as d:
            source = Path(d) / "secret-name.json"
            target = Path(d) / "new"
            data = fixture()
            data["cases"][0]["brief"] += " private-variant-1, private-model."
            source.write_text(json.dumps(data), encoding="utf8")
            self.assertEqual(ballot.build(source, target), (9, 3))
            key = json.loads((target / "key.json").read_bytes())
            html = (target / "ballot.html").read_bytes()
            self.assertEqual(key["htmlSha256"], hashlib.sha256(html).hexdigest())
            self.assertEqual(key["reportSha256"], hashlib.sha256(source.read_bytes()).hexdigest())
            self.assertNotIn(b"</script><script>throw 9", html)
            self.assertNotIn(b"private-", html)
            self.assertNotIn(b"secret-name", html)
            self.assertNotIn(b"<script src=", html)
            self.assertNotIn(b"__BLIND_DATA__", html)
            with self.assertRaises(FileExistsError):
                ballot.build(source, target)

    def test_csv_joins_and_missing_votes(self):
        with TemporaryDirectory() as d:
            root = Path(d)
            report, directory, response, output = (
                root / "source.json",
                root / "private",
                root / "votes.json",
                root / "out.csv",
            )
            report.write_text(json.dumps(fixture()), encoding="utf8")
            ballot.build(report, directory)
            keypath = directory / "key.json"
            key = json.loads(keypath.read_bytes())
            tokens = list(key["pairs"])
            votes = dict(
                reference=key["reference"],
                format="oa-blind-rgb/1",
                complete=False,
                answers=[dict(id=t, winner=v) for t, v in zip(tokens, ["A", "B", "tie", "unsure", None])],
            )
            votes["answers"][0]["notes"] = {
                "timing": " =HYPERLINK(1)",
                "arc": "@foo",
                "rhythm": 'first, "next"\nline',
            }
            response.write_text(json.dumps(votes), encoding="utf8")
            self.assertEqual(ballot.decode(keypath, response, output), (4, 9))
            with output.open(encoding="utf-8-sig", newline="") as f:
                rows = list(csv.DictReader(f))
            self.assertEqual(
                [r["winner"] for r in rows],
                [key["pairs"][tokens[i]][k] for i, k in enumerate("AB")] + [""] * 7,
            )
            self.assertEqual([r["decision"] for r in rows], ["A", "B", "tie", "unsure"] + ["unrated"] * 5)
            self.assertEqual(rows[0]["timing"], "' =HYPERLINK(1)")
            self.assertEqual(rows[0]["arc"], "'@foo")
            self.assertEqual(rows[0]["rhythm"], 'first, "next"\nline')
            for bad in [
                dict(reference="0"),
                dict(complete=True),
                dict(answers=votes["answers"] * 2),
                dict(answers=[dict(id="ghost", winner="B")]),
                dict(answers=[dict(id=tokens[0], winner="C")]),
            ]:
                response.write_text(json.dumps(votes | bad), encoding="utf8")
                with self.assertRaises(ValueError):
                    ballot.decode(keypath, response, output)
            response.write_text(json.dumps(votes), encoding="utf8")
            key["pairs"][tokens[0]]["A"] = "tampered"
            keypath.write_text(json.dumps(key), encoding="utf8")
            with self.assertRaisesRegex(ValueError, "Key content"):
                ballot.decode(keypath, response, output)

    def test_empty_or_corrupt_samples_and_coordinates(self):
        for key, bad in [
            ("time", -1),
            ("time", float("nan")),
            ("time", 6),
            ("time", 13),
            ("rgb", "ffffff00"),
            ("rgb", "nothex"),
        ]:
            case = fixture()["cases"][0]
            case["candidates"][0]["frames"][0][key] = bad
            with self.assertRaises(ValueError):
                ballot.prepare({"cases": [case]})
        case = fixture()["cases"][1]
        case["fixtures"][0]["depth"] = 1.01
        with self.assertRaises(ValueError):
            ballot.prepare({"cases": [case]})
        case["candidates"] = case["candidates"][:1]
        with self.assertRaisesRegex(ValueError, "two valid"):
            ballot.prepare({"cases": [case]})
        mixed = fixture()
        mixed["cases"].append(case | {"id": "solo"})
        self.assertEqual(len(ballot.prepare(mixed)[0]["pairs"]), 9)


if __name__ == "__main__":
    unittest.main()
