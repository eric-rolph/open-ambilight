"""Independent file checks. Requires pymvr, pygdtf, Node and npm ci."""
from base64 import b64decode, b64encode
from importlib.util import find_spec
from io import BytesIO
import json
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory
import unittest
from xml.etree import ElementTree
from zipfile import ZipFile

HAS_READERS = find_spec("pymvr") and find_spec("pygdtf")
if HAS_READERS:
    from scripts import cross_read_mvr as reader


def revise(data, edit):
    output = BytesIO()
    with ZipFile(BytesIO(data)) as source, ZipFile(output, "w") as result:
        for name in source.namelist():
            item = source.read(name)
            if name == "GeneralSceneDescription.xml":
                root = ElementTree.fromstring(item)
                edit(root)
                item = ElementTree.tostring(root, encoding="utf-8")
            result.writestr(name, item)
    return output.getvalue()


def studio(script, inputs=()):
    imports = """
        const j = require("jiti").createJiti(process.cwd() + "/probe.js");
        const {drawingBase, drawing, archive} = j("./scripts/nightfall_drawing.ts");
        const {inspectMvr} = j("./src/studio/mvrScene.ts");
        const {applyCadRevision, defaultCad} = j("./src/studio/mvrCad.ts");
        const {serializeTourShow} = j("./src/studio/tourShow.ts");
        const {validateShow} = j("./src/studio/model.ts");
        const assert = require("node:assert/strict");
    """
    data = json.dumps([b64encode(x).decode() for x in inputs]).encode()
    result = subprocess.run(["node", "-e", imports + script], input=data, capture_output=True,
                            cwd=reader.ROOT, timeout=90)
    if result.returncode:
        raise AssertionError(result.stderr.decode(errors="replace"))
    return result.stdout


@unittest.skipUnless(HAS_READERS, "requires pymvr and pygdtf")
class NestedTour(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if not shutil.which("node") or not (reader.ROOT / "node_modules/jiti").exists():
            raise unittest.SkipTest("requires Node and npm ci")
        # Use the normal import, three-way comparison, mode translation and
        # export. The Python side never receives Studio's expected positions.
        data = studio("""
            const {productionNightfall} = j("./src/studio/nightfallRig.ts");
            const {prepareProduction} = j("./src/studio/cadProduction.ts");
            (async () => {
              const show = drawingBase(productionNightfall(false,"redrocks"));
              const original = archive(show), returned = drawing(show);
              show.fixtures[0].mvr.focusPoint.world[9] = 150;
              const base = await inspectMvr(original, show.venue, show);
              const incoming = await inspectMvr(returned, show.venue, show);
              const plan = applyCadRevision(show, incoming, {
                ...defaultCad, base, hang:true, plotFocus:true,
                pairing:{picks:new Map([[0,0]]), retain:false, retire:new Set([399])},
                decisions:new Map([['0/plotFocus','returned']])
              });
              const approved = prepareProduction(plan.show,plan.requiredModes,'').show;
              const local = serializeTourShow(approved);
              for (const bytes of [original, returned, archive(validateShow(JSON.parse(local))), local])
                console.log(Buffer.from(bytes).toString('base64'));
            })().catch(err => {console.error(err); process.exitCode=1});
        """)
        cls.base, cls.incoming, cls.approved, cls.local = map(b64decode, data.splitlines())

    def second_return(self, edit, expected_changes=1):
        """Edit a public copy only. Studio receives its unmodified v2 delivery as the ancestor."""
        def public(root):
            root.remove(root.find("UserData"))
            edit(root)

        returned = revise(self.approved, public)
        saved = studio("""
            const [local, original, returned] = JSON.parse(require("node:fs").readFileSync(0, "utf8"))
              .map(s => Buffer.from(s, "base64"));
            (async () => {
              const show = validateShow(JSON.parse(local.toString()));
              const base = await inspectMvr(original, show.venue, show);
              const incoming = await inspectMvr(returned, show.venue, show);
              assert.equal(Object.keys(base.rig.deliveredHangs ?? {}).length, 399);
              assert.equal(incoming.rig.deliveredHangs, undefined);
              const options = {...defaultCad, hang:true, plotFocus:true};
              const plan = applyCadRevision(show, incoming, {...options, base});
              assert.equal(plan.unresolved, 0);
              assert.equal(plan.changed, EXPECTED_CHANGES);
              const saved = validateShow(JSON.parse(serializeTourShow(plan.show)));
              assert.equal(saved.fixtures[0].enabled, false);
              const bytes = archive(saved);
              const {importMvrForStudio} = j("./src/studio/mvr.ts");
              const ids = show.fixtures.map(f => f.id);
              assert.deepEqual(importMvrForStudio(bytes, saved.venue).fixtures.map(f => f.id), ids);
              for (const plot of [returned, bytes]) {
                const repeat = await inspectMvr(plot, saved.venue, saved);
                if (plot === bytes) {
                  assert.equal(Object.keys(repeat.rig.deliveredHangs ?? {}).length, 399);
                  assert.deepEqual(repeat.rig.fixtures.map(f => f.id), ids);
                }
                const idempotent = applyCadRevision(saved, repeat, options);
                assert.equal(idempotent.unresolved, 0);
                assert.equal(idempotent.changed, 0);
              }
              process.stdout.write(bytes);
            })().catch(err => {console.error(err); process.exitCode=1});
        """.replace("EXPECTED_CHANGES", str(expected_changes)), [self.local, self.approved, returned])
        revised = reader._plot(returned)
        approved = reader._plot(saved)
        self.assertEqual(revised.paths, approved.paths)
        self.assertEqual(revised.profiles, approved.profiles)
        self.assertEqual(revised.rows, approved.rows)
        self.assertEqual(revised.focuses, approved.focuses)
        self.assertEqual(revised.targets, approved.targets)
        self.assertEqual(revised.supports.keys(), approved.supports.keys())
        for uid, world in revised.mounts.items():
            self.assertTrue(reader._near(approved.mounts[uid], world), uid)
        for uid, (node, world, path) in revised.supports.items():
            current, placed, ancestry = approved.supports[uid]
            self.assertIs(type(current), type(node))
            self.assertTrue(reader._near(placed, world), uid)
            self.assertEqual(ancestry, path)
            if isinstance(node, reader.pymvr.Truss):
                self.assertEqual(reader._tour_mesh(returned, node), reader._tour_mesh(saved, current))
        self.assertEqual(reader._supports(saved, approved.mounts.keys(), 2),
                         reader._supports(self.approved, approved.mounts.keys(), 2))
        return approved

    def test_second_return_preserves_rotated_clamp_and_new_fixture_pose(self):
        def rotate(root):
            clamp = root.find(".//Truss/ChildList/GroupObject")
            clamp.find("Matrix").text = "{0,1,0}{-1,0,0}{0,0,1}{250,0,0}"
            clamp.find("ChildList/Fixture/Matrix").text = "{1,0,0}{0,1,0}{0,0,1}{100,11800,-440}"

        saved = self.second_return(rotate)
        key, = [uid for (uid, _), row in saved.rows.items() if row == (1, 1, 42)]
        self.assertTrue(reader._near(saved.mounts[key], [
            (0, 1, 0), (-1, 0, 0), (0, 0, 1), (-11550, -2500, 12152)]))

    def test_second_return_preserves_outer_group_when_no_mount_moves(self):
        group = "cd008412-06e6-45e2-aa2a-87ea1d5bbb05"

        def reparent(root):
            layer = root.find(".//Layer/ChildList[Truss]")
            truss = layer.find("Truss")
            wrapper = ElementTree.Element("GroupObject", name="Touring pod", uuid=group)
            layer.insert(list(layer).index(truss), wrapper)
            layer.remove(truss)
            ElementTree.SubElement(wrapper, "Matrix").text = "{0,1,0}{-1,0,0}{0,0,1}{300,-700,50}"
            ElementTree.SubElement(wrapper, "ChildList").append(truss)
            truss.find("Matrix").text = "{0,-1,0}{1,0,0}{0,0,1}{-1900,300,12542}"

        approved = self.second_return(reparent)
        original = reader._plot(self.approved)
        for uid, world in original.mounts.items():
            self.assertTrue(reader._near(approved.mounts[uid], world), uid)
        key, = [uid for (uid, _), row in approved.rows.items() if row == (1, 1, 42)]
        self.assertEqual(approved.paths[key][1], ("group_objects", group))

    def test_second_return_preserves_nonadjacent_siblings_and_operator_order(self):
        # Head 25 is already on this truss in Studio. Its public fixture now
        # becomes head 1's sibling, with no change to its world transform.
        sibling = reader._nightfall_unit(25)

        def group(root):
            layer = root.find(".//Layer/ChildList[Truss]")
            fixture = layer.find(f"Fixture[@uuid='{sibling}']")
            layer.remove(fixture)
            fixture.find("Matrix").text = "{1,0,0}{0,1,0}{0,0,1}{-12150,0,-440}"
            layer.find("Truss/ChildList/GroupObject/ChildList").append(fixture)

        approved = self.second_return(group)
        self.assertEqual(approved.paths[sibling], approved.paths[reader._nightfall_unit(1)])
        self.assertTrue(reader._near(approved.mounts[sibling], reader._plot(self.approved).mounts[sibling]))

    def test_reparent_the_complete_touring_truss_with_all_25_members(self):
        original = reader._plot(self.approved)
        first = reader._nightfall_unit(1)
        tour = original.paths[first][1][1]
        owners = reader._supports(self.approved, original.mounts.keys(), 2)
        children = {uid for uid, parent in owners.items() if parent == tour}
        self.assertEqual(children, {reader._nightfall_unit(i) for i in (1, *range(25, 49))})
        wrapper_id = "218ef065-273e-4d64-8e7f-7b60f58398ea"

        def carry(root):
            layer = root.find(".//Layer/ChildList[Truss]")
            truss = layer.find("Truss")
            layer.remove(truss)
            wrapper = ElementTree.SubElement(layer, "GroupObject", uuid=wrapper_id, name="Venue frame")
            ElementTree.SubElement(wrapper, "Matrix").text = "{0,1,0}{-1,0,0}{0,0,1}{300,-700,50}"
            ElementTree.SubElement(wrapper, "ChildList").append(truss)
            truss.find("Matrix").text = "{0,-1,0}{1,0,0}{0,0,1}{-1900,300,12542}"
            for uid in children - {first}:
                fixture = layer.find(f"Fixture[@uuid='{uid}']")
                x, y, z = original.mounts[uid][3][:3]
                fixture.find("Matrix").text = "{1,0,0}{0,1,0}{0,0,1}" + f"{{{x},{y+2600},{z-12592}}}"
                layer.remove(fixture)
                truss.find("ChildList").append(fixture)

        approved = self.second_return(carry, expected_changes=25)
        for uid, world in original.mounts.items():
            self.assertTrue(reader._near(approved.mounts[uid], world), uid)
            if uid in children:
                self.assertEqual(approved.paths[uid][1:3], (("group_objects", wrapper_id), ("trusses", tour)))
            else:
                self.assertEqual(approved.paths[uid], original.paths[uid])

    def test_approval(self):
        result = reader.verify_nightfall_return(self.base, self.incoming, self.approved)
        self.assertEqual(result["fixtures"], [400, 399, 399])
        self.assertEqual(result["slots"], [40440, 40393, 40393])
        self.assertEqual(result["unchangedMounts"], 398)
        self.assertEqual(result["unchangedSceneryTransforms"], 21)
        self.assertGreater(result["touringMeshBytes"], 0)

    def test_rotated_group_changes_world_axis(self):
        def rotate(root):
            root.find(".//GroupObject/Matrix").text = "{0,1,0}{-1,0,0}{0,0,1}{250,0,0}"

        data = revise(self.incoming, rotate)
        rows, positions, _ = reader.read(data)
        key, = [uid for (uid, _), row in rows.items() if row == (1, 1, 42)]
        matrix = positions[key]
        self.assertEqual(matrix[0][:3], [0, 1, 0])
        for observed, expected in zip(matrix[3], [250, -14500, 12152]):
            self.assertAlmostEqual(observed, expected, places=6)

    def test_world_space_revision(self):
        with TemporaryDirectory() as folder:
            path = Path(folder) / "nested.mvr"
            path.write_bytes(self.incoming)
            summary = reader.compare(path)
        self.assertEqual(summary["revisedMounts"], 1)
        self.assertEqual(summary["addresses"], 399)

    def test_unknown_parent_cannot_hide_a_fixture(self):
        def unknown(root):
            root.find(".//GroupObject").tag = "OtherParent"

        with self.assertRaisesRegex(ValueError, "hierarchy"):
            reader.read(revise(self.incoming, unknown))

    def test_reject_wrong_support_at_same_coordinates(self):
        def reparent(root):
            root.find(".//Truss").set("uuid", "00000000-0000-4000-8000-000000000000")

        with self.assertRaisesRegex(ValueError, "touring truss"):
            reader.verify_nightfall_return(self.base, revise(self.incoming, reparent), self.approved)

    def test_reject_approved_flattening_with_unchanged_world_position_and_manifest(self):
        def flatten(root):
            layer = root.find(".//Layer/ChildList[Truss]")
            parent = layer.find("Truss/ChildList/GroupObject/ChildList")
            fixture = parent.find("Fixture")
            parent.remove(fixture)
            fixture.find("Matrix").text = "{1,0,0}{0,1,0}{0,0,1}{-11650,-2600,12152}"
            layer.append(fixture)

        flat = revise(self.approved, flatten)
        rows, positions, _ = reader.read(flat)
        key, = [uid for (uid, _), row in rows.items() if row == (1, 1, 42)]
        self.assertEqual(positions[key][3][:3], [-11650, -2600, 12152])
        with self.assertRaisesRegex(ValueError, "approved Rivale in its touring truss"):
            reader.verify_nightfall_return(self.base, self.incoming, flat)

    def test_reject_approved_wrong_parent_identity_or_type(self):
        for node in ("Truss", "GroupObject"):
            with self.subTest(node=node), self.assertRaisesRegex(ValueError, "approved Rivale"):
                def wrong_id(root):
                    root.find(".//" + node).set("uuid", "00000000-0000-4000-8000-000000000000")

                reader.verify_nightfall_return(self.base, self.incoming, revise(self.approved, wrong_id))
        with self.assertRaisesRegex(ValueError, "approved Rivale"):
            changed = revise(self.approved, lambda rt: setattr(rt.find(".//Truss"), "tag", "SceneObject"))
            reader.verify_nightfall_return(self.base, self.incoming, changed)

    def test_reject_approved_compensating_transforms(self):
        # Move a support and offset the next node to hide the change from a
        # fixture-only world-space comparison.
        for parent, moved, child, corrected, issue in [
            ("Truss", "100,-2600,12592", "GroupObject", "150,0,0", "support transform"),
            ("GroupObject", "350,0,0", "Fixture", "-12000,0,-440", "clamp transform"),
        ]:
            def shift(root):
                node = root.find(".//" + parent)
                basis = "{1,0,0}{0,1,0}{0,0,1}"
                node.find("Matrix").text = basis + "{" + moved + "}"
                node.find("ChildList/" + child + "/Matrix").text = basis + "{" + corrected + "}"

            with self.subTest(parent=parent), self.assertRaisesRegex(ValueError, issue):
                reader.verify_nightfall_return(self.base, self.incoming, revise(self.approved, shift))

    def test_reject_approved_duplicate_parent_or_missing_mesh(self):
        def duplicate(root):
            truss = root.find(".//Truss")
            ElementTree.SubElement(root.find(".//Layer/ChildList"), "SceneObject", uuid=truss.get("uuid"))

        def unlink(root):
            root.find(".//Truss/Geometries/Geometry3D").set("fileName", "lost.glb")

        for edit, issue in [(duplicate, "Duplicate public"), (unlink, "mesh link")]:
            with self.subTest(edit=edit.__name__), self.assertRaisesRegex(ValueError, issue):
                reader.verify_nightfall_return(self.base, self.incoming, revise(self.approved, edit))

    def test_reject_approved_unrelated_hang_change(self):
        def unhang(root):
            node = root.find("./UserData/Data[@provider='Open Ambilight']")
            data = json.loads(node.text)
            data["hangs"]["owners"][1][1] = None
            node.text = json.dumps(data)

        with self.assertRaisesRegex(ValueError, "approved support assignments"):
            reader.verify_nightfall_return(self.base, self.incoming, revise(self.approved, unhang))

    def test_reject_approved_console_row_swap(self):
        def swap(root):
            node = root.find("./UserData/Data[@provider='Open Ambilight']")
            data = json.loads(node.text)
            order = data["hangs"]["order"]
            order[1], order[24] = order[24], order[1]
            node.text = json.dumps(data)

        with self.assertRaisesRegex(ValueError, "console order"):
            reader.verify_nightfall_return(self.base, self.incoming, revise(self.approved, swap))

    def test_reject_unrelated_public_hang_change_at_same_coordinates(self):
        _, positions, _ = reader.read(self.approved)

        def attach(root):
            lights = root.find(".//Layer/ChildList[Truss]")
            fixture = lights.find("Fixture")
            x, y, z = positions[fixture.get("uuid")][3][:3]
            position = f"{{{x},{y + 2600},{z - 12592}}}"
            fixture.find("Matrix").text = "{1,0,0}{0,1,0}{0,0,1}" + position
            lights.remove(fixture)
            lights.find("Truss/ChildList").append(fixture)

        with self.assertRaisesRegex(ValueError, "ancestry on another fixture"):
            reader.verify_nightfall_return(self.base, self.incoming, revise(self.approved, attach))

    def test_reject_changed_approval(self):
        for xpath, value, issue in [
            (".//FocusPoint/Matrix", "{1,0,0}{0,1,0}{0,0,1}{150,0,0}", "focus"),
            (".//Fixture/Addresses/Address", "2", "patch"),
            (".//Fixture[2]/Matrix", "{1,0,0}{0,1,0}{0,0,1}{1,2,3}", "mount"),
        ]:
            with self.subTest(path=xpath), self.assertRaisesRegex(ValueError, issue):
                changed = revise(self.approved, lambda root: setattr(root.find(xpath), "text", value))
                reader.verify_nightfall_return(self.base, self.incoming, changed)


if __name__ == "__main__":
    unittest.main()
