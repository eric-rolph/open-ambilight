"""Exercise cue balance, transfer review and offline persistence in muted Chrome."""

import copy
import csv
import io
import json
import os
import re
import sys
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

base = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:5191/"
out = Path(os.environ["STUDIO_SAMPLE_DIR"]) if os.getenv("STUDIO_SAMPLE_DIR") else None
if out:
    out.mkdir(exist_ok=True, parents=True)

desktop = {"width": 1440, "height": 910}
trim = {"gain": 0.24, "saturation": 1, "hue": 0}


def operator_balance(cue):
    cue.setdefault("program", {}).setdefault("fields", {})["balance"] = "operator"


def check_meter(text):
    rows = list(csv.DictReader(io.StringIO(text)))
    zones = {r["Group"]: r for r in rows if r["Type"] == "Zone"}
    fixtures = [r for r in rows if r["Type"] != "Zone"]
    assert all(r["Look"] == "cue 17" for r in rows)
    assert {int(r["Number"]) for r in fixtures} == set(range(1, 401))
    assert len(fixtures) == 400 and zones["all"]["Pixels"] == "9408"
    assert 30 < float(zones["all"]["Before Pixel mean %"]) < 31
    assert 7 < float(zones["all"]["After Pixel mean %"]) < 7.5
    assert float(zones["pixels"]["After Pixel mean %"]) < float(
        zones["pixels"]["Before Pixel mean %"]
    )
    # Share has a new denominator because we changed other fixtures.
    heads = [r for r in fixtures if r["Type"] in ("moving_head", "spot")]
    assert len(heads) == int(zones["heads"]["Fixtures"]) == 192
    assert float(zones["heads"]["After Share %"]) > float(
        zones["heads"]["Before Share %"]
    )
    for row in [zones["heads"], *heads]:
        for metric in (
            "Lit",
            "Fixture mean %",
            "Pixel mean %",
            "Peak %",
            "At 255 %",
            "Tint",
        ):
            assert row["Before " + metric] == row["After " + metric], (
                row["Name"],
                metric,
            )


with sync_playwright() as pw:
    app = pw.chromium.launch(channel="chrome", headless=True, args=["--mute-audio"])
    p = app.new_page(viewport=desktop, service_workers="block", accept_downloads=True)
    p.set_default_timeout(12000)
    errors = []
    p.on("pageerror", lambda ex: errors.append(ex.stack))

    def one(css):
        return p.locator(css).first

    def b(key):
        return one("#bm-" + key)

    def t(key):
        return one("#tr-" + key)

    def act(key):
        one(f'[data-act="{key}"]:visible').click()

    def get(button, name=None):
        with p.expect_download() as download:
            button.click()
        if out and name:
            download.value.save_as(out / name)
        return download.value.path().read_text(encoding="utf-8-sig")

    def snap(name):
        if out:
            p.wait_for_timeout(350)
            p.screenshot(path=out / ("Balance-" + name + ".png"))

    def number(key, value):
        b(key).fill(str(value))
        b(key).blur()

    def silhouette():
        expect(b("cue")).to_have_value("16")
        expect(b("look")).to_contain_text("Silhouette")
        expect(b("target")).to_have_text("cue 17")
        expect(one("[data-bmz=pixels]")).to_have_attribute("aria-pressed", "true")

    def inspect_show():
        act("project")
        data = json.loads(get(one("[data-act=save]:visible")))
        if one("#dialog").is_visible():
            p.keyboard.press("Escape")
        return data

    p.goto(base + "?show=balance", timeout=30000)
    silhouette()
    expect(b("save")).to_be_disabled()
    print("Loaded", one("script[type=module][src]").get_attribute("src"), flush=True)
    original = json.loads(get(b("download")))
    b("play").click()
    # Pause on the same frame for all three previews.
    b("scrub").press("Home")
    b("scrub").press("PageUp")
    expect(b("scrub")).to_have_value("0.1")
    start, end = [c["time"] for c in original["cues"][16:18]]
    ticks = int((start + (end - start) * 0.1) * 100)
    stamp = f"{ticks // 6000:02}:{ticks // 100 % 60:02}.{ticks % 100:02}"
    b("source").click()
    expect(b("live")).to_contain_text("Source rig")
    expect(b("time")).to_have_text(stamp)
    b("before").click()
    expect(b("live")).to_contain_text("Before")
    expect(b("time")).to_have_text(stamp)
    snap("before")
    b("match").click()
    expect(b("live")).to_contain_text("After")
    expect(b("time")).to_have_text(stamp)
    expect(b("gain")).to_have_value("24")
    expect(b("lines")).to_have_value("balance cue 17 pixels gain 24")
    snap("after")
    check_meter(get(b("csv"), "Balance-cue-17.csv"))
    corrected = json.loads(get(b("download"), "Balance-corrected.show.json"))
    assert "balance" not in original["cues"][16]
    original["cues"][16]["balance"] = {"pixels": trim}
    operator_balance(original["cues"][16])
    assert corrected == original, "Trim modified unrelated programming"
    # Explicit removal is also operator-owned. Undo restores both the grade
    # and the provenance, including every unrelated cue and playback.
    b("reset").click()
    reset = copy.deepcopy(corrected)
    del reset["cues"][16]["balance"]
    assert json.loads(get(b("download"))) == reset
    b("undo").click()
    assert json.loads(get(b("download"))) == corrected
    b("redo").click()
    assert json.loads(get(b("download"))) == reset
    b("undo").click()
    assert json.loads(get(b("download"))) == corrected
    print(
        "Cue 17: pixel gain 24%, unchanged levels and tint on all 192 heads", flush=True
    )

    # A typed edit cannot escape the selected cue or issue other show commands.
    b("lines").fill("balance cue 17 pixels gain 5\nbalance cue 18 pixels gain 20")
    b("try").click()
    expect(b("status")).to_have_class("bm-warn")
    expect(b("gain")).to_have_value("24")
    b("lines").fill("balance cue 17 pixels hue -12 saturation 120")
    b("try").click()
    expect(b("hue")).to_have_value("-12")
    b("undo").click()
    expect(b("saturation")).to_have_value("100")
    b("redo").click()
    expect(b("saturation")).to_have_value("120")
    b("undo").click()

    b("scope").select_option("range")
    number("first", 16)
    number("last", 18)
    expect(b("target")).to_have_text("cue 16-18")
    expect(b("match")).to_be_disabled()
    b("warm").click()
    draft = json.loads(get(b("download")))
    assert [
        i
        for i, c in enumerate(draft["cues"], 1)
        if c.get("balance", {}).get("pixels", {}).get("hue") == 30
    ] == [16, 17, 18]
    assert draft["cues"][16]["balance"]["pixels"]["gain"] == 0.24
    b("undo").click()
    b("bank").select_option("4")
    b("cue").select_option("1")
    expect(b("target")).to_have_text("playback 4 step 2")
    one("[data-bmz=heads]").click()
    number("n-gain", 65)
    draft = json.loads(get(b("download")))
    expected = copy.deepcopy(corrected)
    bank = next(x for x in expected["executors"] if x["slot"] == 4)
    step = bank["steps"][1]
    assert "balance" not in step
    step["balance"] = {"heads": {**trim, "gain": 0.65}}
    operator_balance(step)
    assert draft == expected, "A step change leaked into other looks"
    b("undo").click()
    assert json.loads(get(b("download"))) == corrected
    b("bank").select_option("0")
    b("cue").select_option("16")
    one("[data-bmz=pixels]").click()
    silhouette()
    expect(b("gain")).to_have_value("24")
    b("save").click()
    expect(b("save")).to_be_hidden()
    expect(one("[data-act=outputs]")).to_contain_text("Preview")
    assert inspect_show() == corrected
    p.keyboard.press("m")
    b("cue").select_option("16")
    expect(b("gain")).to_have_value("24")
    b("close").click()
    p.reload(timeout=30000)
    silhouette()
    assert json.loads(get(b("download"))) == corrected
    print(
        "Scope, typed edits, undo/redo, three-cue range, playback isolation and save/reopen OK",
        flush=True,
    )

    p.set_viewport_size({"width": 390, "height": 800})
    p.reload(timeout=30000)
    silhouette()
    expect(one('[data-bmc="16"]')).to_be_in_viewport()
    expect(b("source")).to_be_in_viewport()
    expect(b("match")).to_be_in_viewport()
    assert one("dialog.bm-dialog[open]").evaluate("e => e.scrollWidth <= e.clientWidth")
    snap("phone")
    b("fixtures").click()
    b("find").fill("#400 ")
    expect(one('[data-bmf="399"]')).to_be_visible()
    one('[data-bmf="399"]').click()
    expect(one('[data-bmf="399"]')).to_have_attribute("aria-pressed", "true")
    b("zones").click()
    one("[data-bmz=pixels]").click()
    b("half").click()
    expect(b("gain")).to_have_value("50")
    expect(b("undo")).to_be_in_viewport()
    b("undo").click()
    expect(b("gain")).to_have_value("24")
    b("close").click()
    expect(b("close")).to_be_hidden()
    print("Phone layout, fixture inspection and sticky undo OK", flush=True)

    # Rehearse a full progression, keeping cue 17's targeted trim independent.
    p.set_viewport_size(desktop)
    for suffix, name, fixtures in [
        ("", "Festival", 400),
        ("&rig=strip", "Strip", 1),
    ]:
        p.goto(base + "?show=balance&cue=9" + suffix, timeout=30000)
        expect(b("cue")).to_have_value("8")
        one("[data-bmz=all]").click()
        baseline = json.loads(get(b("download")))
        assert len(baseline["fixtures"]) == fixtures
        if name == "Strip":
            assert baseline["fixtures"][0]["ledCount"] == 120
        else:
            assert baseline == corrected
        for key in ("polar", "orchid", "ember", "prism"):
            b("story").click()
            b("arc").select_option(key)
            expect(one('[data-bms="8"]')).to_have_attribute("title", "09 · Drop")
            if key == "prism":
                snap(name + "-story")
            b("score").click()
            expect(b("lines")).to_have_value(
                re.compile(r"balance cue 9 all hue -?\d+ saturation \d+")
            )
            data = json.loads(get(b("download"), name + "-" + key + ".show.json"))
            if key == "prism":
                snap(name + "-drop")
            count = 0
            expected = copy.deepcopy(baseline)
            for i, cue in enumerate(data["cues"]):
                if "all" in cue.get("balance", {}):
                    count += 1
                    grade = cue["balance"]["all"]
                    assert set(grade) == {"gain", "hue", "saturation"} and grade["gain"] == 1
                    target = expected["cues"][i]
                    target.setdefault("balance", {})["all"] = grade
                    operator_balance(target)
            assert count >= 15 and data == expected, "Story touched other programming"
            b("undo").click()
            assert json.loads(get(b("download"))) == baseline
        b("redo").click()
        b("cue").select_option("16")
        b("flow").click()
        expect(b("cue")).to_have_value("17", timeout=6500)
        b("warm").click()
        expect(b("flow")).to_have_attribute("aria-pressed", "false")
        b("close").click()
        one("#bm-discard button").click()
        expect(b("save")).to_be_enabled()
        p.keyboard.press("Escape")
        one("#bm-discard button:last-child").click()
        expect(b("close")).to_be_hidden()
        print(
            name,
            "four stories, independent grades, Follow, undo and discard OK",
            flush=True,
        )

    # Keep one correction in a transfer draft, rerender, then undo the draft.
    p.set_viewport_size(desktop)
    p.goto(base + "?show=tour", timeout=30000)
    t("fill").click()
    expect(t("state")).to_contain_text("400 of 400")
    t("apply").click()
    expect(t("progress")).to_contain_text("3 changes to review", timeout=24000)
    one('[data-bar="16"]').click()
    expect(t("reading")).to_contain_text("Silhouette")
    t("balance").click()
    silhouette()
    b("match").click()
    expect(b("gain")).to_have_value("24")
    b("save").click()
    expect(t("progress")).to_contain_text("2 changes to review", timeout=24000)
    expect(one('[data-check="16"]')).not_to_have_class("tr-change")
    t("undo").click()
    t("scan").click()
    expect(t("progress")).to_contain_text("3 changes to review", timeout=24000)
    expect(one('[data-check="16"]')).to_have_class("tr-change")
    t("close").click()
    assert "balance" not in inspect_show()["cues"][16]
    assert not errors, errors
    app.close()
    print(
        "Nested rig transfer review: 3 changes, 2 after correction, 3 after transfer undo"
    )
