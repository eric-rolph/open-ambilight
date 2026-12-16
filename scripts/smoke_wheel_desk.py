"""Verify editable optics, readback and rollback in an isolated browser."""
import json
import os
import sys
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


def check(browser, base, local=False):
    origin = "http://127.0.0.1:5191/"
    page = browser.new_page(viewport={"width": 1440, "height": 970}, reduced_motion="reduce",
                            service_workers="block")
    page.set_default_timeout(25000)
    q = page.locator
    calls, errors = [], []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.route("https://static.cloudflareinsights.com/**", lambda r: r.abort())

    def model(route):
        headers = {"Access-Control-Allow-Origin": origin.rstrip("/"),
                   "Access-Control-Allow-Methods": "POST",
                   "Access-Control-Allow-Headers": "content-type,x-studio-input"}
        if route.request.method == "OPTIONS":
            route.fulfill(status=204, headers=headers)
            return
        data = route.request.post_data_json
        calls.append(data)
        route.fulfill(json=dict(slot="999" if data["brief"] == "corrupt" else "3",
                                direction="forward", amount=35, signal="bass", intent="reveal"), headers=headers)

    def shot(name):
        if dest := os.environ.get("OA_SHOTS"):
            page.screenshot(path=Path(dest) / ("wheel-" + name + ".png"))

    def export():
        with page.expect_download() as file:
            page.keyboard.press("Control+s")
        return json.loads(file.value.path().read_bytes())

    if local and base != origin:
        def mirror(route):
            route.fulfill(response=route.fetch(url=base + route.request.url[len(origin):]))
        page.route(origin + "**", mirror)
    page.route("http://127.0.0.1:5193/**", model)
    try:
        page.goto(origin if local else base, wait_until="domcontentloaded")
        expect(q("#status")).to_contain_text("400 fixtures")
        original = export()
        page.keyboard.press("Control+k")
        if local:
            q("#sa-lines").fill("cue 8 arc lock")
            q("#sa-review").click()
        q('#sa-ribbon [data-jump="6"]').click()
        q("#sa-optics").click()
        expect(q("#ow-cue")).to_have_value("7")
        q("#ow-unit").select_option("400")
        expect(q("#ow-empty")).to_be_visible()
        q("#ow-empty button").click()
        expect(q("#ow-unit")).to_have_value("1")
        q('[data-wheel="indexedGobo"]').click()
        expect(q("#ow-ai")).to_have_count(int(local))
        expect(q("#ow-table tbody tr")).to_have_count(3, timeout=60000)
        if local:
            q("#ow-brief").fill("corrupt")
            q("#ow-ai").click()
            expect(q("#ow-status")).to_contain_text("exceeded")
            expect(q("#ow-accept")).to_be_disabled()
            q("#ow-brief").fill("Triangle in forward motion, 35%")
            q("#ow-ai").click()
            expect(q("#ow-note")).to_contain_text("Reveal")
            assert calls[-1]["wheel"] == "indexedGobo" and calls[-1]["task"] == "wheel"
            q("#ow-scope").select_option("track")
            expect(q("#ow-status")).to_contain_text("locked")
            expect(q("#ow-accept")).to_be_disabled()
            q("#ow-scope").select_option("only")
            shot("guard")
        else:
            q('#ow-positions [data-slot="3"]').click()
            q("#ow-motion").select_option("forward")
            q("#ow-amount").fill("36")
            q("#ow-amount").fill("35")
            assert not calls
        expect(q("#ow-accept")).to_be_enabled()
        q("#ow-last").fill("257")
        expect(q("#ow-accept")).to_be_disabled()
        q("#ow-last").fill("4")
        expect(q("#ow-status")).to_contain_text("4 of 4")
        assert q("#ow-table tbody td:last-child").all_text_contents() == ["34", "168", "180"]
        q("#ow-inspect").select_option(index=3)
        expect(q("#ow-wire")).to_contain_text("#4")
        q("#ow-inspect").select_option(index=0)
        q('[data-wheel="fixedGobo"]').click()
        q('#ow-positions [data-slot="9"]').click()
        q('[data-wheel="indexedGobo"]').click()
        expect(q("#ow-caption1")).to_contain_text("2 masks")
        q("#ow-times button").last.click()
        expect(q("#ow-status")).to_contain_text("restored")
        expect(q(".ow-changed")).to_have_count(0)
        q("#ow-times button").nth(1).click()
        expect(q("#ow-accept")).to_be_enabled()
        if local:
            q("#ow-accept").click()
            expect(q("#sa-lines")).to_have_value("cue 8 arc lock\ncue 7 fixture 1-4 fixedgobo 9 only\ncue 7 fixture 1-4 indexedgobo 3@forward35 only")
            q("#sa-restore").click()
            expect(q("#sa-lines")).to_have_value("cue 8 arc lock")
        else:
            shot("desk")
            page.set_viewport_size({"width": 390, "height": 844})
            assert q(".ow-body").evaluate("e=>e.scrollWidth<=e.clientWidth+1")
            shot("mobile")
            page.set_viewport_size({"width": 1440, "height": 970})
            q("#ow-stage").click()
            expect(q("#fr-go")).to_be_enabled()
            shot("stage")
            q("#fr-close").click()
            q("#ow-accept").click()
            expect(q("#sa-lines")).to_have_value("cue 7 fixture 1-4 fixedgobo 9 only\ncue 7 fixture 1-4 indexedgobo 3@forward35 only")
            q("#sa-apply").click()
            expect(q("#dialog")).to_be_hidden()
            saved = export()
            assert saved["cues"][6:8] != original["cues"][6:8]
            assert saved["cues"][:6]+saved["cues"][8:] == original["cues"][:6]+original["cues"][8:]
            q("#undo").click()
            assert export() == original
        assert not errors, errors
        print("Launcher checks and draft history passed" if local else "Wheel rehearsal, mobile, apply and undo passed")
    except Exception:
        shot("error")
        print("Page errors", errors, "requests", len(calls))
        if q("#ow-status").count():
            print("Status", q("#ow-status").text_content())
        raise
    finally:
        page.close()


if __name__ == "__main__":
    with sync_playwright() as pw:
        chrome = pw.chromium.launch(channel="chrome", headless=True, args=["--mute-audio"])
        base_url = sys.argv[1].rstrip("/") + "/"
        check(chrome, base_url)
        check(chrome, base_url, local=True)
        chrome.close()
