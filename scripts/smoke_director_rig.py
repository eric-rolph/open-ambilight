"""Exercise Director's read-only rig review against Studio with all output disconnected.

python scripts/smoke_director_rig.py http://127.0.0.1:5264/ [private-screenshot-directory]
"""
import json
from pathlib import Path
import sys
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright


def exercise(page, site, folder):
    q = page.locator
    errors = []
    page.on("pageerror", lambda e: errors.append(e.stack))

    def restrict(route):
        request = route.request
        if request.method not in ("GET", "HEAD") or "/api/" in request.url:
            errors.append(request.method + " " + request.url)
            return route.abort()
        if urlsplit(request.url)[:2] == urlsplit(site)[:2]:
            return route.continue_()
        return route.abort()

    page.route("**/*", restrict)
    page.route_web_socket("**/*", lambda ws: errors.append(ws.url))

    def click(action):
        q(f'[data-act="{action}"]:visible').first.click()

    def save(choice=None):
        with page.expect_download() as event:
            page.keyboard.press("Control+s")
            if choice:
                click(choice)
        return json.loads(event.value.path().read_bytes())

    def capture(name):
        if folder:
            page.screenshot(path=folder / (name + ".png"))

    def fit(width, *selectors):
        for key in selectors:
            item = q(key)
            expect(item).to_be_visible()
            box = item.bounding_box()
            assert box and box["x"] >= -1 and box["x"] + box["width"] <= width + 1, (key, box)
            assert item.evaluate("e => e.scrollWidth <= e.clientWidth + 1"), (width, key)

    def inspect(draft, expected, target):
        # No redraft, new cue IDs, optical edits or hardware output on inspection.
        rig.press("Enter")
        expect(q("#eq-impact")).to_be_visible(timeout=30000)
        expect(q("#eq-impact-cue")).to_have_value(str(target))
        expect(q("#eq-impact-summary")).to_be_visible()
        expect(q("#eq-save:visible:enabled")).to_have_count(0)
        expect(q("#eq-score")).to_be_hidden()
        if expected:
            expect(q("#eq-impact-list")).to_be_visible()
        with page.expect_download() as event:
            q("#eq-export").click()
        report = json.loads(event.value.path().read_bytes())
        assert len(report["fixtures"]) == len(draft["fixtures"])
        assert len(report["cues"]) == len(draft["cues"])
        assert [i for i, c in enumerate(report["cues"]) if c["limits"]] == expected
        affected = set()
        for source, returned in zip(draft["cues"], report["cues"]):
            for key in ("time", "name", "arc"):
                assert source.get(key) == returned.get(key), (key, source["name"])
            decision = returned["decision"]
            assert not any(decision.get(k) for k in ("light", "pixels", "effect", "optics")), decision
            for limit in returned["limits"]:
                index = limit["layer"] - 1
                assert 0 <= index < len(source["layers"])
                layer = source["layers"][index]
                assert layer["enabled"] and layer["name"] == limit["name"]
                for unit in limit["fixtures"]:
                    assert 1 <= unit <= len(draft["fixtures"])
                    fixture = draft["fixtures"][unit - 1]
                    assert fixture["enabled"]
                    if "mask" in layer:
                        assert fixture["id"] in layer["mask"]
                    else:
                        assert layer["target"] in ("all", fixture["group"])
                    affected.add(unit)
        assert bool(affected) == bool(expected)
        print("Rig review", len(draft["fixtures"]), "fixtures,", len(expected),
              "flagged cues,", len(affected), "affected fixtures", flush=True)
        return report

    def generate(show):
        page.goto(site + "?show=" + show, wait_until="domcontentloaded", timeout=45000)
        expect(q("#top .find-tools")).to_be_visible()
        if q("#play").get_attribute("title").startswith("Pause"):
            q("#play").click()
        original = save()
        click("conduct")
        expect(q("#director-state .ready")).to_be_visible(timeout=30000)
        click("aiWrite")
        expect(rig).to_be_enabled(timeout=30000)
        generated = save("draftPrimary")
        assert generated["fixtures"] == original["fixtures"]
        assert generated["cues"] != original["cues"]
        return original, generated

    def close_and_compare():
        page.keyboard.press("Escape")
        expect(q("#dialog")).to_be_hidden()
        expect(q("#studio")).to_have_attribute("data-mode", "conduct")
        assert save("draftPrimary") == draft
        assert save("draftAlternative") == original

    rig = q("#director-rig")
    original, draft = generate("nightfall&mix=redrocks&at=17")
    assert len(draft["fixtures"]) == 400 and len(draft["cues"]) == 32
    flags = q("#looks .dir-cue:has(.dir-rig-flag)")
    flagged = flags.evaluate_all("nodes => nodes.map(n => +n.dataset.act.split(':')[1])")
    assert any(i > 0 for i in flagged)
    expect(q("#director-rig-count")).to_contain_text(f"Limits in {len(flagged)} cue")
    for width in (320, 390, 768, 980, 1440):
        page.set_viewport_size({"width": width, "height": 900})
        if not rig.is_visible():
            click("left")
        rig.scroll_into_view_if_needed()
        fit(width, "#director-rig", "#director-rig-count", ".director-actions")
        if width in (320, 1440):
            capture(f"director-{width}")
        if q("#mobile").is_visible():
            click("closePanels")
    target = next(i for i in flagged if i >= 1)
    q(f'#looks [data-act="aiSeek:{target}"]').click()
    expect(q(f'#score-clips [data-act="aiSeek:{target}"].selected')).to_have_count(1)
    report = inspect(draft, flagged, target)
    assert report["cues"][target]["limits"]
    capture("director-impact")
    expect(q("#eq-impact-edit")).to_be_hidden()
    expect(q("#eq-impact-note")).to_contain_text("Studio cue ")
    q("#eq-score-tab").click()
    expect(q("#eq-graph button")).to_have_count(len(draft["cues"]), timeout=30000)
    q("#eq-impact-tab").click()
    expect(q("#eq-impact-note")).to_contain_text("Director cue ")
    expect(q("#eq-impact-note")).to_contain_text("Proposed score cue ")
    close_and_compare()
    print("PASS targeted Director inspection left the draft and saved show intact.", flush=True)

    # Independent strip case must not inherit the touring rig's warning badges.
    original, draft = generate("strip")
    assert len(draft["fixtures"]) == 1 and draft["fixtures"][0]["ledCount"] == 120
    expect(q("#director-rig-count")).to_have_text("No layer limits found")
    expect(flags).to_have_count(0)
    q('#looks [data-act="aiSeek:0"]').click()
    page.set_viewport_size({"width": 390, "height": 844})
    if not rig.is_visible():
        click("left")
    inspect(draft, [], 0)
    fit(390, "#dialog", "#eq-impact", "#eq-impact-cue")
    capture("director-strip")
    page.set_viewport_size({"width": 1440, "height": 900})
    close_and_compare()
    assert not errors, errors
    print("PASS strip, responsive layout, keyboard review and no output.", flush=True)


if __name__ == "__main__":
    if not __debug__:
        raise SystemExit("Run with Python assertions enabled.")
    base = sys.argv[1].rstrip("/") + "/"
    out = Path(sys.argv[2]) if len(sys.argv) > 2 else None
    if out:
        out.mkdir(exist_ok=True, parents=True)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", headless=True, args=["--mute-audio"])
        try:
            page = browser.new_page(viewport={"width": 1440, "height": 900}, service_workers="block",
                                    reduced_motion="reduce", accept_downloads=True)
            page.set_default_timeout(15000)
            exercise(page, base, out)
        except Exception:
            if out:
                page.screenshot(path=out / "error.png")
            raise
        finally:
            browser.close()
