"""Inspect the lab using isolated Chrome and a local JSON baseline, without hardware."""
import json
import sys
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

url = sys.argv[1].rstrip("/") + "/?show=nightfall&mix=redrocks&panel=lab"
out = Path(sys.argv[2])
out.mkdir(parents=True, exist_ok=True)
with sync_playwright() as pw:
    browser = pw.chromium.launch(channel="chrome", headless=True, args=["--mute-audio"])
    page = browser.new_page(viewport={"width": 1440, "height": 990}, service_workers="block")
    errors = []
    page.on("pageerror", lambda e: errors.append(e.stack))
    page.route("https://static.cloudflareinsights.com/**", lambda r: r.abort())
    page.on("request", lambda r: errors.append(r.url) if r.method == "POST" else None)
    page.goto(url, timeout=45000, wait_until="domcontentloaded")
    q = page.locator

    def shot(name):
        page.screenshot(path=str(out / (name + ".png")))
        assert q("#dialog").evaluate("d => d.scrollWidth <= d.clientWidth+1"), name

    def done():
        expect(q("#rl-save")).to_be_visible(timeout=210000)

    def save(name):
        with page.expect_download() as d:
            q("#rl-save").click()
        path = out / (name + ".json")
        d.value.save_as(path)
        report = json.loads(path.read_text(encoding="utf-8"))
        assert not report["flags"], report["flags"]
        return report

    try:
        expect(q("#rl-count")).to_contain_text("400 fixtures", timeout=30000)
        shot("setup")
        q("#rl-go").click()
        q("#rl-go").click()
        expect(q("#rl-feedback")).to_contain_text("cancelled")
        q("#rl-rig").select_option("strip120")
        q("#rl-kind").select_option("channel")
        q("#rl-byte").fill("255")
        q("#rl-go").click()
        done()
        strip = save("strip-browser")
        assert strip["failures"][0]["affected"] == 1
        shot("strip-fault")
        q("#rl-baseline").set_input_files(str(out / "strip-browser.json"))
        expect(q("#rl-compare")).to_contain_text("fingerprints match")
        q("#rl-kind").select_option("none")
        q("#rl-go").click()
        done()
        expect(q("#rl-compare")).to_contain_text("fingerprints match")
        q("#rl-rig").select_option("current")
        q("#rl-kind").select_option("auto")
        q("#rl-go").click()
        done()
        shot("trace")
        report = save("nightfall-browser")
        assert report["result"]["frames"] == 7309 and report["result"]["universes"] == 101
        assert len(report["music"]) == 8 and not any(m["issue"] for m in report["music"])
        assert all(f["affected"] and f["rejoinedMs"] for f in report["failures"])
        q('#rl [data-cue="6"]').first.click()
        expect(q("#rl-main")).to_contain_text("7 ·")
        for tab in ("music", "faults", "gear", "bench", "cues"):
            q(f'#rl [data-tab="{tab}"]').click()
            if tab != "cues":
                shot(tab)
        page.set_viewport_size({"width": 390, "height": 844})
        q("#rl-svg").scroll_into_view_if_needed()
        shot("mobile")
        q("#dialog .bar button").first.click()
        expect(q("#rl")).not_to_be_visible()
        assert not errors, errors
        print("Passed cancel, comparison, slot injection, Nightfall, music, faults, gear and narrow layout", flush=True)
    except Exception:
        page.screenshot(path=str(out / "error.png"))
        print(errors, page.locator("#rl-feedback").all_text_contents(), flush=True)
        raise
    finally:
        browser.close()
