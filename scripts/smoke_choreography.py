"""Check the Choreography desk in muted Chrome on Pages or a local build."""

import copy
import json
import os
import sys
from math import isclose
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

base = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:5191/"
out = Path(os.environ["STUDIO_SAMPLE_DIR"]) if os.getenv("STUDIO_SAMPLE_DIR") else None
if out:
    out.mkdir(parents=True, exist_ok=True)


def exercise(browser, strip):
    name = "Strip" if strip else "Festival"
    p = browser.new_page(
        viewport={"width": 1440, "height": 910},
        service_workers="block",
        reduced_motion="reduce",
        accept_downloads=True,
    )
    p.set_default_timeout(12000)
    errors = []
    p.on("pageerror", lambda e: errors.append(e.stack))

    def field(key):
        return p.locator("#cm-" + key)

    def app_button(key):
        return p.locator(f'[data-act="{key}"]:visible').first

    def snap(label):
        if out:
            p.screenshot(path=out / f"Choreography-{name}-{label}.png")

    def download(button, suffix=None):
        with p.expect_download() as dl:
            button.click()
        if out and suffix:
            dl.value.save_as(out / f"Choreography-{name}.{suffix}.json")
        return json.loads(dl.value.path().read_text(encoding="utf-8-sig"))

    def draft():
        return download(field("download"))

    def project():
        app_button("project").click()
        data = download(app_button("save"))
        if p.locator("#dialog").is_visible():
            p.keyboard.press("Escape")
        return data

    def command(text):
        field("lines").fill(text)
        field("run").click()

    def number(key, value):
        field(key).fill(str(value))
        field(key).blur()

    def view(which):
        # Compare the actual viewport at a paused time, omitting the caption and controls.
        field(which).click()
        expect(field(which)).to_have_attribute("aria-pressed", "true")
        p.evaluate(
            "() => new Promise(f => requestAnimationFrame(() => requestAnimationFrame(f)))"
        )
        box = p.locator(".cm-stage").bounding_box()
        return p.screenshot(
            clip={
                "x": box["x"] + 10,
                "y": box["y"] + 60,
                "width": box["width"] - 20,
                "height": box["height"] - 130,
            }
        )

    p.goto(base + "?show=motion&cue=9" + ("&rig=strip" if strip else ""), timeout=30000)
    modal = p.locator("dialog.cm-dialog[open]")
    expect(modal).to_be_visible()
    expect(field("rail").locator('[data-cm-cue="8"]')).to_have_attribute(
        "aria-pressed", "true"
    )
    expect(field("camera")).to_have_value("pixels" if strip else "5")
    expect(field("undo")).to_be_disabled()
    expect(field("save")).to_be_disabled()
    field("scrub").fill("0")
    field("scrub").fill("0.125")
    expect(field("play")).to_have_attribute("aria-pressed", "false")
    original = download(field("download"), "original.show")
    assert len(original["fixtures"]) == (1 if strip else 400)
    if strip:
        assert original["fixtures"][0]["ledCount"] == 120
    layer = int(field("layers").input_value())

    def selected(show):
        return show["cues"][8]["layers"][layer]

    snap("Compose")
    # Apply a template across multiple cues. Prove a single undo restores every layer.
    field("group").select_option("range")
    number("first", 8)
    number("last", 10)
    field("bank").select_option("all")
    field("length").select_option("4")
    p.locator('#cm-templates [data-shape="spectrum"]').click()
    scoped = draft()
    for i, cue in enumerate(scoped["cues"]):
        if i in (7, 8, 9):
            for row in cue["layers"]:
                shape = row["choreography"]
                assert shape["beats"] == 4 and shape["loop"]
                assert [k["at"] for k in shape["keys"]] == [0, 1, 2, 3, 4]
        else:
            assert cue == original["cues"][i], "Range edit affected another cue"
    field("compose").click()
    scored = draft()
    assert scored != scoped, "Automatic scoring left all template shapes in place"
    for i, cue in enumerate(scored["cues"]):
        if i in (7, 8, 9):
            assert all(row["choreography"]["beats"] == 4 for row in cue["layers"])
        else:
            assert cue == original["cues"][i], "Scoring affected another cue"
    field("undo").click()
    assert draft() == scoped
    field("undo").click()
    assert draft() == original

    # Run editable commands directly, with no local model or network dependency.
    field("group").select_option("current")
    field("ai").click()
    command("shape still 8 once 100\ncurve level 0 0 0 0 0")
    expect(field("save")).to_be_enabled()
    assert view("before") != view("after"), "All-dark draft rendered like the original"
    expect(field("before")).to_have_attribute("aria-pressed", "false")
    field("undo").click()
    field("bank").select_option("picked")
    command(
        "shape still 8 once 100\ncurve level 20 40 60 80 100\ncurve hue -60 -30 0 30 60"
    )
    programmed = draft()
    shape = selected(programmed)["choreography"]
    assert shape["beats"] == 8 and not shape["loop"]
    assert len(shape["keys"]) == 5
    for n, key in enumerate(shape["keys"]):
        assert key["at"] == 2 * n and key["hue"] == 30 * n - 60
        assert isclose(key["level"], (n + 1) / 5)
    expected = copy.deepcopy(original)
    selected(expected)["choreography"] = shape
    selected(expected).setdefault("program", {}).setdefault("fields", {})["choreography"] = "operator"
    assert programmed == expected, "Commands changed more than the selected layer"
    snap("Commands")
    field("trim").click()
    number("trim-level", 80)
    number("trim-hue", 15)
    field("trim-preview").click()
    expected = copy.deepcopy(programmed)
    for point in selected(expected)["choreography"]["keys"]:
        point["level"] *= 0.8
        point["hue"] += 15
    assert draft() == expected
    snap("Trim")
    field("undo").click()
    field("ai").click()
    command("scale level 80\noffset hue 15")
    assert draft() == expected, "Trim and AI adjustments must agree"
    field("undo").click()
    command("shape still 2 loop 90\ncurve level 0 10 500 50 0")
    expect(field("status")).to_contain_text("Intensity")
    assert draft() == programmed, "Invalid commands partially applied"
    command("key 2 hue 26")
    expected = copy.deepcopy(programmed)
    selected(expected)["choreography"]["keys"][1]["hue"] = 26
    assert draft() == expected
    field("undo").click()
    assert draft() == programmed
    print(name, "scope, original/draft and editable commands OK", flush=True)

    # Drag in real screen coordinates and verify snapping, value and history granularity.
    p.locator('[data-lane="level"]').click()
    field("snap").select_option("1")
    chart = field("chart")
    chart.scroll_into_view_if_needed()
    knot = chart.locator('[data-knot="2"]').bounding_box()
    graph = chart.bounding_box()
    p.mouse.move(knot["x"] + knot["width"] / 2, knot["y"] + knot["height"] / 2)
    p.mouse.down()
    p.mouse.move(
        graph["x"] + 10 + (graph["width"] - 20) * 5 / 8,
        graph["y"] + graph["height"] - 12 - (graph["height"] - 40) * 0.25,
        steps=8,
    )
    p.mouse.up()
    expect(field("at")).to_have_value("5")
    dragged = draft()
    level = selected(dragged)["choreography"]["keys"][2]["level"]
    assert abs(level - 0.25) < 0.025, level
    expected = copy.deepcopy(programmed)
    middle = selected(expected)["choreography"]["keys"][2]
    middle.update(at=5, level=level)
    assert dragged == expected, "Dragging modified another key or lane"
    field("undo").click()
    assert draft() == programmed, "A drag should be one edit"
    field("redo").click()
    assert draft() == dragged

    field("key").click()
    number("hue", 42)
    field("ease").select_option("hold")
    middle.update(hue=42, ease="hold")
    snap("Keys")
    final = download(field("download"), "show")
    assert final == expected
    field("shape").click()
    saved = download(field("export"), "motion")
    assert saved == {
        "format": "open-ambilight/motion/1",
        "shape": selected(final)["choreography"],
    }
    field("clear").click()
    assert "choreography" not in selected(draft())
    with p.expect_file_chooser() as chooser:
        field("import").click()
    chooser.value.set_files(
        {
            "name": "Phrase.motion.json",
            "mimeType": "application/json",
            "buffer": json.dumps(saved).encode(),
        }
    )
    expect(field("paste")).to_be_enabled()
    field("paste").click()
    assert draft() == final, "Shape changed on reimport"
    print(
        name, "graph drag, undo/redo, key inspector and shape round trip OK", flush=True
    )

    field("save").click()
    expect(modal).to_have_count(0)
    expect(app_button("outputs")).to_contain_text("Preview")
    assert project() == final, "Apply diverged from the downloaded draft"
    app_button("undo").click()
    assert project() == original, "One parent undo should restore the original show"

    p.keyboard.press("j")
    expect(modal).to_be_visible()
    expect(field("undo")).to_be_disabled()
    p.set_viewport_size({"width": 390, "height": 800})
    for key in ("save", "close", "undo", "download", "key", "trim"):
        expect(field(key)).to_be_in_viewport()
    assert modal.evaluate("e => e.scrollWidth <= e.clientWidth")
    assert draft() == original, "Phone draft export does not match the show"
    field("key").click()
    number("hue", 59)
    expect(field("save")).to_be_enabled()
    snap("Phone")
    field("undo").click()
    expect(field("save")).to_be_disabled()
    field("close").click()
    expect(modal).to_have_count(0)
    assert not errors, errors
    p.context.close()
    print(name, "Apply, project undo, shortcut reopen and phone editing OK", flush=True)


with sync_playwright() as pw:
    browser = pw.chromium.launch(channel="chrome", headless=True, args=["--mute-audio"])
    exercise(browser, strip=False)
    exercise(browser, strip=True)
    browser.close()
