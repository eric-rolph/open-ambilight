"""Exercise Reference studio in muted Chrome. No reference media is distributed."""

import json
import os
import sys
from pathlib import Path
from statistics import mean
from playwright.sync_api import expect, sync_playwright

url = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:5191/"
folder = os.getenv("REFERENCE_RESULTS")
out = Path(folder) if folder else None
if out:
    out.mkdir(exist_ok=True, parents=True)
with sync_playwright() as pw:
    args = ["--mute-audio"]
    amd = "--amd" in sys.argv
    offline = "--offline" in sys.argv
    if amd:
        args += [
            "--enable-gpu",
            "--disable-software-rasterizer",
            "--force-low-power-gpu",
            "--use-angle=vulkan",
        ]
    b = pw.chromium.launch(
        channel="chrome",
        headless=True,
        args=args,
        env={**os.environ, "VK_LOADER_DRIVERS_SELECT": "*amd-vulkan64.json"}
        if amd
        else None,
    )
    p = b.new_page(
        viewport={"width": 1540, "height": 960},
        service_workers="allow" if offline else "block",
    )
    p.set_default_timeout(15000)
    errors = []
    p.on("pageerror", lambda e: (errors.append(e), print(e)))
    p.on("dialog", lambda d: d.accept())

    def el(id):
        return p.locator("#" + id)

    def click(id):
        el(id).click()

    def shot(name):
        if out:
            p.screenshot(path=str(out / (name + ".png")))

    def load(key):
        p.goto(url + "?show=reference&study=" + key, timeout=45000)
        expect(el("rf-study")).to_have_value(key, timeout=20000)
        p.wait_for_timeout(550)

    def read(id, filename=None):
        with p.expect_download() as dl:
            click(id)
        data = dl.value.path().read_text(encoding="utf-8-sig")
        if filename and out:
            (out / filename).write_text(data, encoding="utf-8")
        return json.loads(data)

    def wait(seconds=50):
        expect(el("rf-stop")).to_be_hidden(timeout=seconds * 1000)
        print(el("cm-status").inner_text(), flush=True)

    def fill(key, val):
        el(key).fill(str(val))
        el(key).press("Tab")

    def gpu():
        name = p.evaluate("""()=>{const gl=document.querySelector('#stage-gpu')?.getContext('webgl2');
            return gl?.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL)||''}""")
        print(name, flush=True)
        if amd:
            assert "AMD" in name and "Vulkan" in name

    load("cabin")
    if offline:
        p.evaluate("navigator.serviceWorker.ready.then(() => true)")
        p.context.set_offline(True)
        p.reload()
        expect(el("rf-study")).to_have_value("cabin")
        p.wait_for_timeout(800)
    gpu()
    shot("studio")
    rows = []
    for key in ["cabin", "towers", "halo", "backlight", "play"]:
        if key != "cabin":
            load(key)
        click("rf-fit")
        wait()
        p.wait_for_timeout(300)
        shot("fit-" + key)
        click("rf-file")
        d = read("rf-report", key + ".comparison.json")
        assert d["key"] == key
        frames = d["frames"]
        assert sum("transition" in f for f in frames) == sum(
            not f["cut"] for f in frames[1:]
        )
        for i, f in enumerate(frames):
            assert f["afterGap"]["loss"] <= f["draftGap"]["loss"] + 1e-8
            assert ("transition" in f) == (i > 0 and not f["cut"])
            if "transition" in f:
                edge = f["transition"]
                assert edge["after"]["loss"] <= edge["draft"]["loss"] + 1e-8
            if amd:
                assert f["renderer"] == "WebGL 2"
        print(
            key,
            len(frames),
            frames[0]["size"],
            [
                round(mean(f[k]["loss"] for f in frames), 4)
                for k in ("baselineGap", "draftGap", "afterGap")
            ],
            flush=True,
        )
        misses = [j for j, f in enumerate(frames) if 'transition' in f and
                  f['transition']['after']['loss'] > f['transition']['before']['loss'] + 1e-8]
        if misses:
            expect(el('rf-exceptions')).to_be_visible()
            p.locator('#rf-tiles [data-rf="0"]').click()
            for j in misses + misses[:1]:
                click('rf-next-edge')
                expect(el('rf-pair-detail')).to_contain_text(frames[j]['label'])
                expect(el('rf-evidence')).to_contain_text('Into this look')
                expect(p.locator(f'#rf-tiles [data-rf="{j}"]')).to_have_attribute('aria-pressed', 'true')
            shot('review-' + key)
        else:
            expect(el('rf-exceptions')).to_be_hidden()
        rows.append(d)
        score = read("rf-export", key + ".reference.json")
        show = read("cm-download", key + ".show.json")
        assert len(score["study"]["frames"]) == len(frames)
        assert len(show["cues"]) >= len(frames)
        if out:
            (out / "results.json").write_text(
                json.dumps(rows, ensure_ascii=False), encoding="utf-8"
            )
    assert len([f for d in rows for f in d["frames"]]) == 42
    assert not errors

    def scrub(n):
        el("cm-scrub").evaluate(
            "(e,t)=>{e.value=t;e.dispatchEvent(new Event('input',{bubbles:true}))}", n
        )
        p.wait_for_timeout(300)

    def go(k):
        p.locator('[data-act="' + k + '"]:visible').first.click()

    def project():
        go("project")
        with p.expect_download() as dl:
            go("save")
        if el("dialog").is_visible():
            p.keyboard.press("Escape")
        return json.loads(dl.value.path().read_text(encoding="utf-8-sig"))

    click("rf-measure")
    wait()
    verified = read("rf-report")
    deltas = [
        abs(a["afterGap"]["loss"] - b["afterGap"]["loss"])
        for a, b in zip(frames, verified["frames"])
    ]
    print("Maximum fit drift", max(deltas))
    assert max(deltas) < 0.01
    click("rf-look")
    click("rf-lock")
    initial = el("rf-zoom").input_value()
    click("rf-ai")
    click("rf-wide")
    wait()
    assert p.locator("[data-proposal]").count() == len(frames) - 1
    click("rf-review")
    wait()
    assert p.locator("[data-audition]").count() == len(frames) - 1
    p.locator("[data-proposal]").first.check()
    click("rf-accept")
    click("cm-prev")
    assert el("rf-zoom").input_value() == initial
    click("cm-undo")
    click("cm-redo")
    fill("rf-name", "Broadway test cue")
    fill("rf-contrast", 2.5)
    click("rf-file")
    saved = read("rf-export")
    assert saved["study"]["frames"][0]["label"] == "Broadway test cue"
    assert saved["study"]["frames"][0]["contrast"] == 2.5
    el("rf-json").set_input_files(
        {
            "name": "score.json",
            "mimeType": "application/json",
            "buffer": json.dumps(saved).encode(),
        }
    )
    wait()
    saved["study"].pop("url", None)
    assert read("rf-export") == saved
    click("rf-look")
    click("cm-play")
    p.wait_for_timeout(200)
    click("cm-play")
    assert el("cm-scrub").evaluate("n=>+n.value") > 0
    for w, h in [(1280, 720), (920, 760), (735, 890), (375, 812), (320, 690)]:
        p.set_viewport_size({"width": w, "height": h})
        p.wait_for_timeout(180)
        if w in (375, 320):
            shot("mobile" + str(w))
        for name in [
            ".cm-side",
            ".cm-head",
            ".cm-transport",
            ".cm-tabs",
            ".cm-scroll",
            ".rf-dock",
            "#rf-results",
        ]:
            delta = p.locator(name).evaluate("e=>e.scrollWidth-e.clientWidth")
            assert delta <= 1, (w, name, delta)
    p.set_viewport_size({"width": 1540, "height": 960})
    p.wait_for_timeout(200)
    revised = read("cm-download")
    click("cm-save")
    expect(el("dialog")).to_be_hidden()

    def reopen_score():
        go("project")
        p.locator('[data-phase="program"]').click()
        go("reference")
        expect(el("rf-study")).to_have_value("saved-0")
        click("rf-file")
        expect(el("rf-start")).to_be_disabled()
        expect(el("rf-copy")).to_be_visible()
        assert read("rf-export") == saved

    applied = project()
    assert applied["cues"] == revised["cues"]
    assert applied["referencePassages"] == revised["referencePassages"]
    reopen_score()
    assert read("cm-download") == applied
    click("cm-close")
    go("undo")
    assert project()["cues"][0]["name"] != "Broadway test cue"

    # Simulate a native edit between projects. Verify the score, stable cue
    # identities, the operator's notes and a lock survive the next AI pass.
    revised["cues"][0]["notes"] = "Check followspot pickup"
    go("project")
    with p.expect_file_chooser() as files:
        go("open")
    files.value.set_files(
        dict(
            name="revival.show.json",
            mimeType="application/json",
            buffer=json.dumps(revised).encode(),
        )
    )
    p.wait_for_timeout(400)
    if el("dialog").is_visible():
        p.keyboard.press("Escape")
    reopen_score()
    assert read("cm-download")["cues"] == revised["cues"]
    shot("reopen")
    click("rf-ai")
    click("rf-still")
    wait()
    assert p.locator("[data-proposal]").count() == len(frames) - 1
    p.locator("[data-proposal]").first.check()
    click("rf-accept")
    expect(el("rf-name")).to_be_visible()
    fill("rf-name", "Revised after reopening")
    updated = read("cm-download")
    assert updated["cues"][0] == revised["cues"][0]
    assert [c["id"] for c in updated["cues"]] == [c["id"] for c in revised["cues"]]
    assert updated["cues"][1]["name"] == "Revised after reopening"
    click("rf-file")
    click("rf-embed")
    assert "referencePassages" not in read("cm-download")
    expect(el("rf-replace")).to_be_visible()
    click("rf-embed")
    click("rf-copy")
    expect(el("rf-start")).to_be_enabled()
    el("rf-study").select_option("saved-0")
    assert read("cm-download")["cues"] == revised["cues"]
    click("cm-close")
    print(
        "Embedded score, native file reload, AI revision, lock and operator edit passed."
    )
    load("cabin")
    click("rf-fades")
    print("stats", el("rf-counts").inner_text())
    click("rf-fit-fades")
    wait()
    print("result", el("rf-evolution").inner_text())
    click("rf-worst")
    shot("flow")
    click("rf-file")
    first = read("rf-report", "continuity.json")
    assert len(first["between"]) == 16
    for f in first["between"]:
        assert f["safe"] or f["draft"] == f["after"]
    click("rf-fades")
    el("rf-point").evaluate("""el=>{el.value=2;el.dispatchEvent(new Event('input'))}""")
    click("rf-add-key")
    assert el("rf-count").inner_text() == "8"
    fill("rf-fade", 0.09)
    el("rf-curve").select_option("smooth")
    el("rf-wave").select_option("edges")
    fill("rf-stagger", 40)
    click("rf-run-fade")
    p.wait_for_timeout(510)
    assert el("cm-time").inner_text() == el("rf-arrival").inner_text().split(" · ")[-1]
    show = read("cm-download")
    transition = next(
        c["transition"]
        for c in show["cues"]
        if c["name"] == el("rf-name").input_value()
    )
    assert transition["order"] == "edges" and transition["stagger"] == 0.4
    click("rf-fades")
    el("rf-view").select_option("detail")
    click("rf-boundary")
    click("rf-file")
    score = read("rf-export")
    assert (
        score["study"]["points"][2]["cut"]
        and score["study"]["points"][2]["view"] == "detail"
    )
    click("rf-fades")
    p.set_viewport_size({"width": 375, "height": 812})
    shot("flowmobile")
    p.set_viewport_size({"width": 1540, "height": 960})

    load("towers")
    click("rf-fades")
    expect(el("rf-fit-fades")).to_be_disabled()
    click("rf-audit")
    wait()
    click("rf-file")
    assert len(read("rf-report")["between"]) == 9
    click("rf-fit")
    click("rf-stop")
    wait()
    expect(el("cm-undo")).to_be_disabled()
    clip = os.getenv("REFERENCE_TEST_CLIP")
    if clip:
        el("rf-media").set_input_files(clip)
        wait()
        expect(el("rf-study")).to_have_value("measured")
        fill("rf-width", 80)
        fill("rf-left", 10)
        el("rf-cuts").uncheck()
        click("rf-scan")
        wait()
        assert el("rf-count").inner_text() == "8"
        scrub(0.31)
        click("rf-pin")
        wait()
        assert el("rf-count").inner_text() == "9"
        shot("video")
        click("rf-file")
        video = read("rf-export")
        assert "blob:" not in json.dumps(video) and Path(clip).name not in json.dumps(
            video
        )
        assert (
            el("rf-movie")
            .locator("video")
            .evaluate("v=>v.muted && v.videoWidth===3840")
        )
    # A locally generated still exercises browser decoding without any network.
    frame = p.locator("#rf-frame").screenshot()
    el("rf-media").set_input_files(
        {"name": "still.png", "mimeType": "image/png", "buffer": frame}
    )
    wait()
    expect(el("rf-study")).to_have_value("measured")
    click("rf-scan")
    wait()
    assert el("rf-count").inner_text() == "1"
    assert not errors
    p.set_viewport_size({"width": 1540, "height": 960})
    load("cabin")
    p.locator('#cm-rail [data-rf="2"]').click()
    click("rf-lock")
    original = read("cm-download")
    click("rf-ai")
    click("rf-color-mode")
    click("rf-current")
    expect(el("rf-color-plan")).to_be_disabled()
    click("rf-all")
    el("rf-first").select_option("1")
    el("rf-last").select_option("4")
    expect(el("rf-scope")).to_have_text("3 editable looks · 1 locked · Brightest 02")
    el("rf-recipe").select_option("rainbow")
    shot("color-panel")
    if "--model" in sys.argv:
        expect(el("rf-color-ai")).to_be_visible()
        click("rf-all")
        el("rf-color-brief").fill(
            "Open in midnight blue, build to gold at the brightest look, then return to blue."
        )
        with p.expect_response(
            "http://127.0.0.1:5193/api/direct", timeout=165000
        ) as result:
            click("rf-color-ai")
        wait(170)
        assert result.value.ok
        story = result.value.json()["colors"]
        assert [row["n"] for row in story if row["choice"] == "gold"] == [2]
        assert story[0]["choice"] == "midnight" and story[-1]["choice"] == "blue"
        assert all(row["n"] != 3 for row in story)
        click("rf-dismiss")
        el("rf-first").select_option("1")
        el("rf-last").select_option("4")
        el("rf-color-brief").fill("Look 2 blue, look 4 amber, look 5 gold")
        with p.expect_response(
            "http://127.0.0.1:5193/api/direct", timeout=165000
        ) as result:
            click("rf-color-ai")
        wait(170)
        assert result.value.ok
        data = result.value.json()
        assert [(v["n"], v["choice"]) for v in data["colors"]] == [
            (2, "blue"),
            (4, "amber"),
            (5, "gold"),
        ]
        print("Model choices", data["colors"])
    else:
        click("rf-color-plan")
    expect(p.locator("[data-proposal]")).to_have_count(3)
    expect(p.locator('[data-proposal="2"]')).to_have_count(0)
    p.locator('[data-proposal="3"]').uncheck()
    expect(el("rf-try")).to_have_attribute("aria-pressed", "true")
    click("cm-after")
    assert read("cm-download")["referencePassages"] == original["referencePassages"]
    click("rf-try")
    trial = read("cm-download")
    assert trial["referencePassages"] != original["referencePassages"]
    assert (
        trial["cues"][1]["layers"][0]["colors"]
        != original["cues"][1]["layers"][0]["colors"]
    )
    assert (
        trial["cues"][3]["layers"][0]["colors"]
        == original["cues"][3]["layers"][0]["colors"]
    )
    click("cm-play")
    p.wait_for_timeout(220)
    click("cm-play")
    p.locator('#cm-rail [data-rf="1"]').click()
    shot("color-review")
    click("rf-review")
    wait()
    expect(p.locator("[data-audition]")).to_have_count(2)
    expect(p.locator("[data-proposal]:checked")).to_have_count(2)
    p.locator('[data-swatch="4-0"]').evaluate(
        "(e)=>{e.value='#46fdb1';e.dispatchEvent(new Event('input',{bubbles:true}))}"
    )
    expect(p.locator("[data-audition]")).to_have_count(0)
    checked = read("cm-download")
    click("rf-accept")
    expect(el("rf-name")).to_be_visible()
    click("rf-file")
    score = read("rf-export")["study"]["frames"]
    updated = read("cm-download")
    before = json.loads(original["referencePassages"][0]["score"])["study"]["frames"]
    assert updated == checked
    assert score[4]["colors"][0] == "#46fdb1"
    for i, (a, edited) in enumerate(zip(before, score)):
        if i in (1, 4):
            assert a["colors"] != edited["colors"]
            assert {**a, "colors": edited["colors"]} == edited
        else:
            assert a == edited
    click("cm-undo")
    assert read("cm-download") == original
    click("cm-redo")
    assert read("cm-download") == updated
    click("rf-look")
    click("rf-ai")
    before_suggestions = read("cm-download")
    el("rf-recipe").select_option("harmony-triad")
    click("rf-color-plan")
    expect(el("rf-try")).to_be_visible()
    for width, height in [(920, 760), (375, 812), (320, 690)]:
        p.set_viewport_size({"width": width, "height": height})
        p.wait_for_timeout(160)
        shot("color-" + str(width))
        for selector in [".cm-side", ".cm-scroll", "#rf-ai-view", ".cm-stage-bar"]:
            delta = p.locator(selector).evaluate("e=>e.scrollWidth-e.clientWidth")
            assert delta <= 1, (width, selector, delta)
    assert not errors
    click("rf-dismiss")
    expect(el("rf-try")).to_be_hidden()
    assert read("cm-download") == before_suggestions
    p.set_viewport_size({"width": 1540, "height": 960})
    click("rf-color-plan")
    applying = read("cm-download")
    click("cm-save")
    expect(el("dialog")).to_be_hidden()
    assert project()["cues"] == applying["cues"]
    assert not errors
    print("Color direction passed")
    b.close()
    print("Reference score, fitting, history, local frame import and layouts passed.")
