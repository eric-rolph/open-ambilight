"""Offline guard checks and optional installed TouchDesigner archive tool test."""

import io
import json
import os
import shutil
import struct
import unittest
from contextlib import redirect_stderr
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory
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
            before[:-1]
            + ["project1/oa_cues.n", "project1/oa_cues.table", ".application"],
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

    def test_graph_covers_input_port_identity_and_parameter_changes_without_disclosing_values(
        self,
    ):
        contents = {
            "project1/other.parm": b'?\nfile 0 "C:/private/secret.mov"\nlevel 49 1 "part one\npart two"\n?\n',
            "project1/other.cparm": b"?\npages 1 Custom\n123 Width Size 1 2 3\n?\n",
            "project1/top1.n": b"TOP:moviefilein\ntile -4 2 100 200\nend\n",
            "project1/mix.n": b"TOP:composite\ninputs\n{\n0 \ttop1\n1 \tother\n}\nend\n",
        }
        with self.toc.open("a") as stream:
            for path, data in contents.items():
                (self.tree / path).write_bytes(data)
                stream.write(path + "\n")
        before = toe.graph_snapshot(*toe.inspect_tree(self.work, "input.toe"))
        graph = toe.graph_report(before, "a" * 64)
        self.assertEqual(graph["summary"]["operators"], 4)
        self.assertEqual(graph["summary"]["connections"], 2)
        self.assertEqual(graph["summary"]["parameters"], 2)
        self.assertEqual(graph["summary"]["customParameters"], 1)
        self.assertNotIn("secret", json.dumps(graph))
        self.assertNotIn("part one", json.dumps(graph))
        self.assertEqual(toe.compare_graphs(before, before, "a", "a")["differences"], 0)
        (self.tree / "project1/mix.n").write_bytes(
            contents["project1/mix.n"]
            .replace(b"0 \ttop1", b"0 \tmissing")
            .replace(b"1 \tother\n", b"")
        )
        (self.tree / "project1/other.parm").write_bytes(
            contents["project1/other.parm"].replace(b"part two", b"new value")
        )
        (self.tree / "project1/other.cparm").write_bytes(b"?\npages 1 Custom\n?\n")
        (self.tree / "project1/other.text").write_bytes(b"arbitrary opaque content")
        (self.tree / "project1/top1.n").unlink()
        self.toc.write_text(self.toc.read_text().replace("project1/top1.n\n", ""))
        after = toe.graph_snapshot(*toe.inspect_tree(self.work, "input.toe"))
        result = toe.compare_graphs(before, after, "a", "b")
        self.assertEqual(result["returnedSummary"]["unresolvedInputs"], 1)
        self.assertEqual(result["returnedSHA256"], "b")
        self.assertFalse(result["identical"])
        changes = "\n".join(result["issues"])
        for text in ("top1", "input 0", "input 1", "level", "Width", "opaque"):
            self.assertIn(text, changes)
        self.assertNotIn("new value", json.dumps(result))

    def test_identical_graph_can_lose_local_media_without_exposing_paths(self):
        original, returned = self.work / "original", self.work / "return"
        original.mkdir()
        returned.mkdir()
        (original / "private file.mov").write_bytes(b"example")
        (self.tree / "project1/other.n").write_bytes(b"TOP:moviefilein\nend\n")
        self.toc.write_text(self.toc.read_text() + "project1/other.parm\n")
        (self.tree / "project1/other.parm").write_bytes(
            b'?\nfile 0 "./private file.mov"\nexternaltox 17 "" "op.private()"\nfontfile 0 ../private.ttf\n?\n'
        )

        def inspect(folder):
            return toe.graph_snapshot(
                *toe.inspect_tree(self.work, "input.toe"),
                asset_check=lambda s: toe.local_dependency(folder, s),
            )

        a, b = inspect(original), inspect(returned)
        result = toe.compare_graphs(a, b, "a", "a")
        self.assertTrue(result["identical"])
        self.assertEqual(result["differences"], 0)
        self.assertEqual(
            a.summary["localDependencies"],
            {"present": 1, "missing": 0, "unverified": 2},
        )
        self.assertEqual(
            b.summary["localDependencies"],
            {"present": 0, "missing": 1, "unverified": 2},
        )
        self.assertIn(
            "Return · /project1/other · file · missing local dependency",
            result["warnings"],
        )
        self.assertNotIn("private", json.dumps(result))
        (self.tree / "project1/other.n").write_bytes(b"CHOP:midiout\nend\n")
        self.assertEqual(
            inspect(returned).summary["localDependencies"]["unverified"], 3
        )
        with patch.object(Path, "lstat", side_effect=AssertionError("Outside lookup")):
            for name in (
                "../bad",
                "C:/bad",
                "//host/share",
                "http://host",
                "$HOME/asset",
                "NUL",
                "a\\b",
            ):
                self.assertEqual(toe.local_dependency(original, name), "unverified")

    def test_missing_input_diagnostics_include_clone_context_without_resolving_expressions(
        self,
    ):
        self.toc.write_text(self.toc.read_text() + "project1.parm\n")
        (self.tree / "project1.parm").write_text('?\nclone 17 "" "op.private()"\n?\n')
        (self.tree / "project1/other.n").write_text(
            "DAT:text\ninputs\n{\n0 child/out1\n1 ../missing\n}\nend\n"
        )
        graph = toe.graph_snapshot(*toe.inspect_tree(self.work, "input.toe"))
        self.assertEqual(graph.summary["unresolvedInputs"], 2)
        warnings = " ".join(graph.warnings)
        self.assertIn(
            "1 unresolved input paths under a COMP with a clone parameter", warnings
        )
        self.assertIn(
            "1 unresolved input paths without a clone or externaltox ancestor", warnings
        )
        self.assertNotIn("private", warnings)

    def test_unrecognized_operator_blocks_and_binary_members_do_not_disappear(self):
        target = self.tree / "project1/other.n"
        target.write_bytes(b"FUTURE:test\nunrecognized private_payload\nend\n")
        before = toe.graph_snapshot(*toe.inspect_tree(self.work, "input.toe"))
        inventory = toe.graph_report(before, "a")
        self.assertTrue(inventory["warnings"])
        self.assertNotIn("private_payload", json.dumps(inventory))
        target.write_bytes(b"\xff\xfe\x00")
        after = toe.graph_snapshot(*toe.inspect_tree(self.work, "input.toe"))
        self.assertGreater(
            toe.compare_graphs(before, after, "a", "b")["differences"], 0
        )

    def test_reads_relative_extra_inputs_exports_and_custom_sequences_as_distinct_fields(
        self,
    ):
        operator = self.tree / "project1/other.n"
        operator.write_bytes(
            b'DAT:text\nextrainputs\n{\n0\t../project1\n\t\tdata \n}\nexports\n{\n"./range1\nnull2"\n}\nend\n'
        )
        (self.tree / "project1/other.cparm").write_bytes(
            b"?\npages 1 Custom\n123 Set:Set0pos Label\n?\n"
        )
        self.toc.write_text(self.toc.read_text() + "project1/other.cparm\n")
        before = toe.graph_snapshot(*toe.inspect_tree(self.work, "input.toe"))
        self.assertFalse(before.warnings)
        self.assertEqual(before.summary["connections"], 1)
        self.assertEqual(before.summary["exportReferences"], 2)
        self.assertEqual(before.summary["customParameters"], 1)
        self.assertEqual(before.summary["unresolvedInputs"], 0)
        operator.write_bytes(b"TOP:constant\ntile 10 20 30 40\nend\n")
        after = toe.graph_snapshot(*toe.inspect_tree(self.work, "input.toe"))
        result = toe.compare_graphs(before, after, "a", "b")
        self.assertEqual(result["counts"], {"layouts": 1, "types": 1, "inputs": 3})

    def test_comparison_reports_changed_order_and_caps_issues_without_losing_totals(
        self,
    ):
        path = "project1/other.parm"
        self.toc.write_text(self.toc.read_text() + path + "\n")
        (self.tree / path).write_text(
            "?\n" + "".join(f"parm{i} 1 text\n" for i in range(150)) + "?\n"
        )
        before = toe.graph_snapshot(*toe.inspect_tree(self.work, "input.toe"))
        self.toc.write_text(
            "\n".join(reversed(self.toc.read_text().splitlines())) + "\n"
        )
        (self.tree / path).write_text("?\n?\n")
        after = toe.graph_snapshot(*toe.inspect_tree(self.work, "input.toe"))
        result = toe.compare_graphs(before, after, "a", "b")
        self.assertEqual(result["counts"], {"order": 1, "parameters": 150})
        self.assertEqual(result["differences"], 151)
        self.assertEqual(len(result["issues"]), 100)

    def test_update_declines_wired_ambiguous_or_referenced_nodes(self):
        path = "project1/oa_cues"
        (self.tree / (path + ".n")).write_bytes(toe.NODE)
        (self.tree / (path + ".table")).write_bytes(cue_table())
        self.toc.write_text(self.toc.read_text() + path + ".n\n" + path + ".table\n")
        for block, error in (
            ("inputs\n{\n0 oa_cues\n}", "downstream wire"),
            ("extrainputs\n{\n1 ../project1/oa_cues\ndata\n}", "downstream wire"),
            ("exports\n{\n./oa_cues\n}", "export references"),
            ("inputs\n{\n1 ../../oa_cues\n}", "Cannot verify"),
            ("inputs\n{\nnot_an_index oa_cues\n}", "Cannot verify"),
        ):
            with (
                self.subTest(block=block),
                patch.object(toe, "table_info", return_value={}),
            ):
                (self.tree / "project1/other.n").write_text(
                    "DAT:text\n" + block + "\nend\n"
                )
                with self.assertRaisesRegex(ValueError, error):
                    toe.insert(
                        self.work,
                        *toe.inspect_tree(self.work, "input.toe"),
                        cue_table(),
                        update=True,
                    )
        self.assertEqual((self.tree / (path + ".table")).read_bytes(), cue_table())
        self.assertFalse((self.work / "rebuilt.toe.dir").exists())

    def test_update_allows_only_a_recognizable_studio_table_and_no_other_files(self):
        path = "project1/oa_cues"
        descriptor = self.tree / (path + ".n")
        descriptor.write_bytes(toe.NODE)
        (self.tree / (path + ".table")).write_bytes(cue_table())
        with self.toc.open("a") as stream:
            stream.write(path + ".n\n" + path + ".table\n")
        revised = cue_table().replace(b"q1", b"q3")
        descriptor.write_bytes(toe.NODE.replace(b"Open Ambilight", b"Custom"))
        with self.assertRaisesRegex(ValueError, "Studio"):
            toe.insert(
                self.work,
                *toe.inspect_tree(self.work, "input.toe"),
                revised,
                update=True,
            )
        descriptor.write_bytes(toe.NODE)
        graph = toe.inspect_tree(self.work, "input.toe")
        with self.assertRaisesRegex(ValueError, "sidecar"):
            toe.insert(
                self.work,
                *graph[:2],
                {**graph[2], path + ".parm": "x"},
                revised,
                update=True,
            )
        with patch.object(toe, "table_info", return_value={}):
            order, hashes = toe.insert(self.work, *graph, revised, update=True)
        self.assertEqual(order, graph[1])
        self.assertEqual(set(hashes), set(graph[2]))
        self.assertEqual(
            [k for k in hashes if hashes[k] != graph[2][k]], [path + ".table"]
        )
        self.assertEqual(
            (self.work / "rebuilt.toe.dir" / (path + ".table")).read_bytes(), revised
        )

    def test_visual_revision_preserves_parameter_bytes_and_requires_unchanged_record(
        self,
    ):
        (self.tree / "project1/other.n").write_bytes(b"TOP:displace\nend\n")
        pathname = "project1/other.parm"
        op = "/project1/other"
        key = "displaceweight1"
        raw = b'?\r\nsource 49 "a\\"b\r\ndisplaceweight1 0 99"\r\ndisplaceweight1\t0  0.125  \r\n?\r\n'
        self.toc.write_text(self.toc.read_text() + pathname + "\n")
        (self.tree / pathname).write_bytes(raw)
        members = toe.inspect_tree(self.work, "input.toe")
        graph = toe.graph_snapshot(*members)
        inventory = toe.graph_report(graph, "a" * 64)
        row = next(n for n in inventory["operators"] if n["path"] == op)
        digest = next(
            item["sha256"] for item in row["parameters"] if item["name"] == key
        )
        self.assertEqual(row["editableLiterals"], [key])
        self.assertNotIn("0.125", json.dumps(inventory))
        path, data = toe.revise_literal(graph, *members[:2], op, key, "-0.75", digest)
        self.assertEqual(path, pathname)
        self.assertEqual(data, raw.replace(b"0.125", b"-0.75"))
        self.assertEqual((self.tree / pathname).read_bytes(), raw)
        for candidate in (
            "NaN",
            "Infinity",
            "1e-3",
            "0\nother 0 1",
            "0.1250",
            "1.1",
            " 0.2",
        ):
            with self.subTest(candidate=candidate), self.assertRaises(ValueError):
                toe.revise_literal(graph, *members[:2], op, key, candidate)
        with self.assertRaisesRegex(ValueError, "record|changed"):
            toe.revise_literal(graph, *members[:2], op, key, "0.3", "a" * 64)
        with self.assertRaisesRegex(ValueError, "ambiguous"):
            toe.revise_literal(
                graph,
                self.tree,
                [*members[1], "project1/Other.parm 2"],
                op,
                key,
                "0.75",
            )
        (self.tree / pathname).write_bytes(raw + b" ")
        with self.assertRaisesRegex(ValueError, "changed"):
            toe.revise_literal(graph, *members[:2], op, key, "0.3")

    def test_literal_edits_exclude_exports_expressions_bindings_custom_fields_and_code(
        self,
    ):
        node = b"TOP:constant\nend\n"
        self.toc.write_text(self.toc.read_text() + "project1/other.parm\n")
        for descriptor, record in (
            (b"DAT:text\nend\n", b"colorr 0 0.25"),
            (node, b'colorr 0 "0.25"'),
            (node, b'colorr 0 0.25 "op(1)"'),
            (node, b'colorr 49 0.25 "op(1)"'),
            (node, b"colorr 17 0.25"),
            (node, b"colorr 32 0.25"),
            (node, b"colorr 0 0.1\ncolorr 0 0.25"),
            (node, b"colorr 0 0.25 99"),
            (node, b"custom 0 0.25"),
            (b"TOP:constant\nexports\n{\ncontrol\n}\nend\n", b"colorr 0 0.25"),
        ):
            (self.tree / "project1/other.n").write_bytes(descriptor)
            (self.tree / "project1/other.parm").write_bytes(b"?\n" + record + b"\n?\n")
            members = toe.inspect_tree(self.work, "input.toe")
            graph = toe.graph_snapshot(*members)
            self.assertNotIn(
                "editableLiterals", json.dumps(toe.graph_report(graph, "a" * 64))
            )
            with self.subTest(record=record), self.assertRaises(ValueError):
                toe.revise_literal(
                    graph,
                    *members[:2],
                    "/project1/other",
                    record.split()[0].decode(),
                    "0.5",
                )

    def test_rebuild_rejects_unexpected_member_changes(self):
        def fake_run(_exe, work, name):
            if name == "rebuilt.toe":
                (work / name).write_bytes(b"synthetic")
            else:
                shutil.copytree(self.tree, work / "verify.toe.dir")
                shutil.copyfile(self.toc, work / "verify.toe.toc")
                (work / "verify.toe.dir/project1/other.text").write_bytes(b"tampered")
            return 0

        _, order, hashes = toe.inspect_tree(self.work, "input.toe")
        with (
            patch.object(toe, "run_tool", side_effect=fake_run),
            patch.object(toe, "local", side_effect=lambda p: p),
            self.assertRaisesRegex(ValueError, "members differ"),
        ):
            toe.rebuild(self.work, toe.BIN, order, hashes, [], None)

    @unittest.skipUnless(
        os.name == "nt" and os.environ.get("OA_TRUSTED_TOUCH_VISUAL_TOE"),
        "Set OA_TRUSTED_TOUCH_VISUAL_TOE to a trusted project with a visual literal",
    )
    def test_installed_identical_archives_detect_missing_media_and_relink(self):
        example = toe.BIN.parent / "Samples/Setup/Example/NewProject.toe"
        if not example.is_file():
            self.skipTest("Requires the bundled TouchDesigner example")
        work = self.work / "media"
        work.mkdir()
        (work / "input.toe").write_bytes(example.read_bytes())
        toe.run_tool(toe.BIN / "toeexpand.exe", work, "input.toe")
        folder, listing, members = toe.inspect_tree(work, "input.toe")
        name = "project1/moviefilein1.parm"
        if name not in listing:
            self.skipTest("Example does not contain moviefilein1")
        source = (folder / name).read_bytes()
        lines = source.splitlines(keepends=True)
        self.assertEqual(sum(line.startswith(b"file ") for line in lines), 1)
        revised = b"".join(
            b'file 0 "review still.jpg"\n' if line.startswith(b"file ") else line
            for line in lines
        )
        (folder / name).write_bytes(revised)
        folder.rename(work / "rebuilt.toe.dir")
        (work / "input.toe.toc").rename(work / "rebuilt.toe.toc")
        payload, _, _ = toe.rebuild(
            work,
            toe.BIN,
            listing,
            {**members, name: sha256(revised).hexdigest()},
            [],
            "project1",
        )
        sent, returned = self.work / "sent.toe", work / "returned.toe"
        for path in sent, returned:
            path.write_bytes(payload)
        asset = self.work / "review still.jpg"
        asset.write_bytes(b"presence only")
        report = self.work / "missing.json"
        args = [
            "--trusted",
            str(sent),
            "--compare",
            str(returned),
            "--check-files",
            "--report",
        ]
        self.assertEqual(toe.main([*args, str(report)]), 1)
        result = json.loads(report.read_bytes())
        self.assertTrue(result["identical"])
        self.assertEqual(result["differences"], 0)
        self.assertEqual(result["summary"]["localDependencies"]["present"], 1)
        self.assertEqual(result["returnedSummary"]["localDependencies"]["missing"], 1)
        self.assertNotIn(asset.name, json.dumps(result))
        shutil.copyfile(asset, work / asset.name)
        restored = self.work / "restored.json"
        self.assertEqual(toe.main([*args, str(restored)]), 0)
        self.assertEqual(
            json.loads(restored.read_bytes())["returnedSummary"], result["summary"]
        )

    @unittest.skipUnless(
        os.name == "nt" and os.environ.get("OA_TRUSTED_TOUCH_VISUAL_TOE"),
        "Set OA_TRUSTED_TOUCH_VISUAL_TOE to a trusted project with a visual literal",
    )
    def test_installed_visual_rebuild_matches_independent_graph_comparison(self):
        project = Path(os.environ["OA_TRUSTED_TOUCH_VISUAL_TOE"])
        original = project.read_bytes()
        revised = self.work / "revised.toe"
        report = self.work / "revision.json"
        compare = self.work / "comparison.json"
        graph = toe.inspect_project(original, toe.BIN)
        inventory = toe.graph_report(graph, "a" * 64)
        node = next(op for op in inventory["operators"] if op.get("editableLiterals"))
        key = node["editableLiterals"][0]
        digest = next(p["sha256"] for p in node["parameters"] if p["name"] == key)
        args = [
            "--trusted",
            str(project),
            "--out",
            str(revised),
            "--report",
            str(report),
            "--set-literal",
            node["path"],
            key,
            "0.4242",
            "--expect-record",
        ]
        with redirect_stderr(io.StringIO()):
            self.assertEqual(toe.main([*args, "0" * 64]), 2)
            self.assertFalse(revised.exists() or report.exists())
        self.assertEqual(toe.main([*args, digest]), 0)
        self.assertEqual(
            toe.main(
                [
                    "--trusted",
                    str(project),
                    "--compare",
                    str(revised),
                    "--report",
                    str(compare),
                ]
            ),
            1,
        )
        result = json.loads(report.read_bytes())
        self.assertEqual(result["counts"], {"parameters": 1})
        self.assertEqual(result["summary"], result["returnedSummary"])
        self.assertTrue(result["orderVerified"] and result["otherMembersPreserved"])
        self.assertNotIn("0.4242", report.read_text())
        for name, value in json.loads(compare.read_bytes()).items():
            self.assertEqual(result[name], value)
        plan = self.work / "plan.json"
        output = self.work / "planned.toe"
        verification = self.work / "planned.json"
        fields = {
            "schema": "open-ambilight/touch-literal/1",
            "inputSHA256": sha256(original).hexdigest(),
            "operator": node["path"],
            "parameter": key,
            "value": "0.4242",
            "recordSHA256": digest,
        }
        request = [
            "--trusted",
            str(project),
            "--plan",
            str(plan),
            "--out",
            str(output),
            "--report",
            str(verification),
        ]
        with redirect_stderr(io.StringIO()):
            for override in (
                {"inputSHA256": "0" * 64},
                {"recordSHA256": "0" * 64},
                {"value": "2"},
            ):
                plan.write_text(json.dumps({**fields, **override}))
                self.assertEqual(toe.main(request), 2)
                self.assertFalse(output.exists() or verification.exists())
        plan.write_text(json.dumps(fields))
        self.assertEqual(toe.main(request), 0)
        planned = json.loads(verification.read_bytes())
        self.assertEqual(planned["inputSHA256"], fields["inputSHA256"])
        self.assertEqual(planned["planSHA256"], sha256(plan.read_bytes()).hexdigest())
        self.assertNotIn("planSHA256", result)
        self.assertEqual(
            planned["returnedSHA256"], sha256(output.read_bytes()).hexdigest()
        )
        self.assertEqual(planned["issues"], result["issues"])
        self.assertEqual(planned["counts"], {"parameters": 1})
        with redirect_stderr(io.StringIO()):
            self.assertEqual(toe.main(request), 2)
        self.assertEqual(
            planned["returnedSHA256"], sha256(output.read_bytes()).hexdigest()
        )
        self.assertEqual(project.read_bytes(), original)

    def test_edit_plan_rejects_wrong_source_duplicate_fields_coercion_and_unknowns(
        self,
    ):
        project = self.work / "example.toe"
        plan = self.work / "edit.json"
        result = self.work / "new.toe"
        report = self.work / "changes.json"
        project.write_bytes(b"placeholder")
        fields = {
            "schema": "open-ambilight/touch-literal/1",
            "inputSHA256": sha256(project.read_bytes()).hexdigest(),
            "operator": "/project1/visual",
            "parameter": "colorr",
            "value": "0.5",
            "recordSHA256": "a" * 64,
        }
        plan.write_text(json.dumps(fields))
        self.assertEqual(
            toe.read_plan(plan, project.read_bytes()),
            (
                ("/project1/visual", "colorr", "0.5"),
                "a" * 64,
                sha256(plan.read_bytes()).hexdigest(),
            ),
        )
        args = [
            "--trusted",
            str(project),
            "--plan",
            str(plan),
            "--out",
            str(result),
            "--report",
            str(report),
        ]
        with patch.object(toe, "edit_visual") as native, redirect_stderr(io.StringIO()):
            for extra in (
                ["--inventory"],
                ["--set-literal", "/op", "colorr", "0.2"],
                ["--expect-record", "a" * 64],
                ["--update"],
                ["--compare", str(project)],
            ):
                self.assertEqual(toe.main([*args, *extra]), 2)
            self.assertEqual(toe.main(args[:4]), 2)
            raw = json.dumps(fields)
            examples = [
                "{}",
                "[]",
                "true",
                "[" * 2000,
                "null",
                raw + "0",
                raw + " " * (16 * 1024),
                raw[:-1] + r', "va\u006cue": "0.5"}',
                raw[:-1] + ', "operator":"/op"}',
                json.dumps({k: v for k, v in fields.items() if k != "recordSHA256"}),
            ]
            examples.extend(
                json.dumps({**fields, **change})
                for change in (
                    {"schema": "open-ambilight/touch-literal/2"},
                    {"value": 0.5},
                    {"value": False},
                    {"value": "0.5\n"},
                    {"value": "1e-7"},
                    {"inputSHA256": "b" * 64},
                    {"operator": "../outside"},
                    {"operator": "/a/../b"},
                    {"parameter": "a.b"},
                    {"recordSHA256": "x" * 64},
                    {"recordSHA256": ["a" * 64]},
                    {"extra": True},
                    {"value": "op('x')"},
                )
            )
            for i, bad in enumerate(examples):
                plan.write_text(bad)
                with self.subTest(index=i):
                    self.assertEqual(toe.main(args), 2)
                    self.assertFalse(result.exists() or report.exists())
            native.assert_not_called()

    def test_invalid_graph_actions_fail_before_any_native_tool_is_started(self):
        project = self.work / "example.toe"
        project.write_bytes(b"placeholder")
        with patch.object(toe, "run_tool") as native, redirect_stderr(io.StringIO()):
            for args in (
                ["--set-literal", "/project1/a", "colorr", "0.5"],
                [
                    "--set-literal",
                    "/project1/a",
                    "colorr",
                    "0.5",
                    "--inventory",
                    "--out",
                    "result.toe",
                ],
                ["--inventory", "--expect-record", "a" * 64],
                ["--inventory", "--update"],
                ["--compare", str(project), "--inventory"],
                ["--update", "--extract", str(self.work / "returned.table")],
            ):
                self.assertEqual(toe.main(["--trusted", str(project), *args]), 2)
            native.assert_not_called()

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
                self.assertEqual(
                    toe.main(["--trusted", str(project), *map(str, extra)]), 2
                )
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
            self.assertTrue(
                summary["orderVerified"] and summary["originalMembersPreserved"]
            )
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
                toe.main(
                    ["--trusted", str(result), str(table), "--out", str(duplicate)]
                ),
                2,
            )
            self.assertFalse(duplicate.exists())
            inventory = self.work / "inventory.json"
            clean = self.work / "clean.json"
            diff = self.work / "changes.json"
            modified = self.work / "edited.toe"
            table.write_bytes(cue_table().replace(b"q2", b"q3"))
            self.assertEqual(
                toe.main(
                    [
                        "--trusted",
                        str(result),
                        "--inventory",
                        "--report",
                        str(inventory),
                    ]
                ),
                0,
            )
            self.assertEqual(
                json.loads(inventory.read_text())["inputSHA256"],
                summary["outputSHA256"],
            )
            self.assertEqual(
                toe.main(
                    [
                        "--trusted",
                        str(result),
                        "--compare",
                        str(result),
                        "--report",
                        str(clean),
                    ]
                ),
                0,
            )
            self.assertTrue(json.loads(clean.read_text())["identical"])
            self.assertEqual(
                toe.main(
                    [
                        "--trusted",
                        str(result),
                        str(table),
                        "--update",
                        "--out",
                        str(modified),
                        "--report",
                        str(self.work / "updated.json"),
                    ]
                ),
                0,
            )
            self.assertEqual(
                toe.main(
                    [
                        "--trusted",
                        str(result),
                        "--compare",
                        str(modified),
                        "--report",
                        str(diff),
                    ]
                ),
                1,
            )
            comparison = json.loads(diff.read_text())
            self.assertEqual(comparison["summary"], comparison["returnedSummary"])
            self.assertEqual(comparison["counts"], {"opaque": 1})
            self.assertEqual(comparison["inputSHA256"], summary["outputSHA256"])
            self.assertFalse(comparison["identical"])
            self.assertEqual(project.read_bytes(), original)


if __name__ == "__main__":
    unittest.main()
