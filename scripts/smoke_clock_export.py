"""Check clock exports in a muted Chrome instance with every request intercepted."""

from pathlib import Path
import argparse
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect

from clock_send import parse

cli = argparse.ArgumentParser(description=__doc__)
cli.add_argument("dist", nargs="?", type=Path, default=Path("dist"))
root = cli.parse_args().dist.resolve(strict=True)
errors = []


def intercept(route):
    url = urlsplit(route.request.url)
    path = (root / (url.path.strip("/") or "index.html")).resolve()
    if (
        route.request.method not in ("GET", "HEAD")
        or url.netloc != "127.0.0.1:5287"
        or not path.is_relative_to(root)
        or not path.is_file()
    ):
        return route.abort()
    route.fulfill(path=path)


with sync_playwright() as pw:
    browser = pw.chromium.launch(channel="chrome", args=["--mute-audio"])
    page = browser.new_page(
        service_workers="block", reduced_motion="reduce", viewport={"width": 1440, "height": 940}
    )
    page.on("pageerror", lambda e: errors.append(e.stack))
    page.route("**/*", intercept)
    page.set_default_timeout(9000)
    page.goto("http://127.0.0.1:5287/?show=sync&cue=9", wait_until="domcontentloaded")
    q = page.locator
    q("#tc-file").click()
    q("#tc-rate").select_option("23.976")
    expect(q("#tc-wire-panel")).to_be_hidden()
    q("#tc-rate").select_option("29.97df")
    expect(q("#tc-wire-panel")).to_be_visible()
    q("#tc-portion").select_option("test")
    q("#tc-hz").select_option("44100")
    q("#tc-groups").fill("12345678")
    q("#tc-stream").fill("72")
    with page.expect_download() as result:
        q("#tc-art").click()
    cfg, start = parse(result.value.path().read_bytes())
    assert cfg["stream"] == 72 and cfg["rate"] == "29.97df"
    with page.expect_download() as result:
        q("#tc-mtc").click()
    midi = result.value.path().read_bytes()
    assert midi[12:14] == bytes([227, 4]) and len(midi) == 38 + 300 * 20
    q("#tc-mtc-groups").check()
    with page.expect_download() as result:
        q("#tc-mtc").click()
    midi = result.value.path().read_bytes()
    assert midi[34:51] == bytes([0, 240, 14, 127, 127, 1, 2, 1, 2, 3, 4, 5, 6, 7, 8, 0, 247])
    with page.expect_download() as result:
        q("#tc-render").click()
    wav = result.value.path().read_bytes()
    assert int.from_bytes(wav[24:28], "little") == 44100
    q("#tc-wav").set_input_files({"name": "clock.wav", "mimeType": "audio/wav", "buffer": wav})
    expect(q("#tc-report")).to_contain_text("12345678")
    expect(q("#tc-report")).to_contain_text("300 frames")
    assert not errors, errors
    print("PASS 29.97 DF exported as 44.1 kHz LTC with groups, MTC SMF and ArtTimeCode player config.")
    browser.close()
