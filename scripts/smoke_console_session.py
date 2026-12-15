"""Exercise public and launcher console feedback in Chrome using fully intercepted requests."""

from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect
from console_session import Desk
from show_protocols import encode_osc
import json
import argparse

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("dist", nargs="?", type=Path, default=Path("dist"))
dist = parser.parse_args().dist.resolve(strict=True)
base = "http://127.0.0.1:5287"
desk = Desk("eos", "127.0.0.1")
desk.receive(encode_osc("/eos/out/event/cue/1/2/fire", "s", ["First light"]), desk.source, 3)
data = desk.snapshot(3.2)


def check(page, local):
    errors = []
    lost = False
    watched = []
    writes = []

    def intercept(r):
        u = urlsplit(r.request.url)
        if r.request.method not in ("GET", "HEAD"):
            writes.append(r.request.method)
            return r.abort()
        if u.netloc == "127.0.0.1:5209":
            watched.append(u.path)
            if lost:
                return r.abort()
            return r.fulfill(json=data, headers={"Access-Control-Allow-Origin": base})
        if u.netloc != "127.0.0.1:5287":
            return r.abort()
        path = dist / (u.path.strip("/") or "index.html")
        if not path.resolve().is_relative_to(dist) or not path.is_file():
            return r.abort()
        # Give intercepted assets the launcher origin for this test only. No port is opened.
        if local and path.suffix == ".js":
            return r.fulfill(
                body=path.read_bytes().replace(b"127.0.0.1:5191", b"127.0.0.1:5287"),
                content_type="text/javascript",
            )
        return r.fulfill(path=path)

    page.route("**/*", intercept)
    page.on("pageerror", lambda e: errors.append(e.stack))
    page.set_default_timeout(8000)
    page.goto(
        base + "/?show=nightfall&mix=redrocks&panel=coverage&tab=protocols", wait_until="domcontentloaded"
    )
    q = page.locator
    q("#desk-configure").click()
    expect(q("#desk-command")).to_contain_text("--eos-tcp 3032 --framing length")
    q("#desk-transport").select_option("slip")
    q("#desk-focus").check()
    expect(q("#desk-command")).to_contain_text("--eos-tcp 3037 --framing slip --watch-focus")
    q("#desk-patch").check()
    q("#desk-channel").fill("17")
    q("#desk-part").fill("0")
    expect(q("#desk-command")).to_contain_text("--patch 17 0")
    q("#desk-source").fill("127.0.0.1 & cmd")
    expect(q("#desk-copy")).to_be_disabled()
    q("#desk-source").fill("127.0.0.1")
    q("#desk-transport").select_option("ma3")
    q("#desk-prefix").fill("Pit")
    expect(q("#desk-command")).to_contain_text("--listen 8099 --prefix Pit")
    expect(q("#desk-focus")).to_be_hidden()
    expect(q("#desk-patch")).to_be_hidden()
    expect(q("#desk-command")).not_to_contain_text("--patch")
    q("#desk-configure").click()
    q("#desk-host-open").click()
    q("#desk-universe").fill("1")
    with page.expect_download() as event:
        q("#desk-plugin").click()
    assert b"local u = 1" in event.value.path().read_bytes()
    capture = dict(
        schema="open-ambilight/ma-observation-1",
        universe=1,
        slots="00" * 512,
        host="6f6e5043",
        subtype="",
        build="",
        showStatus="",
        pool="",
        page="",
        sequence="<svg onload=alert(1)>".encode().hex(),
        currentCue="",
    )
    with page.expect_file_chooser() as chooser:
        q("#desk-load").click()
    chooser.value.set_files(
        {"name": "sample.json", "mimeType": "application/json", "buffer": json.dumps(capture).encode()}
    )
    expect(q("#desk-context")).to_contain_text("onPC")
    expect(q("#desk-context svg")).to_have_count(0)
    q("#desk-preview").click()
    expect(q("#desk-difference")).to_contain_text("of 512 slots")
    with page.expect_download() as event:
        q("#desk-report").click()
    assert json.loads(event.value.path().read_bytes())["universe"] == 1
    q("#desk-position").fill("38")
    expect(q("#desk-report")).to_be_disabled()
    with page.expect_download() as event:
        q("#desk-whole").click()
    assert b"local requested" in event.value.path().read_bytes()
    capture.pop("universe")
    capture.pop("slots")
    capture.update(schema="open-ambilight/ma-patch-1", requested="1,2", u1="ab"*512, u2="")
    q("#desk-file").set_input_files(
        {"name": "rig.json", "mimeType": "application/json", "buffer": json.dumps(capture).encode()}
    )
    expect(q("#desk-context")).to_contain_text("1 complete")
    q("#desk-preview").click()
    expect(q("#desk-difference")).to_contain_text("patch universes compared")
    expect(q("#desk-difference")).to_contain_text("Desk 171")
    with page.expect_download() as event:
        q("#desk-report").click()
    report = json.loads(event.value.path().read_bytes())
    assert report["compared"]==1 and report["totalDifferences"]>0
    q("#desk-difference select").select_option("2")
    expect(q("#desk-difference")).to_contain_text("No complete values" if report["expected"]>1 else "outside")
    q("#desk-host-open").click()
    q("#desk-eos").click()
    expect(q("#desk-summary")).to_contain_text("TCP 1.0 length")
    expect(q("#desk-rows")).to_contain_text("Selected parameter")
    expect(q("#desk-rows")).to_contain_text("Eos patch · Channel 17 part 1")
    expect(q("#desk-rows")).to_contain_text("Augment3d · XYZ")
    expect(q("#desk-rows")).to_contain_text("Studio label #1")
    expect(q("#desk-save")).to_be_hidden()
    q("#desk-ma3").click()
    expect(q("#desk-rows")).to_contain_text("128/255")
    q("#desk-stop").click()
    expect(q("#desk-monitor")).to_be_hidden()
    assert not watched
    if local:
        q("#desk-watch").click()
        expect(q("#desk-rows")).to_contain_text("First light")
        with page.expect_download() as event:
            q("#desk-save").click()
        saved = event.value.path().read_bytes()
        assert json.loads(saved)["rows"] == data["rows"]
        lost = True
        expect(q("#desk-monitor")).to_contain_text("Feedback unavailable")
        expect(q("#desk-rows")).to_be_empty()
        assert watched == ["/api/console-session"] * len(watched)
    else:
        saved = json.dumps(data).encode()
        expect(q("#desk-watch")).to_have_count(0)
    q("#cv-content details summary").click()
    with page.expect_file_chooser() as chooser:
        q("#cv-feedback").click()
    chooser.value.set_files({"name": "eos.json", "mimeType": "application/json", "buffer": saved})
    expect(q("#cv-results")).to_contain_text("Saved snapshot")
    expect(q("#cv-results")).to_contain_text("Studio label #1")
    assert not errors and not writes, (errors, writes)
    print("PASS: " + ("local" if local else "public") + " desk view, snapshot review, examples, no writes.")


with sync_playwright() as pw:
    b = pw.chromium.launch(channel="chrome", args=["--mute-audio"])
    for local in (False, True):
        p = b.new_page(
            viewport={"width": 1440 if local else 640, "height": 928},
            service_workers="block",
            reduced_motion="reduce",
        )
        check(p, local)
        p.close()
    b.close()
