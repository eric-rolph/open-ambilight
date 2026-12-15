"""Check the same dispatcher used by the loopback and routed model connections."""
import re
import sys
import unittest
from pathlib import Path
from unittest.mock import Mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import ai_director as ai


def request():
    return {
        "task": "pixels", "surface": "matrix", "style": "festival", "brief": "Orbit on the release.",
        "bpm": 128, "duration": 32, "allow": ["pattern", "speed", "response"],
        "targets": [2],
        "cues": [dict(n=i, section=role, start=i*8-8, end=i*8, locked=False, energy=70,
                      bass=87, air=49, attacks=56, tone=74, rise=21, level=80, motion=85, width=90,
                      palette="ember", shape="strike")
                 for i, role in enumerate(["build", "drop", "breakdown"], 1)],
        "current": {"c2": dict(pattern="silk", palette="source", speed=60, level=77, detail=3, response=44)},
    }


class TestPixelPlan(unittest.TestCase):
    def test_complete(self):
        row = "orbit source 77 -50 3 65"
        complete = Mock(return_value={"c2": row})
        response = ai.direct(request(), complete=complete, override="local")
        self.assertEqual(response["looks"], [dict(n=2, pattern="orbit", palette="source", level=77,
                                                  speed=-50, detail=3, response=65)])
        sent = complete.call_args.args[0]
        self.assertEqual(sent["model"], "local")
        regex = sent["response_format"]["json_schema"]["schema"]["properties"]["c2"]["pattern"]
        self.assertTrue(re.fullmatch(regex, row))
        self.assertFalse(re.fullmatch(regex, row.replace("source", "gold")))
        self.assertIn("breakdown", sent["messages"][1]["content"])

    def test_reject_untrusted_reply(self):
        row = "orbit source 77 -50 3 65"
        for bad in ({"c1": row}, {}, {"c2": row + "\n"}, {"c2": "orbit source 77 500 3 65"},
                    {"c2": "orbit moon 77 -50 3 65"}, {"c2": row, "patch": 5}, {"c2": []}):
            with self.subTest(bad=bad), self.assertRaises(ai.ModelError):
                ai.direct(request(), complete=lambda _: bad)

    def test_tracks_are_compact_read_only_context(self):
        wall = ["matrix", "silk", "source", 88, 100, 4, 50]
        data = dict(request(), surface="strip-rim", supporting={"c2": [wall]})
        complete = Mock(return_value={"c2": "orbit source 77 -50 3 65"})
        reply = ai.direct(data, complete=complete)
        self.assertNotIn("target", reply["looks"][0])
        content = complete.call_args.args[0]["messages"][1]["content"]
        self.assertIn('"surface":"strip-rim"', content)
        self.assertIn('["matrix","silk","source",88,100,4,50]', content)
        complete.reset_mock()
        for bad in [{"c1": [wall]}, {"c2": [wall, wall]}, {"c2": [["strip-rim"] + wall[1:]]},
                    {"c2": [wall + ["injected"]]}, {"c2": [wall[:-1] + [101]]}, "bad", None]:
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                ai.direct(dict(data, supporting=bad), complete=complete)
        complete.assert_not_called()

    def test_reject_bad_selection_before_request(self):
        complete = Mock()
        for key, value in [("targets", [6]), ("current", {}), ("surface", "head"),
                           ("allow", []), ("allow", ["target"]), ("allow", ["pattern", "pattern"])]:
            with self.subTest(key=key), self.assertRaises(ValueError):
                ai.direct({**request(), key: value}, complete=complete)
        data = request()
        data["cues"][1]["locked"] = True
        with self.assertRaises(ValueError):
            ai.direct(data, complete=complete)
        complete.assert_not_called()


if __name__ == "__main__":
    unittest.main()
