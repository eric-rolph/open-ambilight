"""Check Timecode Studio in isolated muted Chrome, locally or on GitHub Pages.

    python scripts/smoke_sync.py [http://127.0.0.1:5191/]
    python scripts/smoke_sync.py https://eric-rolph.github.io/open-ambilight/

Set STUDIO_SAMPLE_DIR to retain screenshots and downloaded samples. No monitor,
hardware, AI service or audio output is used. The WAV is only inspected as data.
"""

import copy
import csv
import io
import json
import os
import struct
import sys
import time
import wave
from math import floor, isclose
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

base = (sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:5191/").rstrip(
    "/"
) + "/"
out = Path(os.environ["STUDIO_SAMPLE_DIR"]) if os.getenv("STUDIO_SAMPLE_DIR") else None
if out:
    out.mkdir(parents=True, exist_ok=True)


def frame(code):
    """Independently check 29.97 DF addresses in the sheet and signal."""
    assert len(code) == 11 and code[8] == ";", code
    h, m, s, f = map(int, code.replace(";", ":").split(":"))
    assert 0 <= h < 24 and 0 <= m < 60 and 0 <= s < 60 and 0 <= f < 30, code
    assert not (m % 10 and s == 0 and f < 2), code
    minutes = h * 60 + m
    return (minutes * 60 + s) * 30 + f - 2 * (minutes - minutes // 10)


def check_wav(raw, origin):
    # Read the two half-cell centers of every transmitted bit. Check BCD,
    # direction, drop flag and continuity without using Studio's own decoder.
    with wave.open(io.BytesIO(raw)) as w:
        assert (w.getframerate(), w.getsampwidth(), w.getnchannels()) == (48000, 2, 1)
        assert w.getnframes() == 480480
        data = w.readframes(w.getnframes())

    def sign(half):
        pos = floor((half + 0.5) * 48000 * 1001 / (30000 * 160))
        return struct.unpack_from("<h", data, pos * 2)[0] > 0

    for i in range(300):
        bits = []
        for b in range(80):
            k = i * 160 + b * 2
            if k:
                assert sign(k - 1) != sign(k), (i, b)
            bits.append(int(sign(k) != sign(k + 1)))
        assert "".join(map(str, bits[64:])) == "0011111111111101"
        assert bits[10] and sum(bits) % 2 == 0
        digits = []
        for index in (48, 32, 16, 0):
            units = sum(bits[index + j] << j for j in range(4))
            tens = sum(
                bits[index + 8 + j] << j for j in range(2 if index in (0, 48) else 3)
            )
            digits.append(f"{tens}{units}")
        code = ":".join(digits[:3]) + ";" + digits[3]
        assert frame(code) == origin + i, (i, code)


def check_sheet(raw, show):
    """Reconcile every event against the complete edited show, including subframes."""
    rows = list(csv.DictReader(io.StringIO(raw.decode("utf-8-sig"))))
    expected = {}
    for i, c in enumerate(show["cues"]):
        end = (
            show["cues"][i + 1]["time"]
            if i + 1 < len(show["cues"])
            else show["duration"]
        )
        expected["Lighting cues", i + 1] = (c["name"], c["time"], end, True)
    for i, e in enumerate(show["effects"]):
        expected["Visual FX", i + 1] = (
            e["name"],
            e["start"],
            e["start"] + e["duration"],
            e["enabled"],
        )
    for i, m in enumerate(show["timecode"]["markers"]):
        expected["Markers", i + 1] = (m["name"], m["at"], m["at"], True)
    bank = {e["id"]: e["name"] for e in show["executors"]}
    for i, a in enumerate(show["take"]):
        expected["Playbacks", i + 1] = (bank[a["executor"]], a["at"], a["at"], True)
    previous = -1
    hz = 30000 / 1001
    origin = show["timecode"]["origin"]
    for row in rows:
        key = row["Track"], int(row["Index"])
        name, t, end, enabled = expected.pop(key)
        assert row["Name"] == name and row["Enabled"] == ("Yes" if enabled else "No"), (
            row
        )
        assert t >= previous
        previous = t
        f = floor(t * hz + 0.5)
        assert row["Rate"] == "29.97df" and frame(row["Origin"]) == origin
        assert (
            frame(row["Timecode"]) == origin + f and int(row["Relative frame"]) == f
        ), row
        for k, x in {
            "Seconds": t,
            "End seconds": end,
            "Frame offset ms": (t - f / hz) * 1000,
        }.items():
            assert isclose(float(row[k]), x, abs_tol=1e-6), (k, x, row)
    assert not expected, expected


def move_drop(show, t):
    """Only cue 9 and FX/actions that begin inside cue 9 should move."""
    result = copy.deepcopy(show)
    a, b = (q["time"] for q in show["cues"][8:10])
    result["cues"][8]["time"] = t
    result["cues"][8]["program"]["fields"] = {"time": "operator"}
    for lane, key in (("take", "at"), ("effects", "start")):
        linked = [e for e in result[lane] if a <= e[key] < b]
        assert linked
        for e in linked:
            e[key] = t + (e[key] - a)
    return result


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

    def tc(key):
        return p.locator("#tc-" + key)

    def cm(key):
        return p.locator("#cm-" + key)

    def button(key):
        return p.locator(f'[data-act="{key}"]:visible').first

    def edit(key, value):
        tc(key).fill(str(value))
        tc(key).blur()

    def snap(label):
        if out:
            p.screenshot(path=out / f"Sync-{name}-{label}.png")

    previous_download = 0

    def download(control, suffix=None):
        # Small strip drafts can otherwise exceed Chrome's download burst limit.
        nonlocal previous_download
        wait = previous_download + 0.125 - time.monotonic()
        if wait > 0:
            time.sleep(wait)
        with p.expect_download() as captured:
            control.click()
        previous_download = time.monotonic()
        if out and suffix:
            captured.value.save_as(out / f"Sync-{name}.{suffix}")
        return captured.value.path().read_bytes()

    def upload(control, filename, mime, raw):
        with p.expect_file_chooser() as picked:
            control.click()
        picked.value.set_files({"name": filename, "mimeType": mime, "buffer": raw})

    def draft(suffix=None):
        return json.loads(download(cm("download"), suffix))

    def project():
        button("project").click()
        result = json.loads(download(button("save")))
        if p.locator("#dialog").is_visible():
            p.keyboard.press("Escape")
        return result

    p.goto(base + "?show=sync&cue=9" + ("&rig=strip" if strip else ""), timeout=30000)
    print(
        name,
        p.locator("script[type=module][src]").first.get_attribute("src"),
        flush=True,
    )
    modal = p.locator("dialog.tc-dialog[open]")
    expect(modal).to_be_visible()
    assert modal.locator("[id]").evaluate_all("a => a.length === new Set(a.map(e => e.id)).size")
    expect(tc("event")).to_have_value("8")
    expect(tc("position")).to_have_value("01:00:45:00")
    expect(cm("play")).to_have_attribute("aria-pressed", "false")
    expect(cm("listen")).to_have_attribute("aria-pressed", "false")
    expect(cm("save")).to_be_disabled()
    expect(cm("undo")).to_be_disabled()
    expect(tc("fx")).to_be_checked()
    expect(tc("take")).to_be_checked()
    original = draft("original.show.json")
    assert len(original["fixtures"]) == (1 if strip else 400)
    if strip:
        assert original["fixtures"][0]["ledCount"] == 120
        expect(cm("camera")).to_have_value("pixels")
    assert (
        original["timecode"]["rate"] == "30"
        and original["timecode"]["origin"] == 108000
    )
    snap("Timeline")

    # The demonstration can open a few frames into the look. Return to its
    # exact cue start before comparing the playhead with the edit position.
    cm("rail").locator('[data-tc-item="8"]').click()
    expect(tc("head-code")).to_have_text("01:00:45:00")

    # A normal arrow key scrubs only. Shift moves the cue and all linked events.
    cm("play").press("ArrowRight")
    expect(tc("head-code")).to_have_text("01:00:45:01")
    expect(cm("save")).to_be_disabled()
    cm("play").press("Shift+ArrowRight")
    expect(tc("position")).to_have_value("01:00:45:01")
    step = move_drop(original, 45 + 1 / 30)
    assert draft() == step, "Nudging by one frame disturbed other cues or markers"
    cm("undo").click()
    assert draft() == original
    cm("redo").click()
    assert draft() == step

    # Focus gives an 8 second window beginning 3 seconds before the selection.
    # Drag the cue a further three frames on the actual canvas.
    tc("focus").click()
    expect(tc("span")).to_contain_text("8 s")
    expect(tc("grid")).to_have_value("frame")
    rect = tc("graph").bounding_box()
    x = rect["x"] + rect["width"] * 3 / 8 + 14
    y = rect["y"] + rect["height"] * 0.59
    p.mouse.move(x, y)
    p.mouse.down()
    p.mouse.move(x + rect["width"] * 0.1 / 8, y, steps=8)
    p.mouse.up()
    expect(tc("position")).to_have_value("01:00:45:04")
    moved = move_drop(step, 45 + 4 / 30)
    assert draft() == moved, "Drag changed events outside the selected cue"
    cm("undo").click()
    assert draft() == step, "Pointer movement should undo in one step"
    cm("redo").click()
    assert draft() == moved
    # Compare the two cue labels at a time between their different start frames.
    cm("scrub").fill("45.05")
    cm("before").click()
    expect(cm("name")).to_have_text(original["cues"][8]["name"])
    cm("after").click()
    expect(cm("name")).to_have_text(original["cues"][7]["name"])
    assert draft() == moved
    print(
        name,
        "one frame, linked events, timeline drag, undo and A/B preview OK",
        flush=True,
    )

    # Edit one FX and one playback action. Reject a take move across neighbors.
    expected = copy.deepcopy(moved)
    tc("row-fx").click()
    tc("event").select_option("9")
    edit("position", "01:00:45:06")
    expected["effects"][9]["start"] = 45.2
    assert draft() == expected, "FX edit affected the cue or another clip"
    tc("replay").check()
    tc("row-take").click()
    tc("event").select_option("2")
    edit("second", 2)
    expect(tc("note")).to_be_visible()
    assert draft() == expected, "Invalid playback action broke take ordering"
    edit("second", 1.125)
    expected["take"][2]["at"] = 1.125
    assert draft() == expected, "Editing one playback action changed other events"
    tc("replay").uncheck()

    # Locate the drop, create a marker using M, then rename and move it.
    tc("locate").fill("01:00:45:00")
    tc("locate").press("Enter")
    expect(tc("head-code")).to_have_text("01:00:45:00")
    cm("play").press("m")
    expect(tc("kind")).to_have_value("mark")
    added = draft()["timecode"]["markers"][-1]
    assert added["at"] == 45
    edit("title", 'Riser, "answer"')
    edit("second", 43.4)
    added.update(name='Riser, "answer"', at=43.4)
    expected["timecode"]["markers"].append(added)
    assert draft() == expected
    snap("Marker")
    tc("remove").click()
    assert draft()["timecode"] == original["timecode"]
    cm("undo").click()
    assert draft() == expected
    print(
        name,
        "individual FX, playback actions, invalid order and marker edits OK",
        flush=True,
    )

    # Switch to DF without retiming the show. Choose a start 5 seconds before
    # a skipped pair of labels so the short LTC export crosses that boundary.
    tc("file").click()
    tc("rate").select_option("29.97df")
    expect(tc("origin")).to_have_value("01:00:00;00")
    clock = expected["timecode"]
    clock.update(rate="29.97df", origin=107892)
    assert draft() == expected, "Rate conversion changed event times"
    edit("origin", "01:01:00;00")
    expect(tc("note")).to_be_visible()
    expect(tc("origin")).to_have_value("01:00:00;00")
    assert draft() == expected, "Accepted a nonexistent drop-frame address"
    edit("origin", "01:00:55;00")
    clock["origin"] = frame("01:00:55;00")
    assert draft() == expected
    raw = download(tc("export"), "timecode.json")
    assert json.loads(raw) == {"format": "open-ambilight/timecode/1", **clock}
    check_sheet(download(tc("csv"), "events.csv"), expected)
    tc("zero").click()
    zero = copy.deepcopy(expected)
    zero["timecode"]["origin"] = 0
    assert draft() == zero
    upload(tc("import"), "wrong.json", "application/json", b'{"format":"wrong"}')
    expect(tc("note")).to_be_visible()
    assert draft() == zero, "Bad map changed the draft"
    upload(tc("import"), "clock.timecode.json", "application/json", raw)
    expect(tc("origin")).to_have_value("01:00:55;00")
    assert draft() == expected, "Map round trip changed event data"
    print(name, "DF conversion, skipped labels, clock map and event CSV OK", flush=True)

    tc("portion").select_option("test")
    expect(tc("export-info")).to_contain_text("300 frames")
    wav = download(tc("render"), "ltc.wav")
    check_wav(wav, clock["origin"])
    tc("zero").click()
    tc("channel").select_option("1")
    upload(tc("inspect"), "mono.wav", "audio/wav", wav)
    expect(tc("note")).to_contain_text("channel")
    expect(tc("use")).to_be_hidden()
    tc("channel").select_option("0")
    upload(tc("inspect"), "mono.wav", "audio/wav", wav)
    expect(tc("report")).to_contain_text("01:00:55;00 → 01:01:05;01")
    expect(tc("report")).to_contain_text("300 frames · 0 breaks")
    expect(tc("use")).to_be_visible()
    assert draft() == zero, "Inspecting audio changed the clock without confirmation"
    snap("Signal")
    tc("use").click()
    final = draft("show.json")
    assert final == expected, "Clock from audio did not reproduce the map"
    expect(cm("listen")).to_have_attribute("aria-pressed", "false")
    print(
        name,
        "300 LTC words, invalid channel, WAV inspection and use clock OK",
        flush=True,
    )

    cm("save").click()
    expect(modal).to_have_count(0)
    expect(button("outputs")).to_contain_text("Preview")
    assert project() == final, "Apply diverged from the downloaded draft"
    p.keyboard.press("y")
    expect(modal).to_be_visible()
    expect(cm("save")).to_be_disabled()
    expect(cm("undo")).to_be_disabled()
    assert draft() == final, "Opening Timecode Studio lost applied edits"
    cm("close").click()
    expect(modal).to_have_count(0)
    button("undo").click()
    assert project() == original, (
        "One project undo should restore every event and clock setting"
    )
    p.keyboard.press("y")
    expect(modal).to_be_visible()
    p.set_viewport_size({"width": 390, "height": 800})
    for control in (
        cm("save"),
        cm("download"),
        cm("close"),
        cm("undo"),
        tc("graph"),
        tc("add"),
        tc("file"),
    ):
        expect(control).to_be_in_viewport()
    assert modal.evaluate("el => el.scrollWidth <= el.clientWidth")
    assert draft() == original
    tc("kind").select_option("cue")
    tc("event").select_option("8")
    tc("forward").click()
    assert draft() == step, "Phone nudge did not match desktop"
    cm("scrub").fill("45.6")
    expect(tc("head-code")).to_have_text("01:00:45:18")
    expect(tc("position")).to_have_value("01:00:45:01")
    snap("Phone")
    cm("undo").click()
    expect(cm("save")).to_be_disabled()
    cm("close").click()
    expect(modal).to_have_count(0)
    print(name, "apply, Y shortcut, project undo and mobile edits OK", flush=True)

    # A direct click on the canvas must commit the focused field *before*
    # switching events. Cue 5 shares its index with the existing Drop B marker.
    p.set_viewport_size({"width": 1440, "height": 910})
    p.keyboard.press("y")
    expect(modal).to_be_visible()
    tc("event").select_option("4")
    tc("focus").click()
    tc("add").click()
    ink = tc("color").input_value()
    tc("title").fill("My hook")
    graph = tc("graph")
    rect = graph.bounding_box()
    graph.click(position={"x": rect["width"] * 0.5, "y": rect["height"] * 0.59})
    expect(tc("kind")).to_have_value("cue")
    expect(tc("event")).to_have_value("4")
    expected = copy.deepcopy(original)
    markers = expected["timecode"]["markers"]
    markers.append({"at": original["cues"][4]["time"], "name": "My hook", "color": ink})
    assert draft() == expected, (
        "Committing a marker via canvas overwrote a different event"
    )
    tc("file").click()
    tc("origin").fill("04:00:00:00")
    graph.click(position={"x": rect["width"] * 0.2, "y": rect["height"] * 0.59})
    expect(tc("event")).to_have_value("3")
    expect(tc("origin")).to_have_value("04:00:00:00")
    expected["timecode"]["origin"] = 4 * 3600 * 30
    assert draft() == expected, "Canvas selection discarded an unblurred origin"

    # The cue targeted by Direct follows a marker across cue boundaries.
    tc("edit").click()
    tc("row-mark").click()
    tc("event").select_option(str(len(markers) - 1))
    edit("second", 46)
    markers[-1]["at"] = 46
    tc("ai").click()
    expect(tc("kind")).to_have_value("cue")
    expect(tc("event")).to_have_value("8")
    if tc("ask").inner_text().strip() == "Draft commands":
        tc("brief").fill("Move the peaks two frames earlier")
        tc("ask").click()
        expect(tc("lines")).to_have_value("shift peaks -2 frames")
        expect(tc("run")).to_be_enabled()
        tc("brief").fill("make it different")
        tc("ask").click()
        expect(tc("lines")).to_have_value("")
        expect(tc("run")).to_be_disabled()
        expect(tc("ask")).to_have_text("Draft commands")
    tc("lines").fill("shift selected 2 frames")
    tc("run").click()
    assert draft() == move_drop(expected, 45 + 2 / 30), (
        "Direct shifted a cue at the previous marker position"
    )
    cm("undo").click()
    assert draft() == expected

    # Four noncontiguous peaks should never become a continuous 9–19 range.
    tc("edit").click()
    tc("scope").select_option("peaks")
    active = cm("rail").locator('[data-tc-item][aria-pressed="true"]')

    def check_peaks():
        expect(tc("scope")).to_have_value("peaks")
        expect(tc("range")).to_be_hidden()
        assert active.evaluate_all("items => items.map(e => +e.dataset.tcItem)") == [
            8,
            9,
            17,
            18,
        ]

    check_peaks()
    tc("forward").click()
    expect(cm("save")).to_be_enabled()
    cm("undo").click()
    check_peaks()
    assert draft() == expected
    cm("redo").click()
    check_peaks()
    shifted = draft()
    changed = [i for i, c in enumerate(shifted["cues"]) if c != original["cues"][i]]
    assert changed == [8, 9, 17, 18], changed
    assert all(shifted["cues"][i]["program"]["fields"] == {"time": "operator"} for i in changed)
    for _ in range(5):  # Peaks, marker time, origin, marker title, add marker
        cm("undo").click()
    expect(cm("save")).to_be_disabled()
    assert draft() == original
    cm("close").click()
    expect(modal).to_have_count(0)
    assert not errors, errors
    p.context.close()
    print(
        name,
        "canvas commits, moved marker targeting and sparse undo/redo OK",
        flush=True,
    )


with sync_playwright() as pw:
    browser = pw.chromium.launch(channel="chrome", headless=True, args=["--mute-audio"])
    try:
        exercise(browser, strip=False)
        exercise(browser, strip=True)
    finally:
        browser.close()
