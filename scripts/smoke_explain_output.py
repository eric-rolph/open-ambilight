"""Check Nightfall optics and a contested strip edit through output review and Undo.

python scripts/smoke_explain_output.py http://127.0.0.1:5284/ [screenshot-directory]
"""
import argparse
import json
import os
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


def rail_show():
    """A recorded conflict. The first two emitters straddle the universe boundary."""
    def cue(key):
        return dict(id=key, name="Red bed", time=0, fade=0, notes="", focus={}, layers=[
            dict(id=key + "-bed", name="Bed", target="all", effect="solid", colors=["#ff0000"] * 3,
                 level=1, speed=1, spread=.62, enabled=True, signal="off", amount=.45, blend="normal",
                 phaser="vocal_ribbons")
        ])

    def playback(slot, priority, color, level):
        key = f"playback-{slot}"
        step = cue(key + "-step")
        step["tracking"] = {"rail": {
            "cell:1:color": dict(value=color, kind="move", owner="operator", protected=True),
            "cell:2:color": dict(value=color, kind="move", owner="operator"),
            "cell:2:level": dict(value=level, kind="move", owner="operator"),
        }}
        return dict(id=key, name=key, slot=slot, steps=[step], mode="manual", beat=1, level=1,
                    attack=0, release=0, blend="replace", motion=False, exclusive=0, trackingPriority=priority)

    rail = dict(id="rail", name="RGB rail", kind="strip", group="center", x=.5, y=.5, depth=.5,
                width=.28, height=.25, rotation=0, enabled=True, ledCount=120, dmxUniverse=72,
                dmxChannel=508, outputTarget="primary", profile="rgb", watts=24, cable=5,
                circuit="Rail", focus="", pan=0, tilt=0)
    return dict(format="open-ambilight/6", name="Contested rail", fixtures=[rail],
                venue=dict(width=22, height=10, depth=9), scenic=False, master=1, bpm=128, duration=10,
                cues=[cue("cue")], levels=dict(truss=1, wings=1, center=1, floor=1, rim=1, ambient=1),
                executors=[playback(5, 80, "#0000ff", .6), playback(3, 40, "#00ff00", .25)],
                take=[dict(at=i, executor=f"playback-{slot}", action="go" if i <= 2 else "off")
                      for i, slot in enumerate([5, 3, 5, 3], start=1)])


def rehearse(page, url, shots):
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.route("https://static.cloudflareinsights.com/**", lambda r: r.abort())
    page.set_default_timeout(25000)
    q = page.locator

    def export():
        with page.expect_download() as download:
            page.keyboard.press("Control+s")
        return json.loads(download.value.path().read_bytes())

    def inspect_layout(name, panel):
        for width in (1520, 390):
            page.set_viewport_size({"width": width, "height": 920})
            for selector in (".sa-heading", panel):
                expect(q(selector)).to_be_visible()
                scroll, client = q(selector).evaluate("e => [e.scrollWidth, e.clientWidth]")
                assert scroll <= client + 1, (name, width, selector, scroll, client)
            if shots:
                page.screenshot(path=shots / f"explain-{name}-{width}.png")
        page.set_viewport_size({"width": 1520, "height": 920})

    # Start from the default URL, without a pinned demo, session or draft.
    page.goto(url, wait_until="domcontentloaded", timeout=45000)
    expect(q("#status")).to_contain_text("400 fixtures", timeout=30000)
    original = export()
    assert [c["id"] for c in original["cues"]] == [f"night-q{i}" for i in range(1, 33)]
    fixture = original["fixtures"][0]["id"]
    page.keyboard.press("Control+k")
    q("#sa-inspect").click()
    q("#why-time").fill("31")
    q("#why-time").press("Enter")
    q("#why-fixture").select_option("1")
    q("#why-attr").select_option("indexedGobo")
    expect(q('#why-result [data-slot="32"]')).to_be_visible(timeout=30000)
    inspect_layout("selector", "#sa-explain")

    command = "cue 7 fixture 1 indexedgobo 3@forward35 only"
    q("#why-value").fill("3@forward35")
    q("#why-draft").click()
    expect(q("#sa-explain")).to_be_hidden()
    expect(q("#sa-lines")).to_have_value(command)
    q("#sa-output").click()
    q('[data-scope="frame"]').click()
    expect(q("#ot-result")).to_contain_text("One seek sample", timeout=30000)
    # One fixture, three changed bytes (selector, drive and fine), one universe.
    expect(q(".ot-summary b")).to_have_text(["1", "3", "1"])
    expect(q(".ot-peak b")).to_have_text("0 → 180")
    inspect_layout("report", "#sa-output-panel")
    q("#ot-result [data-why]").first.click()
    verified = q('#why-result [data-verified="true"]')
    expect(q("#why-original")).to_have_attribute("aria-pressed", "false")
    expect(verified).to_be_visible(timeout=30000)
    proposed = q("#why-result").inner_text()
    inspect_layout("proposed", "#sa-explain")
    q("#why-original").click()
    expect(q("#why-original")).to_have_attribute("aria-pressed", "true")
    expect(verified).to_be_visible(timeout=30000)
    assert q("#why-result").inner_text() != proposed, "The original replay still shows the draft"

    page.keyboard.press("Escape")
    expect(q("#sa-explain")).to_be_hidden()
    expect(q("#ot-result [data-why]").first).to_be_visible()
    page.keyboard.press("Escape")
    expect(q("#sa-output-panel")).to_be_hidden()
    expect(q("#sa-lines")).to_have_value(command)
    q("#sa-apply").click()
    expect(q("#dialog")).to_be_hidden()
    edited = export()
    move = edited["cues"][6]["tracking"][fixture]["indexedGobo"]
    assert move["value"] == "rivale-65:3@forward35" and move["kind"] == "move", move
    assert edited["cues"][7]["tracking"][fixture]["indexedGobo"]["kind"] == "restore"
    assert edited["fixtures"] == original["fixtures"]
    q("#undo").click()
    assert export() == original, "One Undo did not restore the complete show"
    assert not errors, errors
    print("Nightfall inspection, cue-only correction, two verified replays, phone layout, Apply and Undo passed.")

    # Import an in-memory show. The later GO on playback 3 must lose to priority 80.
    rail = rail_show()
    q("button.project").click()
    with page.expect_file_chooser() as picker:
        q("#dialog [data-act=open]").click()
    picker.value.set_files(dict(name="rail.show.json", mimeType="application/json",
                                buffer=json.dumps(rail).encode()))
    expect(q("button.project")).to_have_text(rail["name"])
    expect(q("#dialog")).to_be_hidden()
    before = export()
    page.keyboard.press("Control+k")
    q("#sa-inspect").click()
    q("#why-time").fill("2.5")
    q("#why-time").press("Enter")
    q("#why-attr").select_option("color")

    # A protected operator move cannot even become a draft.
    q("#why-target").select_option("5")
    expect(q("#why-scope")).to_contain_text("protected")
    q("#why-value").fill("#ff0000")
    q("#why-draft").click()
    expect(q("#why-error")).to_contain_text("Protected playback value")
    expect(q("#sa-lines")).to_have_value("")
    expect(q("#sa-apply")).to_be_disabled()

    # An invalid number must not bring back the old LED when the lane changes.
    q("#why-cell").fill("121")
    q("#why-cell").press("Enter")
    q("#why-attr").select_option("level")
    expect(q("#why-status")).to_contain_text("valid emitter")
    expect(q("#why-draft")).to_have_count(0)
    q("#why-attr").select_option("color")
    q("#why-cell").fill("2")
    q("#why-cell").press("Enter")
    expect(q('.why-claim[data-status="winner"]')).to_contain_text("Playback 5 · Step 1")
    expect(q('.why-claim[data-status="overridden"]')).to_contain_text("Playback 3 · Step 1")
    expect(q("#why-target option")).to_have_count(2)
    expect(q("#why-value")).to_have_value("#ff0000")
    q("#why-target").select_option("5")
    expect(q("#why-value")).to_have_value("#0000ff")
    expect(q(".why-meter b")).to_have_text(["0", "0", "153"])
    inspect_layout("playback", "#sa-explain")
    q("#why-value").fill("#ff0000")
    q("#why-draft").click()
    command = "executor 5 step 1 fixture 1 cell 2 color #ff0000 only"
    expect(q("#sa-lines")).to_have_value(command)
    q("#sa-output").click()
    q('[data-scope="frame"]').click()
    expect(q("#ot-result")).to_contain_text("One seek sample")
    expect(q(".ot-peak")).to_contain_text("LED 2")
    # Exactly two bytes changed. Replaying both sides places both on emitter 2.
    expect(q(".ot-summary b")).to_have_text(["1", "2", "1"])
    q("#ot-result [data-why]").first.click()
    expect(verified).to_be_visible()
    expect(q("#why-cell")).to_have_value("2")
    expect(q(".why-meter span:first-child")).to_have_text(["U73.001", "U73.002", "U73.003"])
    expect(q(".why-meter b")).to_have_text(["153", "0", "0"])
    q("#why-original").click()
    expect(verified).to_be_visible()
    expect(q(".why-meter b")).to_have_text(["0", "0", "153"])
    page.keyboard.press("Escape")
    expect(q("#ot-result [data-why]").first).to_be_visible()
    page.keyboard.press("Escape")
    expect(q("#sa-lines")).to_have_value(command)
    q("#sa-apply").click()
    expect(q("#dialog")).to_be_hidden()
    edited = export()

    def moves(show):
        owner = next(x for x in show["executors"] if x["slot"] == 5)
        return owner["steps"][0]["tracking"]["rail"]

    assert moves(edited)["cell:2:color"]["value"] == "#ff0000"
    assert moves(edited)["cell:1:color"]["protected"]
    moves(edited)["cell:2:color"] = moves(before)["cell:2:color"]
    assert edited == before, "Playback correction changed more than LED 2 color"
    q("#undo").click()
    assert export() == before, "Undo did not restore the protected rail and recorded playbacks"
    assert not errors, errors
    print("Playback priority, protected move rejection, emitter-only color change, replay and Undo passed.")

    page.goto(url.rstrip("/") + "/?show=nightfall&mix=showcase&panel=explain&at=31&fixture=1&attr=indexedGobo",
              wait_until="domcontentloaded")
    expect(q('#why-result [data-slot="32"]')).to_be_visible(timeout=30000)
    expect(q("#why-time")).to_have_value("31")
    expect(q("#why-attr")).to_have_value("indexedGobo")
    with page.expect_download() as trace:
        q("#why-save").click()
    details = json.loads(trace.value.path().read_bytes())
    assert details["view"] == "original" and details["cue"] == 7 and details["fixture"] == 1
    assert [c["channel"] for c in details["channels"]] == [32, 33, 34]
    assert not errors, errors
    print("Direct Nightfall inspector and detached JSON trace passed.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("url", nargs="?", default="http://127.0.0.1:5284/")
    parser.add_argument("shots", nargs="?", type=Path, default=os.environ.get("OA_SHOTS"))
    args = parser.parse_args()
    if args.shots:
        args.shots.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", headless=True, args=["--mute-audio"])
        try:
            rehearse(browser.new_page(viewport={"width": 1520, "height": 920}, locale="en-US",
                                      service_workers="block", reduced_motion="reduce"), args.url, args.shots)
        finally:
            browser.close()
