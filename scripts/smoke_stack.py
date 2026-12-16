"""Exercise Studio's live cue stack in isolated Chrome. No output, MIDI or model access."""

import csv
import io
import json
import os
import sys
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

base = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:5191/"
samples = Path(os.environ["STUDIO_SAMPLE_DIR"]) if os.getenv("STUDIO_SAMPLE_DIR") else None

with sync_playwright() as pw:
    b = pw.chromium.launch(channel="chrome", headless=True, args=["--mute-audio"])
    p = b.new_page(
        viewport={"width": 1440, "height": 910},
        service_workers="block",
        accept_downloads=True,
    )
    p.set_default_timeout(9500)
    errors = []
    p.on("pageerror", lambda e: errors.append(e.stack))
    p.on("dialog", lambda d: d.accept())

    def one(selector):
        return p.locator(selector).first

    def act(action):
        scope = "#dialog[open] " if p.locator("#dialog[open]").count() else ""
        one(scope + '[data-act="' + action + '"]:visible').click()

    def editor(name):
        return one("#ce-" + name)

    def row(number):
        return one(f'#ce-list [data-edit="{number - 1}"]')

    def live(name):
        return one("#cs-" + name)

    def key(k):
        p.evaluate("document.activeElement.blur()")
        p.keyboard.press(k)

    def snapshot(name):
        if samples:
            p.wait_for_timeout(350)
            p.screenshot(path=samples / ("Nightfall-" + name + ".png"))

    def download(action, name=None):
        with p.expect_download() as pending:
            act(action)
        file = pending.value
        if samples and name:
            file.save_as(samples / name)
        return file.path().read_text(encoding="utf-8-sig")

    def export_show(name=None):
        act("project")
        return json.loads(download("save", name))

    def ready():
        expect(live("state")).to_have_text("Ready")
        expect(live("go")).to_be_enabled()

    p.goto(base + "?show=stack", timeout=30000)
    ready()
    expect(one("[data-act=outputs]")).to_contain_text("Preview")
    expect(live("now")).to_contain_text("Prismatic overture")
    expect(live("go")).to_contain_text("GO + play")
    expect(live("list").locator("[data-load]")).to_have_count(20)
    snapshot("stack-live")

    # The first call starts the muted demo in the same gesture. Stack pause
    # freezes the cue clock independently of the underlying music transport.
    key("g")
    expect(live("next")).to_contain_text("One voice")
    key("h")
    expect(live("state")).to_have_text("Paused")
    held = live("age").inner_text()
    p.wait_for_timeout(260)
    expect(live("age")).to_have_text(held)
    key("h")
    expect(live("state")).to_have_text("On stage")
    key("b")
    expect(one("#stage.dark")).to_be_visible()
    expect(live("state")).to_have_text("Paused")
    expect(live("go")).to_be_disabled()
    key("g")
    expect(live("now")).to_contain_text("Prismatic overture")
    key("b")
    expect(one("#stage.dark")).to_have_count(0)
    expect(live("state")).to_have_text("Paused")
    key("h")
    act("stackHold")
    expect(live("text")).to_contain_text("Held")
    key("g")
    expect(live("now")).to_contain_text("One voice")
    act("stackFinish")
    expect(live("finish")).to_be_disabled()
    expect(live("text")).to_contain_text("Follow")
    live("back").click()
    expect(live("now")).to_contain_text("Prismatic overture")
    expect(live("text")).to_contain_text("Held")
    live("rate").focus()
    p.keyboard.press("ArrowRight")
    expect(live("speed")).to_have_text("105%")
    act("stackRate")
    expect(live("rate")).to_have_value("100")
    act("stackLooks")
    expect(one("#busk")).to_be_visible()
    act("stackLooks")
    expect(live("list")).to_be_visible()
    print("GO, pause, blackout lock, hold, fade, back, rate and live looks OK", flush=True)

    # Loading a row only changes standby. Jump to the pickup, then let a real
    # rising kick in the playing Nightfall score take cue nine without GO.
    act("stackLoad:7")
    expect(live("now")).to_contain_text("Prismatic overture")
    expect(live("next")).to_contain_text("Held breath")
    key("g")
    expect(live("now")).to_contain_text("Electric dawn", timeout=14000)
    # A paused file/demo must not inject a stale hit. The operator can still
    # call the next cue manually without restarting the soundtrack.
    act("play")
    act("stackLoad:7")
    key("g")
    expect(live("text")).to_contain_text("Waiting for audio")
    expect(live("now")).to_contain_text("Held breath")
    key("g")
    expect(live("now")).to_contain_text("Electric dawn")
    act("stackLoad:19")
    key("g")
    expect(live("now")).to_contain_text("Bows")
    expect(live("go")).to_be_disabled()
    key("g")
    expect(live("next")).to_have_text("End of stack")
    act("stackExit")
    expect(live("live")).to_have_count(0)
    act("stackStart")
    ready()
    expect(live("next")).to_contain_text("Bows")
    print("Standby load, demo kick, silent override, end stop and re-entry from Live pads OK", flush=True)

    # Try timing recipes, field validation and a region copy. First cue
    # stays manual even if the copied range includes it.
    act("stackEdit")
    expect(editor("count")).to_have_text("3 GO · 17 auto")
    expect(live("live")).to_have_count(0)
    row(1).click()
    expect(editor("kind")).to_be_disabled()
    editor("play").click()
    expect(editor("stat")).to_contain_text("Paused")
    editor("camera").select_option("plot")
    editor("restart").click()
    expect(editor("stat")).not_to_contain_text("Paused")
    editor("camera").select_option("5")
    for recipe in ["manual", "time", "beats", "band", "edm", "theatre"]:
        editor("recipe").select_option(recipe)
        editor("design").click()
        expect(row(1).locator("small")).to_have_text("GO")
        if recipe == "manual":
            expect(editor("count")).to_have_text("20 GO · 0 auto")
        elif recipe == "time":
            expect(row(2)).to_contain_text("Time 3.75 s")
        elif recipe == "beats":
            expect(row(2)).to_contain_text("8 beats")
        elif recipe == "edm":
            expect(row(9)).to_contain_text("Kick 55%")
    editor("reset").click()
    row(2).click()
    editor("kind").select_option("hit")
    editor("signal").select_option("snare")
    editor("val").fill("101")
    expect(editor("apply")).to_be_disabled()
    expect(editor("run")).to_be_disabled()
    editor("val").fill("68")
    editor("fade").fill("0.45")
    editor("from").fill("3")
    editor("to").fill("2")
    editor("copy").click()
    expect(editor("feedback")).to_contain_text("ordered cue range")
    editor("from").fill("1")
    editor("to").fill("4")
    editor("copy").click()
    expect(row(1).locator("small")).to_have_text("GO")
    expect(row(4)).to_contain_text("Snare 68%")
    row(4).click()
    expect(editor("fade")).to_have_value("0.45")
    editor("reset").click()
    expect(editor("feedback")).to_have_text("No changes")
    row(9).click()
    editor("recipe").select_option("edm")
    editor("lines").fill("cue 9 trigger hit kick 62%\ncue 9 fade 0.15")
    snapshot("stack-editor")

    # A forbidden second step rejects the whole draft. Cancel discards even
    # a successful example and leaves the exported original unchanged.
    editor("lines").fill("cue 2 rename Unwanted\ncue 3 move 17")
    editor("review").click()
    expect(editor("feedback")).to_contain_text("Step 2")
    expect(row(2)).to_contain_text("One voice")
    editor("example").click()
    editor("review").click()
    expect(editor("result")).to_contain_text("Preview updated")
    expect(row(5)).to_contain_text("Kick 55%")
    editor("close").click()
    expect(editor("list")).to_have_count(0)
    print("Recipes, preview, validation, timing copy and atomic command review OK", flush=True)

    act("design")
    original = export_show("Nightfall-Curtain-call.show.json")
    cues = original["cues"]
    assert len(cues) == 20 and "trigger" not in cues[0]
    assert cues[1]["trigger"] == {"kind": "time", "value": 3.75}
    assert cues[1]["name"] == "One voice"
    assert cues[8]["trigger"] == {"kind": "hit", "signal": "kick", "value": 55}
    assert [c["name"] for c in cues if "trigger" not in c] == [
        "Prismatic overture", "Piano solo", "Bows"
    ]
    act("files")
    crew = download("cueCsv", "Nightfall-Curtain-call-cues.csv")
    rows = list(csv.DictReader(io.StringIO(crew)))
    assert len(rows) == len(cues)
    assert [r["Look"] for r in rows] == [c["name"] for c in cues]
    assert [r["Notes"] for r in rows] == [c["notes"] for c in cues]
    assert [rows[i]["Live stack"] for i in (0, 1, 2, 3, 8)] == [
        "GO", "Time 3.75 s", "Follow + 2.5 s", "16 beats", "Kick 55%"
    ]
    print("Original show and crew CSV include all 20 cues, notes and stack timings", flush=True)

    act("project")
    act("stackEdit")
    editor("lines").fill(
        "cue 2 trigger time 0.35\ncue 2 fade 0.3\ncue 3 trigger follow 0.25\n"
        "cue 4 trigger beats 1\ncue 5 trigger go\ncue 5 rename Crew standby\n"
        "cue 4 note Wait for the caller."
    )
    editor("review").click()
    expect(editor("result")).to_contain_text("Preview updated")
    expect(row(5)).to_contain_text("Crew standby")
    row(1).click()
    editor("run").click()
    ready()
    expect(live("next")).to_contain_text("Prismatic overture")
    key("g")
    expect(live("now")).to_contain_text("Crossing lines", timeout=9000)
    expect(live("next")).to_contain_text("Crew standby")
    expect(live("eta")).to_have_text("GO")
    p.wait_for_timeout(450)
    expect(live("now")).to_contain_text("Crossing lines")
    act("stackExit")
    act("design")
    revised = export_show()
    assert revised["cues"][3]["trigger"] == {"kind": "beats", "value": 1}
    assert revised["cues"][3]["notes"] == "Wait for the caller."
    assert revised["cues"][4]["name"] == "Crew standby"
    assert "trigger" not in revised["cues"][4]
    assert [c["time"] for c in revised["cues"]] == [c["time"] for c in cues]
    act("undo")
    assert export_show() == original
    act("redo")
    assert export_show() == revised
    act("cues")
    act("stackEdit:2")
    expect(editor("number")).to_have_text("03")
    editor("name").fill("Third cue")
    editor("apply").click()
    expect(editor("list")).to_have_count(0)
    assert export_show()["cues"][2]["name"] == "Third cue"
    act("undo")
    assert export_show() == revised
    expect(one("[data-act=outputs]")).to_contain_text("Preview")
    assert not errors, errors
    print("Save & rehearse, timed, follow and beat chain, manual stop, Save and undo/redo OK")

    # A fresh project keeps this rehearsal independent of the previous edits.
    p.evaluate("localStorage.clear()")
    p.reload()
    ready()
    act("stackRecord")
    expect(live("record")).to_contain_text("Stop")
    key("g")
    p.wait_for_timeout(760)
    key("g")
    p.wait_for_timeout(250)
    live("jump").fill("3")
    live("jump").press("Enter")
    expect(live("next")).to_contain_text("03")
    key("g")
    act("stackRecord")
    expect(live("apply")).to_be_visible()
    snapshot("stack-review")
    with p.expect_download() as dl:
        live("download").click()
    log = dl.value.path().read_text(encoding="utf-8-sig")
    records = list(csv.DictReader(io.StringIO(log)))
    assert [r["Cue"] for r in records] == ["1", "2", "3"]
    assert all(r["Source"] == "go" for r in records)
    live("apply").click()
    called = one('[data-key="cue.1.time"]')
    expect(called).to_be_visible()
    assert abs(float(called.input_value()) - float(records[1]["Called (s)"])) < 0.001
    act("undo")
    expect(called).to_have_value("3.75")
    act("live")
    act("stackStart")
    act("stackReview")
    expect(live("apply")).to_have_count(0)
    live("again").click()
    ready()
    expect(live("go")).to_contain_text("GO + play")
    key("g")
    p.wait_for_timeout(180)
    key("g")
    key("ArrowLeft")
    act("stackRecord")
    expect(live("download")).to_be_visible()
    expect(live("apply")).to_have_count(0)
    expect(one("#dialog")).to_contain_text("goes back")
    act("close")
    print("Rehearsal capture, numeric standby, review, CSV, apply, undo and new take OK")
    act("project")
    one('#dialog [data-phase="practice"]').click()
    act("stackDemo")
    act("stackDemo:strip")
    expect(one(".project")).to_contain_text("Strip")
    expect(one("#status")).to_contain_text("120 pixels")
    ready()
    key("g")
    expect(live("next")).to_contain_text("02")
    snapshot("stack-strip")
    act("project")
    one('#dialog [data-phase="practice"]').click()
    act("stackDemo")
    act("stackDemo:festival")
    expect(one(".project")).to_contain_text("Festival")
    expect(one("#status")).to_contain_text("400 fixtures")
    ready()
    act("stackLoad:6")
    key("g")
    expect(live("now")).to_contain_text("07")
    snapshot("stack-festival")
    print("Strip and festival demo rigs loaded in Preview")

    # The operator display follows a live stack, and GO song clears it.
    with p.expect_popup() as popup:
        act("monitor")
    monitor = popup.value
    expect(monitor.locator("#state")).to_contain_text("Live stack")
    key("h")
    expect(monitor.locator("#state")).to_contain_text("Paused")
    act("stackLoad:19")
    key("g")
    expect(monitor.locator("#next")).to_contain_text("End of stack")
    monitor.close()
    act("stackEdit")
    editor("close").click()
    expect(live("state")).to_contain_text("Paused")
    p.goto(base + "?show=setlist&at=45.3")
    one("[data-sl=run]").click()
    expect(one("[data-act=runGo]")).to_be_enabled()
    act("stackStart")
    key("g")
    expect(live("state")).to_contain_text("On stage")
    act("runGo")
    expect(live("live")).to_have_count(0)
    expect(one("#top")).to_contain_text("02 / 03")
    print("Cue monitor, cancel to held stack and set list handoff OK")
    assert not errors, errors
    b.close()
