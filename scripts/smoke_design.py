"""Exercise a Nightfall Showcase draft in a fresh profile. Optional OA_DESIGN_OUT saves screenshots."""
import json
import os
import re
import sys
from collections import Counter
from copy import deepcopy
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


DESKTOP = {"width": 1490, "height": 920}
PHONE = {"width": 390, "height": 844}
ARC = "cue 7 arc echo orchid level 85 motion 80 width 70"
ORIGINAL = ARC + "\ncue 7 design artist matrix pattern orbit backing jade pixels 61 optic fan"
REVISED = ARC + "\ncue 7 design artist matrix pattern ripple backing jade pixels 61 optic texture"


def verify_applied(before, after):
    cues, old = after["cues"], before["cues"]
    assert cues[:6] + cues[8:] == old[:6] + old[8:]
    for field in ("fixtures", "effects", "executors"):
        assert after.get(field) == before.get(field), field
    cue = cues[6]
    arc = cue["arc"]
    assert (arc["shape"], arc["palette"], arc["level"], arc["motion"], arc["width"]) == (
        "echo", "orchid", 85, 80, 70
    )
    assert arc["reason"].startswith("Artist direction")
    assert cue["pixelTracks"] == [old[6]["pixels"]]
    assert cue["pixels"] == dict(target="matrix", pattern="ripple", palette="jade", level=61,
                                 speed=75, detail=4, response=50)
    # All three fixture families should bring in a texture instead of the
    # previously proposed prism. The next cue also has 12 pre-existing moves.
    first = after["fixtures"][0]["id"]
    moves = cue["tracking"]
    assert moves[first]["indexedGobo"]["value"] == "rivale-65:6@index23"
    assert len(moves) == 168
    assert Counter(key for row in moves.values() for key in row) == {
        "indexedGobo": 96, "fixedGobo": 48, "secondGobo": 24
    }
    restored = deepcopy(old[7])
    for fixture, row in moves.items():
        for key, move in row.items():
            assert move["kind"] == "move" and move["owner"] == "assistant"
            prior = restored["tracking"].setdefault(fixture, {})
            assert key not in prior
            prior[key] = dict(kind="restore", owner="assistant", value=None)
    assert cues[7] == restored


def check(page, url):
    q = page.locator
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.route("https://static.cloudflareinsights.com/**", lambda r: r.abort())
    page.set_default_timeout(30000)
    expect.set_options(timeout=30000)
    folder = os.environ.get("OA_DESIGN_OUT")
    if folder:
        Path(folder).mkdir(parents=True, exist_ok=True)

    def shot(name):
        if folder:
            page.screenshot(path=Path(folder) / ("design-" + name + ".png"))

    def export():
        with page.expect_download() as download:
            page.keyboard.press("Control+s")
        return json.loads(download.value.path().read_bytes())

    desk = q("dialog#design-desk")
    steps = q("#sa-lines")
    pattern = desk.locator('[data-pattern="ripple"]')
    edit = q('#sa-review-area [data-design-step="1"]')

    def fit():
        expect(desk).to_be_visible()
        assert desk.evaluate("""el => {
          const box = el.getBoundingClientRect();
          return box.left >= -1 && box.right <= innerWidth + 1 &&
            box.top >= -1 && box.bottom <= innerHeight + 1 && el.scrollWidth <= el.clientWidth + 1;
        }"""), page.viewport_size

    try:
        page.goto(url, wait_until="domcontentloaded")
        expect(q("#status")).to_contain_text("400 fixtures")
        original = export()
        assert len(original["cues"]) == 32
        expect(q("#undo")).to_be_disabled()
        page.keyboard.press("Control+k")
        steps.fill(ORIGINAL)
        q("#sa-review").click()
        expect(q("#sa-apply")).to_be_enabled()
        edit.click()
        fit()
        expect(q("#dd-cue")).to_have_value("6")
        expect(q("#dd-surface")).to_have_value("matrix")
        expect(desk.locator('[data-pattern="orbit"]')).to_have_attribute("aria-pressed", "true")
        expect(q("#dd-level")).to_have_value("61")
        expect(q("#dd-backing")).to_have_value("jade")
        expect(q("#dd-optic")).to_have_value("fan")
        shot("desktop")
        page.set_viewport_size(PHONE)
        pattern.scroll_into_view_if_needed()
        fit()
        shot("phone")
        pattern.click()
        q("#dd-optic").select_option("texture")
        expect(pattern).to_have_attribute("aria-pressed", "true")
        expect(q("#dd-coverage")).to_contain_text("168 programmed")
        expect(q("#dd-coverage")).to_contain_text("Restore at cue 8")
        expect(q("#dd-stage")).to_be_enabled()
        expect(steps).to_have_value(ORIGINAL)
        fit()
        page.set_viewport_size(DESKTOP)
        q("#dd-compare").click()
        expect(q("#fr-go")).to_be_enabled(timeout=90000)
        expect(q("#fr-message")).to_be_hidden()
        expect(q("#fr-wall")).to_have_value("patch")
        instant = float(q("#fr-scrub").input_value())
        assert original["cues"][6]["time"] <= instant < original["cues"][7]["time"]
        q('#fr-modes [data-mode="pair"]').click()
        canvases = q("#fr-images canvas")
        expect(canvases).to_have_count(2)
        assert canvases.evaluate_all("els => els[0].toDataURL() !== els[1].toDataURL()")
        shot("compare")
        q("#fr-close").click()
        expect(desk).to_be_visible()
        expect(q("#dd-optic")).to_have_value("texture")
        expect(steps).to_have_value(ORIGINAL)
        q("#dd-stage").click()
        expect(desk).to_be_hidden()
        expect(steps).to_have_value(REVISED)
        expect(edit).to_be_visible()
        expect(q("#sa-apply")).to_be_enabled()
        expect(q("#undo")).to_be_disabled()
        shot("revised")
        q("#sa-apply").click()
        expect(q("#dialog")).to_be_hidden()
        verify_applied(original, export())
        q("#undo").click()
        expect(q("#undo")).to_be_disabled()
        assert export() == original

        # Lock one cue within a fresh draft. Opening the design tool directly
        # must use that draft rather than permitting edits against the source.
        page.keyboard.press("Control+k")
        lock = "cue 7 arc lock"
        steps.fill(lock)
        q("#sa-review").click()
        expect(q("#sa-apply")).to_be_enabled()
        q("#sa-design").click()
        expect(desk).to_be_visible()
        q("#dd-cue").select_option("6")
        expect(pattern).to_be_disabled()
        expect(q("#dd-status")).to_contain_text(re.compile(r"lock|protect", re.I))
        expect(q("#dd-compare")).to_be_disabled()
        expect(q("#dd-stage")).to_be_disabled()
        shot("locked")
        q("#dd-close").click()
        expect(steps).to_have_value(lock)

        # Allow may be checked before selecting the first control. Verify
        # that edits stay inside the dialog until a specific preview action.
        programmed = "cue 7 pixels matrix orbit ember level 72 speed -50 detail 4 response 40"
        steps.fill(programmed)
        q("#sa-review").click()
        q("#sa-design").click()
        q("#dd-cue").select_option("6")
        q("#dd-replace").check()
        pattern.click()
        expect(q("#dd-replace")).to_be_checked()
        expect(q("#dd-stage")).to_be_enabled()
        q("#dd-level").focus()
        page.keyboard.press("ArrowRight")
        expect(q("#dd-level")).to_have_value("73")
        page.keyboard.press("Escape")
        expect(desk).to_be_hidden()
        expect(steps).to_have_value(programmed)
        q("#sa-cancel").click()
        expect(q("#dialog")).to_be_hidden()
        assert export() == original
        assert not errors, errors
        print("Design desk passed on desktop and phone. Verified comparison, 168 gobos, restores, undo and locks.")
    except Exception:
        print("Browser errors:", errors)
        for selector in ("#dd-status", "#fr-message", "#sa-ready"):
            if q(selector).count():
                print(selector, q(selector).text_content())
        shot("error")
        raise


if __name__ == "__main__":
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", headless=True, args=["--mute-audio"])
        try:
            page = browser.new_page(viewport=DESKTOP, reduced_motion="reduce", service_workers="block")
            check(page, sys.argv[1])
        finally:
            browser.close()
