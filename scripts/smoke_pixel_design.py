"""Exercise the pixel desk with the public build and an intercepted model."""
import json
import sys
from playwright.sync_api import sync_playwright, expect

base = (sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:5284/").rstrip("/") + "/"
origin = "http://127.0.0.1:5191/"
key = "open-ambilight-studio-6"


def rehearse(browser, mode):
    page = browser.new_page(viewport={"width": 1440, "height": 900}, reduced_motion="reduce",
                            service_workers="block")
    page.set_default_timeout(16000)
    errors, calls, pending = [], [], []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.route("https://static.cloudflareinsights.com/**", lambda route: route.abort())

    def model(route):
        cors = {"Access-Control-Allow-Origin": origin.rstrip("/")}
        if route.request.method == "OPTIONS":
            route.fulfill(status=204, headers={**cors, "Access-Control-Allow-Methods": "POST",
                                              "Access-Control-Allow-Headers": "content-type,x-studio-input"})
            return
        payload = route.request.post_data_json
        calls.append(payload)
        if "delay" in payload["brief"]:
            pending.append(route)
            return
        rows = [dict(payload["current"]["c" + str(n)], n=n, pattern="orbit", speed=-50)
                for n in payload["targets"]]
        if "invalid" in payload["brief"] and 32 in payload["targets"]:
            rows[-1]["palette"] = "ember"
        route.fulfill(json={"looks": rows}, headers=cors)

    if mode == "launcher" and base != origin:
        def mirror(route):
            route.fulfill(response=route.fetch(url=base + route.request.url[len(origin):]))
        page.route(origin + "**", mirror)
    page.route("http://127.0.0.1:5193/**", model)
    url = origin if mode == "launcher" else base + ("?show=strip" if mode == "strip" else "")
    page.goto(url, wait_until="domcontentloaded")
    q = page.locator
    if mode != "strip":
        expect(q("#status")).to_contain_text("400 fixtures", timeout=16000)
    page.click("[data-act=assist]")
    brief, lines, message = q("#sa-light-words"), q("#sa-lines"), q("#sa-px-message")
    expect(brief).to_be_visible()
    expect(q("#sa-px-ai")).to_have_count(int(mode == "launcher"))

    def request(words):
        brief.fill(words)
        brief.press("Control+Enter")

    if mode == "launcher":
        lines.fill("cue 7 arc lock")
        q("#sa-review").click()
        q("#sa-target").select_option(label="Whole song")
        q("#sa-px summary").click()
        q('#sa-px-ai-controls input[value="level"]').uncheck()

        def direct(words):
            q("#sa-px-brief").fill(words)
            q("#sa-px-ai").click()

        direct("invalid second batch")
        expect(message).to_contain_text("protected pixel controls")
        expect(lines).to_have_value("cue 7 arc lock")
        assert len(calls) == 2 and all(c["task"] == "pixels" and c["surface"] == "matrix" for c in calls)
        assert all("palette" not in c["allow"] and "level" not in c["allow"] for c in calls)
        assert sum([c["targets"] for c in calls], []) == [n for n in range(1, 33) if n != 7]
        assert "Open water" not in json.dumps(calls)
        direct("Reverse orbit on every cue, speed=92, level=5%")
        expect(message).to_contain_text("31 cues")
        expect(message).to_contain_text("1 locked")
        expect(q("#sa-px-exact")).to_have_text("Keep exact · Speed 92")
        expect(q("#sa-px-speed")).to_have_value("92")
        q("#sa-px-pin").uncheck()
        q("#sa-px-ai").click()
        expect(q("#sa-px-speed")).to_have_value("-50")
        saved = lines.input_value()
        assert 1 < len(saved.splitlines()) <= 24 and "orbit" in saved
        direct("delay")
        expect(q("#sa-px-ai")).to_have_text("Stop drafting")
        expect(q("#sa-apply")).to_be_disabled()
        q("#sa-px-ai").click()
        expect(q("#sa-apply")).to_be_enabled()
        expect(lines).to_have_value(saved)
        for route in pending:
            route.abort()
        q("#sa-cancel").click()
        assert not page.evaluate("k=>localStorage.getItem(k)", key)
        print("Launcher passed with locked cue, two batches, exact values, opt-out, rejection and cancellation.")
    elif mode == "strip":
        expect(q("#sa-px-surface")).to_have_value("strip")
        expect(q("#sa-px-summary")).to_contain_text("120 LEDs")
        request("Pixels ripple prism speed 60")
        expect(q("#sa-px-speed")).to_have_value("60")
        expect(q("#sa-px-color")).to_have_value("prism")
        expect(q('[data-pixel-pattern="ripple"]')).to_have_attribute("aria-pressed", "true")
        assert "pixels strip ripple prism" in lines.input_value()
        q("#sa-px-reset").click()
        expect(lines).to_have_value("")
        expect(q("#sa-apply")).to_be_disabled()
        q("#sa-restore").click()
        expect(q("#sa-px-speed")).to_have_value("60")
        for width in [760, 375, 320]:
            page.set_viewport_size({"width": width, "height": 810})
            for node in [".sa-scroll", "#sa-px"]:
                assert q(node).evaluate("el=>el.scrollWidth<=el.clientWidth+1"), (width, node)
        assert not calls
        print("Strip passed with direct prompt, reset, undo and phone layout.")
    else:
        q("#sa-px-link").check()
        request("Make the first drop ember with 70% motion")
        expect(lines).to_have_value("cue 7 arc ember motion 70\ncue 7 pixels link matrix")
        q("#sa-px summary").click()
        expect(q("#sa-px-surface")).to_have_value("matrix")
        expect(q("#sa-px-color")).to_have_value("source")
        expect(q("[data-pixel-pattern]")).to_have_count(6)
        q("#sa-px-color").select_option("glacier")
        q("[data-pixel-pattern=orbit]").click()
        q("#sa-px-speed").press("End")
        q("#sa-px-reverse").click()
        expect(q("#sa-px-speed")).to_have_value("-200")
        assert len(lines.input_value().splitlines()) == 3, lines.input_value()
        q("#sa-restore").click()
        expect(q("#sa-px-speed")).to_have_value("200")
        q("#sa-redo").click()
        expect(q("#sa-px-speed")).to_have_value("-200")
        q("#sa-before").click()
        q("#sa-apply").click()
        assert not page.evaluate("k=>localStorage.getItem(k)", key)
        q("#sa-apply").click()
        expect(q("#dialog")).to_be_hidden()
        saved = page.evaluate("k=>JSON.parse(localStorage[k])", key)
        assert len(saved["fixtures"]) == 400 and len(saved["cues"]) == 32
        assert [i for i, c in enumerate(saved["cues"]) if c.get("pixels")] == [6]
        cue = saved["cues"][6]
        assert cue["arc"]["palette"] == "ember" and cue["pixels"]["palette"] == "glacier"
        assert cue["pixels"]["pattern"] == "orbit" and cue["pixels"]["speed"] == -200
        q("#undo").click()
        assert not page.evaluate("k=>JSON.parse(localStorage[k]).cues[6].pixels", key)
        page.keyboard.press("Control+k")
        for index in [5, 21, 22, 31]:
            target = q(f'#sa-ribbon [data-jump="{index}"]')
            assert target.bounding_box()["width"] >= 24
            target.click()
            expect(target.locator("i")).to_have_count(1)
            expect(q("#sa-cue")).to_have_value(str(index))
        assert not calls
        print("Festival passed with linked draft, independent color, direction, compare, apply and show undo.")
    assert not errors, errors
    page.close()


with sync_playwright() as pw:
    chrome = pw.chromium.launch(channel="chrome", headless=True, args=["--mute-audio"])
    if base != origin:
        rehearse(chrome, "web")
        rehearse(chrome, "strip")
    rehearse(chrome, "launcher")
    chrome.close()
