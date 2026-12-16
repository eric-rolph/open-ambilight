"""Exercise the camera-aware route at the same entry point as the local launcher."""
import json
import sys
import unittest
from pathlib import Path
from unittest.mock import Mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import ai_director as ai


def request():
    cues = [dict(n=n, section=section, start=(n-1)*8, end=n*8, locked=False, energy=50,
                 bass=40, air=33, attacks=60, tone=70, rise=12, level=81, motion=55,
                 width=78, palette="moon", shape="steady") for n, section in enumerate(
                     ["build", "drop", "breakdown"], 1)]
    readings = [dict(n=n, delta=-3, palette="moon", keep=n==3, samples=[[21.5, 18, 23], [5, 7, 10]])
                for n in (2, 3)]
    return dict(task="balance", style="tide", bpm=128, duration=24, brief="Leave room for a return.",
                targets=[2, 3], cues=cues, views=["front", "side"], readings=readings,
                rig=dict(enabled=120, color=40, pixels=1))


def reply():
    return {"c2": dict(delta=-5, palette="glacier", intent="withhold", signal="bass"),
            "c3": dict(delta=-1, palette="moon", intent="release", signal="tone")}


class BalanceTests(unittest.TestCase):
    def test_constraints_and_measurements(self):
        model = Mock(return_value=reply())
        result = ai.direct(request(), complete=model, override="local-artist")
        self.assertEqual(result["goals"], [dict(n=n, **v) for n, v in zip([2, 3], reply().values())])
        payload = model.call_args.args[0]
        self.assertEqual(payload["model"], "local-artist")
        body = json.loads(payload["messages"][1]["content"])
        self.assertEqual(body["cues"]["c2"]["views"]["side"], [5, 7, 10])
        self.assertEqual(body["cues"]["c2"]["music"]["bass"], 40)
        self.assertEqual(payload["response_format"]["json_schema"]["schema"]
                         ["properties"]["c3"]["properties"]["palette"]["enum"], ["moon"])

    def test_reject_before_model(self):
        model = Mock()
        for change in [
                lambda p: p["cues"][1].update(locked=True),
                lambda p: p["readings"][0].update(n=3),
                lambda p: p["readings"][0].update(delta=31),
                lambda p: p["readings"][0].update(samples=[[0]*3, [0, 1, float("nan")]]),
                lambda p: p["readings"][0].update(samples=[[11, 8]]),
                lambda p: p["readings"][1].update(palette="gold"),
                lambda p: p["rig"].update(color=400),
                lambda p: p.update(views=["front", "front"]),
                lambda p: p.update(views=["rear", "desk"]),
                lambda p: p.update(file="private.wav")]:
            p = request()
            change(p)
            with self.assertRaises(ValueError):
                ai.direct(p, complete=model)
        model.assert_not_called()

    def test_invalid_reply_is_rejected_atomically(self):
        for key, value in [("delta", True), ("delta", 2.1), ("delta", -31), ("delta", "4"),
                           ("palette", "shimmer"), ("palette", "gold"), ("signal", "red"),
                           ("intent", "send"), ("extra", 23)]:
            r = reply()
            r["c3"][key] = value
            with self.assertRaises(ai.ModelError):
                ai.direct(request(), complete=lambda payload: r)
        for item in [{}, dict(reply(), c4=reply()["c2"]), None]:
            with self.assertRaises(ai.ModelError):
                ai.direct(request(), complete=lambda payload: item)

    def test_monochrome_rig(self):
        p = request()
        p["rig"]["color"] = 0
        with self.assertRaises(ai.ModelError):
            ai.direct(p, complete=lambda payload: reply())
