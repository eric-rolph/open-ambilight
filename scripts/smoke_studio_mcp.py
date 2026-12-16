"""Import a real Glacier/Ember MCP handoff into an isolated Nightfall Showcase."""
import json
import os
import sys
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


def rehearse(page, url, bundle):
    packet = json.loads(bundle.read_bytes())
    drafts = {v["name"]: v["draft"]["text"] for v in packet["versions"]}
    assert set(drafts) == {"Glacier", "Ember"}
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.route("https://static.cloudflareinsights.com/**", lambda r: r.abort())
    page.set_default_timeout(15000)
    page.goto(url, wait_until="domcontentloaded")
    q = page.locator
    expect(q("#status")).to_contain_text("400 fixtures", timeout=20000)

    def export():
        with page.expect_download() as download:
            page.keyboard.press("Control+s")
        return json.loads(download.value.path().read_bytes())

    def open_assistant():
        page.keyboard.press("Control+k")
        expect(q("#sa-light-words")).to_be_visible()

    def import_packet(message):
        if message.startswith("Imported"):
            with page.expect_file_chooser() as chooser:
                q("#sa-open").click()
            chooser.value.set_files(bundle)
            expect(q("#sa-shelf")).to_be_visible()
        else:
            q("#sa-versions").click()
            q("#sa-handoff summary").click()
            expect(q("#sa-receive")).to_be_enabled()
            q("#sa-packet").set_input_files(bundle)
        expect(q("#sa-transfer-status")).to_contain_text(message, timeout=15000)
        expect(q("#sa-apply")).to_be_disabled()
        expect(q("#sa-lines")).to_have_value("")

    def inspect_key(level):
        if not q("#sa-motion").evaluate("el => el.open"):
            q("#sa-motion summary").click()
        q("#sm-layer").select_option("1")
        expect(q("#sm-track")).to_have_value("phrase")
        q("#sm-field").select_option("level")
        q("#sm-key").select_option("2")
        expect(q("#sm-value")).to_have_value(str(level))

    original = export()
    cue = original["cues"][6]
    beat = cue["layers"][1]["choreography"]["keys"][2]["at"]
    ticks = int((cue["time"] + beat * 60 / original["bpm"]) * 100)
    at = f"{ticks // 6000:02}:{ticks // 100 % 60:02}.{ticks % 100:02}"
    open_assistant()
    import_packet("Imported 2")
    expect(q("[data-load]")).to_have_count(2)

    q("[data-load]").filter(has_text="Glacier").click()
    expect(q("#sa-lines")).to_have_value(drafts["Glacier"])
    expect(q("#sa-cue")).to_have_value("6")
    inspect_key(35)
    expect(q("#sa-play")).to_have_attribute("aria-label", "Play preview")
    expect(q("#sa-time")).to_have_text(at)
    q("#sa-compare").select_option("Ember")
    expect(q("#sa-lines")).to_have_value(drafts["Ember"])
    expect(q("#sa-cue")).to_have_value("6")
    expect(q("#sa-time")).to_have_text(at)
    inspect_key(60)
    for side in ("before", "after"):
        q("#sa-" + side).click()
        expect(q("#sa-" + side)).to_have_attribute("aria-pressed", "true")
        expect(q("#sa-time")).to_have_text(at)
    if dest := os.environ.get("OA_SHOTS"):
        folder = Path(dest)
        folder.mkdir(parents=True, exist_ok=True)
        page.screenshot(path=folder / "mcp-ember.png")
    q("#sa-cancel").click()
    expect(q("#dialog")).to_be_hidden()
    assert export() == original, "Import and preview changed the production"

    open_assistant()
    q("#sa-compare").select_option("Ember")
    expect(q("#sa-lines")).to_have_value(drafts["Ember"])
    inspect_key(60)
    q("#sm-value").fill("52")
    q("#sm-preview").click()
    expect(q("#sa-lines")).to_have_value(drafts["Ember"] + "\ncue 7 layer 2 phrase key 3 level 52%")
    q("#sa-apply").click()
    expect(q("#dialog")).to_be_hidden()
    edited = export()
    cue = edited["cues"][6]
    assert cue["arc"]["palette"] == "ember"
    assert cue["layers"][1]["choreography"]["keys"][2]["level"] == .52
    assert edited["fixtures"] == original["fixtures"]
    open_assistant()
    import_packet("Different source show")
    expect(q("[data-load]:disabled")).to_have_count(2)
    q("#sa-cancel").click()
    expect(q("#dialog")).to_be_hidden()
    assert export() == edited, "A stale import changed the edited production"
    q("#undo").click()
    assert export() == original, "One Undo must restore the entire show"
    assert not errors, errors
    print("MCP import, synchronized A/B, cancel, human edit, Apply, stale rejection and one-step Undo passed.")


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit("Usage: smoke_studio_mcp.py <Studio URL> <MCP .versions.json>")
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", headless=True, args=["--mute-audio"])
        page = browser.new_page(viewport={"width": 1520, "height": 920}, reduced_motion="reduce",
                                service_workers="block")
        rehearse(page, sys.argv[1], Path(sys.argv[2]))
        browser.close()
