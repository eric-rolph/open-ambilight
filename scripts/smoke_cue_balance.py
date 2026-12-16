"""Exercise manual rehearsal and launcher controls with no credentials or live devices."""
import json
import os
import sys
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


def check(browser, base, local=False):
    origin = "http://127.0.0.1:5191/"
    page = browser.new_page(viewport={"width": 1440, "height": 970}, reduced_motion="reduce",
                            service_workers="block")
    page.set_default_timeout(30000)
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
        rows = [dict(n=t["n"], delta=-2 if t["n"] == 23 else -1,
                     palette="gold" if t["n"] == 23 else "moon",
                     signal="bass", intent="impact") for t in data["readings"]]
        if data["brief"] == "corrupt":
            rows[0]["n"] = 7
        route.fulfill(json={"goals": rows}, headers=headers)

    def shot(name):
        if dest := os.environ.get("OA_SHOTS"):
            page.screenshot(path=Path(dest) / ("balance-" + name + ".png"))

    def idle():
        expect(q("#bl-stop")).to_be_hidden(timeout=90000)
        assert not errors, errors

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
        expect(q("#status")).to_contain_text("400 fixtures", timeout=25000)
        original = export()
        page.keyboard.press("Control+k")
        if local:
            q("#sa-lines").fill("cue 7 arc lock")
            q("#sa-review").click()
        q("#sa-balance").click()
        idle()
        expect(q("#bl-ai")).to_have_count(int(local))
        q("#bl-moments").click()
        idle()
        expect(q(".bl-pair canvas")).to_have_count(3)
        assert q(".bl-cue").evaluate_all("els=>els.map(e=>Number(e.value))") == [7, 17, 23]
        if local:
            expect(q(".bl-delta").first).to_be_disabled()
            q("#bl-brief").fill("corrupt")
            q("#bl-ai").click()
            idle()
            expect(q("#bl-status")).to_contain_text("Previous targets kept")
            expect(q("#bl-stage")).to_be_disabled()
            q("#bl-brief").fill("Keep moonlight in the break and land in gold")
            q("#bl-ai").click()
            idle()
            assert len(calls) == 2
            payload = calls[-1]
            assert payload["targets"] == [17, 23] and payload["views"] == ["front"]
            assert payload["rig"]["enabled"] == 400 and payload["task"] == "balance"
            assert all(0 < v < 100 for row in payload["readings"] for v in row["samples"][0])
            expect(q(".bl-music").last).to_contain_text("Mark the accent")
            expect(q("#bl-stage")).to_be_enabled()
            shot("launcher")
            q("#bl-stage").click()
            assert q("#sa-lines").input_value().startswith("cue 7 arc lock\ncue 17 arc moon")
            q("#sa-restore").click()
            expect(q("#sa-lines")).to_have_value("cue 7 arc lock")
            q("#sa-cancel").click()
            assert export() == original
        else:
            q("#bl-run").click()
            q("#bl-stop").click()
            idle()
            expect(q("#bl-stage")).to_be_disabled()
            expect(q("#bl-status")).to_contain_text("Stopped")
            q("#bl-second").select_option("side")
            idle()
            for i, palette in enumerate(["moon", "moon", "gold"]):
                q(".bl-palette").nth(i).select_option(palette)
            q(".bl-delta").first.fill("-6")
            q("#bl-run").click()
            idle()
            shot("desk")
            expect(q("#bl-stage")).to_be_enabled()
            expect(q(".bl-pair canvas")).to_have_count(6)
            q(".bl-times button").first.click()
            q(".bl-readout").first.locator("button").last.click()
            q(".bl-pair button").first.click()
            expect(q("#fr-camera")).to_have_value("side")
            expect(q("#fr-go")).to_be_enabled()
            q("#fr-close").click()
            page.set_viewport_size({"width": 390, "height": 844})
            assert q(".bl-scroll").evaluate("e=>e.scrollWidth<=e.clientWidth+1")
            shot("mobile")
            page.set_viewport_size({"width": 1440, "height": 970})
            q(".bl-delta").first.fill("-5")
            expect(q("#bl-stage")).to_be_disabled()
            expect(q(".bl-pair canvas")).to_have_count(3)
            q(".bl-remove").last.click()
            idle()
            q(".bl-remove").last.click()
            idle()
            q("#bl-run").click()
            idle()
            q("#bl-stage").click()
            assert q("#sa-lines").input_value().startswith("cue 7 arc moon level ")
            q("#sa-apply").click()
            expect(q("#dialog")).to_be_hidden()
            saved = export()
            assert saved["cues"][6]["arc"]["palette"] == "moon"
            assert saved["cues"][6]["arc"]["level"] < 98
            assert saved["cues"][:6]+saved["cues"][7:] == original["cues"][:6]+original["cues"][7:]
            q("#undo").click()
            assert export() == original
            assert not calls
        assert not errors, errors
        print("Launcher protections and draft history passed." if local else
              "Camera pairs, stop, compare, mobile, invalidate, add, apply and undo passed.")
    except Exception:
        shot("error")
        print("Browser errors:", errors)
        if q("#bl-status").count():
            print("Status:", q("#bl-status").text_content())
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
