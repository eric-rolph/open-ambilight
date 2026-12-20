"""Inspect the lab using isolated Chrome and a local JSON baseline, without hardware."""
import json
import sys
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

base = sys.argv[1].rstrip("/") + "/"
address = urlsplit(base)
if (not __debug__ or address.scheme not in ("http", "https") or address.username is not None
        or address.hostname not in ("localhost", "127.0.0.1", "::1") or address.query or address.fragment):
    raise SystemExit("Use a loopback Studio preview with Python assertions enabled.")
url = base + "?show=nightfall&mix=redrocks&panel=lab"
out = Path(sys.argv[2])
out.mkdir(parents=True, exist_ok=True)
with sync_playwright() as pw:
    browser = pw.chromium.launch(channel="chrome", headless=True, args=["--mute-audio"])
    page = browser.new_page(viewport={"width": 1440, "height": 990}, service_workers="block")
    errors = []
    page.on("pageerror", lambda e: errors.append(e.stack))
    page.context.route("**/*", lambda r: r.continue_() if (
        r.request.method in ("GET", "HEAD") and r.request.url.startswith(base)
        and "/api/" not in r.request.url) else r.abort())
    page.context.route_web_socket("**/*", lambda ws: ws.on_message(lambda _: None))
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
        start = q("#rl-at").input_value()
        q('#rl [data-tab="timing"]').click()
        expect(q("#rl-design")).to_have_count(0)
        expect(q("#rl-rehearse")).to_have_count(0)
        q("#rl-cycle").select_option("1")
        expect(q("#rl-cycle")).to_be_focused()
        expect(q("#rl-at")).to_have_value(start)
        q("#rl-bytes summary").click()
        expect(q(".rl-bytes b")).to_have_count(360)
        expect(q(".rl-bytes small").first).to_have_text("1.001")
        expect(q(".rl-bytes small").last).to_have_text("1.360")
        shot("strip-timing")
        q('#rl [data-tab="cues"]').click()
        q('#rl tr[data-cue="2"]').press("Enter")
        expect(q('#rl tr[data-cue="2"]')).to_be_focused()
        expect(q("#rl-at")).to_have_value(start)
        q("#rl-baseline").set_input_files(str(out / "strip-browser.json"))
        expect(q("#rl-compare")).to_contain_text("fingerprints match")
        expect(q("#rl-compare")).to_contain_text("Cycles over 25 ms")
        q("#rl-startup").select_option("cold")
        q("#rl-kind").select_option("none")
        q("#rl-go").click()
        done()
        expect(q("#rl-compare")).to_contain_text("fingerprints match")
        assert strip["result"]["preparationFrames"] == 24
        assert save("strip-cold")["result"]["preparationFrames"] == 0
        q("#rl-startup").select_option("prepared")
        q("#rl-rig").select_option("current")
        q("#rl-kind").select_option("auto")
        q("#rl-go").click()
        done()
        shot("trace")
        report = save("nightfall-browser")
        assert report["result"]["frames"] == 7309 and report["result"]["universes"] == 101
        assert len(report["music"]) == 8 and not any(m["issue"] for m in report["music"])
        assert all(f["affected"] and f["rejoinedMs"] for f in report["failures"])
        timing = report["result"]["timing"]
        assert timing["slowest"]["totalMs"] == report["worst"]
        assert timing["readyOver"] <= report["result"]["overBudget"]
        assert "frames" not in report
        def check_sample(cycle):
            ms = cycle["atMs"]
            expect(q("#rl-cycle")).to_have_value(str(cycle["cue"] - 1))
            expect(q(".rl-caption strong")).to_have_text(f"{ms//60000:02}:{ms//1000%60:02}.{ms%1000:03}")
            assert abs(cycle["totalMs"]-sum(cycle[k] for k in ("renderMs","encodeMs","decodeMs","checkMs"))) < 1e-6
            expect(q("#rl-full")).to_be_visible()
            expect(q('#rl-viewport > div')).to_have_attribute('data-at', str(ms))
            assert q('#rl-viewport canvas:visible').first.evaluate("c => c.width > 0 && c.height > 0")
        assert report["result"]["preparationFrames"] == 24
        q("#rl-coverage").click()
        expect(q("#rl-main")).to_contain_text("2,280 slots stay off")
        q("#rl-worst").click()
        check_sample(timing["slowest"])
        shot("timing")
        stage = q('#rl-gl').element_handle()
        for i in range(22):
            q("#rl-cycle").select_option(str(i))
            check_sample(timing["byCue"][i])
        assert stage.evaluate("c => c === document.querySelector('#rl-gl')")
        assert page.evaluate("() => document.querySelector('#stage-gpu').hidden || !document.querySelector('#stage-gpu').getContext('webgl2').isContextLost()")
        q("#rl-ready").click()
        check_sample(timing["slowestReady"])
        q("#rl-cycle").select_option("6")
        check_sample(timing["byCue"][6])
        q("#rl-bytes summary").click()
        q("#rl-fixture").select_option("399")
        expect(q(".rl-bytes b").first).to_be_visible()
        expect(q("#rl-save")).to_be_visible()
        q("#rl-cycle").select_option("7")
        expect(q("#rl-fixture")).to_have_value("399")
        expect(q("#rl-bytes")).to_have_attribute("open", "")
        q("#rl-cycle").select_option("6")
        expect(q("#rl-fixture")).to_have_value("399")
        shot("channels")
        q('#rl [data-cue="6"]').first.click()
        expect(q("#rl-main")).to_contain_text("7 ·")
        for tab in ("music", "faults", "gear", "bench", "cues"):
            q(f'#rl [data-tab="{tab}"]').click()
            if tab != "cues":
                shot(tab)
        page.set_viewport_size({"width": 390, "height": 844})
        q("#rl-svg").scroll_into_view_if_needed()
        shot("mobile")
        q("#rl-inspect").click()
        expect(q("#rl-cycle")).to_have_value("6")
        expect(q("#rl-fixture")).to_have_value("399")
        q('#rl-main').evaluate("el => el.scrollIntoView({block:'start'})")
        shot("mobile-timing")
        for width in [320, 768, 1024, 390]:
            page.set_viewport_size({"width": width, "height": 844})
            expect(q('#rl-viewport')).to_be_visible()
            shot(f'timing-{width}')
        expect(q("#rl-design")).to_be_visible()
        q("#rl-design").click()
        expect(q("#dialog")).not_to_be_visible()
        expect(q('#studio[data-mode="design"]')).to_be_visible()
        expect(q("#toast")).to_contain_text(str(timing["byCue"][6]["atMs"]) + " ms")
        ms = timing["byCue"][6]["atMs"]
        page.wait_for_function('''t => {
          const [m,s] = document.querySelector('#time').textContent.split(':').map(Number)
          return Math.abs(60000*m+1000*s-t) < 11
        }''', arg=ms)
        expect(q('#top .output')).to_contain_text("Preview")
        expect(q('#transport [data-act="play"]')).to_be_visible()
        shot("design")

        # A separate current show exercises the other exit without rerunning the full tour.
        page.set_viewport_size({"width": 1440, "height": 990})
        page.goto(base + "?show=sandstone&panel=lab", timeout=45000, wait_until="domcontentloaded")
        expect(q("#rl-count")).to_contain_text("88 fixtures", timeout=30000)
        q("#rl-go").click()
        done()
        second = save("sandstone-browser")
        q('#rl [data-tab="timing"]').click()
        q("#rl-cycle").select_option("1")
        q("#rl-bytes summary").click()
        q("#rl-fixture").select_option("87")
        expect(q(".rl-bytes small").first).to_have_text("2.185")
        at = second["result"]["timing"]["byCue"][1]["atMs"]
        assert at > 0
        q("#rl-rehearse").click()
        desk = q("#dialog.wd-desk[open]")
        expect(desk).to_have_attribute("data-state", "ready", timeout=30000)
        expect(desk).to_have_attribute("data-output", "preview")
        expect(desk).to_have_attribute("data-blackout", "true")
        expect(desk).to_have_attribute("data-cue", "2")
        expect(q("#wdClock")).to_have_value("40")
        expect(q("#wdUniverse option:checked")).to_have_text("Universe 2")
        assert abs(float(desk.get_attribute("data-time")) * 1000 - at) < .001
        expect(q("#wdGo")).to_be_enabled()
        shot("rehearsal")
        q("#wdClose").click()
        expect(desk).to_have_count(0)
        assert not errors, errors
        print("Passed cancel, comparison, slot injection, Nightfall, music, faults, gear, timing stages, stored receiver frames, channel inspection, narrow layout, return to Design and 40 Hz rehearsal handoff", flush=True)
    except Exception:
        page.screenshot(path=str(out / "error.png"))
        print(errors, page.locator("#rl-feedback").all_text_contents(), flush=True)
        raise
    finally:
        browser.close()
