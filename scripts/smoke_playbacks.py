"""Playback desk, AI review, full take rehearsal and archive. Isolated browser without device access."""

import json
import os
import re
import sys
from pathlib import Path
from zipfile import ZipFile
from playwright.sync_api import expect, sync_playwright

base = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:5191/"
with sync_playwright() as pw:
    b = pw.chromium.launch(channel="chrome", headless=True, args=["--mute-audio"])
    p = b.new_page(
        viewport=dict(width=1440, height=900),
        service_workers="block",
        accept_downloads=True,
    )
    p.set_default_timeout(8500)
    err = []
    p.on("pageerror", lambda e: err.append(e.stack))

    def act(name):
        p.locator('[data-act="' + name + '"]:visible').first.click()

    def sa(key):
        return p.locator("#sa-" + key)

    def plan(txt):
        sa("lines").fill(txt)
        sa("review").click()

    def seek(slider, seconds):
        slider.evaluate(
            "(e,t)=>{e.value=t;e.dispatchEvent(new Event('input',{bubbles:true}))}",
            seconds,
        )

    p.goto(base + "?show=desk&at=41", timeout=25000)

    def one(s):
        return p.locator(s).first

    def pb(id, n=0):
        return one(('[data-slot="%d"] ' % n if n else "") + '[data-pb="' + id + '"]')

    def pa(id, n=0):
        pb(id, n).click()

    def slot(n):
        return one('[data-slot="%d"]' % n)

    p.on("dialog", lambda d: d.accept())
    assert p.locator(".pb-channel").count() == 8
    expect(one("#pb-count")).to_have_text("0 on")
    act("packages")
    with p.expect_download() as dl:
        one("#pkg-archive").click()
    with ZipFile(dl.value.path()) as z:
        assert z.testzip() is None
        assert (
            "modules/playbacks.json" in z.namelist()
            and "lighting/playbacks.csv" in z.namelist()
        )
        data = json.loads(z.read("show.json"))
        assert len(data["fixtures"]) == 400 and len(data["effects"]) == 16
        assert len(data["executors"]) == 40 and len(data["take"]) == 83
        print("Archive checked with 40 slots and 83 actions")
    if os.getenv("STUDIO_SAMPLE_DIR"):
        dl.value.save_as(
            Path(os.environ["STUDIO_SAMPLE_DIR"]) / "Nightfall-Live.production.zip"
        )
    p.keyboard.press("Escape")
    pa("replay")
    expect(one("#pb-pages")).to_have_value("5")
    act("muteAudio")
    act("muteAudio")
    seek(one("#pb-hud input"), 46)
    expect(slot(39)).to_have_class(re.compile(".*pb-on.*"))
    seek(one("#pb-hud input"), 4)
    expect(slot(33)).to_have_class(re.compile(".*pb-on.*"))
    pa("replay")
    expect(one("#pb-pages")).to_have_value("1")
    pa("build")
    expect(one("#pb-intent")).to_contain_text("83 actions")
    seek(one("#pb-scrub"), 45.2)
    one('[data-pick="4"]').click()
    one("#pb-mix").click()
    p.keyboard.press("Escape")
    act("assist")
    plan("desk song page 6")
    expect(sa("slot")).to_have_value("-1")
    sa("ack").check()
    sa("apply").click()
    expect(slot(41)).to_be_visible()
    act("undo")
    act("assist")
    plan(
        "desk festival page 6\nexecutor 41 stack 1-4\nexecutor 41 mode loop\nexecutor 41 step 2 layer lead teal and amber, half speed"
    )
    expect(sa("slot")).to_have_value("41")
    expect(sa("step")).to_have_value("2")
    if sa("ack").is_visible():
        sa("ack").check()
    sa("apply").click()
    expect(slot(41)).to_be_visible()
    pa("edit", 41)
    expect(one('[data-p="x.mode"]')).to_have_value("loop")
    p.keyboard.press("Escape")
    act("undo")
    one("#pb-pages").select_option("1")
    print("Assistant song and step preview, apply, undo and seeking OK")
    p.keyboard.press("1")
    expect(one("#pb-count")).to_have_text("1 on")
    p.keyboard.down("Shift")
    p.keyboard.down("4")
    expect(one("#pb-count")).to_have_text("2 on")
    p.keyboard.up("Shift")
    p.keyboard.up("4")
    expect(one("#pb-count")).to_have_text("1 on")
    pa("go", 5)
    pa("next")
    expect(one("#pb-count")).to_have_text("2 on")
    pa("go", 10)
    p.wait_for_timeout(1250)
    expect(one("#pb-count")).to_have_text("2 on")
    pa("prev")
    pa("clear")
    expect(one("#pb-count")).to_have_text("0 on")
    pa("record")
    pa("go", 1)
    pa("go", 4)
    pa("go", 5)
    slot(1).locator("input").press("Home")
    slot(1).locator("input").press("ArrowRight")
    expect(slot(1).locator("output")).to_have_text("1%")
    pb("flash", 3).hover()
    p.mouse.down()
    p.wait_for_timeout(280)
    p.mouse.up()
    pa("off", 4)
    p.wait_for_timeout(450)
    pa("record")
    pa("sheet")
    rows = p.locator("#take-rows tr")
    print("rec events", rows.count(), flush=True)
    assert rows.count() >= 8
    # Polling the running transport can skip the short interval between the
    # third GO and the bump. Inspect the middle of the actual recorded window.
    def events():
        return rows.evaluate_all("""list => list.map(row => {
          const field = key => row.querySelector('[data-edit="' + key + '"]').value;
          return [field('action'), Number(field('slot')), Number(field('time'))];
        })""")
    before = events()
    one("#take-shift").fill("0.5")
    one("#take-offset").click()
    shifted = events()
    assert len(before) == len(shifted)
    assert all(a[:2] == b[:2] and abs(a[2] + .5 - b[2]) < 1e-6 for a, b in zip(before, shifted))
    launches = {slot: at for action, slot, at in shifted if action == "go"}
    assert set(launches) == {1, 4, 5}
    first_bump = next(at for action, slot, at in shifted if action == "bump" and slot == 3)
    assert max(launches.values()) < first_bump
    one("#take-save").click()
    pa("replay")
    expect(one("#pb-hud")).to_be_visible()
    act("play")
    seek(one("#pb-hud input"), (max(launches.values()) + first_bump) / 2)
    expect(one("#pb-count")).to_have_text("3 on")
    for n in launches:
        expect(slot(n)).to_have_class(re.compile(".*pb-on.*"))
    expect(slot(3)).not_to_have_class(re.compile(".*pb-on.*"))
    pa("replay")
    pa("edit", 4)
    one('[data-p="x.name"]').fill("Night relay")
    one("[data-p=step]").select_option("1")
    one('[data-p="l.effect"]').select_option("aurora")
    one("[data-p=copy]").select_option("41")
    one("[data-do=add]").click()
    one("#pb-editor [type=submit]").click()
    expect(one("#dialog")).not_to_be_visible()
    expect(slot(4).locator("strong")).to_have_text("Night relay")
    for i in range(5):
        pa("next")
    expect(slot(41).locator("strong")).to_have_text("Night relay")
    pa("build")
    one("#pb-style").select_option("winter")
    one("#pb-apply").click()
    expect(slot(41).locator("strong")).to_have_text("Evergreen")
    act("undo")
    expect(slot(41).locator("strong")).to_have_text("Night relay")
    act("playbackToggle")
    expect(one("#timeline")).to_be_visible()
    act("playbackToggle")
    expect(one("#playbacks")).to_be_visible()
    act("design")
    expect(one("#timeline")).to_be_visible()
    p.goto(base + "?show=strip&at=41")
    act("live")
    expect(one("#pb-count")).to_have_text("0 on")
    pa("go", 1)
    pa("go", 4)
    pa("go", 6)
    pa("clear")
    pa("record")
    pa("go", 2)
    p.wait_for_timeout(450)
    pa("record")
    p.reload()
    act("live")
    pa("replay")
    expect(one("#pb-count")).to_have_text("1 on")
    pa("replay")
    print("strip replay OK")
    p.set_viewport_size(dict(width=320, height=690))
    expect(pb("go", 1)).to_be_in_viewport()
    pa("build")
    expect(one("#pb-plan button")).to_be_visible()
    one("#pb-apply").click()
    expect(one("#pb-hud")).to_be_hidden()
    assert not err, err
    b.close()
