"""Rehearse the direction workflow in isolated Chrome, without devices or credentials.

Pass a deployed URL or localhost preview. For the local-only controls the browser
serves the same build under the launcher origin and intercepts all model requests.
"""
import json
import sys
from playwright.sync_api import sync_playwright, expect

base = (sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:5284/").rstrip("/") + "/"
origin = "http://127.0.0.1:5191/"
key = "open-ambilight-studio-6"


def rehearse(browser, local):
    page = browser.new_page(viewport={"width": 1440, "height": 900}, reduced_motion="reduce",
                            service_workers="block")
    page.set_default_timeout(16000)
    errors, calls, pending = [], [], []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.route("https://static.cloudflareinsights.com/**", lambda route: route.abort())

    def model(route):
        if route.request.method == "OPTIONS":
            route.fulfill(status=204, headers={"Access-Control-Allow-Origin": origin.rstrip("/"),
                                             "Access-Control-Allow-Methods": "POST",
                                             "Access-Control-Allow-Headers": "content-type,x-studio-input"})
            return
        payload = route.request.post_data_json
        calls.append(payload)
        if "delay" in payload["brief"]:
            pending.append(route)
            return
        rows = [{"n": n if "invalid" not in payload["brief"] else 31,
                 "palette": "jade", "shape": "swell", "level": 77, "motion": 60, "width": 88,
                 "reason": "A soft green entrance."} for n in payload["targets"]]
        route.fulfill(json={"title": "Jade", "story": "Give the vocal room.", "looks": rows},
                      headers={"Access-Control-Allow-Origin": origin.rstrip("/")})

    if local and base != origin:
        def mirror(route):
            path = route.request.url[len(origin):]
            route.fulfill(response=route.fetch(url=base + path))
        page.route(origin + "**", mirror)
    page.route("http://127.0.0.1:5193/**", model)
    page.goto(origin if local else base, wait_until="domcontentloaded")
    q = page.locator
    expect(q("#status")).to_contain_text("400 fixtures", timeout=16000)
    page.keyboard.press("Control+k")
    brief, draft = q("#sa-light-words"), q("#sa-lines")
    expect(brief).to_be_visible()
    expect(q("#sa-light-ai")).to_have_count(int(local))

    def request(words):
        brief.fill(words)
        brief.press("Control+Enter")

    if local:
        draft.fill("cue 7 arc lock")
        q("#sa-review").click()
        q("#sa-light-options summary").click()
        q("#sa-light-style").select_option("tide")
        q('#sa-light-options input[value="width"]').uncheck()
        brief.fill("Cues 7-8 in a quiet green wash")
        q("#sa-light-ai").click()
        expect(q("#sa-light-status")).to_contain_text("1 locked and skipped")
        assert calls[0]["targets"] == [8] and calls[0]["task"] == "arc"
        assert calls[0]["style"] == "tide" and "width" not in draft.input_value()
        assert "Nightfall" not in json.dumps(calls)
        assert draft.input_value().splitlines()[1].startswith("cue 8 arc jade")
        q('[data-look="less motion"]').click()
        saved = draft.input_value()
        assert saved.endswith("cue 8 arc motion 45")
        brief.fill("invalid response")
        q("#sa-light-ai").click()
        expect(q("#sa-light-status")).to_contain_text("Previous draft kept")
        expect(draft).to_have_value(saved)
        brief.fill("delay response")
        q("#sa-light-ai").click()
        expect(q("#sa-light-ai")).to_have_text("Stop drafting")
        expect(q("#sa-apply")).to_be_disabled()
        q("#sa-light-ai").click()
        expect(q("#sa-apply")).to_be_enabled()
        expect(draft).to_have_value(saved)
        for route in pending:
            route.abort()
        q("#sa-cancel").click()
        assert not page.evaluate("k=>localStorage.getItem(k)", key)
        print("Launcher selection, lock exclusion, AI refinement, rejection, cancellation and discard passed.")
    else:
        request("Make the first drop glacier blue with 70% motion")
        first = "cue 7 arc glacier motion 70"
        expect(draft).to_have_value(first)
        expect(q("#sa-cue")).to_have_value("6")
        expect(q("#sa-ribbon [data-target]")).to_have_count(1)
        request("Make it 20% dimmer")
        second = first + "\ncue 7 arc level 78"
        expect(draft).to_have_value(second)
        request("Add a new truss and replace my rig")
        expect(q("#sa-light-status")).to_contain_text("Previous draft kept")
        expect(draft).to_have_value(second)
        q("#sa-restore").click()
        expect(draft).to_have_value(first)
        q("#sa-redo").click()
        expect(draft).to_have_value(second)
        q("#sa-light-revise").click()
        expect(brief).to_have_value("Make it 20% dimmer")
        brief.press("Control+Enter")
        expect(draft).to_have_value(second)
        q("#sa-before").click()
        expect(q("#sa-apply")).to_have_text("View proposal")
        q("#sa-apply").click()
        expect(q("#sa-after")).to_have_attribute("aria-pressed", "true")
        assert not page.evaluate("k=>localStorage.getItem(k)", key)
        q("#sa-apply").click()
        expect(q("#dialog")).to_be_hidden()
        saved = page.evaluate("k=>JSON.parse(localStorage[k])", key)
        assert len(saved["fixtures"]) == 400 and len(saved["cues"]) == 32
        arc = saved["cues"][6]["arc"]
        assert (arc["palette"], arc["motion"], arc["level"]) == ("glacier", 70, 78)
        q("#undo").click()
        assert page.evaluate("k=>JSON.parse(localStorage[k]).cues[6].arc.level", key) == 98
        page.keyboard.press("Control+k")
        q('#sa-ribbon [data-jump="8"]').click()
        request("Warmer and 30% motion")
        assert draft.input_value().startswith("cue 9 arc gold")
        for width in [760, 375, 320]:
            page.set_viewport_size({"width": width, "height": 810})
            expect(brief).to_be_visible()
            assert q(".sa-scroll").evaluate("el=>el.scrollWidth<=el.clientWidth+1"), width
        assert not calls
        print("Web direction, drop targeting, undo, compare, commit, show undo and mobile layout passed.")
    assert not errors, errors
    page.close()


with sync_playwright() as pw:
    chrome = pw.chromium.launch(channel="chrome", headless=True, args=["--mute-audio"])
    if base != origin:
        rehearse(chrome, False)
    rehearse(chrome, True)
    chrome.close()
