"""Assistant loop review, commit, export and undo without a model or connected devices."""
import json
import sys
from playwright.sync_api import expect, sync_playwright

base = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:5191/"
with sync_playwright() as pw:
    browser = pw.chromium.launch(channel="chrome", headless=True, args=["--mute-audio"])
    page = browser.new_page(viewport={"width": 1440, "height": 910}, service_workers="block")
    page.set_default_timeout(8500)
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    q = page.locator
    page.goto(base + "?show=strip")

    def action(name):
        q(f'[data-act="{name}"]:visible').first.click()

    def export():
        action("project")
        with page.expect_download() as file:
            action("save")
        return json.loads(file.value.path().read_text(encoding="utf-8-sig"))

    before = export()
    action("assist")
    command = "cue 2 recipe fixtures 1.2-1.6 color #ff2200,#0022ff bpm 110 axis x wings 1 phase -90"
    q("#sa-lines").fill(command)
    q("#sa-review").click()
    expect(q("#sa-review-area")).to_contain_text("5 members")
    expect(q("#sa-review-area")).to_contain_text("110 BPM")
    if q("#sa-ack").is_visible():
        q("#sa-ack").check()
    q("#sa-apply").click()
    after = export()
    recipe = after["cues"][1]["recipes"][0]
    assert recipe["spread"]["phase"] == [0, -90]
    preset = next(p for p in after["desk"]["presets"] if p["n"] == recipe["preset"])
    assert preset["attr"] == "color"
    assert [m["cell"] for m in preset["members"]] == list(range(2,7))
    assert after["cues"][1]["program"]["fields"]["recipes"] == "assistant"
    action("undo")
    restored = export()
    assert restored["cues"] == before["cues"]
    assert restored.get("desk") == before.get("desk")
    assert not errors, errors
    print("Assistant loop review, five emitters, authorship, saved recipe and undo passed")
    browser.close()
