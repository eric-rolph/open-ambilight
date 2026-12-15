"""Verify Nightfall's production patch, draft audit and workspace in an isolated browser."""
import argparse
import json
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright


def run(page, base, output):
    q = page.locator
    errors = []
    page.set_default_timeout(18000)
    page.on("pageerror", lambda exc: errors.append(exc.stack))

    def restrict(route):
        request = route.request
        if request.method != "GET":
            errors.append(request.method)
            route.abort()
        elif urlsplit(request.url)[:2] == urlsplit(base)[:2]:
            route.continue_()
        else:
            route.abort()

    page.route("**/*", restrict)
    page.route_web_socket("**/*", lambda ws: ws.on_message(lambda _: None))

    def save(selector, name):
        with page.expect_download() as dl:
            q(selector).click()
        data = json.loads(dl.value.path().read_bytes())
        if output:
            dl.value.save_as(output / name)
        return data

    def patch(slots, universes):
        expect(q(".metrics").first).to_contain_text(f"{slots:,} channels")
        expect(q(".metrics").first).to_contain_text(f"{universes} universes")

    def modes(universes):
        expect(q("#rm-summary")).to_contain_text(f"{universes} universes")
        expect(q("#rm-summary")).to_contain_text("0 generic")

    page.goto(base, wait_until="domcontentloaded")
    expect(q("#status")).to_contain_text("400 fixtures")
    q('[data-act="patch"]:visible').first.click()
    patch(40440, 101)
    q('[data-act="rigModes"]').click()
    modes(101)
    expect(q("#rm-apply")).to_be_disabled()
    q("#rm-aim").check()
    expect(q("#rm-changes")).to_contain_text("Addresses unchanged")
    q("#rm-aim").uncheck()
    for width, height in [(320, 640), (390, 844), (768, 920), (1440, 1024)]:
        page.set_viewport_size({"width": width, "height": height})
        for key in ["#dialog", "#rm-scroll", ".rm-foot", "#rm-rows"]:
            assert q(key).evaluate('e=>e.scrollWidth<=e.clientWidth+1'), (width, key)
    if output:
        q("#dialog").screenshot(path=output / "Nightfall-touring-modes.png")
    audit = save("#rm-json", "Nightfall-touring-channels.json")
    assert audit["valid"] and audit["totals"]["mapped"] == 37176
    assert audit["totals"]["off"] == 2280
    assert len(audit["fixtures"]) == 400 and len(audit["universes"]) == 101
    assert sum(len(row["channels"]) for row in audit["fixtures"]) == 40440
    show = save("#rm-show", "Nightfall-touring.show.json")
    assert len(show["cues"]) == 32 and show["duration"] == 182.72
    assert show["fixtures"][0]["personality"]["catalog"] == "rivale-65"
    assert show["equipmentPreview"] and all(f.get("personality") for f in show["fixtures"])
    q("#rm-truss").select_option("rivale-42")
    modes(95)
    q("#rm-small").click()
    modes(93)
    expect(q("#rm-changes")).to_be_visible()
    expect(q("#rm-changes")).to_contain_text("Repatch from U1")
    q("#rm-aim").check()
    q("#rm-apply").click()
    patch(37344, 93)
    q("#undo").click()
    patch(40440, 101)
    q("#redo").click()
    patch(37344, 93)
    page.reload(wait_until="domcontentloaded")
    q('[data-act="patch"]:visible').first.click()
    patch(37344, 93)
    q('[data-act="rigModes"]').click()
    modes(93)
    expect(q("#rm-aim")).to_be_checked()
    q("#rm-release").check()
    compact = save("#rm-show", "Nightfall-compact-clean.show.json")
    assert compact["outputAimPreview"] and not any(c.get("tracking") for c in compact["cues"])
    page.keyboard.press("Escape")
    page.goto(base + "?show=nightfall&mix=generic&panel=modes", wait_until="domcontentloaded")
    expect(q(".rm-top")).to_contain_text("58 universes")
    modes(101)
    q("#rm-apply").click()
    patch(40440, 101)
    q("#undo").click()
    patch(29184, 58)
    page.goto(base + "?show=nightfall&mix=touring&panel=coverage&tab=patch", wait_until="domcontentloaded")
    expect(q("#cv-content")).to_contain_text("40,440 assigned slots")
    expect(q("#cv-content")).to_contain_text("0 generic")
    q('#cv-content [data-act="rigModes"]').click()
    modes(101)
    assert not errors, errors
    print("Touring, compact, generic migration, export, undo, reload and four viewport sizes passed.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("base", nargs="?", default="http://127.0.0.1:5284/")
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", headless=True, args=["--mute-audio"])
        try:
            run(browser.new_page(viewport={"width": 1440, "height": 1024}, locale="en-US",
                                 service_workers="block", reduced_motion="reduce"),
                args.base.rstrip("/") + "/", args.output)
        finally:
            browser.close()
