"""Check native project guidance in a clean browser. No project files are opened."""
import sys
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

# Required project suffix and companion exports offered by the file picker.
COMPANIONS = {
    "vwx": {"mvr"},
    "show": {"mvr", "xml"},
    "esf": {"csv"},
    "esf3d": {"csv"},
    "toe": {"tsv", "table"},
    "wire": set(),
    "avc": set(),
    "maxpat": set(),
    "rpp": set(),
}


def exercise(page, site, folder):
    q = page.locator
    platform, choose = q("#np-platform"), q("#np-open")
    query = q("#ef-query")
    errors, pickers = [], []
    page.on("pageerror", lambda error: errors.append(error.stack))
    page.on("download", lambda item: errors.append("Unexpected download " + item.suggested_filename))
    page.on("filechooser", lambda item: pickers.append(item))
    page.on("popup", lambda _: errors.append("Unexpected new window"))
    page.route("https://static.cloudflareinsights.com/**", lambda route: route.abort())

    def guard(route):
        request = route.request
        if request.method not in {"GET", "HEAD"} or "festival.vwx" in request.url.lower():
            errors.append(f"Unexpected request {request.method} {request.url}")
            route.abort()
        else:
            route.fallback()

    page.route("**/*", guard)

    def capture(name):
        if folder:
            page.screenshot(path=str(folder / (name + ".png")))

    def guide(ext):
        expect(q("#fe-native")).to_have_attribute("aria-pressed", "true")
        expect(choose).to_be_visible()
        expect(platform).to_have_value(ext)
        if ext:
            for selector in ("#np-files", "#np-instructions"):
                expect(q(selector)).to_be_visible()
                assert q(selector).inner_text().strip(), (ext, selector)
            for suffix in COMPANIONS[ext] | {ext}:
                expect(q("#np-files")).to_contain_text(suffix.upper())
        expect(q("#np-prepare, #np-save, #np-sent-row, #np-returned, #np-comparison")).to_have_count(0)
        expect(q("#np-status")).to_have_text("")

    def picker(ext):
        count = len(pickers)
        with page.expect_file_chooser() as request:
            choose.click()
        item = request.value
        assert item.is_multiple()
        offered = {s.strip().lower() for s in item.element.get_attribute("accept").split(",")}
        expected = {"." + s for s in COMPANIONS[ext] | {ext, "zip"}}
        assert expected == offered, (ext, expected, offered)
        item.set_files([])
        assert len(pickers) == count + 1
        guide(ext)
        assert q("#np-picker").evaluate("input => input.files.length") == 0

    def check_width(width, height):
        page.set_viewport_size({"width": width, "height": height})
        for key in ("#dialog", "#fe", "#fe-body", ".np", ".np article", "#np-files", "#np-instructions"):
            widths = q(key).evaluate_all("nodes => nodes.map(n => [n.scrollWidth, n.clientWidth])")
            assert widths and all(a <= b + 1 for a, b in widths), (width, key, widths)
        for control in (choose, platform):
            box = control.bounding_box()
            assert box and -1 <= box["x"] and box["x"] + box["width"] <= width + 1, (width, box)

    page.goto(site + "?show=nightfall&mix=redrocks&at=42", wait_until="domcontentloaded", timeout=60000)
    q("#top .find-tools").wait_for()
    if q("#play").get_attribute("title").startswith("Pause"):
        q("#play").click()
    page.keyboard.press("/")
    search = q(".sm-search input")
    search.fill("festival.vwx")
    search.press("Enter")
    guide("vwx")
    expect(q("#np-files")).to_contain_text("MVR")
    expect(q("#np-instructions")).to_contain_text("GDTF")
    expect(q(".fe-summary")).to_contain_text("400 fixtures")
    assert not page.evaluate("JSON.stringify(localStorage).toLowerCase().includes('festival.vwx')")
    choices = platform.locator("option").evaluate_all("options => options.map(o => o.value)")
    assert {""} | set(COMPANIONS) <= set(choices), choices
    capture("handoff-vectorworks")
    check_width(390, 844)
    capture("handoff-vectorworks-mobile")
    check_width(1440, 900)
    assert not pickers
    picker("vwx")
    platform.select_option("show")
    guide("show")
    for tab in range(4):
        q(f'[data-fe-tab="{tab}"]').click()
        expect(platform).to_be_hidden()
        q("#fe-native").click()
        guide("show")
    print("Tools routed VWX to the MVR/GDTF guide. Manual selection survived all four format tabs.")

    platform.select_option("")
    guide("")
    for ext in COMPANIONS:
        query.fill("a." + ext)
        expect(q(".ef-hit").first).to_contain_text(ext.upper())
        query.press("Enter")
        expect(query).to_have_value("")
        guide(ext)
        picker(ext)
    assert len(pickers) == len(COMPANIONS) + 1, "Search or selection opened a picker without a click"
    print("All nine filename searches, picker filters and cancelled selections passed.")

    query.fill("Review.native.zip")
    query.press("Enter")
    guide("")
    expect(q("#np-guide")).to_contain_text(".native.zip")
    query.fill("Tour.R2.ESF3D")
    query.press("Enter")
    guide("esf3d")
    for width, height in ((320, 625), (390, 844), (768, 900), (1440, 900)):
        check_width(width, height)
        if width == 390:
            platform.scroll_into_view_if_needed()
            capture("handoff-mobile")
    page.keyboard.press("Escape")
    expect(q("#dialog")).to_be_hidden()
    expect(q("#play")).to_have_attribute("title", "Play (Space)")
    assert len(pickers) == len(COMPANIONS) + 1
    assert not errors, errors
    print("Responsive guide passed. No project opened, download started or upload attempted.")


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
            page.set_default_timeout(18000)
            exercise(page, site, folder)
        finally:
            browser.close()
