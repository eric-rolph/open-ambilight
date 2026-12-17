"""Compare a recorded take against an edited emitter through the assistant and Output check.

python scripts/smoke_rehearse_take.py http://127.0.0.1:5264/ [screenshot-directory]
"""
import json
import sys
from pathlib import Path

from playwright.sync_api import expect, sync_playwright
from smoke_explain_output import rail_show


def run(page, url, shots):
    q = page.locator
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.set_default_timeout(15000)

    def ready():
        expect(q("#fr-go")).to_be_enabled(timeout=20000)
        expect(q("#fr-message")).to_be_hidden()
        expect(q("#fr-images canvas")).to_have_count(2)

    def pair():
        ready()
        return q("#fr-images canvas").evaluate_all("els => els.map(c => c.toDataURL())")

    def layout(name):
        ready()
        assert q(".frame-review").evaluate("el => el.scrollWidth <= el.clientWidth + 1")
        for selector in ("#fr-playback", "#fr-event", "#fr-go", "#fr-camera"):
            box = q(selector).bounding_box()
            assert box and box["x"] >= 0 and box["x"] + box["width"] <= page.viewport_size["width"] + 1
        if shots:
            q(".frame-review").screenshot(path=shots / (name + ".png"))

    page.goto(url, wait_until="domcontentloaded", timeout=45000)
    expect(q("#status")).to_contain_text("400 fixtures", timeout=30000)
    rail = rail_show()
    q("button.project").click()
    with page.expect_file_chooser() as picker:
        q("#dialog [data-act=open]").click()
    picker.value.set_files(dict(name="rail.show.json", mimeType="application/json",
                                buffer=json.dumps(rail).encode()))
    expect(q("button.project")).to_have_text(rail["name"])
    page.keyboard.press("Control+k")
    # Muting this whole executor would affect a protected neighboring cell.
    q("#sa-lines").fill("executor 5 level 0%")
    q("#sa-review").click()
    expect(q("#dialog")).to_contain_text("Protected cell 1 color")
    expect(q("#sa-apply")).to_be_disabled()
    q("#sa-lines").fill("executor 5 step 1 fixture 1 cell 2 color #ff0000 only")
    q("#sa-review").click()
    expect(q("#sa-apply")).to_be_enabled()
    q("#sa-frames").click()
    expect(q("#fr-playback")).to_have_value("take")
    q("#fr-camera").select_option("pixels")
    expect(q("#fr-event option")).to_have_count(5)
    q("#fr-event").select_option("2")
    original, edited = pair()
    assert original != edited
    expect(q("#fr-time")).to_have_text("00:02.000")
    q("#fr-playback").select_option("score")
    l, r = pair()
    assert l == r
    q("#fr-playback").select_option("start")
    assert pair() == [original, edited]
    expect(q("#fr-history")).to_contain_text("81 frames at 40 Hz")
    layout("take")
    # Compare on either side of an executor OFF, then seek the exact held time.
    q("#fr-in").click()
    q("#fr-scrub").fill("3.35")
    ready()
    q("#fr-out").click()
    q("#fr-play").click()
    expect(q("#fr-dmx")).to_be_disabled()
    page.wait_for_function("document.getElementById('fr-time').textContent >= '00:03.000' && document.getElementById('fr-time').textContent < '00:03.350'")
    q("#fr-play").click()
    held = pair()
    stamp = float(q("#fr-scrub").input_value())
    assert 2 <= stamp < 3.35
    q("#fr-dmx").click()
    expect(q("#fc-channel-status")).to_contain_text(str(round(40 * stamp) + 1) + " frames at 40 Hz")
    q("#fc-close").click()
    q("#fr-scrub").fill("0")
    ready()
    q("#fr-scrub").fill(f"{stamp:g}")
    assert pair() == held
    q("#fr-reset").click()
    q("#fr-event").select_option("2")
    assert pair() == [original, edited]
    q("#fr-next").click()
    ready()
    expect(q("#fr-history")).to_contain_text("82 frames")
    q("#fr-event").select_option("3")
    l, r = pair()
    assert l == r
    q("#fr-playback").select_option("cue")
    q("#fr-event").select_option("2")
    assert pair() == [original, edited]
    q("#fr-go").click()
    expect(q("#sa-time")).to_contain_text("00:02")
    q("#sa-output").click()
    q('[data-scope="show"]').click()
    q("#ot-result [data-why]").first.click()
    q("#why-frames").click()
    expect(q("#fr-playback")).to_have_value("report")
    q("#fr-camera").select_option("pixels")
    a, b = pair()
    assert a != b
    expect(q("#fr-history")).to_contain_text("40 Hz")
    q("#fr-play").click()
    expect(q("#fr-change")).to_have_text("Pause to inspect")
    q("#fr-play").click()
    ready()
    expect(q("#fr-playback")).to_have_value("report")
    expect(q("#fr-history")).to_contain_text("40 Hz")
    page.set_viewport_size(dict(width=390, height=844))
    layout("take-mobile")
    expect(q("#fr-history")).to_be_visible()
    q("#fr-close").click()
    expect(q("#why-frames")).to_be_visible()
    page.keyboard.press("Escape")
    expect(q("#ot-result [data-why]").first).to_be_visible()
    assert not errors, errors
    print("PASS. Take and cue-stack isolation, 40 Hz playback, action jumps, history, inspection and phone layout.")


if __name__ == "__main__":
    shots = Path(sys.argv[2]) if len(sys.argv) > 2 else None
    if shots:
        shots.mkdir(exist_ok=True, parents=True)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", headless=True, args=["--mute-audio"])
        page = browser.new_page(viewport=dict(width=1400, height=890), reduced_motion="reduce", service_workers="block")
        try:
            run(page, sys.argv[1], shots)
        except Exception:
            if shots:
                page.screenshot(path=shots / "failed.png")
            raise
        finally:
            browser.close()
