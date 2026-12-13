"""Shared palette editing, playback links, vocal focus, overrides and handoff without devices."""

import json
import os
import sys
from pathlib import Path
from zipfile import ZipFile
from playwright.sync_api import expect, sync_playwright

base = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:5191/"


def linked(show, i):
    entry = show["library"][i]
    cues = show["cues"] + [c for x in show.get("executors", []) for c in x["steps"]]
    layers = [
        layer
        for c in cues
        for layer in c["layers"]
        if layer.get("links", {}).get(entry["kind"]) == entry["id"]
    ]
    for layer in layers:
        for k, v in entry["values"].items():
            assert layer[k] == v, (layer["name"], k, v)
    return layers


with sync_playwright() as pw:
    b = pw.chromium.launch(channel="chrome", headless=True, args=["--mute-audio"])
    p = b.new_page(
        viewport={"width": 1440, "height": 910},
        service_workers="block",
        accept_downloads=True,
    )
    p.set_default_timeout(9000)
    err = []
    p.on("pageerror", lambda e: err.append(e.stack))
    p.on("dialog", lambda d: d.accept())

    def one(s):
        return p.locator(s).first

    def act(name):
        p.locator('[data-act="' + name + '"]:visible').first.click()

    def sa(k):
        return one("#sa-" + k)

    def lib(k):
        return one("#lp-" + k)

    def click(a):
        one('[data-lib="' + a + '"]').click()

    def project():
        p.evaluate("()=>document.activeElement.blur()")
        with p.expect_download() as dl:
            p.keyboard.press("Control+s")
        return json.loads(dl.value.path().read_text(encoding="utf-8"))

    def open_lib():
        p.evaluate("()=>document.activeElement.blur()")
        p.keyboard.press("p")
        expect(lib("list")).to_be_visible()

    def plan(txt):
        act("assist")
        sa("lines").fill(txt)
        sa("review").click()
        if sa("ack").is_visible():
            sa("ack").check()
        sa("apply").click()
        expect(one("#dialog")).to_be_hidden()

    p.goto(base + "?show=palettes&at=45.3", timeout=25000)
    expect(lib("name")).to_have_value("Electric horizon")
    click("close")
    act("packages")
    with p.expect_download() as dl:
        one("#pkg-archive").click()
    archive = dl.value.path()
    with ZipFile(archive) as z:
        assert z.testzip() is None and {
            "modules/library.json",
            "lighting/library.csv",
        }.issubset(z.namelist())
        show = json.loads(z.read("show.json"))
        assert (
            len(show["fixtures"]) == 400
            and len(show["library"]) == 10
            and len(show["take"]) == 83
        )
        assert len(linked(show, 0)) == 5 and len(linked(show, 7)) == 2
        assert len(linked(show, 7)[0]["mask"]) == 8
    if os.getenv("STUDIO_SAMPLE_DIR"):
        dl.value.save_as(
            Path(os.environ["STUDIO_SAMPLE_DIR"]) / "Nightfall-Palettes.production.zip"
        )
    p.keyboard.press("Escape")
    print(
        "10 palettes, 400 fixtures, 8 specials, archive and crew reports OK", flush=True
    )

    open_lib()
    click("pick:6")
    lib("mask").fill("1-9999")
    click("readMask")
    expect(lib("warn")).to_contain_text("1 to 400")
    click("choose1")
    expect(lib("groupcount")).to_contain_text("200 selected")
    for _ in range(4):
        click("nextPage")
    lib("f399").check()
    expect(lib("groupcount")).to_contain_text("201 selected")
    click("undo")
    click("undo")
    click("pick:0")
    click("play")
    one(".lp-prompt summary").click()
    lib("request").fill("teal, triadic")
    lib("test").click()
    expect(lib("warn")).to_contain_text("5 linked layers")
    click("undo")
    click("original")
    expect(lib("status")).to_contain_text("Original")
    click("draft")
    lib("preset").select_option("p3")
    first = lib("hex0").input_value()
    assert first != show["library"][0]["values"]["colors"][0]
    click("undo")
    expect(lib("hex0")).to_have_value(show["library"][0]["values"]["colors"][0])
    click("redo")
    expect(lib("hex0")).to_have_value(first)
    lib("source").select_option("4")
    click("try")
    lib("scope").select_option("current")
    lib("match").select_option("all")
    click("link")
    click("pick:7")
    click("jump:0")
    expect(lib("scope")).to_have_value("one")
    r = lib("plot").bounding_box()
    p.mouse.move(r["x"] + r["width"] * 0.5, r["y"] + r["height"] * 0.7)
    p.mouse.down()
    p.mouse.move(r["x"] + r["width"] * 0.33, r["y"] + r["height"] * 0.6, steps=6)
    p.mouse.up()
    x = float(lib("x").input_value())
    assert 0 < x < 20
    click("apply")
    edited = project()
    assert linked(edited, 0)[0]["colors"][0] == first
    assert len(linked(edited, 0)) > 5
    assert all(
        layer["colors"][0] == first
        for c in next(e for e in edited["executors"] if e["slot"] == 4)["steps"]
        for layer in c["layers"]
    )
    assert (
        len(linked(edited, 7)) == 2
        and abs(linked(edited, 7)[1]["point"]["x"] * 48 - x) < 0.001
    )
    act("clearMark")
    local = project()
    assert (
        len(linked(local, 7)) == 1
        and len(linked(local, 8)) == 2
        and len(linked(local, 9)) == 2
    )
    act("undo")
    assert project()["library"] == edited["library"]
    act("undo")
    assert project()["library"] == show["library"]
    print(
        "Selection, invalid range, local override, focus drag, playback and undo OK",
        flush=True,
    )

    plan('palette "Vocal mark" point upstage 2')
    moved = project()
    assert abs(linked(moved, 7)[0]["point"]["depth"] * 28 - 12.08) < 0.001
    plan("palette 01 color teal and amber")
    changed = project()
    assert (
        len(linked(changed, 0)) == 5
        and linked(changed, 0)[0]["colors"] != linked(show, 0)[0]["colors"]
    )
    plan("palette 1 unlink cue 6 layer lead")
    detached = project()
    assert len(linked(detached, 0)) == 4
    assert [layer["colors"] for layer in changed["cues"][5]["layers"]] == [
        layer["colors"] for layer in detached["cues"][5]["layers"]
    ]
    act("packages")
    one("#pkg-file").set_input_files(
        {
            "name": "nightfall.production.zip",
            "mimeType": "application/zip",
            "buffer": archive.read_bytes(),
        }
    )
    one("#pkg-apply").click()
    restored = project()
    assert restored["library"] == show["library"] and len(linked(restored, 0)) == 5
    print("Assistant edits, unlink and ZIP recovery OK", flush=True)

    p.goto(base + "?show=strip&at=44", timeout=25000)
    open_lib()
    click("collect")
    expect(lib("change")).to_have_text("Unsaved changes")
    click("apply")
    strip = project()
    assert strip["fixtures"][0]["ledCount"] == 120 and len(linked(strip, 0)) >= 2
    p.set_viewport_size(dict(width=320, height=680))
    open_lib()
    click("pick:0")
    expect(lib("name")).to_be_visible()
    click("targets")
    expect(lib("scope")).to_be_visible()
    assert p.evaluate("()=>document.querySelector('#dialog').scrollWidth<=320")
    p.set_viewport_size(dict(width=1440, height=910))
    for key, label, ending in [
        ("copper", "Copper sky", "Daybreak"),
        ("glacial", "Glacial bloom", "Last light"),
    ]:
        p.goto(base + "?show=" + key + "&at=46.14", timeout=25000)
        alternate = project()
        assert alternate["name"].endswith(label)
        assert alternate["library"][-1]["name"] == ending
        assert len(linked(alternate, 10)) == 1 and len(linked(alternate, 0)) == 4
        assert len(alternate["take"]) == 83
        if os.getenv("STUDIO_SAMPLE_DIR"):
            act("packages")
            with p.expect_download() as dl:
                one("#pkg-archive").click()
            with ZipFile(dl.value.path()) as z:
                assert (
                    z.testzip() is None
                    and json.loads(z.read("show.json"))["name"] == alternate["name"]
                )
            dl.value.save_as(
                Path(os.environ["STUDIO_SAMPLE_DIR"]) / (label + ".production.zip")
            )
            p.keyboard.press("Escape")
    print("Both alternate show files retain drop links and 83 playback actions")
    assert not err, err
    print("120-pixel strip collection and phone layout OK")
    b.close()
