"""Check Cue timing in isolated muted Chrome against a local build or Pages.

    python scripts/smoke_timing.py [http://127.0.0.1:5191/]
    python scripts/smoke_timing.py https://eric-rolph.github.io/open-ambilight/

Set STUDIO_SAMPLE_DIR to keep screenshots, both shows and the reusable timing files.
"""

import copy
import csv
import io
import json
import os
import sys
from math import isclose
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

base = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:5191/"
base = base.rstrip("/") + "/"
out = Path(os.environ["STUDIO_SAMPLE_DIR"]) if os.getenv("STUDIO_SAMPLE_DIR") else None
if out:
    out.mkdir(parents=True, exist_ok=True)


def occupied_ranks(fixtures, role, lane, order):
    """List all participating points, including even-length strips with no center LED."""
    for i, fixture in enumerate(fixtures):
        if not fixture["enabled"] or fixture["group"] != role:
            continue
        if len(fixtures) == 1:
            cells = fixture["ledCount"]
            if fixture["kind"] != "strip" or cells < 2 or lane in ("position", "beam"):
                yield 0
                continue
            points = [(j / (cells - 1), j / (cells - 1)) for j in range(cells)]
        else:
            points = [(fixture["x"], i / (len(fixtures) - 1))]
        for x, index in points:
            yield {
                "together": 0,
                "left": x,
                "right": 1 - x,
                "center": abs(2 * x - 1),
                "edges": 1 - abs(2 * x - 1),
                "forward": index,
                "reverse": 1 - index,
            }[order]


def check_sheet(text, show):
    """Check every CSV row against the occupied points in the downloaded patch."""
    rows = list(csv.DictReader(io.StringIO(text)))
    groups = {
        "truss": "Overhead",
        "wings": "Side towers",
        "center": "Center stage",
        "floor": "Footlights",
        "rim": "Backline",
        "ambient": "Ambient",
    }
    active = {groups[f["group"]]: f["group"] for f in show["fixtures"] if f["enabled"]}
    lanes = {
        "Fade up": "up",
        "Fade down": "down",
        "Color": "color",
        "Position": "position",
        "Beam": "beam",
    }
    orders = {
        "together": "Together",
        "left": "Left to right",
        "right": "Right to left",
        "center": "Center out",
        "edges": "Edges in",
        "forward": "Fixture order",
        "reverse": "Reverse order",
    }
    full = {"start": 0, "end": 1, "ease": "linear"}
    seen = set()
    for row in rows:
        i = int(row["Cue"]) - 1
        cue = show["cues"][i]
        role, lane = active[row["Group"]], lanes[row["Attribute"]]
        assert i >= 0 and row["Name"] == cue["name"]
        seen.add((i, role, lane))
        t = cue.get("transition", {})
        w = t.get(lane, full)
        g = t.get("groups", {}).get(role, full)
        order = t.get("order", "together")
        stagger = t.get("stagger", 0) if order != "together" else 0
        ranks = list(occupied_ranks(show["fixtures"], role, lane, order))
        assert row["Wave"] == orders[order]
        assert row["Easing"] == w["ease"]
        span = (g["end"] - g["start"]) * cue["fade"]
        start = g["start"] * cue["fade"]
        travel = span * (1 - stagger)
        next_time = (
            show["cues"][i + 1]["time"]
            if i + 1 < len(show["cues"])
            else show["duration"]
        )
        first_change = w["end"] if w["ease"] == "hold" else w["start"]
        expected = {
            "Start s": cue["time"],
            "Fade s": cue["fade"],
            "Before next s": next_time - cue["time"],
            "Stagger %": 100 * stagger,
            "Earliest delay s": start
            + span * stagger * min(ranks)
            + travel * first_change,
            "Duration s": travel * (w["end"] - first_change),
            "Latest end s": start + span * stagger * max(ranks) + travel * w["end"],
        }
        for column, value in expected.items():
            assert isclose(float(row[column]), value, abs_tol=1e-6), (
                column,
                value,
                row,
            )
    assert len(rows) == len(seen) == len(active) * len(show["cues"]) * len(lanes)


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

    def tm(key):
        return p.locator("#tm-" + key)

    def button(key):
        return p.locator(f'[data-act="{key}"]:visible').first

    def number(key, value):
        tm(key).fill(str(value))
        tm(key).blur()

    def snap(label):
        if out:
            p.screenshot(path=out / f"Timing-{name}-{label}.png")

    def download(control, suffix=None):
        with p.expect_download() as captured:
            control.click()
        if out and suffix:
            captured.value.save_as(out / f"Timing-{name}.{suffix}.json")
        return captured.value.path().read_text(encoding="utf-8-sig")

    def draft(suffix=None):
        return json.loads(download(cm("download"), suffix))

    def project():
        button("project").click()
        data = json.loads(download(button("save")))
        if p.locator("#dialog").is_visible():
            p.keyboard.press("Escape")
        return data

    def command(text):
        tm("lines").fill(text)
        tm("run").click()

    def load_timing(raw):
        with p.expect_file_chooser() as chooser:
            tm("import").click()
        chooser.value.set_files(
            {
                "name": "Cue.timing.json",
                "mimeType": "application/json",
                "buffer": raw.encode(),
            }
        )

    def preview(which):
        cm(which).click()
        expect(cm(which)).to_have_attribute("aria-pressed", "true")
        p.evaluate(
            "() => new Promise(f => requestAnimationFrame(() => requestAnimationFrame(f)))"
        )
        box = p.locator(".cm-stage").bounding_box()
        # Omit the labels and transport. Compare only the two paused previews.
        return p.screenshot(
            clip={
                "x": box["x"] + 10,
                "y": box["y"] + 60,
                "width": box["width"] - 20,
                "height": box["height"] - 130,
            }
        )

    p.goto(base + "?show=timing&cue=4" + ("&rig=strip" if strip else ""), timeout=30000)
    print(
        name,
        p.locator("script[type=module][src]").first.get_attribute("src"),
        flush=True,
    )
    modal = p.locator("dialog.tm-dialog[open]")
    expect(modal).to_be_visible()
    expect(tm("current")).to_have_value("3")
    expect(cm("rail").locator('[data-tcue="3"]')).to_have_attribute(
        "aria-pressed", "true"
    )
    expect(cm("save")).to_be_disabled()
    expect(cm("undo")).to_be_disabled()
    expect(cm("play")).to_have_attribute("aria-pressed", "true")
    expect(p.locator('[data-preset="sweep"]')).to_have_attribute("aria-pressed", "true")
    expect(p.locator('[data-beats="8"]')).to_have_attribute("aria-pressed", "true")
    cm("play").press("Space")
    expect(cm("play")).to_have_attribute("aria-pressed", "false")
    cm("scope").select_option("fade")
    cm("play").press("Shift+ArrowRight")
    expect(tm("current")).to_have_value("4")
    cm("play").press("Shift+ArrowLeft")
    expect(tm("current")).to_have_value("3")
    cm("play").press("ArrowRight")
    expect(cm("scrub")).to_have_value("0.025")
    cm("scrub").fill("0.4")
    expect(cm("play")).to_have_attribute("aria-pressed", "false")
    expect(cm("undo")).to_be_disabled()
    original = draft("original.show")
    fixtures = original["fixtures"]
    assert len(fixtures) == (1 if strip else 400)
    if strip:
        assert fixtures[0]["kind"] == "strip" and fixtures[0]["ledCount"] == 120
        expect(cm("camera")).to_have_value("pixels")
    beat = 60 / original["bpm"]
    selected = original["cues"][3]
    assert selected["fade"] == 8 * beat
    assert selected["transition"]["order"] == "left"
    assert selected["transition"]["stagger"] == 0.52
    snap("Design")

    # Change duration separately, then replace timing on exactly cues 3–5.
    tm("unit").select_option("beats")
    expect(tm("length")).to_have_value("8")
    p.locator('[data-beats="4"]').click()
    shortened = copy.deepcopy(original)
    shortened["cues"][3]["fade"] = 4 * beat
    shortened["cues"][3]["program"]["fields"] = {"fade": "operator"}
    assert draft() == shortened, "Beat button changed more than the selected fade"
    tm("batch").select_option("range")
    number("first", 3)
    number("last", 5)
    p.locator('[data-preset="bloom"]').click()
    scoped = draft()
    bloom = scoped["cues"][3]["transition"]
    assert bloom["order"] == "center" and bloom["stagger"] == 0.32
    assert bloom["groups"]["rim"] == {"start": 0.32, "end": 1}
    expected = copy.deepcopy(shortened)
    for cue in expected["cues"][2:5]:
        if cue.get("transition") != bloom:
            cue["program"].setdefault("fields", {})["transition"] = "operator"
        cue["transition"] = copy.deepcopy(bloom)
    assert scoped == expected, "Range or preset changed unrelated cue data"
    cm("undo").click()
    assert draft() == shortened, "Range edits should undo in one step"
    cm("redo").click()
    assert draft() == scoped

    # Run the same editable command grammar without depending on a local model.
    group = next(f["group"] for f in fixtures if f["enabled"])
    tm("ai").click()
    if tm("ask").inner_text() == "Draft commands":
        tm("brief").fill("Delay color until 60 percent, snap the beam at 75 percent")
        tm("ask").click()
        expect(tm("lines")).to_have_value(
            "lane color 60 100 smooth\nlane beam 75 75 hold"
        )
        assert draft() == scoped, "An unreviewed direction changed the show"
        tm("brief").fill("Move first, then run an unknown command")
        tm("ask").click()
        expect(tm("run")).to_be_disabled()
        assert draft() == scoped, "An invalid direction changed the show"
        tm("brief").fill("")
    command(
        "fade 4 beats\nwave right 35\nlane position 10 80 out\n"
        "lane down 12.5 67.5 hold\nlane beam 72 72 linear\n"
        f"lane color 25 100 smooth\ngroup {group} 10 90"
    )
    for cue in expected["cues"][2:5]:
        cue["fade"] = 4 * beat
        cue["program"]["fields"] = {"fade": "operator", "transition": "operator"}
        timing = cue["transition"]
        timing.update(order="right", stagger=0.35)
        timing["position"] = {"start": 0.1, "end": 0.8, "ease": "out"}
        timing["down"] = {"start": 0.125, "end": 0.675, "ease": "hold"}
        timing["beam"] = {"start": 0.72, "end": 0.72, "ease": "linear"}
        timing["color"] = {"start": 0.25, "end": 1, "ease": "smooth"}
        timing["groups"][group] = {"start": 0.1, "end": 0.9}
    programmed = draft()
    assert programmed == expected, "Command edits lost unrelated windows"
    expect(cm("save")).to_be_enabled()
    snap("Commands")
    command("fade 1 seconds\nlane position 90 10 in")
    expect(cm("status")).to_contain_text("line 2")
    assert draft() == programmed, "Bad timing command partially applied"
    cm("undo").click()
    assert draft() == scoped, "Invalid command added a history entry"
    cm("redo").click()
    assert draft() == programmed
    print(name, "fades, range scope, command edits and atomic rejection OK", flush=True)

    # Move the start handle 20% of track width, then fine tune it numerically.
    tm("batch").select_option("cue")
    tm("look").click()
    tm("snap").select_option(".05")
    track = p.locator('[data-row="position"] .tm-track')
    track.scroll_into_view_if_needed()
    rect = track.bounding_box()
    handle = track.locator('[data-side="start"]').bounding_box()
    x, y = handle["x"] + handle["width"] / 2, handle["y"] + handle["height"] / 2
    p.mouse.move(x, y)
    p.mouse.down()
    p.mouse.move(x + rect["width"] * 0.2, y, steps=8)
    p.mouse.up()
    expect(tm("start")).to_have_value("30")
    expect(tm("end")).to_have_value("80")
    edited = expected["cues"][3]["transition"]
    edited["position"]["start"] = 0.3
    assert draft() == expected, "Drag changed other cues, endpoints or lanes"
    cm("undo").click()
    assert draft() == programmed, "Handle drag should undo in one step"
    cm("redo").click()
    number("start", 22.5)
    number("end", 85)
    tm("ease").select_option("in")
    edited["position"].update(start=0.225, end=0.85, ease="in")
    assert draft() == expected
    tm("display").select_option("beats")
    expect(tm("start")).to_have_value("0.9")
    expect(tm("end")).to_have_value("3.4")
    tm("display").select_option("percent")

    tm("groups").click()
    p.locator(f'[data-choose="{group}"]').click()
    expect(tm("start")).to_have_value("10")
    expect(tm("end")).to_have_value("90")
    number("start", 15)
    edited["groups"][group]["start"] = 0.15
    assert draft() == expected
    snap("Groups")
    tm("trace").click()
    expect(tm("inspect")).to_be_visible()
    # Inspect the same right-to-left wave on two distinct fixtures or LEDs.
    # Check the displayed endpoints after group delay and stagger are combined.
    if strip:
        targets = [1, 120]
    else:
        expect(tm("fixture").locator("option")).to_have_count(400)
        targets = [1, 2]
    for target in targets:
        if strip:
            number("pixel", target)
            expect(tm("path")).to_contain_text(f"LED {target} / 120")
            fixture = fixtures[0]
            rank = 1 - (target - 1) / 119
        else:
            tm("fixture").select_option(index=target - 1)
            expect(tm("path")).to_contain_text(f"Fixture {target}")
            fixture = fixtures[target - 1]
            rank = 1 - fixture["x"]
        window = edited["groups"].get(fixture["group"], {"start": 0, "end": 1})
        span = window["end"] - window["start"]
        for lane in ("position", "color"):
            # One strip has a common physical axis and individual color cells.
            lane_rank = 0 if strip and lane == "position" else rank
            traced = p.locator(f'[data-row="{lane}"] .tm-track')
            bounds = traced.evaluate(
                "el => ['--a','--b'].map(k => parseFloat(el.style.getPropertyValue(k)))"
            )
            for value, edge in zip(bounds, ("start", "end")):
                offset = lane_rank * 0.35 + 0.65 * edited[lane][edge]
                percent = 100 * (window["start"] + span * offset)
                assert isclose(value, percent, abs_tol=1e-4), (
                    target,
                    lane,
                    edge,
                    value,
                    percent,
                )
    cm("scrub").fill("0.5")
    assert preview("before") != preview("after"), (
        "Edited timing did not affect the paused viewport"
    )
    snap("Inspect")
    tm("attributes").click()
    final = draft("show")
    assert final == expected, "Inspection or A/B viewing changed the show"

    tm("file").click()
    check_sheet(download(tm("csv")), final)
    raw = download(tm("export"), "timing")
    assert json.loads(raw) == {
        "format": "open-ambilight/timing/1",
        "transition": edited,
        "fade": 4 * beat,
    }
    tm("look").click()
    p.locator('[data-preset="classic"]').click()
    p.locator('[data-beats="1"]').click()
    cleared = copy.deepcopy(final)
    cleared["cues"][3].pop("transition")
    cleared["cues"][3]["fade"] = beat
    assert draft() == cleared
    tm("file").click()
    load_timing(json.dumps({**json.loads(raw), "fade": 121}))
    expect(cm("status")).to_contain_text("Choose a Studio timing file")
    expect(tm("paste")).to_be_disabled()
    load_timing(raw)
    expect(tm("paste")).to_be_enabled()
    assert draft() == cleared, "Opening a file applied timing without Paste"
    tm("paste").click()
    assert draft() == final, "Timing changed on export/import"
    print(
        name,
        "handle drag, exact edits, groups, inspection, CSV and timing file round trip OK",
        flush=True,
    )

    cm("save").click()
    expect(modal).to_have_count(0)
    expect(button("outputs")).to_contain_text("Preview")
    assert project() == final, "Apply diverged from the downloaded show"
    button("undo").click()
    assert project() == original, "One project undo should restore all timing"

    p.keyboard.press("i")
    expect(modal).to_be_visible()
    expect(cm("undo")).to_be_disabled()
    p.set_viewport_size({"width": 390, "height": 800})
    for control in (
        cm("save"),
        cm("close"),
        cm("undo"),
        cm("download"),
        tm("look"),
        tm("ai"),
    ):
        expect(control).to_be_in_viewport()
    assert modal.evaluate("e => e.scrollWidth <= e.clientWidth")
    assert draft() == original, "Mobile draft is different"
    tm("current").select_option("3")
    tm("attributes").click()
    p.locator('[data-choose="position"]').click()
    number("end", 75)
    expect(cm("save")).to_be_enabled()
    phone = copy.deepcopy(original)
    phone["cues"][3]["transition"]["position"]["end"] = 0.75
    phone["cues"][3]["program"]["fields"] = {"transition": "operator"}
    assert draft() == phone, "Mobile edit touched more than one endpoint"
    snap("Phone")
    cm("undo").click()
    expect(cm("save")).to_be_disabled()
    cm("close").click()
    expect(modal).to_have_count(0)
    assert not errors, errors
    p.context.close()
    print(name, "Apply, parent undo, shortcut reopen and mobile editing OK", flush=True)


with sync_playwright() as pw:
    browser = pw.chromium.launch(channel="chrome", headless=True, args=["--mute-audio"])
    try:
        exercise(browser, strip=False)
        exercise(browser, strip=True)
    finally:
        browser.close()
