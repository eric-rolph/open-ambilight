"""Select artist preferences locally, compare rendered frames, apply and undo."""
import json
import os
import sys
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


def check(page, url, example):
    folder = os.environ.get("OA_SHOTS")
    if folder:
        Path(folder).mkdir(parents=True, exist_ok=True)

    def shot(name):
        if folder:
            page.screenshot(path=Path(folder) / (name + ".png"))

    def export():
        with page.expect_download() as download:
            page.keyboard.press("Control+s")
        return json.loads(download.value.path().read_bytes())

    def upload(name, contents):
        q("#aq-file").set_input_files(dict(name=name, mimeType="application/json", buffer=contents))

    q = page.locator
    errors, shares = [], []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("request", lambda r: shares.append(r.url) if r.method == "POST" else None)
    page.route("https://static.cloudflareinsights.com/**", lambda r: r.abort())
    page.set_default_timeout(30000)
    expect.set_options(timeout=30000)
    try:
        page.goto(url, wait_until="domcontentloaded")
        expect(q("#status")).to_contain_text("400 fixtures")
        original = export()
        page.keyboard.press("Control+k")
        steps = q("#sa-lines")
        prior = "cue 28 arc lock"
        steps.fill(prior)
        q("#sa-review").click()
        expect(q("#sa-apply")).to_be_enabled()
        q("#sa-artist").click()
        accept = q("#aq-accept")
        expect(q("#aq-profile option:checked")).to_have_text("Nightfall Orchid (example)")
        expect(accept).to_be_enabled()
        expect(q('[data-aq-cue="28"]')).to_be_disabled()
        upload("broken.json", b"{")
        expect(q("#aq-status")).to_contain_text("valid artist JSON")
        expect(accept).to_be_disabled()
        q("#aq-clear-cues").click()
        cue = q('[data-aq-cue="23"]')
        cue.check()
        upload("Orchid.json", example)
        expect(q("#aq-profile option:checked")).to_have_text("Orchid.json")
        expect(cue).to_be_checked()
        expect(q("#aq-selected")).to_have_text("1")
        q("#aq-profile").select_option(label="Nightfall Orchid (example)")
        expect(cue).to_be_checked()
        q("#aq-clear-fields").click()
        expect(accept).to_be_disabled()
        q("#aq-surface").select_option("matrix")
        for field in ["palette", "pattern", "optic"]:
            q('[data-aq-field="' + field + '"]').check()
        expect(accept).to_be_enabled()
        for text in ["Orbit", "Orchid", "Linear prism", "Restore at cue 24"]:
            expect(q("#aq-review")).to_contain_text(text)
        expect(q("#aq-status")).to_contain_text("3/24 steps")
        shot("selection")
        q("#aq-compare").click()
        expect(q("#fr-go")).to_be_enabled(timeout=90000)
        expect(q("#fr-message")).to_be_hidden()
        expect(q("#fr-wall")).to_have_value("patch")
        instant = float(q("#fr-scrub").input_value())
        assert original["cues"][22]["time"] <= instant < original["cues"][23]["time"]
        q('#fr-modes [data-mode="pair"]').click()
        frames = q("#fr-images canvas")
        expect(frames).to_have_count(2)
        assert frames.evaluate_all("els => els[0].toDataURL() !== els[1].toDataURL()")
        shot("comparison")
        q("#fr-close").click()
        expect(steps).to_have_value(prior)
        accept.click()
        proposal = prior + "\ncue 23 arc artist orchid\ncue 23 design artist matrix pattern orbit optic fan"
        expect(steps).to_have_value(proposal)
        expect(q("#undo")).to_be_disabled()
        q("#sa-restore").click()
        expect(steps).to_have_value(prior)
        q("#sa-redo").click()
        expect(steps).to_have_value(proposal)
        q("#sa-apply").click()
        expect(q("#dialog")).to_be_hidden()
        saved = export()
        assert saved["fixtures"] == original["fixtures"]
        assert [i+1 for i, c in enumerate(saved["cues"]) if c != original["cues"][i]] == [23, 24, 28]
        cue, restore = saved["cues"][22:24]
        assert cue["arc"]["palette"] == "orchid" and saved["cues"][27]["arc"]["locked"]
        assert cue["pixels"]["pattern"] == "orbit"
        assert len(cue["tracking"]) == 168
        for fixture, row in cue["tracking"].items():
            for key, move in row.items():
                assert move["owner"] == "assistant" and move["kind"] == "move"
                assert restore["tracking"][fixture][key]["kind"] == "restore"
        q("#undo").click()
        assert export() == original
        q("#redo").click()
        assert export() == saved
        assert not errors and not shares, (errors, shares)
        print("Local import, held selection, lock, comparison, 168 moves and restores, draft history, apply, undo and redo passed.")
    except Exception:
        print("Browser errors", errors)
        for selector in ["#aq-status", "#sa-lines", "#fr-message", "#sa-ready"]:
            if q(selector).count():
                print(selector, q(selector).evaluate("el => el.value || el.textContent")[:250])
        shot("error")
        raise


if __name__ == "__main__":
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", headless=True, args=["--mute-audio"])
        try:
            page = browser.new_page(viewport={"width": 1490, "height": 920},
                                    reduced_motion="reduce", service_workers="block")
            profile = Path(__file__).resolve().parents[1] / "src/studio/nightfallOrchid.json"
            check(page, sys.argv[1], profile.read_bytes())
        finally:
            browser.close()
