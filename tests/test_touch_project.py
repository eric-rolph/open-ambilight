"""Offline guard checks and optional installed TouchDesigner archive tool test."""

from contextlib import redirect_stderr
import io
import json
import os
from pathlib import Path
import shutil
import struct
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from scripts import touch_project as toe


# Independent small binary fixture with a Unicode cell and no vendor project data.
def cue_table():
    rows = (
        ("cue_id", "cue", "cue_name", "start_s"),
        ("q1", "1", "Café", "0"),
        ("q2", "2", "雪", "2"),
    )
    data = bytearray(b"1\n*" + struct.pack(">IIII", 1, len(rows), 4, 0))
    for row in rows:
        for value in row:
            cell = value.encode()
            data += struct.pack(">II", 2, len(cell)) + cell
    return bytes(data)


def fixture(folder):
    tree = folder / "input.toe.dir"
    tree.mkdir()
    (tree / "project1").mkdir()
    files = {
        ".build": b"example",
        "project1.n": b"COMP:container\nend\n",
        "project1/other.n": b"DAT:text\nend\n",
        "project1/other.text": b"\x00opaque\xff",
        ".application": b"example",
    }
    for member, data in files.items():
        (tree / member).write_bytes(data)
    (folder / "input.toe.toc").write_text("\n".join(files) + "\n")
    return tree


class ProjectTests(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.work = Path(tmp.name)
        self.tree = fixture(self.work)
        self.toc = self.work / "input.toe.toc"

    def test_preserves_members_and_inserts_only_two_disconnected_records(self):
        tree, before, hashes = toe.inspect_tree(self.work, "input.toe")
        revised, expected = toe.insert(self.work, tree, before, hashes, cue_table())
        self.assertEqual(
            revised,
            before[:-1] + ["project1/oa_cues.n", "project1/oa_cues.table", ".application"],
        )
        self.assertEqual(len(expected), len(hashes) + 2)
        self.assertNotIn(b"inputs", toe.NODE)
        self.assertNotIn(b"script", toe.NODE)
        self.assertNotIn(b"connect", toe.NODE)
        self.assertTrue(toe.NODE.startswith(b"DAT:table\n"))
        (self.work / "rebuilt.toe.dir").rename(self.work / "verify.toe.dir")
        (self.work / "rebuilt.toe.toc").rename(self.work / "verify.toe.toc")
        folder, order, after = toe.inspect_tree(self.work, "verify.toe")
        self.assertEqual(order, revised)
        self.assertEqual(after, expected)
        self.assertEqual(toe.extract_table(folder, after), cue_table())
        (folder / "project1/oa_cues.n").write_bytes(b"DAT:text\n")
        with self.assertRaisesRegex(ValueError, "Table DAT"):
            toe.extract_table(folder, after)

    def test_counts_windows_case_variants_without_aliasing_another_member(self):
        self.assertEqual(
            toe.physical_members(["Cue.n", "cue.n 2", "CUE.n 3"]),
            {"Cue.n", "cue.n.2", "CUE.n.3"},
        )
        for invalid in (["a 2"], ["a", "A 1"], ["a", "A 3"], ["a", "A 2", "a.2"]):
            with self.assertRaises(ValueError):
                toe.physical_members(invalid)

    def test_named_container_is_explicit_and_confined(self):
        for name in ("../foo", "a/b", "CON", "local", "sys", ".", "", "a:b", "A.n"):
            with self.assertRaises(ValueError):
                toe.parent_name(name)
        (self.tree / "Stage.n").write_bytes(b"COMP:base\n")
        self.toc.write_text(self.toc.read_text() + "Stage.n\n")
        members = toe.inspect_tree(self.work, "input.toe", "Stage")
        _, hashes = toe.insert(self.work, *members, cue_table(), "Stage")
        self.assertEqual(
            toe.extract_table(self.work / "rebuilt.toe.dir", hashes, "Stage"),
            cue_table(),
        )
        self.assertNotIn("project1/oa_cues.table", hashes)

    def test_blocks_links_ambiguous_names_missing_members_and_traversal(self):
        text = self.toc.read_text()
        for path in (
            "../escape",
            "a/../../escape",
            "a\\evil",
            "/abs",
            "X:/root",
            "a:file",
            "a/aux.txt",
            "a/COM2",
            "a/nul .n",
            "a/.",
            "a//b",
            "a/space ",
            ".BUILD",
            "unlisted.n",
            "a/\rbroken",
        ):
            with self.subTest(path=path), self.assertRaises(ValueError):
                self.toc.write_text(text + path + "\n")
                toe.inspect_tree(self.work, "input.toe")
        self.toc.write_text(text)
        os.link(self.toc, self.tree / "hardlink")
        with self.assertRaisesRegex(ValueError, "unique regular"):
            toe.inspect_tree(self.work, "input.toe")

    def test_declines_case_collisions_reserved_paths_and_missing_container(self):
        members = toe.inspect_tree(self.work, "input.toe")
        for path in (
            "project1/OA_CUES.n",
            "project1/oa_cues.parm",
            "project1/oa_cues/node.n",
        ):
            with (
                self.subTest(path=path),
                self.assertRaisesRegex(ValueError, "already uses"),
            ):
                toe.insert(
                    self.work,
                    *members[:2],
                    {**members[2], path: "anything"},
                    cue_table(),
                )
        (self.work / "rebuilt.toe").write_bytes(b"keep")
        with self.assertRaisesRegex(ValueError, "side files"):
            toe.insert(self.work, *members, cue_table())
        (self.tree / "project1.n").write_bytes(b"DAT:table\n")
        with self.assertRaisesRegex(ValueError, "COMP"):
            toe.inspect_tree(self.work, "input.toe")

    def test_requires_explicit_trust_and_exclusive_output_before_tool_launch(self):
        project, table = self.work / "old.toe", self.work / "input.table"
        project.write_bytes(b"old")
        table.write_bytes(cue_table())
        with patch.object(toe, "process") as native, redirect_stderr(io.StringIO()):
            with self.assertRaises(SystemExit):
                toe.main([str(project), "--extract", str(self.work / "out.table")])
            for extra in (
                [table, "--out", project],
                ["--extract", table],
                ["--out", self.work / "out.toe"],
                [table],
                ["--extract", self.work / "wrong.exe"],
                ["--extract", "../out.table"],
            ):
                self.assertEqual(toe.main(["--trusted", str(project), *map(str, extra)]), 2)
            native.assert_not_called()
        with self.assertRaises(FileExistsError):
            toe.create(project, b"new")
        self.assertEqual(project.read_bytes(), b"old")
        self.assertEqual(table.read_bytes(), cue_table())

    @unittest.skipUnless(
        shutil.which("node") and (toe.ROOT / "node_modules/jiti").exists(),
        "requires npm ci",
    )
    def test_studio_decodes_and_reencodes_unicode_and_rejects_trailing_bytes(self):
        summary = toe.table_info(cue_table())
        self.assertEqual((summary["cues"], summary["columns"]), (2, 4))
        for invalid in (
            b"",
            cue_table() + b"x",
            cue_table()[:-1],
            cue_table().replace(b"cue_id", b"script"),
        ):
            with self.assertRaises(ValueError):
                toe.table_info(invalid)

    @unittest.skipUnless(
        os.name == "nt" and os.environ.get("OA_TRUSTED_TOUCH_TEST_TOE"),
        "Set OA_TRUSTED_TOUCH_TEST_TOE to a trusted /project1 .toe fixture",
    )
    def test_installed_tools_rebuild_extract_and_fail_on_second_insertion(self):
        project = Path(os.environ["OA_TRUSTED_TOUCH_TEST_TOE"])
        original = project.read_bytes()
        table, result = self.work / "cue.table", self.work / "approved.toe"
        report, returned = self.work / "report.json", self.work / "return.table"
        table.write_bytes(cue_table())
        with redirect_stderr(io.StringIO()):
            self.assertEqual(
                toe.main(
                    [
                        "--trusted",
                        str(project),
                        str(table),
                        "--out",
                        str(result),
                        "--report",
                        str(report),
                    ]
                ),
                0,
            )
            summary = json.loads(report.read_text())
            self.assertEqual(summary["members"], summary["originalMembers"] + 2)
            self.assertTrue(summary["orderVerified"] and summary["originalMembersPreserved"])
            self.assertFalse(summary["runtimeVerified"])
            self.assertEqual(
                toe.main(
                    [
                        "--trusted",
                        str(result),
                        "--extract",
                        str(returned),
                        "--report",
                        str(self.work / "return.json"),
                    ]
                ),
                0,
            )
            self.assertEqual(returned.read_bytes(), cue_table())
            duplicate = self.work / "duplicate.toe"
            self.assertEqual(
                toe.main(["--trusted", str(result), str(table), "--out", str(duplicate)]),
                2,
            )
            self.assertFalse(duplicate.exists())
            self.assertEqual(project.read_bytes(), original)


if __name__ == "__main__":
    unittest.main()
