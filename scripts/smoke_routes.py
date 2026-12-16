"""Review festival and strip routes in Chrome. Simulate all DMX HTTP calls inside Playwright."""

import csv
import io
import json
import os
from pathlib import Path
import sys
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright


base = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:5191/"
local = urlsplit(base).hostname in {"localhost", "127.0.0.1"}
out = Path(os.environ["STUDIO_SAMPLE_DIR"]) if os.getenv("STUDIO_SAMPLE_DIR") else None
if out:
    out.mkdir(parents=True, exist_ok=True)


with sync_playwright() as pw:
    browser = pw.chromium.launch(channel="chrome", headless=True, args=["--mute-audio"])
    page = browser.new_page(viewport={"width": 1440, "height": 970}, service_workers="block")
    page.set_default_timeout(8000)
    errors = []
    requests = []
    plan = None
    page.on("pageerror", lambda e: errors.append(e.stack))

    def fake_bridge(route):
        req = route.request
        if req.method != "POST":
            route.abort()
            return
        endpoint = urlsplit(req.url).path.split("/")[-1]
        requests.append(endpoint)
        data = {"ok": True}
        if endpoint == "open":
            data.update(version=2, routePlan=plan, token="mock", holdMask=True,
                        maxUniverse=32768, maxUniverses=4096, outputs=["Art-Net", "sACN"])
        elif endpoint == "dmx":
            data["universes"] = 58
        route.fulfill(json=data, headers={"Access-Control-Allow-Origin": "*"})

    page.route("**/api/studio/dmx**", fake_bridge)

    def app(name):
        page.locator(f'[data-act="{name}"]:visible').first.click()

    def action(name):
        return page.locator(f'[data-router="{name}"]').first

    def field(name):
        return page.get_by_label(name, exact=True)

    def save(name):
        with page.expect_download() as transfer:
            action(name).click()
        if out:
            transfer.value.save_as(out / transfer.value.suggested_filename)
        return transfer.value.path().read_text(encoding="utf-8")

    def upload(raw):
        page.locator(".ur-root input[type=file]").set_input_files(
            {"name": "routes.json", "mimeType": "application/json", "buffer": raw.encode("utf-8")}
        )

    page.goto(base + "?show=festival", wait_until="domcontentloaded", timeout=40000)
    app("project")
    page.locator('[data-phase="prep"]').click()
    app("routes")
    expect(action("use")).to_be_disabled()
    action("auto").click()
    field("First node IPv4").fill("192.0.2.254")
    field("Universes per node").fill("16")
    action("split").click()
    expect(page.locator(".ur-error")).to_contain_text("exceed")
    field("First node IPv4").fill("192.0.2.11")
    action("split").click()
    expect(page.locator(".ur-row")).to_have_count(4)
    field("Last Studio universe 1").fill("15")
    expect(page.locator(".ur-status")).to_contain_text("U16")
    expect(action("save")).to_be_disabled()
    field("Last Studio universe 1").fill("16")
    action("copy").click()
    field("Node IPv4 2").fill("192.0.2.11")
    expect(page.locator(".ur-status")).to_contain_text("overlaps")
    field("Node IPv4 2").fill("192.0.2.31")
    field("Protocol 2").select_option("sacn")
    field("First output 2").fill("101")
    expect(page.locator(".ur-status")).to_contain_text("74 packets")
    expect(page.locator(".ur-targets")).to_contain_text("U101")
    merge = page.locator(".ur-merge")
    merge.locator("summary").click()
    policy = field("Merge mode for traced universe")
    expect(policy).to_have_value("mixed")
    policy.select_option("ltp")
    action("merge-all").click()
    expect(merge.locator("strong")).to_contain_text("58 LTP")
    policy.select_option("htp")
    raw_merge = save("merge-save")
    compiled = json.loads(raw_merge)
    assert compiled["kind"] == "console-merge" and len(compiled["universes"]) == 58
    assert compiled["universes"][0]["mode"] == "htp" and compiled["universes"][1]["mode"] == "ltp"
    policy.select_option("mixed")
    with page.expect_file_chooser() as chooser:
        action("merge-load").click()
    chooser.value.set_files({"name": "merge.json", "mimeType": "application/json", "buffer": raw_merge.encode()})
    expect(policy).to_have_value("htp")
    merge.locator("summary").click()
    query = field("Find universe or fixture")
    query.fill("U58")
    expect(page.locator(".ur-targets")).to_contain_text("192.0.2.14")
    expect(page.locator(".ur-targets")).to_contain_text("U9")
    query.fill("absent fixture")
    expect(page.locator(".ur-trace")).to_be_hidden()
    query.fill("Truss 1")
    expect(page.locator(".ur-pieces")).to_contain_text("Truss 1")
    query.fill("")
    action("next").click()
    page.locator('[data-port="58"]').click()
    expect(page.locator(".ur-source")).to_contain_text("U58")
    action("prev").click()
    if out:
        page.screenshot(path=out / "Festival routing.png")
    raw = save("save")
    routes = json.loads(raw)
    sheet = list(csv.reader(io.StringIO(save("sheet"))))
    assert len(sheet) == 75 and sheet[2][-3:] == ["sACN", "192.0.2.31", "101"]
    assert sheet[-1][-3:] == ["Art-Net", "192.0.2.14", "9"]
    action("remove").click()
    expect(page.locator(".ur-row")).to_have_count(4)
    upload('{"version": 1, "routes":[]}')
    expect(page.locator(".ur-error")).to_contain_text("128")
    expect(page.locator(".ur-row")).to_have_count(4)
    upload(raw)
    expect(page.locator(".ur-row")).to_have_count(5)
    action("use").click()
    expect(page.locator("#dialog")).to_contain_text("5 routes")
    assert not requests
    if local:
        # An intercepted same-origin URL with no service listening as a bridge.
        field("Local bridge URL").fill(urlsplit(base)._replace(path="", query="", fragment="").geturl())
        plan = json.loads(raw)
        plan["routes"][0]["ip"] = "192.0.2.100"
        app("connect")
        expect(page.locator("#toast")).to_contain_text("differs")
        assert requests == ["open", "stop"], requests
        app("outputs")
        plan = routes
        app("connect")
        expect(page.locator('[data-act="outputs"]')).to_contain_text("Live output")
        app("outputs")
        app("disconnect")
        expect(page.locator('[data-act="outputs"]')).to_contain_text("Preview")
        assert requests[2] == "open" and "dmx" in requests and requests[-1] == "stop", requests
    else:
        expect(page.locator('[data-act="connect"]')).to_have_count(0)
        assert not requests
        page.keyboard.press("Escape")
    app("outputs")
    app("routes")
    expect(field("First output 2")).to_have_value("101")
    action("clear").click()
    expect(page.locator("#dialog")).not_to_contain_text("Selected for this tab")
    page.keyboard.press("Escape")
    before = list(requests)
    page.goto(base + "?show=routes", wait_until="domcontentloaded", timeout=40000)
    expect(page.locator(".ur-targets")).to_contain_text("192.0.2.31")
    expect(page.locator(".ur-status")).to_contain_text("74 packets")
    page.locator('[data-port="17"]').click()
    expect(page.locator(".ur-targets")).to_contain_text("192.0.2.12")
    expect(page.locator(".ur-targets")).not_to_contain_text("sACN")
    page.keyboard.press("Escape")
    assert requests == before
    page.set_viewport_size({"width": 390, "height": 800})
    page.goto(base + "?show=strip", wait_until="domcontentloaded", timeout=40000)
    app("outputs")
    app("routes")
    field("Node IPv4 1").fill("192.0.2.11")
    expect(page.locator(".ur-status")).to_contain_text("1 universe mapped")
    expect(page.locator(".ur-source")).to_contain_text("360 / 512")
    expect(page.locator(".ur-source")).to_contain_text("360 parameters")
    page.locator(".ur-merge summary").click()
    for selector in (".ur-table", "#dialog"):
        assert page.locator(selector).evaluate("e=>e.scrollWidth<=e.clientWidth+1"), selector
    assert not errors, errors
    print("PASS festival 400 fixtures / 58 universes / 74 packets, JSON + CSV, strip 120 pixels, "
          + ("mocked mismatch + connect + disconnect" if local else "public preview only"))
    browser.close()
