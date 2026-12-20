"""Independent file checks. Requires pymvr, pygdtf, Node and npm ci."""
from base64 import b64decode
from importlib.util import find_spec
from io import BytesIO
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


@unittest.skipUnless(HAS_READERS, "requires pymvr and pygdtf")
class NestedTour(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if not shutil.which("node") or not (reader.ROOT / "node_modules/jiti").exists():
            raise unittest.SkipTest("requires Node and npm ci")
        # Use the normal import, three-way comparison, mode translation and
        # export. The Python side never receives Studio's expected positions.
        source = """
            const j = require("jiti").createJiti(process.cwd() + "/probe.js");
            const {drawingBase, drawing, archive} = j("./scripts/nightfall_drawing.ts");
            const {productionNightfall} = j("./src/studio/nightfallRig.ts");
            const {inspectMvr} = j("./src/studio/mvrScene.ts");
            const {applyCadRevision, defaultCad} = j("./src/studio/mvrCad.ts");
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
              for (const bytes of [original, returned, archive(approved)])
                console.log(Buffer.from(bytes).toString('base64'));
            })().catch(err => {console.error(err); process.exitCode=1});
        """
        data = subprocess.check_output(["node", "-e", source], cwd=reader.ROOT, timeout=90)
        cls.base, cls.incoming, cls.approved = map(b64decode, data.splitlines())

    def test_approval(self):
        result = reader.verify_nightfall_return(self.base, self.incoming, self.approved)
        self.assertEqual(result["fixtures"], [400, 399, 399])
        self.assertEqual(result["slots"], [40440, 40393, 40393])
        self.assertEqual(result["unchangedMounts"], 398)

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
