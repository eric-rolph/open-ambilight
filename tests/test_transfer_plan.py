import sys
import unittest
from pathlib import Path
from unittest.mock import Mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import ai_director as ai


def brief():
    return dict(task="transfers", brief="Keep the opening near. Trade the drop.", source="analysis",
                positions={"2": [1, 0, 0], "3": [2, 0, 0]},
                passages=[dict(key="r1", control="fixedGobo", fixed=True, fixtures=[2],
                               spans=[dict(playback=0, start=1, end=3, scene="intro", strength=25)]),
                          dict(key="r2", control="fixedGobo", fixed=False, fixtures=[2, 3],
                               spans=[dict(playback=0, start=10, end=11, scene="drop", strength=95),
                                      dict(playback=7, start=1, end=3)])])


class TransferTest(unittest.TestCase):
    def test_constrained_request(self):
        complete = Mock(return_value={"r2": 3})
        self.assertEqual(ai.direct(brief(), complete=complete, override="local"), {"r2": 3})
        payload = complete.call_args.args[0]
        self.assertEqual(payload["model"], "local")
        schema = payload["response_format"]["json_schema"]["schema"]
        self.assertEqual(schema["properties"], {"r2": {"type": "integer", "enum": [2, 3]}})
        self.assertEqual(schema["required"], ["r2"])
        self.assertFalse(schema["additionalProperties"])

    def test_incompatible_or_overreaching_reply(self):
        for reply in (None, {}, {"r1": 2, "r2": 3}, {"r2": 1}, {"r2": "2"}, {"r2": 2.0},
                      {"r2": True}, {"r2": 3, "enabled": True}):
            with self.subTest(reply=reply), self.assertRaises(ai.ModelError):
                ai.direct(brief(), complete=lambda _: reply)

    def test_bad_context_never_leaves_the_director(self):
        complete = Mock()
        for key, value in (("fixtures", []), ("fixtures", [2, 2]), ("fixtures", [4]), ("fixed", 0),
                           ("control", "pan\n"), ("key", "r1"), ("name", "embedded"),
                           ("spans", [None]), ("spans", [{"playback": 0}])):
            data = brief()
            data["passages"][1][key] = value
            with self.subTest(key=key), self.assertRaises(ValueError):
                ai.direct(data, complete=complete)
        for key, value in (("positions", {"2": [0, 0, float("nan")]}), ("brief", " "),
                           ("source", "unknown"), ("show", "private"), ("passages", [])):
            with self.subTest(key=key), self.assertRaises(ValueError):
                ai.direct({**brief(), key: value}, complete=complete)
        complete.assert_not_called()


if __name__ == "__main__":
    unittest.main()
