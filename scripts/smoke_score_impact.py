"""Isolated Chrome smoke for Production score → Rig fit → Equipment.

python scripts/smoke_score_impact.py http://127.0.0.1:5264/ [private-screenshot-directory]
"""
import argparse
import csv
import io
import json
import math
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright


def check_channels(page, fixture, cue, position):
    """Compare the channel details to the complete fixture CSV, including the fine byte."""
    q = page.locator
    with page.expect_download() as event:
        q("#mi-channel-export").click()
    rows = list(csv.DictReader(io.StringIO(event.value.path().read_text(encoding="utf-8-sig"))))
    assert len(rows) == 65  # Rivale Extended, including rows beyond the current page.
    assert any(row["Status"] == "Changed" for row in rows)
    for slot, row in enumerate(rows, 1):
        assert row["Before ID"] == row["After ID"] == fixture["id"]
        assert int(row["Universe"]) == fixture["universe"]
        assert int(row["Channel"]) == fixture["channel"] + slot - 1
        assert int(row["Cue or step"]) == cue["number"]
        assert math.isclose(float(row["Show seconds"]), position, abs_tol=1e-6)
        assert math.isclose(float(row["Elapsed seconds"]), position - cue["time"], abs_tol=1e-6)
        assert (row["Status"] == "Changed") == (row["Before byte"] != row["After byte"])
    for i, side in enumerate(("Before", "After")):
        assert rows[0][side + " function"] == "Pan"
        assert rows[1][side + " function"] == "Pan fine"
        high, low = (int(row[side + " byte"]) for row in rows[:2])
        expect(q(".mi-channel-sides > div").nth(i)).to_contain_text(
            f"16-bit value {256 * high + low} · Coarse #1 = {high} · Fine #2 = {low}")
    print("PASS all 65 fixture channels and both 16-bit pan values match the selected sample.")


def exercise(page, site, folder):
    q = page.locator
    errors = []
    page.on("pageerror", lambda e: errors.append(e.stack))

    def restrict(route):
        req = route.request
        if req.method not in ("GET", "HEAD") or "/api/" in req.url:
            errors.append(req.method + " " + req.url)
        elif urlsplit(req.url)[:2] == urlsplit(site)[:2]:
            return route.continue_()
        route.abort()

    page.route("**/*", restrict)
    page.route_web_socket("**/*", lambda ws: errors.append(ws.url))

    def download(selector=None):
        with page.expect_download() as event:
            if selector:
                q(selector).click()
            else:
                page.keyboard.press("Control+s")
        return json.loads(event.value.path().read_bytes())

    def layout(width):
        page.set_viewport_size({"width": width, "height": 900})
        for selector in ("#dialog", "#eq", "#eq-top", ".eq-foot", "#eq-impact", ".ei-left",
                         ".ei-right", "#mi-channels", "#mi-channel-detail", "#mi-channel-list"):
            item = q(selector)
            expect(item).to_be_visible()
            assert item.evaluate("e => e.scrollWidth <= e.clientWidth + 1"), (width, selector)
            box = item.bounding_box()
            assert box and box["x"] >= -1 and box["x"] + box["width"] <= width + 1, (width, selector, box)
        if folder and width in (390, 1440):
            q("#mi-channel-detail").scroll_into_view_if_needed()
            page.screenshot(path=folder / f"score-impact-{width}.png")

    page.goto(site.rstrip("/") + "/?show=equipment&tab=score", wait_until="domcontentloaded", timeout=45000)
    graph = q("#eq-graph button")
    expect(graph).to_have_count(32, timeout=30000)
    # Get Studio's actual saved content, independent of both review exports.
    page.keyboard.press("Escape")
    expect(q("#dialog")).to_be_hidden()
    original = download()
    assert len(original["fixtures"]) == 400
    page.reload(wait_until="domcontentloaded")
    expect(graph).to_have_count(32, timeout=30000)

    index = 6
    graph.nth(index).click()
    expect(q("#eq-editor")).to_contain_text("Open water")
    q("#eq-level").press("Home")
    q("#eq-level").press("ArrowRight")
    expect(q("#eq-pin")).to_be_checked()
    position = float(q("#eq-scrub").input_value())
    q("#eq-review-fit").click()
    expect(q("#eq-impact-cue")).to_have_value(str(index))
    expect(q("#eq-impact-edit")).to_be_hidden()
    expect(q("#eq-save")).to_be_hidden()
    report = download("#eq-export")
    cue = report["cues"][index]
    assert report["view"] == "proposal" and cue["arc"]["level"] == 1
    limits = q("#eq-impact-list button")
    expect(limits).to_have_count(len(cue["limits"]))
    # Deliberately change both the limit and fixture instead of accepting defaults.
    choices = [(i, n) for i, limit in enumerate(cue["limits"]) if i
               for n in limit["fixtures"][1:] if "Rivale Profile" in report["fixtures"][n - 1]["mode"]]
    assert choices, "Expected Open water to flag a multi-fixture limit on the Rivale heads"
    limit_index, unit = choices[0]
    expect(limits.nth(limit_index)).to_contain_text(cue["limits"][limit_index]["label"])
    limits.nth(limit_index).click()
    fixture = report["fixtures"][unit - 1]
    q("#eq-impact-fixture").select_option(str(unit))
    expect(q("#eq-impact-unit")).to_contain_text("Rivale Profile")
    q("#eq-impact-trace").click()
    expect(q("#mi-channel-search")).to_have_value(f"#{unit}")
    expect(q("#mi-channel-filter")).to_have_value("all")
    address = f'U{fixture["universe"]}.{fixture["channel"]:03d}'
    expect(q("#mi-channel-search")).to_be_focused()
    page.keyboard.press("ArrowDown")
    expect(q("#mi-channel-list button").first).to_be_focused()
    page.keyboard.press("Enter")
    for action, offset in ((None, 0), ("forward", .025), ("back", 0), ("forward", .025)):
        if action:
            q("#eq-impact-" + action).click()
        sample = position + offset
        assert math.isclose(float(q("#eq-impact-scrub").input_value()), sample, abs_tol=1e-6)
        expect(q("#mi-channel-status")).to_contain_text(f"{sample:.3f} s")
        expect(q('#mi-channel-list button[aria-pressed=true]')).to_contain_text(address)
        expect(q("#mi-channel-detail")).to_contain_text(address)
    check_channels(page, fixture, cue, sample)
    for width in (1440, 980, 768, 320, 390):
        layout(width)

    q("#eq-score-tab").click()
    assert math.isclose(float(q("#eq-scrub").input_value()), sample, abs_tol=1e-6)
    q("#eq-impact-tab").click()
    expect(limits.nth(limit_index)).to_have_attribute("aria-pressed", "true")
    expect(q("#eq-impact-fixture")).to_have_value(str(unit))
    q("#eq-impact-open").click()
    expect(q("#eq-detail")).to_contain_text(f"Fixture {unit}")
    expect(q("#eq-detail")).to_contain_text(fixture["name"])
    expect(q("#eq-save")).to_be_disabled()
    q("#eq-score-tab").click()
    expect(q("#eq-editor")).to_contain_text(cue["name"])
    expect(q("#eq-pin")).to_be_checked()
    expect(q("#eq-level")).to_have_value("1")
    assert download("#eq-export")["cues"] == report["cues"]
    print("PASS ±25 ms, channel selection, layout, fixture drill-down and pinned score return.")

    q("#eq-rig-tab").click()
    expect(q("#eq-detail")).to_contain_text(fixture["name"])
    q("#eq-accessory").fill("Test diffuser")
    q("#eq-angle").fill("26")
    q("#eq-gain").fill("120")
    expect(q("#eq-export")).to_be_disabled()
    q("#eq-score-tab").click()
    expect(q("#eq-save")).to_be_disabled()
    expect(q("#eq-export")).to_be_disabled()
    q("#eq-rig-tab").click()
    q("#eq-gain").fill("73")
    expect(q("#eq-save")).to_have_text("Apply equipment only")
    equipment = download("#eq-export")
    assert equipment["view"] == "equipment" and "scoring" not in equipment
    assert all(not row["decision"]["light"] for row in equipment["cues"])
    q("#eq-save").click()
    expect(q("#eq-keep")).to_be_focused()
    q("#eq-keep").click()
    expect(q("#eq-pin")).to_be_checked()
    expect(q("#eq-level")).to_have_value("1")
    q("#eq-rig-tab").click()
    q("#eq-save").click()
    assert q("#dialog").evaluate("e => e.scrollWidth <= e.clientWidth + 1")
    q("#eq-discard").click()
    expect(q("#dialog")).to_be_hidden()
    result = download()
    assert result["cues"] == original["cues"]
    accessory = {"name": "Test diffuser", "angle": 26, "transmission": .73}
    assert result["fixtures"][unit - 1].pop("accessory") == accessory
    assert result == original, "Equipment save changed more than the selected accessory"
    # At phone width the desktop history buttons are hidden.
    q("#top .find-tools").click()
    q("#dialog .sm-search input").fill("Undo")
    q("#dialog [data-act=undo]").click()
    expect(q("#dialog")).to_be_hidden()
    assert download() == original
    print("PASS invalid fitting guard, equipment-only save, unchanged Studio cues and exact undo.")

    # An unmodified review can jump to the source without accepting a score.
    q("#top .find-tools").click()
    q("#dialog .sm-search input").fill("Check rig fit")
    q('#dialog [data-act="equipment:review"]').first.click()
    expect(q("#eq-impact")).to_be_visible()
    expect(q("#mi-channel-filter")).to_be_hidden()
    expect(q("#mi-channel-list button").first).to_be_visible()
    q("#eq-impact-cue").select_option(str(index))
    q("#eq-impact-next").click()
    assert int(q("#eq-impact-cue").input_value()) != index
    q("#eq-impact-cue").select_option(str(index))
    returned = download("#eq-export")
    layer = returned["cues"][index]["limits"][0]
    assert returned["view"] == "current"
    expect(q("#eq-impact-advice")).to_be_visible()
    q("#eq-impact-edit").click()
    expect(q("#dialog")).to_be_hidden()
    expect(q(".layer.chosen")).to_have_attribute("data-drag", str(layer["layer"] - 1))
    expect(q(".layer.chosen")).to_contain_text(layer["name"])
    assert download() == original
    print("PASS searchable single-show review, next limit, direct layer selection and unchanged show.")

    page.goto(site.rstrip("/") + "/?show=equipment&tab=score", wait_until="domcontentloaded")
    expect(graph).to_have_count(32, timeout=30000)
    graph.nth(index).click()
    q("#eq-scrub").press("Home")
    lead = float(q("#eq-scrub").input_value())
    previous = max(i for i, row in enumerate(original["cues"]) if row["time"] <= lead)
    assert previous < index
    q("#eq-impact-tab").click()
    expect(q("#eq-impact-cue")).to_have_value(str(previous))
    assert math.isclose(float(q("#eq-impact-scrub").input_value()), lead, abs_tol=1e-6)
    assert not errors, errors
    print("PASS lead-in comparison at the prior cue and no outgoing commands.")


if __name__ == "__main__":
    if not __debug__:
        raise SystemExit("Run with Python assertions enabled.")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("site", nargs="?", default="http://127.0.0.1:5264/")
    parser.add_argument("folder", nargs="?", type=Path)
    args = parser.parse_args()
    if args.folder:
        args.folder.mkdir(exist_ok=True, parents=True)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", headless=True, args=["--mute-audio"])
        try:
            page = browser.new_page(viewport={"width": 1440, "height": 900}, service_workers="block",
                                    reduced_motion="reduce", accept_downloads=True, locale="en-US")
            page.set_default_timeout(15000)
            exercise(page, args.site, args.folder)
        except Exception:
            if args.folder:
                page.screenshot(path=args.folder / "error.png")
            raise
        finally:
            browser.close()
