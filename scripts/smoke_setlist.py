"""Exercise Studio set editing, live handoffs and local file relinking without device access."""

from pathlib import Path
import tempfile
import json
import os
import sys
from playwright.sync_api import sync_playwright, expect
from smoke_music import synthesize

base = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:5191/"
with tempfile.TemporaryDirectory() as tmp, sync_playwright() as pw:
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

    def one(s):
        return p.locator(s).first

    def act(k):
        p.locator('[data-act="' + k + '"]:visible').first.click()

    def sl(k):
        return one("#sl-" + k)

    def button(k):
        return p.locator('[data-sl="' + k + '"]:visible').first

    def tap(k):
        button(k).click()

    def save():
        with p.expect_download() as dl:
            tap("export")
        return json.loads(dl.value.path().read_text(encoding="utf-8"))

    def files(key, paths):
        with p.expect_file_chooser() as c:
            tap(key)
        c.value.set_files(paths)
        expect(one("[data-sl=cancel]")).to_be_hidden(timeout=36000)

    def reopen():
        p.evaluate("document.activeElement.blur()")
        p.keyboard.press("l")
        expect(sl("songs")).to_be_visible()

    def seek(at):
        if one("#pb-view").inner_text() == "Show timeline":
            act("playbackToggle")
        wave = one("#wave")
        expect(wave).to_be_visible()
        p.wait_for_timeout(280)
        box = wave.bounding_box()
        assert box["width"] > 500
        wave.click(position={"x": box["width"] * at, "y": box["height"] / 2})

    def snap(name):
        if os.getenv("STUDIO_SAMPLE_DIR"):
            p.wait_for_timeout(450)
            p.screenshot(
                path=Path(os.environ["STUDIO_SAMPLE_DIR"])
                / ("Nightfall-" + name + ".png")
            )

    p.goto(base + "?show=setlist&at=45.3", timeout=30000)
    expect(sl("name")).to_have_value("Copper sky")
    assert p.locator("[data-song]").count() == 3
    print(
        "Loaded",
        p.locator("script[type=module][src]").first.get_attribute("src"),
        flush=True,
    )
    tap("play")
    sl("seek").evaluate(
        "e=>{e.value=0.395;e.dispatchEvent(new Event('input',{bubbles:true}))}"
    )
    sl("title").blur()
    snap("set-list")
    with p.expect_download() as dl:
        tap("export")
    original = json.loads(dl.value.path().read_text(encoding="utf-8"))
    copy = Path(tmp) / "tour.setlist.json"
    dl.value.save_as(copy)
    if os.getenv("STUDIO_SAMPLE_DIR"):
        dl.value.save_as(
            Path(os.environ["STUDIO_SAMPLE_DIR"]) / "Nightfall.setlist.json"
        )
    with p.expect_download() as csv:
        tap("csv")
    assert "Glacial bloom" in csv.value.path().read_text(encoding="utf-8-sig")
    if os.getenv("STUDIO_SAMPLE_DIR"):
        csv.value.save_as(
            Path(os.environ["STUDIO_SAMPLE_DIR"]) / "Nightfall-run-sheet.csv"
        )
    tap("ai")
    for story in range(3):
        tap("story:" + str(story))
        expect(sl("review")).to_be_visible()
        expect(sl("caption")).to_contain_text("06")
        assert "cue drop layer lead" in sl("steps").input_value()
        if story == 0:
            snap("set-assistant")
        tap("discard")
        tap("clear")
    assert save() == original
    sl("steps").fill("song 3 cue 2 layer lead teal and amber\nsong 3 move 1\nsong 2 cue 1 layer lead 3200K")
    tap("review")
    expect(sl("title-song")).to_contain_text("Glacial bloom")
    expect(sl("caption")).to_contain_text("02")
    at = sl("now").inner_text()
    tap("before")
    expect(sl("title-song")).to_contain_text("03")
    expect(sl("title-song")).to_contain_text("Glacial bloom")
    expect(sl("now")).to_have_text(at)
    tap("nextMoment")
    expect(sl("title-song")).to_contain_text("Copper sky")
    expect(sl("caption")).to_contain_text("01")
    tap("discard")
    sl("steps").fill(
        'song all palette "Electric horizon" color teal and amber\nsong 1 move 2\nsong 3 name Last word'
    )
    tap("review")
    expect(sl("review")).to_be_visible()
    tap("before")
    expect(button("song:0")).to_contain_text("Copper sky")
    tap("after")
    expect(button("song:0")).to_contain_text("Interlude")
    tap("apply")
    result = save()
    assert all(
        it["show"]["library"][0]["values"]["colors"]
        != original["items"][0]["show"]["library"][0]["values"]["colors"]
        for it in result["items"]
    )
    tap("undo")
    assert save() == original
    tap("redo")
    expect(sl("saved")).to_have_text("Saved locally")
    p.reload()
    expect(sl("songs")).to_contain_text("Last word")
    files("import", str(copy))
    expect(sl("songs")).to_contain_text("Glacial bloom")
    assert save() == original
    print(
        "Assistant, linked palette propagation, order, storage, JSON and CSV OK",
        flush=True,
    )
    tap("run")
    expect(one("#sr-queue")).to_have_value("1")
    expect(one("#time")).to_have_text("00:00.00")
    # Emulate one external time source. No MIDI devices or permissions.
    p.evaluate("""() => {
        const input = {id:'test',name:'Test clock',state:'connected'};
        const inputs = new Map([[input.id, input]]);
        Object.defineProperty(navigator,'requestMIDIAccess',{value:async () => ({inputs})});
        window.timecode = seconds => {
            for(const [i,x] of [0,seconds,0,97].entries()) {
                for (const v of [i*32+(x&15), i*32+16+(x>>4)]) {
                    input.onmidimessage({data:Uint8Array.of(241,v), timeStamp:performance.now()});
                }
            }
        };
    }""")
    act("midi")
    one("[data-key=mtcStart]").fill("3600")
    act("chase")
    p.evaluate("timecode(49)")
    expect(one("#time")).to_have_text("00:49.06")
    expect(one("#sr-left")).to_have_text("01:11")
    expect(one("[data-act=runGo]")).to_be_disabled()
    act("midi")
    act("stopMidi")
    expect(one("[data-act=runGo]")).to_be_enabled()
    print("External song clock, countdown and transition hold OK", flush=True)
    with p.expect_popup() as popup:
        act("monitor")
    monitor = popup.value
    expect(monitor.locator("#show")).to_contain_text("Copper sky")
    expect(monitor.locator("#notes")).to_contain_text("applause")
    seek(0.985)
    expect(one("[data-trim]")).to_be_hidden()
    expect(monitor.locator("#standby")).to_have_text("Standby song")
    expect(monitor.locator("#next")).to_contain_text("Interlude")
    expect(monitor.locator("#nextNotes")).to_contain_text("vocal mark")
    expect(one("#time")).to_contain_text("01:58")
    act("play")
    expect(one(".sr-standby small")).to_contain_text("Holding")
    expect(one(".sr-program")).to_contain_text("Copper sky")
    one("#sr-queue").focus()
    p.keyboard.press("b")
    expect(monitor.locator("#black")).to_be_visible()
    p.keyboard.press("b")
    expect(monitor.locator("#black")).to_be_hidden()
    one("#sr-queue").focus()
    p.keyboard.press("Shift+Enter")
    expect(one(".sr-program")).to_contain_text("Interlude")
    expect(monitor.locator("#show")).to_contain_text("Interlude")
    expect(one("#sr-queue")).to_have_value("2")
    seek(0.947)
    expect(one(".sr-program")).to_contain_text("Glacial bloom")
    expect(one("#sr-queue")).to_have_value("-1")
    assert one("[data-act=runGo]").is_disabled()
    seek(0.388)
    act("play")
    snap("set-live")
    expect(monitor.locator("#show")).to_contain_text("Glacial bloom")
    monitor.close()
    act("runExit")
    expect(one(".project")).to_contain_text("Color study")
    reopen()
    tap("song:0")
    tap("run")
    expect(one("#sr-queue")).to_have_value("1")
    one("#sr-queue").select_option("2")
    act("runGo")
    expect(one(".sr-program")).to_contain_text("Glacial bloom")
    act("runExit")
    reopen()
    print(
        "GO, programmed hold, auto next, queue override and project restore OK",
        flush=True,
    )

    song = Path(tmp) / "Two tides.wav"
    synthesize(song)
    other = Path(tmp) / "Return.wav"
    other.write_bytes(song.read_bytes())
    broken = Path(tmp) / "Broken.wav"
    broken.write_bytes(b"not music")
    tap("score")
    sl("base").select_option("0")
    sl("style").select_option("varied")
    sl("desk").check()
    files("music", [str(song), str(broken), str(other)])
    print("Analysis", sl("note").inner_text(), flush=True)
    assert p.locator("[data-song]").count() == 5
    scored = save()
    for it in scored["items"][3:]:
        assert it["audio"] == "file" and abs(it["offset"] - 0.183) < 0.09
        assert len(it["show"]["take"]) > 0 and len(it["show"]["executors"]) == 48
        assert it["show"]["effects"]
        assert (
            len(
                [
                    c
                    for c in it["show"]["cues"]
                    if c["notes"].startswith(("Drop", "Climax"))
                ]
            )
            == 2
        )
    tap("song:3")
    tap("listen")
    expect(sl("view-tag")).to_have_text("Monitor")
    tap("listen")
    expect(sl("saved")).to_have_text("Saved locally")
    p.reload()
    expect(button("song:3")).to_contain_text("Relink audio")
    tap("song:3")
    tap("run")
    expect(sl("note")).to_contain_text("Relink")
    tap("checks")
    tap("checkAll")
    expect(sl("summary")).to_be_visible()
    assert p.locator(".sl-report[open]").count() == 2
    assert "Music unavailable" in sl("inspect").inner_text()
    tap("song:3")
    wrong = Path(tmp) / "other" / song.name
    wrong.parent.mkdir()
    wrong.write_bytes(b"X" * song.stat().st_size)
    files("relink", [str(wrong)])
    expect(button("song:3")).to_contain_text("Relink audio")
    files("relink", [str(song), str(other)])
    expect(button("song:3")).to_contain_text("Music file")
    tap("checks")
    expect(sl("summary")).to_have_count(0)
    tap("checkAll")
    expect(sl("summary")).to_contain_text("0 errors", timeout=18000)
    with p.expect_download() as dl:
        tap("checkSave")
    assert "5 enabled" in dl.value.path().read_text(encoding="utf-8")
    print("Full-set check and same-name recording mismatch OK", flush=True)
    tap("run")
    expect(one(".sr-program")).to_contain_text("Two tides")
    act("play")
    expect(one("#time")).not_to_have_text("00:00.00")
    act("runGo")
    expect(one(".sr-program")).to_contain_text("Return")
    act("runExit")
    reopen()
    p.set_viewport_size(dict(width=320, height=680))
    tap("bank")
    expect(button("song:0")).to_be_visible()
    tap("song:0")
    expect(sl("name")).to_have_value("Copper sky")
    assert p.evaluate("document.querySelector('#dialog').scrollWidth<=320")
    assert not errors, errors
    print(
        "Batch scoring, failed decode, pickup, two drops, monitor, relink, standby music and phone OK"
    )
    b.close()
