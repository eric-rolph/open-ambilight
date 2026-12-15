"""Program two playback stacks and inspect equal-priority handoffs without connecting any devices."""
import json
import sys
from pathlib import Path
from playwright.sync_api import expect, sync_playwright

base = sys.argv[1].rstrip('/') + '/'
with sync_playwright() as pw:
    browser = pw.chromium.launch(channel="chrome", headless=True, args=["--mute-audio"])
    page = browser.new_page(viewport={"width": 1440, "height": 900}, service_workers="block")
    page.set_default_timeout(10000)
    errors = []
    page.on("pageerror", lambda e: errors.append(e.stack))
    page.route("https://static.cloudflareinsights.com/**", lambda r: r.abort())
    page.on("request", lambda r: errors.append(r.url) if r.method == "POST" else None)
    page.on("dialog", lambda d: d.accept())
    page.goto(base + "?show=desk&at=41", timeout=30000)
    q = page.locator

    def slot(n, key):
        return q(f'[data-slot="{n}"] [data-pb="{key}"]')

    def tracking(n):
        slot(n,"tracking").click()
        expect(q("#pt-class")).to_be_visible()

    def program(n, value):
        tracking(n)
        q("#pt-priority").fill("73")
        q("#pt-edit").click()
        expect(q(".tk-scope")).to_contain_text(f"Playback {n} ·")
        expect(q("#tk-title")).to_contain_text("S01")
        q("#tk-percent").fill(str(value))
        q("#tk-save").click()
        expect(slot(n,"tracking")).to_have_text("P73")

    program(1, 55)
    program(3, 83)
    slot(1, "edit").click()
    expect(q('[data-p="x.trackingPriority"]')).to_have_value("73")
    expect(q('[data-p="x.blend"]')).to_have_count(0)
    page.keyboard.press("Escape")
    slot(1, "go").click()
    slot(3, "go").click()
    expect(slot(1,"assert")).to_be_enabled()
    tracking(1)
    rows = q("#pt-list tbody tr")
    expect(rows).to_have_count(2)
    expect(rows.first).to_contain_text("3 ·")
    expect(rows.first).to_contain_text("83%")
    q("#pt-filter").fill("Violet")
    expect(rows).to_have_count(1)
    expect(rows.first).to_contain_text("55%")
    q("#pt-filter").fill("")
    q("#pt-refresh").click()
    expect(rows).to_have_count(2)
    if len(sys.argv) > 2:
        page.screenshot(path=str(Path(sys.argv[2]) / "ownership.png"))
    expect(q('#pt-list button[data-reclaim]')).to_have_count(2)
    q('#pt-list button[data-reclaim]').first.click()
    expect(q('#pt-result')).to_contain_text('Asserted')
    expect(rows.first).to_contain_text("1 ·")
    page.keyboard.press("Escape")
    slot(3,"assert").click()
    tracking(1)
    expect(rows.first).to_contain_text("3 ·")
    page.keyboard.press("Escape")
    slot(1,"assert").click()
    tracking(1)
    expect(rows.first).to_contain_text("1 ·")
    page.keyboard.press("Escape")
    slot(1,"off").click()
    expect(slot(1,"assert")).to_be_disabled()
    q('[data-pb="replay"]').click()
    expect(q("#pb-pages")).to_have_value("5")
    slot(39,"tracking").click()
    expect(q("#pt-priority")).to_be_disabled()
    expect(q("#pt-edit")).to_have_count(0)
    page.keyboard.press("Escape")
    q('[data-pb="replay"]').click()
    q("#pb-pages").select_option("1")
    tracking(3)
    q("#pt-class").select_option("htp")
    expect(q("#pt-fader")).to_be_disabled()
    q("#pt-scope").select_option("partial")
    q("#pt-parameter").select_option("level")
    q("#pt-add").click()
    expect(q("#pt-count")).to_contain_text("1 of 1")
    expect(q("#pt-chosen")).to_contain_text("Level")
    for w in [360,768,1440]:
        page.set_viewport_size({"width":w,"height":900})
        for element in ["#pt","#pt-rules","#dialog"]:
            assert q(element).evaluate("e=>e.scrollWidth<=e.clientWidth+1"),(element,w)
    if len(sys.argv)>2:
        q("#dialog").screenshot(path=str(Path(sys.argv[2]) / "playback-rules.png"))
    q("#pt-save").click()
    expect(slot(3,"tracking")).to_have_text("HTP")
    tracking(3)
    expect(q("#pt-priority")).to_be_hidden()
    expect(q("#pt-class")).to_have_value("htp")
    expect(q("#pt-chosen")).to_contain_text("Level")
    page.keyboard.press("Escape")
    tracking(1)
    q("#pt-remove").click()
    expect(slot(1,"tracking")).to_have_text("Track")
    q('[data-pb="record"]').click()
    slot(3, "go").click()
    tracking(3)
    expect(q("#pt-live")).to_contain_text("Recording")
    q('#pt-list button[data-reclaim]').first.click()
    expect(q('#pt-result')).to_contain_text('Asserted')
    page.keyboard.press("Escape")
    q('[data-pb="record"]').click()
    q('[data-pb="sheet"]').click()
    expect(q('[data-edit="attribute"]')).to_have_value('level')
    target_time = q('tr:has([data-edit="attribute"]) [data-edit="time"]')
    recorded_time = target_time.input_value()
    target_time.fill("0")
    q("#take-save").click()
    expect(q("#take-notice")).to_contain_text("no active claim")
    target_time.fill(recorded_time)
    q('[data-edit="attribute"]').select_option('all')
    q("#take-save").click()
    q('[data-pb="sheet"]').click()
    expect(q('[data-edit="attribute"]')).to_have_value('all')
    q('[data-edit="attribute"]').select_option('level')
    q('#take-save').click()
    q("button.project").click()
    with page.expect_download() as export:
        q("#dialog [data-act=save]").click()
    data = json.loads(export.value.path().read_text(encoding="utf-8-sig"))
    slots = {x["slot"]: x for x in data["executors"]}
    targets = [e["target"] for e in data["take"] if e["action"] == "reclaim"]
    assert targets == [{"fixture": next(iter(slots[3]["steps"][0]["tracking"])), "attr":"level"}], targets
    assert "trackingPriority" not in slots[1] and "tracking" not in slots[1]["steps"][0]
    assert slots[3]["trackingPriority"] == 73
    assert slots[3]["priorityClass"] == "htp"
    assert next(iter(slots[3]["steps"][0]["assert"]["fixtures"].values())) == ["level"]
    assert next(iter(slots[3]["steps"][0]["tracking"].values()))["level"]["value"] == 0.83
    assert not any(c.get("tracking") for c in data["cues"])
    assert not errors, errors
    print("Two playback stacks, GO, Assert, release, owner inspection and project export passed.")
    browser.close()
