"""Exercise Song arc in an isolated, muted Chrome session on a local build or Pages.

    python scripts/smoke_arc.py [http://127.0.0.1:5191/]
    python scripts/smoke_arc.py https://eric-rolph.github.io/open-ambilight/

Set STUDIO_SAMPLE_DIR to retain the screenshots, whole shows, arc maps and CSV
cue sheets. No model, sound output, live signal or connected rig is required.
"""

import copy
import csv
import io
import json
import os
import sys
import time
from math import floor
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

base = (sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:5191/").rstrip(
    "/"
) + "/"
out = Path(os.environ["STUDIO_SAMPLE_DIR"]) if os.getenv("STUDIO_SAMPLE_DIR") else None
if out:
    out.mkdir(parents=True, exist_ok=True)


def manual(cue, *keys):
    fields = cue.setdefault("program", {}).setdefault("fields", {})
    for key in keys:
        fields["arc." + key] = "operator"


def alter(show, i, **patch):
    """Manual edits remove stale direction text but leave the programmed layers intact."""
    a = show["cues"][i]["arc"]
    changed = [k for k, v in patch.items() if a.get(k) != v]
    if changed:
        manual(show["cues"][i], *changed)
        a.pop("reason", None)
        a.update(patch)


def check_sheet(raw, show):
    rows = list(csv.DictReader(io.StringIO(raw.decode("utf-8-sig"))))
    starts = [cue["time"] for cue in show["cues"]] + [show["duration"]]
    assert len(rows) == len(show["cues"])
    for i, row in enumerate(rows):
        cue = show["cues"][i]
        a = cue["arc"]
        assert int(row["Cue"]) == i + 1 and row["Name"] == cue["name"], row
        assert (
            float(row["Start seconds"]) == starts[i]
            and float(row["End seconds"]) == starts[i + 1]
        ), row
        assert (
            int(row["Light %"]) == a["level"] and int(row["Motion %"]) == a["motion"]
        ), row
        assert int(row["Width %"]) == a["width"] and row["Palette"] == a["palette"], row
        assert (
            row["Shape"] == a["shape"]
            and row["Locked"] == str(a.get("locked", False)).lower()
        ), row
        assert row["Direction"] == a.get("reason", "") and row["Music notes"], row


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

    def cm(key):
        return p.locator("#cm-" + key)

    def arc(key):
        return p.locator("#arc-" + key)

    def button(key):
        return p.locator(f'[data-act="{key}"]:visible').first

    def number(key, value):
        arc(key).fill(str(value))
        arc(key).blur()

    def snap(label):
        if out:
            p.screenshot(path=out / f"Arc-{name}-{label}.png")

    last_download = 0

    def download(control, suffix=None):
        # Pace tiny strip downloads below Chrome's burst limit.
        nonlocal last_download
        remaining = last_download + 0.125 - time.monotonic()
        if remaining > 0:
            time.sleep(remaining)
        with p.expect_download() as caught:
            control.click()
        last_download = time.monotonic()
        if out and suffix:
            caught.value.save_as(out / f"Arc-{name}.{suffix}")
        return caught.value.path().read_bytes()

    def draft(suffix=None):
        return json.loads(download(cm("download"), suffix))

    def project():
        button("project").click()
        result = json.loads(download(button("save")))
        if p.locator("#dialog").is_visible():
            p.keyboard.press("Escape")
        return result

    def load_arc(raw):
        with p.expect_file_chooser() as picked:
            arc("open").click()
        picked.value.set_files(
            {"name": "test.arc.json", "mimeType": "application/json", "buffer": raw}
        )

    def graph_point(i, v):
        box = arc("graph").bounding_box()
        t = (starts[i] + starts[i + 1]) / 2
        return box["x"] + box["width"] * t / original["duration"], box["y"] + box[
            "height"
        ] * v

    def pressed(control, enabled=True):
        expect(control).to_have_attribute("aria-pressed", str(enabled).lower())

    p.goto(base + "?show=arc&cue=9" + ("&rig=strip" if strip else ""), timeout=30000)
    print(
        name,
        p.locator("script[type=module][src]").first.get_attribute("src"),
        flush=True,
    )
    modal = p.locator("dialog.arc-dialog[open]")
    expect(modal).to_be_visible()
    expect(arc("event")).to_have_value("8")
    expect(arc("scope")).to_have_value("one")
    expect(cm("save")).to_be_disabled()
    expect(cm("undo")).to_be_disabled()
    pressed(cm("play"), False)
    pressed(cm("listen"), False)
    pressed(arc("draw"), False)
    pressed(arc("tab-level"))
    original = draft("original.show.json")
    assert len(original["fixtures"]) == (1 if strip else 400)
    if strip:
        assert original["fixtures"][0]["ledCount"] == 120
        expect(cm("camera")).to_have_value("pixels")
    starts = [cue["time"] for cue in original["cues"]] + [original["duration"]]
    selected = original["cues"][8]["arc"]
    assert selected["level"] > 0 and selected["shape"] != "echo"
    for k in ("level", "motion", "width", "palette", "shape"):
        expect(arc(k)).to_have_value(str(selected[k]))
    expect(cm("name")).to_have_text(original["cues"][8]["name"])
    snap("Timeline")

    # A captured pointer can blur the active control. Native dialog Escape
    # must cancel this gesture without closing or creating an undo entry.
    arc("draw").click()
    p.mouse.move(*graph_point(5, 0.82))
    p.mouse.down()
    p.mouse.move(*graph_point(9, 0.82))
    expect(arc("level-num")).to_have_value("0")
    p.keyboard.press("Escape")
    expect(arc("level-num")).to_have_value(str(selected["level"]))
    p.mouse.up()
    expect(modal).to_be_visible()
    expect(cm("save")).to_be_disabled()
    expect(cm("undo")).to_be_disabled()
    assert draft() == original, "Escape left an uncommitted stroke"
    arc("draw").click()

    # A continuous fader stroke is one edit, even if many input events fire.
    slider = arc("level")
    slider.scroll_into_view_if_needed()
    rect = slider.bounding_box()
    p.mouse.move(rect["x"] + rect["width"] - 7, rect["y"] + rect["height"] / 2)
    p.mouse.down()
    p.mouse.move(rect["x"] + 1, rect["y"] + rect["height"] / 2, steps=12)
    p.mouse.up()
    expect(arc("level-num")).to_have_value("0")
    silent = copy.deepcopy(original)
    alter(silent, 8, level=0)
    assert draft() == silent, "Fader changed other cue data"
    cm("undo").click()
    expect(cm("undo")).to_be_disabled()
    assert draft() == original, "Continuous slider input was not one edit"
    cm("redo").click()
    assert draft() == silent
    number("motion-num", 101)
    expect(arc("warning")).to_be_visible()
    expect(arc("motion-num")).to_have_value(str(selected["motion"]))
    assert draft() == silent, "Invalid fader input changed the draft"
    expected = copy.deepcopy(original)
    for field, value in (("level", 69), ("motion", 32), ("width", 78)):
        number(field + "-num", value)
        expect(arc(field)).to_have_value(str(value))
        pressed(arc("tab-" + field))
        alter(expected, 8, **{field: value})
    arc("palette").select_option("rainbow")
    arc("shape").select_option("echo")
    alter(expected, 8, palette="rainbow", shape="echo")
    expect(arc("swatches").locator("i")).to_have_count(6)
    expect(arc("now")).to_contain_text("Rainbow")
    cm("before").click()
    pressed(cm("before"))
    expect(arc("now")).not_to_contain_text("Echo")
    cm("after").click()
    pressed(cm("after"))
    expect(arc("now")).to_contain_text("Echo")
    assert draft() == expected, (
        "Manual controls or A/B comparison changed unrelated data"
    )
    arc("lock").click()
    expected["cues"][8]["arc"]["locked"] = True
    manual(expected["cues"][8], "locked")
    pressed(arc("lock"))
    for field in ("level", "motion", "width", "palette", "shape", "reset"):
        expect(arc(field)).to_be_disabled()
    assert draft() == expected
    snap("Locked")
    print(name, "manual faders, lock, shape, colors and A/B OK", flush=True)

    # Draw one fast stroke over six cues. A single move tests interpolation
    # across the short pickup cue, with the drop locked inside the selection.
    arc("fit").click()
    arc("tab-motion").click()
    arc("draw").click()
    pressed(arc("draw"))
    graph = arc("graph")
    # Points just beyond the top and bottom graph lines clamp to exactly 100 and 0.
    start = graph_point(5, 0.82)
    end = graph_point(10, 0.325)

    def stroke():
        p.mouse.move(*start)
        p.mouse.down()
        expect(arc("motion-num")).to_have_value("0")
        p.mouse.move(*end)
        expect(arc("motion-num")).to_have_value("100")

    stroke()
    graph.dispatch_event(
        "pointercancel", {"pointerId": 1, "pointerType": "mouse", "isPrimary": True}
    )
    p.mouse.up()
    expect(arc("event")).to_have_value("8")
    pressed(arc("lock"))
    assert draft() == expected, "A canceled graph gesture leaked into the draft"
    cm("undo").click()
    pressed(arc("lock"), False)
    cm("redo").click()
    pressed(arc("lock"))
    stroke()
    p.mouse.up()
    drawn = copy.deepcopy(expected)
    for i in range(5, 11):
        if i != 8:
            alter(drawn, i, motion=(i - 5) * 20)
    assert draft() == drawn, (
        "Draw skipped a cue, changed a lock or crossed the stroke endpoints"
    )
    cm("undo").click()
    assert draft() == expected, "The draw gesture should have a single undo point"
    cm("redo").click()
    assert draft() == drawn
    snap("Draw")
    arc("draw").click()
    pressed(arc("draw"), False)
    arc("tab-width").click()
    p.mouse.move(*graph_point(6, 0.5))
    p.mouse.down()
    p.mouse.move(*graph_point(9, 0.82), steps=7)
    p.mouse.up()
    single = copy.deepcopy(drawn)
    alter(single, 6, width=0)
    expect(arc("event")).to_have_value("6")
    assert draft() == single, "Normal dragging changed neighboring cues"
    print(
        name,
        "pointer cancellation, stroke interpolation and single-cue drag OK",
        flush=True,
    )

    # Ramp follows song time, including the irregularly spaced starts around
    # the drop. Locking the entire range and unlocking must preserve all values.
    cm("rail").locator('[data-arc-index="10"]').click(modifiers=["Shift"])
    expect(arc("scope")).to_have_value("range")
    expect(arc("first")).to_have_value("7")
    expect(arc("last")).to_have_value("11")
    expect(arc("count")).to_have_text("4 / 5 editable")
    arc("ramp").locator("summary").click()
    arc("ramp-key").select_option("width")
    number("from", 15)
    number("to", 88)
    arc("ramp-go").click()
    ramped = copy.deepcopy(single)
    for i in (6, 7, 9, 10):
        t = (starts[i] - starts[6]) / (starts[10] - starts[6])
        alter(ramped, i, width=floor(15 + 73 * t + 0.5))
    assert draft() == ramped, "Ramp failed to respect elapsed time and the locked cue"
    snap("Ramp")
    cm("undo").click()
    assert draft() == single
    cm("redo").click()
    assert draft() == ramped
    arc("protect").click()
    expect(arc("count")).to_have_text("0 / 5 editable")
    expect(arc("ramp-go")).to_be_disabled()
    locked = copy.deepcopy(ramped)
    for c in locked["cues"][6:11]:
        c["arc"]["locked"] = True
        manual(c, "locked")
    assert draft() == locked
    arc("protect").click()
    expect(arc("count")).to_have_text("5 / 5 editable")
    # Unlock removes the value. Ownership of that removal survives.
    unlocked = copy.deepcopy(locked)
    for c in unlocked["cues"][6:11]:
        c["arc"].pop("locked")
    assert draft() == unlocked
    arc("event").select_option("8")
    arc("lock").click()
    pressed(arc("lock"))
    relocked = copy.deepcopy(unlocked)
    relocked["cues"][8]["arc"]["locked"] = True
    assert draft() == relocked
    arc("lock").click()
    pressed(arc("lock"), False)
    expect(arc("level-num")).to_be_enabled()
    assert draft() == unlocked
    cm("undo").click()
    saved = download(cm("download"), "show.json")
    final = json.loads(saved)
    assert final == relocked
    print(
        name, "time-based ramp, individual and group locks, undo / redo OK", flush=True
    )

    # Export both formats. Change a single cue, then check that a mismatched
    # file is rejected and a valid file restores the selected cue exactly.
    arc("music").click()
    expect(arc("reading")).to_contain_text("Synth study mix", timeout=20000)
    expect(arc("change")).to_contain_text("Rainbow")
    expect(arc("meters").locator("div")).to_have_count(6)
    check_sheet(download(arc("csv"), "arc.csv"), final)
    raw = download(arc("save"), "arc.json")
    data = json.loads(raw)
    assert data == {
        "format": "open-ambilight/arc/1",
        "layerColors": True,
        "duration": final["duration"],
        "cues": [{"start": q["time"], "arc": q.get("arc")} for q in final["cues"]],
    }
    snap("Music")
    arc("event").select_option("6")
    arc("adjust").click()
    arc("reset").click()
    reset = copy.deepcopy(final)
    cue = reset["cues"][6]
    previous = cue.pop("arc")
    neutral = dict(level=100, motion=100, width=100, palette="source", shape="steady")
    manual(cue, *(key for key, value in neutral.items() if previous[key] != value))
    assert draft() == reset
    cm("undo").click()
    assert draft() == final
    cm("redo").click()
    assert draft() == reset
    expect(arc("palette")).to_have_value("source")
    arc("music").click()
    data["cues"][-1]["start"] += 0.125
    load_arc(json.dumps(data).encode())
    expect(arc("warning")).to_contain_text("different start")
    assert draft() == reset, "Loading a mismatched file changed part of the show"
    load_arc(raw)
    expect(arc("warning")).to_be_hidden()
    expect(arc("width-num")).to_have_value("15")
    # Arc maps carry looks, not ownership. Re-importing the selected look is
    # an explicit operator action, including any fields reset to neutral above.
    final["cues"][6]["program"] = copy.deepcopy(cue["program"])
    assert draft() == final, "Arc round trip lost timing, locks or source layer data"
    saved = download(cm("download"), "restored.show.json")
    assert json.loads(saved) == final
    pressed(cm("listen"), False)
    print(name, "cue sheet, whole show, reset and selected arc import OK", flush=True)

    cm("save").click()
    expect(modal).to_have_count(0)
    expect(button("outputs")).to_contain_text("Preview")
    assert project() == final, "Apply diverged from the downloaded draft"
    p.keyboard.press("a")
    expect(modal).to_be_visible()
    expect(cm("save")).to_be_disabled()
    expect(cm("undo")).to_be_disabled()
    assert draft() == final, "Opening Song arc lost applied edits"
    arc("event").select_option("8")
    pressed(arc("lock"))
    expect(arc("palette")).to_have_value("rainbow")
    cm("close").click()
    expect(modal).to_have_count(0)
    button("undo").click()
    assert project() == original, "Project undo should restore the full starting show"
    # Open the actual exported JSON on top of the reverted project. A new
    # commit clears redo once the asynchronous file read has completed.
    expect(button("redo")).to_be_enabled()
    button("project").click()
    with p.expect_file_chooser() as picked:
        button("open").click()
    picked.value.set_files(
        {"name": "test.show.json", "mimeType": "application/json", "buffer": saved}
    )
    expect(button("redo")).to_be_disabled()
    if p.locator("#dialog").is_visible():
        p.keyboard.press("Escape")
    assert project() == final, "Opening the exported show lost Song arc data"
    button("undo").click()
    p.keyboard.press("a")
    expect(modal).to_be_visible()
    p.set_viewport_size({"width": 390, "height": 800})
    for control in (
        cm("save"),
        cm("download"),
        cm("close"),
        cm("undo"),
        arc("graph"),
        arc("draw"),
        arc("fit"),
        arc("event"),
    ):
        expect(control).to_be_in_viewport()
    assert modal.evaluate("el => el.scrollWidth <= el.clientWidth")
    arc("event").select_option("8")
    expect(arc("scope")).to_have_value("one")
    assert draft() == original
    number("motion-num", 41)
    phone = copy.deepcopy(original)
    alter(phone, 8, motion=41)
    expect(cm("save")).to_be_enabled()
    assert draft() == phone, "Phone edit changed unrelated cues"
    snap("Phone")
    cm("undo").click()
    expect(cm("save")).to_be_disabled()
    cm("close").click()
    expect(modal).to_have_count(0)
    assert not errors, errors
    p.context.close()
    print(name, "apply, reopen, project undo and mobile controls OK", flush=True)


with sync_playwright() as pw:
    browser = pw.chromium.launch(channel="chrome", headless=True, args=["--mute-audio"])
    try:
        exercise(browser, strip=False)
        exercise(browser, strip=True)
    finally:
        browser.close()
