"""Exercise mixed model/operator edits in Cue Timing and Timecode Studio.

Run after npm run build. Browser requests are intercepted from the first
navigation. Use the local dist assets and scripted model replies only.
"""
import json
import sys
from pathlib import Path
from urllib.parse import unquote, urlsplit

from playwright.sync_api import expect, sync_playwright

APP = "http://127.0.0.1:5191/"
DIRECT = "http://127.0.0.1:5193/api/direct"


def rehearse(browser, assets, timing):
    mode, prefix, cue, key = ("timing", "tm", 4, "fade") if timing else ("sync", "tc", 9, "time")
    model = ["fade 2 seconds", "lane color 60 100 smooth"] if timing else ["shift selected 2 frames"]
    calls, errors = [], []
    page = browser.new_page(viewport={"width": 1440, "height": 900}, service_workers="block")
    page.on("pageerror", lambda e: errors.append(e.stack))

    def route(r):
        req = r.request
        if req.url == DIRECT and req.method == "POST":
            calls.append(req.post_data_json["task"])
            response = {"error": "Test outage"} if len(calls) == 2 else {"commands": model}
            r.fulfill(json=response, headers={"Access-Control-Allow-Origin": APP.rstrip("/")})
            return
        if req.method == "GET" and req.url.startswith(APP):
            path = (assets / (unquote(urlsplit(req.url).path).lstrip("/") or "index.html")).resolve()
            if path.is_relative_to(assets) and path.is_file():
                r.fulfill(path=path)
                return
        if req.method == "POST":
            errors.append(req.url)
        r.abort()

    page.route("**/*", route)
    q = page.locator

    def control(key):
        return q("#" + prefix + "-" + key)

    def download(draft=True):
        with page.expect_download() as pending:
            if draft:
                q("#cm-download").click()
            else:
                page.keyboard.press("Control+s")
        return json.loads(pending.value.path().read_bytes())

    def fields(show, number=cue):
        return show["cues"][number - 1]["program"]["fields"]

    page.goto(APP + f"?show={mode}&cue={cue}", wait_until="domcontentloaded")
    q("#cm-download").wait_for()
    original = download()
    control("ai").click()
    brief = "Fade over two seconds" if timing else "Move the selected cue two frames later"
    control("brief").fill(brief)
    control("ask").click()
    expect(control("lines")).to_have_value("\n".join(model))
    assert download() == original, "A model proposal was applied before preview"
    control("brief").fill("Unknown intent for a failed request")
    control("ask").click()
    expect(q("#cm-status")).to_contain_text("Test outage")
    expect(control("lines")).to_have_value("")
    expect(control("run")).to_be_disabled()
    assert download() == original, "Failed request retained a previous plan"
    control("brief").fill(brief)
    control("ask").click()
    expect(control("lines")).to_have_value("\n".join(model))
    # A change outside the command editor must not reclassify the proposal.
    if timing:
        control("look").click()
        control("unit").select_option("beats")
        control("ai").click()
    else:
        control("fx").uncheck()
        control("fx").check()
    expect(control("lines")).to_have_value("\n".join(model))
    control("run").click()
    proposed = download()
    assert fields(proposed)[key] == "assistant"
    if timing:
        assert fields(proposed)["transition"] == "assistant"
    q("#cm-undo").click()
    assert download() == original
    q("#cm-redo").click()
    assert download() == proposed

    # Keep one model edit while the operator revises another field or cue.
    control("lines").fill("fade 3 seconds" if timing else "shift 10 1 frames")
    control("run").click()
    mixed = download()
    if timing:
        assert fields(mixed) == {"fade": "operator", "transition": "assistant"}
    else:
        assert fields(mixed) == {"time": "assistant"}
        assert fields(mixed, 10) == {"time": "operator"}

    # Protected fields refuse another proposal even when the prompt can also
    # be parsed by the built-in deterministic command grammar.
    control("ask").click()
    expect(q("#cm-status")).to_contain_text("Protected " + key)
    expect(control("lines")).to_have_value("")
    expect(control("run")).to_be_disabled()
    assert download() == mixed
    q("#cm-undo").click()
    assert download() == proposed
    q("#cm-redo").click()
    assert download() == mixed
    q("#cm-save").click()
    expect(q("#dialog")).to_be_hidden()
    assert download(False) == mixed, "Applied authorship differs from the last downloaded draft"
    page.keyboard.press("Control+z")
    assert download(False) == original
    assert calls == ["plan"] * 4, calls
    assert not errors, errors
    page.close()
    print(mode, "mixed authorship, protection, draft undo/redo, Apply and project undo passed.")


if __name__ == "__main__":
    if not __debug__:
        raise SystemExit("Tests require Python assertions.")
    assets = (Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).parents[1] / "dist").resolve()
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", headless=True, args=["--mute-audio"])
        try:
            for timing in (True, False):
                rehearse(browser, assets, timing)
        finally:
            browser.close()
