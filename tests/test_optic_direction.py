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

    def test_open_means_open_and_not_a_new_insert(self):
        opening = reply(slot="0", direction="rest", amount=0, intent="clear")
        for brief in ("Open", "Clear the beam on the bass", "Reset this wheel", "slot 0", "no gobo"):
            with self.subTest(brief=brief):
                data = dict(example(), brief=brief)
                self.assertEqual(ai.direct(data, complete=lambda _: opening), opening)
                for bad in (reply(), dict(opening, amount=1), dict(opening, intent="reveal")):
                    with self.assertRaises(ai.ModelError):
                        ai.direct(data, complete=lambda _: bad)
        for brief in ("Do not open", "Never clear this wheel", "Choose a non-zero pattern"):
            with self.assertRaises(ai.ModelError):
                ai.direct(dict(example(), brief=brief), complete=lambda _: opening)

    def test_musical_brief_leaves_creative_options(self):
        data = dict(example(), brief="Choose a moving pattern for the drum transients, slow spin.")
        data["choices"][1]["mask"] = "triangles"
        data["choices"][3]["mask"] = "squares"
        for slot, direction, amount in (("1", "forward", 1), ("3", "reverse", 30)):
            chosen = reply(slot=slot, direction=direction, amount=amount, signal="attacks")
            self.assertEqual(ai.direct(data, complete=lambda _: chosen), chosen)
        for edit in (dict(intent="clear"), dict(intent="suspend"), dict(signal="bass"), dict(slot="0"),
                     dict(amount=0), dict(amount=100), dict(direction="index"), dict(direction="rest", amount=0)):
            with self.assertRaises(ai.ModelError):
                ai.direct(data, complete=lambda _: dict(chosen, **edit))
        fast = dict(example(), brief="Rapid spin on the kick")
        for driver in ("attacks", "bass"):
            chosen = reply(amount=70, signal=driver)
            self.assertEqual(ai.direct(fast, complete=lambda _: chosen), chosen)
        with self.assertRaises(ai.ModelError):
            ai.direct(fast, complete=lambda _: reply(amount=69))

    def test_preserve_stillness_and_explicit_angle(self):
        still = reply(direction="rest", amount=0, intent="suspend")
        for brief in ("Stationary texture", "Slot 3 without rotation", "Slot 3. Do not spin.",
                      "Hold still", "Position 3 at rest", "No movement."):
            with self.subTest(brief=brief):
                data = dict(example(), brief=brief)
                self.assertEqual(ai.direct(data, complete=lambda _: still), still)
                with self.assertRaises(ai.ModelError):
                    ai.direct(data, complete=lambda _: reply())
        aimed = reply(direction="index", amount=0)
        self.assertEqual(ai.direct(dict(example(), brief="Static pattern, index to 0%"),
                                   complete=lambda _: aimed), aimed)

    def test_no_silent_substitution_before_model(self):
        model = Mock()
        for brief in ("open and slot 2", "nonzero slot 0", "index 25% in reverse", "stationary spin",
                      "slot 2 forward 10.5%", "slot 3 reverse -25%", "slot -1", "position 1.5",
                      "slot 2 forward 101%", "use macro 1", "spin the open wheel", "slot 1 and slot 2"):
            with self.subTest(brief=brief), self.assertRaises(ValueError):
                ai.direct(dict(example(), brief=brief), complete=model)
        with self.assertRaises(ValueError):
            ai.direct(dict(example(), brief="Spin a texture", wheel="fixedGobo", drive=False), complete=model)
        model.assert_not_called()
