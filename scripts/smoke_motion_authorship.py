"""Test a motion proposal, a manual key correction and regeneration in a muted browser.

The default exercises a fixed reply. --local-model uses a model loaded in LM Studio on loopback.
The built Studio must be available under dist.
"""
import argparse
import threading
from contextlib import ExitStack
from functools import partial
from http.server import ThreadingHTTPServer

import ai_director
from playwright.sync_api import expect, sync_playwright
from smoke_direction import Server, exported


def exercise(page, local_model):
    base = "http://127.0.0.1:5191/"
    endpoint = "http://127.0.0.1:5193/api/direct"
    proposals, errors = [], []
    page.on("pageerror", lambda e: errors.append(e.stack))

    def restrict(route):
        request = route.request
        if request.method == "GET" and request.url.startswith(base):
            return route.continue_()
        if request.url == endpoint:
            headers = {"Access-Control-Allow-Origin": base[:-1], "Access-Control-Allow-Headers": "Content-Type, X-Studio-Input"}
            if request.method == "OPTIONS":
                return route.continue_() if local_model else route.fulfill(headers=headers)
            data = request.post_data_json
            if request.method == "POST" and data.get("task") == "plan" and data.get("context", "").startswith("Motion v1\n"):
                proposals.append(data["brief"])
                if local_model:
                    return route.continue_()
                return route.fulfill(headers=headers, json={"commands": [
                    "shape climb 16 once 90", "curve zoom 40 30 20 10 4"
                ]})
        if request.method not in ("GET", "HEAD"):
            errors.append(request.method + " " + request.url)
        return route.abort()

    page.route("**/*", restrict)
    page.route_web_socket("**/*", lambda ws: ws.on_message(lambda _: None))
    page.set_default_timeout(15000)
    page.goto(base + "?show=motion&cue=9", wait_until="domcontentloaded")
    q = page.locator
    q("#cm-scrub").fill("0.125")
    original = exported(page, "#cm-download")
    assert len(original["fixtures"]) == 400
    q("#cm-group").select_option("current")
    q("#cm-bank").select_option("picked")
    index = int(q("#cm-layers").input_value())

    def layer(show):
        return show["cues"][8]["layers"][index]

    q("#cm-ai").click()
    q("#cm-brief").fill("Build a rising 16 beat phrase and narrow the zoom toward the drop")
    q("#cm-ask").click()
    expect(q("#cm-ask")).to_have_text("Draft with AI", timeout=155000)
    text = q("#cm-lines").input_value()
    assert "shape climb 16 once" in text and "curve zoom" in text, (text, q("#cm-status").inner_text())
    assert exported(page, "#cm-download") == original, "A model reply was applied without review"
    q("#cm-run").click()
    proposal = exported(page, "#cm-download")
    assert layer(proposal)["program"]["fields"]["choreography"] == "assistant"
    expect(q("#cm-credit")).to_contain_text("AI assistant")
    expect(q("#cm-protect")).to_have_attribute("aria-pressed", "false")
    keys = layer(proposal)["choreography"]["keys"]
    assert keys[-1]["zoom"] < keys[0]["zoom"]
    q("#cm-key").click()
    q("#cm-zoom").fill("33" if keys[0]["zoom"] != 33 else "31")
    q("#cm-zoom").blur()
    corrected = exported(page, "#cm-download")
    assert layer(corrected)["program"]["fields"]["choreography"] == "operator"
    assert layer(corrected)["choreography"]["keys"][0]["zoom"] != keys[0]["zoom"]
    expect(q("#cm-credit")).to_contain_text("Operator")
    expect(q("#cm-protect")).to_have_attribute("aria-pressed", "true")
    q("#cm-ai").click()
    q("#cm-run").click()
    expect(q("#cm-status")).to_contain_text("Protected choreography")
    assert exported(page, "#cm-download") == corrected
    q("#cm-undo").click()
    assert exported(page, "#cm-download") == proposal
    q("#cm-redo").click()
    assert exported(page, "#cm-download") == corrected
    q("#cm-protect").click()
    released = exported(page, "#cm-download")
    assert "choreography" in layer(released)["program"]["released"]
    q("#cm-run").click()
    regenerated = exported(page, "#cm-download")
    assert layer(regenerated)["program"]["fields"]["choreography"] == "assistant"
    assert layer(regenerated)["choreography"] == layer(proposal)["choreography"]
    q("#cm-undo").click()
    assert exported(page, "#cm-download") == released
    q("#cm-undo").click()
    assert exported(page, "#cm-download") == corrected
    q("#cm-save").click()
    page.locator("button.project").click()
    assert exported(page, '#dialog [data-act="save"]') == corrected
    page.keyboard.press("Escape")
    page.keyboard.press("Control+z")
    page.locator("button.project").click()
    assert exported(page, '#dialog [data-act="save"]') == original
    assert len(proposals) == 1 and not errors, (proposals, errors)
    print("Local model" if local_model else "Fixed reply", "·", text.replace("\n", " · "))
    print("400 fixtures, review, assistant credit, manual zoom, protected replay, redo, export and parent undo passed.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--local-model", action="store_true")
    args = parser.parse_args()
    if not __debug__:
        parser.error("Enable assertions.")
    with ExitStack() as resources:
        server = resources.enter_context(ThreadingHTTPServer(("127.0.0.1", 5191), partial(Server, directory="dist")))
        threading.Thread(target=server.serve_forever, daemon=True).start()
        resources.callback(server.shutdown)
        if args.local_model:
            director = resources.enter_context(ai_director.serve())
            resources.callback(director.shutdown)
        pw = resources.enter_context(sync_playwright())
        browser = pw.chromium.launch(channel="chrome", headless=True, args=["--mute-audio"])
        resources.callback(browser.close)
        exercise(browser.new_page(viewport={"width": 1440, "height": 900}, service_workers="block"), args.local_model)
