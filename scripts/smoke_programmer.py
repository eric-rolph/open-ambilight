"""Exercise the built Studio without connecting real fixtures or audio."""
import json
import sys
from playwright.sync_api import expect, sync_playwright

base = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:5297/"
with sync_playwright() as pw:
    browser = pw.chromium.launch(channel="chrome", headless=True, args=["--mute-audio"])
    page = browser.new_page(viewport={"width": 1440, "height": 920}, service_workers="block")
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.set_default_timeout(12000)
    q = page.locator

    def action(name):
        q(f'[data-act="{name}"]:visible').first.click()

    def press(key):
        q(f'[data-rd="{key}"]').click()

    def export():
        action("project")
        with page.expect_download() as file:
            action("save")
        return json.loads(file.value.path().read_text(encoding="utf-8-sig"))

    def program():
        action("project")
        action("programmer")
        expect(q("#dialog.rd-desk")).to_be_visible()

    def commands(text):
        if not q("#rd-command").is_visible():
            q("#rd-console summary").click()
        q("#rd-command").fill(text)
        press("run")
        expect(q("#rd-command")).to_have_value("")
        q("#rd-console summary").click()

    page.goto(base + "?show=strip")
    before = export()
    program()
    q("#rd-select").fill("1.1 thru 1.12")
    press("select")
    q("#rd-gname").fill("Apron")
    press("savegroup")
    press("pattern")
    expect(q("#rd-count")).to_contain_text("12 / 12")
    q('[data-grid="delay1"]').fill("1.5")
    q('[data-grid="delay1"]').press("Tab")
    expect(q("#rd-timed")).to_be_checked()
    press("steps")
    q('[data-step-change="master"]').select_option("3")
    q('#rd-bpm').fill("112")
    q('#rd-bpm').press("Enter")
    q('#rd-bpm').blur()
    q("#rd-pname").fill("Apron wave")
    press("compare")
    expect(q("#rd-mode")).to_have_text("Original")
    press("compare")
    press("link")
    expect(q("#rd-lines")).to_contain_text("Apron wave")
    press("apply")
    expect(q("#dialog")).not_to_be_visible()
    saved = export()
    recipe = saved["cues"][0]["recipes"][0]
    assert recipe["timed"] and recipe["spread"]["delay"] == [0, 1.5]
    desk = saved["desk"]
    assert desk["masters"][2] == 112
    assert desk["groups"][0]["name"] == "Apron"
    assert len(desk["presets"][0]["steps"]) == 4
    assert desk["presets"][0]["master"] == 3
    program()
    press("tab3")
    q("#rd-search").fill("/Fixtures/1/Cells/14")
    q("#rd-objects button").first.click()
    expect(q("#rd-select")).to_have_value("1.14")
    press("tab2")
    press("at")
    expect(q("#rd-held")).to_have_text("1 active · 1 held")
    press("clear")
    press("clear")
    expect(q("#rd-held")).to_have_text("0 active · 1 held")
    press("clear")
    expect(q("#rd-held")).to_have_text("0 active · 0 held")
    commands("Fixture 1.15 At 40\nStore Sequence 1 Cue 2 /only")
    press("apply")
    follow = export()
    fixture = follow["fixtures"][0]["id"]
    assert follow["cues"][1]["tracking"][fixture]["cell:15:level"]["value"] == .4
    assert follow["cues"][2]["tracking"][fixture]["cell:15:level"]["value"] is None
    action("undo")
    assert export()["cues"] == saved["cues"]
    action("undo")
    assert export()["cues"] == before["cues"]
    program()
    q("#rd-cue").select_option("0")
    commands("Fixture 1.1 Thru 1.6\nStore Group 2 Edge\nAt 66\nStore Preset 3 Light\nAt color #3322aa\nStore Preset 4 Blue\nClear All\nGroup 2")
    q("#rd-select").fill("1.1 thru 1.9")
    press("select")
    expect(q('[data-rd="savegroup"]')).to_have_text("Update group")
    press("savegroup")
    press("tab2")
    q("#rd-bank summary").click()
    q("#rd-cname").fill("Waterline")
    press("chooseall")
    press("saveset")
    expect(q("#rd-cname")).to_have_value("Waterline")
    press("recallset")
    expect(q("#rd-lines button[data-edit]")).to_have_count(2)
    press("apply")
    multi = export()
    assert len(multi["desk"]["groups"][0]["points"]) == 9
    assert multi["desk"]["collections"][0]["presets"] == [3, 4]
    assert [r["preset"] for r in multi["cues"][0]["recipes"]] == [3, 4]
    page.goto(base + "?show=desk&at=41")
    q("#live-programmer summary").click()
    entry = q("#live-programmer input")

    def live(line):
        entry.fill(line)
        entry.press("Enter")

    q('[data-slot="1"] [data-pb="go"]').click()
    expect(q("#pb-count")).to_have_text("1 on")
    live("Fixture 1 Thru 4 At 88")
    expect(q("#live-programmer summary")).to_contain_text("4 held")
    live("Store Cue 1")
    expect(q("#live-programmer output")).to_contain_text("Store in the cue editor")
    expect(q("#live-programmer summary")).to_contain_text("4 held")
    q('[data-slot="1"] [data-pb="go"]').click()
    expect(q("#live-programmer summary")).to_contain_text("4 held")
    q('[data-pb="clear"]').click()
    expect(q("#pb-count")).to_have_text("0 on")
    q("#live-programmer button").last.click()
    expect(q("#rd-held")).to_have_text("4 active · 4 held")
    press("only")
    press("apply")
    expect(q("#dialog")).not_to_be_visible()
    expect(q("#live-programmer summary")).to_contain_text("Preview")
    stored = export()
    assert any(sum(row.get("level", {}).get("value") == .88 for row in
                   cue.get("tracking", {}).values()) >= 4 for cue in stored["cues"])
    live("Fixture 1 At 99")
    action("black")
    expect(q("#live-programmer summary")).to_contain_text("Preview")
    action("black")
    page.goto(base + "?show=nightfall&mix=redrocks&panel=programmer")
    expect(q("#rd-count")).to_contain_text("400 / 400")
    press("pattern")
    press("steps")
    expect(q("#rd-status")).to_contain_text("4 steps")
    page.set_viewport_size({"width": 390, "height": 810})
    for key in range(4):
        press("tab" + str(key))
        assert q(".rd-scroll").evaluate("(el)=>el.clientWidth + 1 >= el.scrollWidth"), key
    press("close")
    expect(q("#dialog")).not_to_be_visible()
    assert not errors, errors
    browser.close()
    print("Grid, loop, shared group, compare, cells, cue-only, undo, playback holds, handoff, blackout, 400 fixtures and narrow layout passed.")

