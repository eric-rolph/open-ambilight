"""Independent, synthetic Resolume storage invariants. No application or vendor assets."""

from contextlib import redirect_stderr
import io
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from scripts import check_arena_reload as arena


def project(state):
    source = state == 0
    saved = state >= 2
    position, phase = [("1000", ".125"), ("1000", ".125"), ("2000", ".25"), ("4000", ".5")][state]
    extent = 2 if saved else 1
    old = "Old" if source else "A &amp; B"
    title = "" if saved or source else ' name="雪"'
    default = ' default="Column #"' if saved else ""
    addition = (
        ""
        if source
        else (f'<Params name="Params"><Param name="Name" T="STRING"{default} value="雪"/></Params>')
    )
    return f"""<Composition numDecks="1" currentDeckIndex="0" numLayers="1">
      <versionInfo name="Resolume Arena" majorVersion="7" minorVersion="29"/>
      <Layer uniqueId="3" layerIndex="0"><VideoTrack><RenderPass type="Paint"/></VideoTrack></Layer>
      <Deck uniqueId="4" deckIndex="0" numColumns="2" numColumnsWithContent="{extent}">
        <Column uniqueId="6" columnIndex="1"{title}>{addition}</Column>
        <Column uniqueId="5" columnIndex="0" name="{old}">
          <Params name="Params"><Param name="Name" T="STRING" value="{old}"/></Params>
          <Other flag="on"/>
        </Column>
        <Clip uniqueId="7" layerIndex="0" columnIndex="0">
          <AudioTrack><AudioEffectChain name="Audio"><Volume value="1"/></AudioEffectChain></AudioTrack>
          <VideoTrack><WireRenderPass><Unknown value="42">abc</Unknown></WireRenderPass></VideoTrack>
          <Transport><Params><ParamRange name="Position" value="{position}">
            <PhaseSourceTransportTimeline phase="{phase}" defaultMillisecondsDuration="8000"/>
          </ParamRange></Params></Transport>
        </Clip>
        <Clip uniqueId="8" layerIndex="0" columnIndex="1"/>
      </Deck>
    </Composition>""".encode()


class ArenaRoundTrip(unittest.TestCase):
    def setUp(self):
        self.docs = [project(i) for i in range(4)]

    def changed(self, stage, before, after):
        copies = self.docs.copy()
        self.assertIn(before, copies[stage])
        copies[stage] = copies[stage].replace(before, after)
        with self.assertRaises(ValueError):
            arena.audit(*copies)

    def test_empty_column_normalization_and_measured_playhead_changes(self):
        report = arena.audit(*self.docs)
        self.assertEqual(report["status"], "matched")
        self.assertEqual(report["renamed"], 2)
        self.assertEqual(report["previouslyEmptyRecords"], 1)
        self.assertEqual([e["approved"] for e in report["approvedLabels"]], ["A & B", "雪"])
        self.assertEqual(report["saveChanges"]["normalization"]["normalizedColumnIDs"], ["6"])
        self.assertEqual(report["reloadChanges"]["transportMovements"][0]["after"]["positionMs"], 4000)
        self.assertEqual(report["files"]["reloaded"]["nonemptyClips"], 1)
        self.assertFalse(report["mediaPlaybackVerified"])

    def test_fails_on_unrelated_settings_including_unknown_nodes_and_effects(self):
        for before, after in [
            (b'type="Paint"', b'type="Erase"'),
            (b'flag="on"', b'flag="off"'),
            (b'Volume value="1"', b'Volume value=".01"'),
            (b"abc", b"ABC"),
            (b'Unknown value="42"', b'Unknown value="43"'),
            (b'<Other flag="on"/>', b""),
            (b'uniqueId="7"', b'uniqueId="99"'),
            (b'uniqueId="5"', b'uniqueId="6"'),
            (b'uniqueId="8"', b'uniqueId="7"'),
            (b'layerIndex="0"', b'layerIndex="1"'),
            (b'columnIndex="1"', b'columnIndex="0"'),
            (b'currentDeckIndex="0"', b'currentDeckIndex="1"'),
            (b'numColumnsWithContent="2"', b'numColumnsWithContent="3"'),
            (b'default="Column #"', b'default="broken"'),
            ("雪".encode(), b"Lost"),
        ]:
            with self.subTest(change=before):
                self.changed(2, before, after)
                self.changed(3, before, after)
        self.changed(1, b'flag="on"', b'flag="off"')
        self.changed(1, b' name="A &amp; B"', b' name="Wrong"')
        self.changed(1, b'value="1000"', b'value="2000"')

    def test_detects_incoherent_playhead_and_custom_xml_processing(self):
        for before, after in [
            (b'value="2000"', b'value="9000"'),
            (b'phase=".25"', b'phase="nan"'),
            (b'phase=".25"', b'phase=".2"'),
            (b"8000", b"9000"),
        ]:
            self.changed(2, before, after)
        for prefix in [
            b'<!DOCTYPE Composition [<!ENTITY x "expanded">]>',
            b"<?process data?>",
            b"\0",
            b"<nest>" * 129,
        ]:
            with self.assertRaises(ValueError):
                arena.parse(prefix + self.docs[0])

    def test_cli_writes_a_new_report_only_after_full_check(self):
        with TemporaryDirectory() as tmp, redirect_stderr(io.StringIO()):
            folder = Path(tmp)
            out = folder / "result.json"
            args = []
            for i, x in enumerate(self.docs):
                file = folder / f"{i}.avc"
                file.write_bytes(x)
                args.append(str(file))
            args += ["--out", str(out)]
            invalid = args.copy()
            invalid[1] = invalid[0]
            self.assertEqual(arena.main(invalid), 2)
            self.assertFalse(out.exists())
            self.assertEqual(arena.main(args), 0)
            self.assertEqual(json.loads(out.read_bytes())["status"], "matched")
            data = out.read_bytes()
            self.assertEqual(arena.main(args), 2)
            self.assertEqual(out.read_bytes(), data)


if __name__ == "__main__":
    unittest.main()
