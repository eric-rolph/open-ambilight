import json
import sys
import unittest
from pathlib import Path
from unittest.mock import Mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import ai_director as ai


def example():
    return dict(task="wheel", section="drop", bpm=128, duration=7.5, wheel="indexedGobo", family="gobo",
                choices=[dict(slot=str(i), label=x, mask=m) for i, (x, m) in enumerate([
                    ("Open", "open"), ("Shape", "dots"), ("Bars", "bars"), ("Forest", "petals")])],
                drive=True, stepped=False, music=dict(energy=73, bass=64, tone=54, attacks=60, rise=12, air=50),
                current="patch", brief="Place slot 3 in reverse at 35%.")


def reply(**edits):
    return dict(dict(slot="3", direction="reverse", amount=35, intent="reveal", signal="bass"), **edits)


class WheelTests(unittest.TestCase):
    def test_user_choices_constrain_provider(self):
        model = Mock(return_value=reply())
        self.assertEqual(ai.direct(example(), complete=model, override="local"), reply())
        payload = model.call_args.args[0]
        self.assertEqual(payload["model"], "local")
        self.assertEqual(json.loads(payload["messages"][1]["content"]), example())
        rules = payload["response_format"]["json_schema"]["schema"]["properties"]
        for key in ("slot", "direction", "amount"):
            self.assertEqual(rules[key]["enum"], [reply()[key]])
        for edit in [dict(slot="2"), dict(direction="forward"), dict(amount=51), dict(command="add"),
                     dict(slot="macro1"), dict(intent="suspend all"), dict(signal="kick"), dict(amount=True)]:
            with self.assertRaises(ai.ModelError):
                ai.direct(example(), complete=lambda _: reply(**edit))

    def test_reject_before_provider(self):
        model = Mock()
        for error in [dict(file="private"), dict(wheel="unknown"), dict(drive=False), dict(brief="slot 0 forward"),
                      dict(brief="slot 3 reverse at 0%"), dict(brief="slot 4"), dict(brief="stepped reverse"),
                      dict(wheel="fixedGobo"), dict(brief=""), dict(choices=[]), dict(drive=1)]:
            with self.assertRaises(ValueError):
                ai.direct(dict(example(), **error), complete=model)
        model.assert_not_called()

    def test_correlated_drive_constraints(self):
        for bad in [dict(slot="0"), dict(direction="rest"), dict(direction="stepforward"),
                    dict(amount=0), dict(amount=101), dict(slot=1), dict(amount=35.1)]:
            with self.assertRaises(ai.ModelError):
                ai.direct(dict(example(), brief="Quiet rain"), complete=lambda _: reply(**bad))
        fixed = dict(example(), wheel="fixedGobo", drive=False, brief="A texture like falling rain")
        answer = reply(direction="rest", amount=0)
        self.assertEqual(ai.direct(fixed, complete=lambda _: answer), answer)
        for step, verb in [(True, "stepped forward"), (False, "index")]:
            qualified = dict(example(), stepped=step, brief=verb+" 70%")
            answer = reply(direction="stepforward" if step else "index", amount=70)
            self.assertEqual(ai.direct(qualified, complete=lambda _: answer), answer)
