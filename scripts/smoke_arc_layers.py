"""Verify Song arc layers and set list editing in a muted, isolated browser.

Run with python scripts/smoke_arc_layers.py [Studio URL].
"""

import copy
import json
from pathlib import Path
import sys
import tempfile

from playwright.sync_api import expect, sync_playwright
from smoke_music import synthesize

url = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:5191/"
with tempfile.TemporaryDirectory() as folder, sync_playwright() as pw:
    browser = pw.chromium.launch(channel="chrome", headless=True, args=["--mute-audio"])
    page = browser.new_page(
        viewport={"width": 1440, "height": 900},
        service_workers="block",
        reduced_motion="reduce",
        accept_downloads=True,
    )
    page.set_default_timeout(10000)
    errors = []
    page.on("pageerror", lambda error: errors.append(error.stack))
    page.on("dialog", lambda dialog: dialog.accept())

    def one(selector):
        return page.locator(selector).first

    def sl(key):
        return one(f'[data-sl="{key}"]:visible')

    def arc(key):
        return one("#arc-" + key)

    def cm(key):
        return one("#cm-" + key)

    def export(button):
        with page.expect_download() as download:
            button.click()
        return json.loads(download.value.path().read_text(encoding="utf8"))

    def set_file():
        return export(sl("export"))

    def wait_for_idle():
        expect(one('[data-sl="cancel"]')).to_be_hidden(timeout=30000)

    def load(key, path):
        with page.expect_file_chooser() as picker:
            sl(key).click()
        picker.value.set_files(path)
        wait_for_idle()

    page.goto(url + "?show=arc&cue=9", timeout=30000)
    expect(arc("compose")).to_be_enabled(timeout=25000)
    original = export(cm("download"))
    arc("layers").click()
    layer = one('[data-arc-layer="0"]')
    layer.click()
    kept = export(cm("download"))
    expected = copy.deepcopy(original)
    row = expected["cues"][8]["layers"][0]
    row["keepColor"] = True
    row.setdefault("program", {}).setdefault("fields", {})["keepColor"] = "operator"
    assert kept == expected
    cm("undo").click()
    expect(cm("save")).to_be_disabled()
    assert export(cm("download")) == original
    cm("redo").click()
    assert export(cm("download")) == kept
    arc("lock").click()
    arc("scope").select_option("all")
    arc("layer-target").select_option("lead")
    arc("keep").click()
    marked = export(cm("download"))
    assert all(
        any(layer.get("keepColor") for layer in cue["layers"]) for cue in marked["cues"]
    )
    assert (
        sum(bool(layer.get("keepColor")) for layer in marked["cues"][8]["layers"]) == 1
    )
    arc("follow").click()
    assert export(cm("download"))["cues"][8]["layers"][0]["keepColor"]
    cm("close").click()
    expect(arc("graph")).to_have_count(0)
    color = one('[data-key="color.0"]:visible')
    color.evaluate("""e=>{e.value='#ef2d64'; for(const name of ['input','change'])
                           e.dispatchEvent(new Event(name,{bubbles:true}))}""")
    expect(one('[data-act="keepColor"]')).to_have_text("Follow arc")
    one('#transport [data-act="arc"]').click()
    edited = export(cm("download"))
    assert edited["cues"][0]["layers"][0]["colors"][0] == "#ef2d64"
    assert edited["cues"][0]["layers"][0]["keepColor"]
    fields = edited["cues"][0]["layers"][0]["program"]["fields"]
    assert fields["colors"] == fields["keepColor"] == "operator"
    assert edited["cues"][0]["arc"] == original["cues"][0]["arc"]
    cm("close").click()
    expect(arc("graph")).to_have_count(0)
    one('[data-act="keepColor"]').click()
    expect(one('[data-act="keepColor"]')).to_have_text("Keep color")
    print("Layer edits, cue locks, selection, undo and Inspector color OK", flush=True)
    page.keyboard.press("l")
    expect(sl("arc")).to_be_visible()
    base = set_file()
    sl("ai").click()
    one("#sl-steps").fill("song last duplicate as Encore")
    sl("review").click()
    sl("song:" + str(len(base["items"]))).click()
    sl("before").click()
    expect(one("#sl-note")).to_contain_text("no original")
    sl("apply").click()
    sl("undo").click()
    expect(sl("arc")).to_be_enabled()
    assert set_file() == base
    sl("score").click()
    song = Path(folder) / "Two drops.wav"
    synthesize(song)
    load("music", song)
    index = len(base["items"])
    sl("song:" + str(index)).click()
    one("#sl-offset").fill("0.175")
    one("#sl-offset").blur()
    source = set_file()
    assert source["items"][index]["offset"] == 0.175
    page.evaluate("""()=>{
        const read=File.prototype.arrayBuffer;
        File.prototype.arrayBuffer=function(){
            if(window.stallReads)return new Promise(()=>{});
            return read.apply(this,arguments);
        };
        window.stallReads=true;
        window.offsets=[];
        const post=Worker.prototype.postMessage;
        Worker.prototype.postMessage=function(msg){
            if(msg?.setup)window.offsets.push(msg.setup.offset);
            return post.apply(this,arguments);
        };
    }""")
    sl("arc").click()
    sl("cancel").click()
    wait_for_idle()
    expect(sl("arc")).to_be_enabled()
    page.evaluate("window.stallReads=false")
    sl("arc").click()
    expect(arc("reading")).to_contain_text("Recording", timeout=30000)
    assert page.evaluate("offsets.at(-1)") == 0.175
    arc("scope").select_option("strongest")
    focus = int(arc("event").input_value())
    arc("palette").select_option("jade")
    arc("lock").click()
    cm("save").click()
    expect(arc("graph")).to_have_count(0)
    locked = set_file()
    pinned = locked["items"][index]["show"]["cues"][focus]
    assert pinned["arc"]["palette"] == "jade" and pinned["arc"]["locked"]
    assert pinned["program"]["fields"]["arc.locked"] == "operator"
    sl("undo").click()
    assert set_file() == source
    sl("redo").click()
    assert set_file() == locked
    print(
        "Set history, aborted read, measured pickup and in-place Song arc OK",
        flush=True,
    )
    sl("ai").click()
    one("#sl-steps").fill("song 1 name Headline")
    sl("arcScore").click()
    wait_for_idle()
    expect(sl("apply")).to_be_enabled()
    assert page.evaluate("offsets.at(-1)") == 0.175
    one(".sl-revisions summary").click()
    extra = one("#sl-additions")
    line = "song 1 cue 1 arc rose level 57"
    extra.fill(line)
    sl("nextMoment").click()
    sl("before").click()
    expect(sl("arc")).to_be_disabled()
    expect(sl("revisePlan")).to_be_disabled()
    sl("after").click()
    expect(extra).to_have_value(line)
    sl("revisePlan").click()
    expect(extra).to_have_value("")
    sl("song:0").click()
    sl("cue:0").click()
    sl("arc").click()
    arc("layers").click()
    layer.click()
    cm("save").click()
    expect(arc("graph")).to_have_count(0)
    sl("apply").click()
    result = set_file()
    first = result["items"][0]
    assert first["name"] == "Headline"
    assert first["show"]["cues"][0]["arc"]["level"] == 57
    assert first["show"]["cues"][0]["layers"][0]["keepColor"]
    assert first["show"]["cues"][0]["program"]["fields"]["arc.level"] == "assistant"
    assert first["show"]["cues"][0]["layers"][0]["program"]["fields"]["keepColor"] == "operator"
    assert result["items"][index]["show"]["cues"][focus] == pinned
    sl("undo").click()
    assert set_file() == locked
    sl("redo").click()
    assert set_file() == result
    sl("ai").click()
    one("#sl-steps").fill("song 1 cue 1 arc level 45")
    sl("review").click()
    sl("arc").click()
    arc("level-num").fill("57")
    arc("level-num").blur()
    cm("save").click()
    expect(arc("graph")).to_have_count(0)
    # Restoring 57 by hand transfers authorship from the assistant. This is
    # a real edit even though the numeric value matches the previous cue.
    expect(sl("apply")).to_be_enabled()
    sl("apply").click()
    claimed = copy.deepcopy(result)
    claimed["items"][0]["show"]["cues"][0]["program"]["fields"]["arc.level"] = "operator"
    assert set_file() == claimed
    sl("undo").click()
    assert set_file() == result
    sl("redo").click()
    assert set_file() == claimed
    sl("ai").click()
    one("#sl-steps").fill("song 1 name Changed\nsong 1 cue 1 arc level 45")
    sl("review").click()
    expect(one("#sl-note")).to_contain_text("Protected arc.level")
    assert set_file() == claimed, "Blocked ownership should reject the complete draft"
    one("#sl-steps").fill("song 1 name Rehearsal")
    sl("review").click()
    expect(sl("apply")).to_be_enabled()
    sl("discard").click()
    assert set_file() == claimed
    page.set_viewport_size({"width": 390, "height": 844})
    sl("arc").click()
    arc("layers").click()
    expect(layer).to_be_visible()
    assert one(".arc-dialog").evaluate("e=>e.scrollWidth<=e.clientWidth+2")
    assert not errors, errors
    print(
        "Music score, reviewed commands, draft persistence, locked cue and mobile layout OK"
    )
    browser.close()
