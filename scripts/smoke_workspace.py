"""Exercise local workspace preferences on a preview rig without connecting outputs."""
import json
import sys
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


def exercise(page, site, folder):
    q = page.locator
    press = page.keyboard.press
    studio, dialog = q("#studio"), q("#dialog")
    layout = q("#status [data-act=workspace]")
    left, right, stage = q("#left"), q("#right"), q("#stage")
    visible_grips = q("#studio main .ws-grip:visible")

    def capture(name):
        if folder:
            page.screenshot(path=str(folder / (name + ".png")))

    def preview():
        page.goto(site + "?show=nightfall&mix=redrocks&at=42", wait_until="domcontentloaded", timeout=60000)
        layout.wait_for()
        if q("#play").get_attribute("title").startswith("Pause"):
            q("#play").click()
        expect(q("#play")).to_have_attribute("title", "Play (Space)")

    def view(mode):
        q(f"#top nav [data-act={mode}]").click()
        expect(studio).to_have_attribute("data-mode", mode)

    def export_show():
        with page.expect_download() as copy:
            press("Control+s")
        return json.loads(copy.value.path().read_bytes())

    def geometry():
        return tuple(round(el.bounding_box()[dim]) for el, dim in (
            (left, "width"), (right, "width"), (q("#timeline"), "height")
        ))

    def apply():
        q("#ws-apply").click()
        expect(dialog).to_be_hidden()

    def grip(which):
        el = q(f"#studio main .ws-grip[data-size={which}]")
        expect(el).to_have_attribute("role", "separator")
        expect(el).to_be_in_viewport()
        return el

    def drag(el, dx, dy, cancel=False):
        box = el.bounding_box()
        x, y = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
        page.mouse.move(x, y)
        page.mouse.down()
        page.mouse.move(x + dx, y + dy, steps=4)
        if cancel:
            press("Escape")
        page.mouse.up()

    def assert_order(first, last):
        a, b, c = (el.bounding_box() for el in (first, stage, last))
        assert a["width"] > 0 and a["x"] + a["width"] <= b["x"] + 1, a
        assert b["width"] > 345 and b["x"] + b["width"] <= c["x"] + 1, b
        assert c["width"] > 0 and c["x"] + c["width"] <= page.viewport_size["width"] + 1, c

    preview()
    original = export_show()
    assert len(original["fixtures"]) == 400
    cue = q("#cue-now").inner_text()
    clock = q("#time").inner_text()
    defaults = geometry()
    assert_order(left, right)
    for i, which in enumerate(("left", "right", "time")):
        el = grip(which)
        assert abs(int(el.get_attribute("aria-valuenow")) - defaults[i]) <= 1
        el.press(("ArrowRight", "ArrowLeft", "ArrowUp")[i])
        now = geometry()
        assert now[i] > defaults[i], (which, defaults, now)
        assert abs(int(el.get_attribute("aria-valuenow")) - now[i]) <= 1
        el.dblclick()
        assert geometry() == defaults
    drag(grip("left"), 50, 0, cancel=True)
    assert geometry() == defaults
    drag(grip("left"), 50, 0)
    drag(grip("right"), -50, 0)
    drag(grip("time"), 0, -60)
    assert all(a > b for a, b in zip(geometry(), defaults)), geometry()
    expect(q("#cue-now")).to_have_text(cue)
    expect(q("#time")).to_have_text(clock)
    expect(q("#play")).to_have_attribute("title", "Play (Space)")
    print("Keyboard, pointer, reset and cancelled resizing preserved the cue and transport.")

    edited = geometry()
    press("Shift+w")
    q("#dialog .ws-preset[data-preset=stage]").click()
    press("Escape")
    expect(dialog).to_be_hidden()
    assert geometry() == edited
    layout.click()
    q("#dialog .ws-preset[data-preset=timing]").click()
    q("#ws-swap").check()
    name = "Tour <A> & timing"
    q("#ws-name").fill(name)
    q("#ws-save").click()
    capture("workspace-editor")
    apply()
    saved = geometry()
    assert saved[2] > defaults[2]
    assert_order(right, left)
    capture("workspace-timing")
    # The left panel is now docked on the right. Drag toward the center to widen it.
    drag(grip("left"), -35, 0)
    assert geometry()[0] > saved[0]
    press("f")
    expect(left).to_be_hidden()
    expect(right).to_be_hidden()
    expect(visible_grips).to_have_count(0)
    press("f")
    assert_order(right, left)
    q("#camera [data-act=seats]").click()
    expect(q("#house-view")).to_be_in_viewport()
    expect(visible_grips).to_have_count(0)
    press("Escape")
    assert_order(right, left)
    layout.click()
    q("#dialog .ws-preset[data-preset=stage]").click()
    apply()
    expect(left).to_be_hidden()
    expect(right).to_be_hidden()
    capture("workspace-stage")
    assert export_show() == original, "A view preference changed the exported production"

    preview()
    expect(left).to_be_hidden()
    expect(right).to_be_hidden()
    view("live")
    assert_order(left, right)
    expect(visible_grips).to_have_count(0)
    view("design")
    expect(left).to_be_hidden()
    expect(right).to_be_hidden()
    q(".ws-restore[data-panel=left]").click()
    expect(left).to_be_visible()
    expect(right).to_be_hidden()
    press("/")
    search = q(".sm-search input")
    search.fill("fixture 400")
    search.press("Enter")
    expect(q('[data-key="fixture.name"]')).to_have_value("Apron 32")
    expect(right).to_be_visible()
    layout.click()
    q("#ws-saved").select_option(label=name)
    q("#ws-load").click()
    apply()
    assert geometry() == saved, (geometry(), saved)
    assert_order(right, left)
    print("Cancel, save, swap, expand, reload, Live isolation and named layout recall passed.")

    view("conduct")
    assert_order(left, right)
    layout.click()
    q("#dialog .ws-preset[data-preset=stage]").click()
    apply()
    expect(q("#left [data-act=aiTake]")).to_be_visible()
    expect(right).to_be_hidden()
    q(".ws-restore[data-panel=right]").click()
    expect(q("#right [data-act=aiWrite]")).to_be_visible()
    view("patch")
    expect(visible_grips).to_have_count(1)
    grip("time").press("ArrowUp")
    assert round(q("#timeline").bounding_box()["height"]) > defaults[2]
    view("cues")
    expect(visible_grips).to_have_count(1)
    assert round(q("#timeline").bounding_box()["height"]) == defaults[2]
    view("design")
    assert geometry() == saved
    print("Independent Design, Show Director, Patch and Cues layouts kept draft review available.")

    layout.click()
    page.set_viewport_size({"width": 390, "height": 844})
    expect(q("#ws-apply")).to_be_hidden()
    expect(q(".ws-footer [data-act=close]")).to_be_in_viewport()
    page.set_viewport_size({"width": 861, "height": 611})
    # Read the applied panel dimensions to check all three live readouts in the open editor.
    page.wait_for_function("w => document.querySelector('#left').offsetWidth < w", arg=saved[0])
    fitted = geometry()
    assert all(a < b for a, b in zip(fitted, saved)), (fitted, saved)
    for key, size in zip(("left", "right", "time"), fitted):
        expect(q("#ws-value-" + key)).to_have_text(f"{size} px")
    expect(q("#ws-left")).to_be_disabled()
    expect(q("#ws-right")).to_be_disabled()
    expect(q("#ws-swap")).to_be_checked()
    expect(q("#ws-apply")).to_be_in_viewport()
    capture("workspace-small-editor")
    apply()
    assert geometry() == fitted
    expect(visible_grips).to_have_count(1)
    capture("workspace-small")
    for width in (1150, 1024, 861):
        page.set_viewport_size({"width": width, "height": 768})
        assert_order(right, left)
        expect(q("#top [data-act=black]")).to_be_in_viewport()
        expect(layout).to_be_in_viewport()
    page.set_viewport_size({"width": 390, "height": 844})
    expect(visible_grips).to_have_count(0)
    for side in ("left", "right"):
        q(f"#mobile [data-act={side}]").click()
        expect(q("#" + side)).to_be_in_viewport()
        q("#mobile [data-act=closePanels]").click()
        expect(q("#" + side)).to_be_hidden()
    page.set_viewport_size({"width": 1440, "height": 900})
    assert_order(right, left)
    assert geometry() == saved
    print("Resizing an open editor, mobile drawers and desktop restoration passed.")

    def replace_layout():
        layout.click()
        q("#dialog .ws-preset[data-preset=balanced]").click()
        q("#ws-name").fill(name)
        q("#ws-save").click()
        expect(q("#ws-save")).to_have_text("Replace")
        q("#ws-save").click()
        expect(q("#ws-saved option")).to_have_count(1)

    def delete_layout():
        layout.click()
        q("#ws-delete").click()
        expect(q("#ws-delete")).to_have_text("Remove")
        expect(q("#ws-saved")).to_have_value(name)
        q("#ws-delete").click()
        expect(q("#ws-saved")).to_be_hidden()

    replace_layout()
    q(".ws-footer [data-act=close]").click()
    layout.click()
    q("#ws-load").click()
    expect(q("#ws-swap")).to_be_checked()
    press("Escape")
    replace_layout()
    apply()
    assert geometry() == defaults
    delete_layout()
    press("Escape")
    layout.click()
    q("#dialog .ws-preset[data-preset=stage]").click()
    q("#ws-load").click()
    expect(q(".ws-preset[data-preset=balanced]")).to_have_attribute("aria-pressed", "true")
    press("Escape")
    delete_layout()
    apply()
    layout.click()
    expect(q("#ws-saved")).to_be_hidden()
    press("Escape")
    assert export_show() == original, "Layout and library edits changed the saved production"
    print("Replacement, deletion, cancellation and unchanged show export passed.")


if __name__ == "__main__":
    if not __debug__:
        raise SystemExit("Tests require Python assertions.")
    site = sys.argv[1].rstrip("/") + "/"
    folder = Path(sys.argv[2]) if len(sys.argv) > 2 else None
    if folder:
        folder.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", headless=True, args=["--mute-audio"])
        try:
            page = browser.new_page(viewport={"width": 1440, "height": 900}, service_workers="block")
            errors = []
            page.set_default_timeout(18000)
            page.on("pageerror", lambda e: errors.append(e.stack))
            page.on("request", lambda req: errors.append(req.url) if req.method == "POST" else None)
            page.route("https://static.cloudflareinsights.com/**", lambda route: route.abort())
            exercise(page, site, folder)
            assert not errors, errors
        finally:
            browser.close()
