"""Rehearse and transfer a rig in a fresh muted Chrome session without hardware."""

import csv
import io
import json
import os
from pathlib import Path
import sys
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright
from smoke_music import synthesize


base = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:5191/"
out = Path(os.environ["STUDIO_SAMPLE_DIR"]) if os.getenv("STUDIO_SAMPLE_DIR") else None
if out:
    out.mkdir(exist_ok=True, parents=True)

with TemporaryDirectory() as tmp, sync_playwright() as pw:
    app = pw.chromium.launch(channel="chrome", headless=True, args=["--mute-audio"])
    p = app.new_page(
        viewport={"width": 1440, "height": 910}, service_workers="block", accept_downloads=True
    )
    p.set_default_timeout(10000)
    errors = []
    p.on("pageerror", lambda ex: errors.append(ex.stack))

    def one(css):
        return p.locator(css).first

    def t(key):
        return one("#tr-" + key)

    def act(name):
        one(f'[data-act="{name}"]:visible').click()

    def load(suffix="?show=tour"):
        p.goto(base + suffix, timeout=30000)

    def get(button, name=None):
        with p.expect_download() as download:
            button.click()
        file = download.value
        if name and out:
            file.save_as(out / name)
        return file.path().read_text(encoding="utf-8-sig")

    def upload(path):
        with p.expect_file_chooser() as picker:
            t("import").click()
        picker.value.set_files(path)

    def review():
        t("apply").click()
        expect(t("progress")).to_contain_text("looks checked", timeout=24000)
        expect(t("graph")).to_be_visible()

    def inspect_show(name=None):
        act("project")
        data = json.loads(get(one("[data-act=save]:visible"), name))
        if one("#dialog").is_visible():
            p.keyboard.press("Escape")
        return data

    def snap(name):
        if out:
            p.wait_for_timeout(350)
            p.screenshot(path=out / (name + ".png"))

    def seek(cue, ratio=0.38):
        t("cue").select_option(str(cue - 1))
        t("scrub").evaluate("""(s,n)=>{s.value=n;s.dispatchEvent(new Event('input',{bubbles:true}))}""", ratio)

    load()
    expect(t("state")).to_contain_text("192 of 400")
    expect(t("mode")).to_have_value("capability")
    print("Loaded", one("script[type=module][src]").get_attribute("src"), flush=True)
    # A/B pause and audio monitoring use one clock, independent of Studio transport.
    t("listen").click()
    expect(t("listen")).to_have_attribute("aria-pressed", "true")
    expect(t("listen")).to_have_attribute("title", "Mute Nightfall test signal")
    p.wait_for_timeout(200)
    t("listen").click()
    seek(1)
    p.wait_for_timeout(250)
    stamp = t("time").inner_text()
    t("before").click()
    snap("01-Sandstone")
    t("after").click()
    assert t("time").inner_text() == stamp
    t("plot").click()
    expect(t("plot")).to_contain_text("Top")
    t("plot").click()
    pos = t("map").evaluate("""canvas=>{
      const b=canvas.getBoundingClientRect();
      for(let x=b.width*0.6;x<b.width-10;x+=7)for(let y=8;y<b.height-7;y+=6){
        canvas.dispatchEvent(new PointerEvent('pointermove',{clientX:b.x+x,clientY:b.y+y}));
        if(canvas.title.startsWith('Destination #'))return {x,y}
      }
    }""")
    assert pos
    old = t("pins").input_value()
    t("map").click(position=pos)
    assert old != t("pins").input_value()
    t("undo").click()
    assert old == t("pins").input_value()
    t("selection").select_option("roles")
    t("undo").click()
    expect(t("selection")).to_have_value("fixtures")
    t("skip").click()
    expect(t("state")).to_contain_text("87 of 88")
    t("undo").click()
    t("search").fill("Front profile 1")
    expect(t("list")).not_to_contain_text("Front profile 2")
    t("search").fill("")
    t("text").fill("clone 1 to 1-4\nclone 2 to 4")
    t("try").click()
    expect(t("state")).to_contain_text("Step 2")
    assert old == t("pins").input_value()
    t("text").fill("match spread")
    t("try").click()
    expect(t("mode")).to_have_value("spread")
    expect(t("state")).to_contain_text("272 of 400")
    t("undo").click()
    t("text").fill("")
    expect(t("state")).to_contain_text("192 of 400")
    one("[data-tr=compare]").click()
    expect(t("order")).to_be_visible(timeout=24000)
    t("order").select_option("motion")
    p.locator("[data-plan]").filter(has_text="Capability + Backline").click()
    expect(one(".tr-card.chosen")).to_contain_text("400 assigned")
    snap("02-Compare")
    t("adopt").click()
    expect(t("state")).to_contain_text("400 of 400")
    expect(t("mode")).to_have_value("capability")
    t("undo").click()
    print("Plot, paused A/B, audio loop, editable assignments, rejection and capability match OK", flush=True)
    t("fill").click()
    expect(t("state")).to_contain_text("400 of 400")
    snap("02-Festival")
    saved = get(t("mapfile"), "Tour-map.json")
    data = json.loads(saved)
    assert len(data["source"]) == len(data["assignments"]) == 88
    assert len({x for row in data["assignments"] for x in row}) == 400
    mapping = list(csv.reader(io.StringIO(get(t("csv"), "Fixture-transfer.csv"))))
    assert len(mapping) == 401
    review()
    expect(t("progress")).to_contain_text("20 looks checked · 3 changes to review · 0 fixtures never lit")
    one('[data-bar="7"]').click()
    expect(t("reading")).to_contain_text("Held breath")
    expect(t("cue")).to_have_value("7")
    snap("03-Levels")
    audit = list(csv.DictReader(io.StringIO(get(t("audit"), "Rig-check.csv"))))
    assert len(audit) == 20
    assert [row["Look"] for row in audit if row["Review"]] == ["Held breath", "Piano solo", "Silhouette"]
    t("types").click()
    expect(t("filter")).to_have_value("different")
    t("close").click()
    original = inspect_show("Sandstone.show.json")
    assert len(original["fixtures"]) == 88
    print("Audited 20 cues, compared levels, exported map and reports, left source untouched", flush=True)

    # Fresh instance, saved-map rejection and recovery, including phone navigation.
    load()
    file = Path(tmp) / "Tour-map.json"
    file.write_text(json.dumps({**data, "assignments": []}), encoding="utf-8")
    upload(file)
    expect(t("state")).to_contain_text("Assignments changed")
    expect(t("destination")).to_have_value("amphitheatre")
    file.write_text(saved, encoding="utf-8")
    upload(file)
    expect(t("state")).to_contain_text("400 of 400")
    expect(t("destination")).to_have_value("file")
    p.set_viewport_size({"width": 390, "height": 800})
    expect(t("jump")).to_be_visible()
    t("jump").click()
    expect(t("jump")).to_contain_text("Stage")
    review()
    one('[data-check="8"]').click()
    expect(t("cue")).to_have_value("8")
    expect(t("time")).to_be_in_viewport()
    expect(t("jump")).to_contain_text("Review")
    assert one("#dialog").evaluate("e=>e.scrollWidth<=e.clientWidth")
    snap("04-Phone")
    t("jump").click()
    expect(t("progress")).to_be_in_viewport()
    p.set_viewport_size({"width": 1440, "height": 910})
    t("apply").click()
    expect(t("state")).to_contain_text("then confirm")
    t("consent").check()
    result = json.loads(get(t("export"), "Transferred.show.json"))
    assert len(result["fixtures"]) == 400
    assert [x["time"] for x in original["cues"]] == [x["time"] for x in result["cues"]]
    t("apply").click()
    expect(one("#dialog")).to_be_hidden()
    expect(one("#status")).to_contain_text("400")
    assert inspect_show() == result
    act("undo")
    expect(one("#status")).to_contain_text("88")
    act("redo")
    expect(one("#status")).to_contain_text("400")
    expect(one("[data-act=outputs]")).to_contain_text("Preview")
    print("Reload, phone, explicit review, show download and apply with Undo and Redo OK", flush=True)

    load("?show=desk&at=45.3")
    act("project")
    act("tour")
    review()
    rows = list(csv.DictReader(io.StringIO(get(t("audit")))))
    step = next(i for i, row in enumerate(rows) if row["Playback"])
    one(f'[data-bar="{step}"]').click()
    expect(t("cue")).to_have_value("step")
    expect(t("preview-label")).to_contain_text("P" + rows[step]["Playback"])
    t("before").click()
    expect(t("cue")).to_have_value("step")
    t("close").click()
    print("Isolated playback preview OK", len(rows) - step, "steps", flush=True)

    # Use controlled PCM, never a real media library or a user's capture session.
    song = Path(tmp) / "Two returns.wav"
    synthesize(song)
    load("#director")
    # Delay just this test file so even a fast local decode covers the gap
    # between opening a new source and receiving a scannable audio buffer.
    p.evaluate("""() => {
        const read = File.prototype.arrayBuffer;
        File.prototype.arrayBuffer = async function() {
          if (this.name === "Two returns.wav") {
            File.prototype.arrayBuffer = read;
            await new Promise(done => window.resumeTestRead = done);
          }
          return read.call(this);
        };
    }""")
    with p.expect_file_chooser() as picker:
        act("loadAudio")
    picker.value.set_files(song)
    p.wait_for_function("typeof window.resumeTestRead === 'function'")
    expect(one("#director-state .working")).to_contain_text("Loading audio")
    expect(one("[data-act=aiTake]")).to_be_disabled()
    p.evaluate("window.resumeTestRead()")
    expect(one("#concept")).to_contain_text("Two returns.wav")
    expect(one("#director-state .ready")).to_be_visible(timeout=30000)
    expect(one("#director-preview")).to_contain_text("demo gobo moves")
    def wheel_rows():
        return p.evaluate("""JSON.parse(localStorage['open-ambilight-studio-6']).cues
                             .filter(c=>c.tracking).length""")
    assert wheel_rows() == 18
    act("aiTake")
    expect(one(".cues")).to_be_visible()
    assert wheel_rows() == 0
    act("undo")
    assert wheel_rows() == 18
    act("redo")
    assert wheel_rows() == 0
    act("project")
    act("tour")
    t("listen").click()
    expect(t("listen")).to_have_attribute("title", "Mute Two returns.wav")
    t("listen").click()
    review()
    expect(one(".tr-signal")).to_contain_text("Two returns.wav")
    first = get(t("audit"))
    t("scan").click()
    expect(t("progress")).to_contain_text("looks checked", timeout=24000)
    assert first == get(t("audit"))
    t("close").click()
    assert not errors, errors
    print("Loaded song, deterministic offline comparison and audio monitor OK")
    app.close()
