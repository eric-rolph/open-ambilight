"""Export a timecode kit and rehearse via the portable desk and the loopback practice source.

python scripts/smoke_clock_desk.py [Studio URL]
Build the local player first. Remote URLs run the browser export checks only.
Set STUDIO_FULL_CLOCK=1 to run all 120 seconds unattended instead of testing interruptions.
"""

from contextlib import contextmanager
import csv
import io
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import time
from urllib.parse import urlsplit
from zipfile import ZipFile

from playwright.sync_api import expect, sync_playwright

root = Path(__file__).resolve().parents[1]
url = (sys.argv[1] if len(sys.argv) > 1 else "http://localhost:5191/").rstrip("/") + "/"
local = urlsplit(url).hostname in {"localhost", "127.0.0.1"}
out = Path(os.environ["STUDIO_SAMPLE_DIR"]) if os.getenv("STUDIO_SAMPLE_DIR") else None
if out:
    out.mkdir(parents=True, exist_ok=True)


@contextmanager
def server(work, *args):
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        address, port = listener.getsockname()
    process = subprocess.Popen(
        ["node", *args, "--port", str(port)],
        cwd=work, env={**os.environ, "HOME": str(work), "USERPROFILE": str(work)},
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    )
    try:
        deadline = time.monotonic() + 20
        while process.poll() is None and time.monotonic() < deadline:
            try:
                with socket.create_connection((address, port), timeout=0.25):
                    break
            except OSError:
                time.sleep(0.1)
        else:
            raise RuntimeError(f"{args[0]} did not start. Exit code {process.poll()}")
        yield f"http://{address}:{port}"
    finally:
        if process.poll() is None:
            process.terminate()
            try:
                process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait()


def shot(page, name):
    if out:
        page.screenshot(path=out / (name + ".png"))


def studio(context, work):
    p = context.new_page()
    p.goto(url + "?show=clock", wait_until="domcontentloaded", timeout=45000)
    expect(p.locator("#op-network")).to_be_visible()
    expect(p.locator("#op-position")).to_have_value("external")
    expect(p.locator(".op-metrics")).to_contain_text("400 of 400")
    expect(p.locator("#op-stage")).to_be_hidden()
    expect(p.locator("#op-end")).to_have_text("01:02:00:00")
    shot(p, "Clock setup")
    p.click("#op-stack")
    expect(p.locator("#op-transport")).to_be_hidden()
    expect(p.locator("#op-save")).to_contain_text("Save player file")
    p.click("#op-timeline")
    p.select_option("#op-rate", "29.97df")
    expect(p.locator("#op-start")).to_have_value("01:00:00;00")
    p.fill("#op-start", "01:01:00;00")
    expect(p.locator("#op-save")).to_be_disabled()
    p.fill("#op-start", "01:01:00;02")
    p.fill("#op-bind", "0.0.0.0")
    expect(p.locator("#op-save")).to_be_disabled()
    p.click("#op-loop")
    p.fill("#op-stream", "256")
    expect(p.locator("#op-save")).to_be_disabled()
    cfg = dict(version=1, protocol="artnet", bind="127.0.0.1", source="127.0.0.1",
               stream=0, rate="30", start="01:00:00:00")
    p.set_input_files("#op-clock-file", {
        "name": "timecode.json", "mimeType": "application/json", "buffer": json.dumps(cfg).encode()
    })
    expect(p.locator("#op-save")).to_be_enabled()
    expect(p.locator("#op-rate")).to_have_value("30")
    p.set_viewport_size({"width": 390, "height": 800})
    assert p.locator("#dialog").evaluate("e=>e.scrollWidth<=e.clientWidth+1")
    with p.expect_download(timeout=20000) as dl:
        p.click("#op-save")
    expect(p.locator("#op-status")).to_contain_text("Clock kit ready")
    kit = work / "practice.zip"
    dl.value.save_as(kit)
    if out:
        dl.value.save_as(out / "Nightfall - ArtTimeCode rehearsal.zip")
    with ZipFile(kit) as bundle:
        assert bundle.testzip() is None
        assert json.loads(bundle.read("timecode.json")) == cfg
        assert "2 - Start practice clock.cmd" in bundle.namelist()
        assert not any("--bridge" in bundle.read(k).decode() for k in bundle.namelist() if k.endswith(".cmd"))
        rows = list(csv.DictReader(io.StringIO(bundle.read("cue-times.csv").decode("utf-8-sig"))))
        assert any(r["Timecode"] == "01:00:45:00" and r["Name"] == "Drop A" for r in rows)
        assert any(r["Timecode"] == "01:01:45:00" and r["Name"] == "Drop B" for r in rows)
        assert not any(k.endswith((".wav", ".mp3")) for k in bundle.namelist())
        if local:
            with ZipFile(root / "dist/Open-Ambilight-Player.zip") as release:
                for name in release.namelist():
                    if name.endswith((".html", ".mjs")):
                        assert bundle.read(name) == release.read(name)
                        (work / name).write_bytes(release.read(name))
            for name in ("Show.oap", "timecode.json"):
                (work / name).write_bytes(bundle.read(name))
    p.uncheck("#op-include")
    p.fill("#op-source", "192.0.2.33")
    with p.expect_download() as other:
        p.click("#op-save")
    with ZipFile(other.value.path()) as plain:
        assert set(plain.namelist()) == {"Show.oap", "timecode.json", "Start here.txt", "cue-times.csv"}
        assert json.loads(plain.read("timecode.json"))["source"] == "192.0.2.33"
        assert b"192.0.2.33" not in plain.read("Show.oap")
    p.close()
    print("400-fixture clock kit and portable-free ZIP, timeline / stack, drop-frame, JSON import and CSV OK")


def rehearse(ctx, work, origin, sender):
    desk = ctx.new_page()
    desk.goto(origin)
    source = ctx.new_page()
    source.goto(sender)
    key = desk.locator('meta[name="player-key"]').get_attribute("content")

    def state():
        response = ctx.request.get(origin + "/api/state", headers={"X-Player-Key": key})
        assert response.ok
        s = response.json()
        assert not s["fault"] and not s["outputActive"] and s["bridge"] is None, s
        return s

    def wait_for(condition):
        end = time.monotonic() + 8
        while time.monotonic() < end:
            current = state()
            if condition(current):
                return current
            time.sleep(0.045)
        raise AssertionError(current)

    expect(desk.locator("#tcState")).to_have_text("Waiting")
    expect(desk.locator("#go")).to_be_disabled()
    expect(desk.locator("#scrub")).to_be_hidden()
    expect(source.locator("#status")).to_have_text("Paused")
    assert state()["external"]["accepted"] == 0
    if os.environ.get("STUDIO_FULL_CLOCK") == "1":
        before = state()
        assert before["state"] == "ready"
        source.click("#play")
        expect(desk.locator("#go")).to_be_enabled()
        desk.click("#go")
        wait_for(lambda s: s["preRoll"])
        desk.close()
        source.close()
        start = time.monotonic()
        seen = set()
        last = 0
        peak_p95 = peak_skew = 0
        while time.monotonic() - start < 135:
            s = state()
            assert s["renderers"] == 2 and not s["syncHold"], s
            assert s["state"] in ("playing", "ended") and s["time"] >= last
            assert s["external"]["generation"] == before["external"]["generation"]
            last = s["time"]
            peak_p95 = max(peak_p95, s["p95"])
            peak_skew = max(peak_skew, max(0, min(s["duration"], s["external"]["position"])) - s["time"])
            if s["cue"] not in seen:
                print(f"Cue {s['cue']:02} at {s['time']:.2f} s · {s['frames']} frames · {s['missed']} missed", flush=True)
            seen.add(s["cue"])
            if s["state"] == "ended":
                break
            time.sleep(0.09)
        assert s["time"] == 120 and s["state"] == "ended" and s["blackout"] and not s["lit"], s
        assert seen == set(range(1, 21))
        result = dict(cues=len(seen), frames=s["frames"], missed=s["missed"], peakRollingP95Ms=peak_p95,
                      maxObservedIncomingLeadMs=round(peak_skew * 1000, 2), clock=s["external"])
        if out:
            (out / "full-rehearsal.json").write_text(json.dumps(result, indent=2), "utf-8")
        print("Continuous unattended run passed", result)
        return
    expect(source.locator("#pick option")).to_have_count(25)
    source.select_option("#pick", "45")
    source.select_option("#lead", "5")
    source.click("#jump")
    expect(source.locator("#position")).to_have_text("+40.000 s")
    source.click("#pre")
    expect(source.locator("#position")).to_have_text("-5.000 s")
    shot(source, "Practice source")
    source.click("#play")
    expect(desk.locator("#go")).to_be_enabled()
    desk.click("#go")
    pre = wait_for(lambda s: s.get("preRoll"))
    assert pre["blackout"] and pre["lit"] == 0 and pre["time"] == 0
    # No desk polling or browser timer is needed for playback.
    desk.close()
    running = wait_for(lambda s: s["time"] > 0.2)
    assert running["renderers"] == 2 and not running["blackout"]
    desk = ctx.new_page()
    desk.goto(origin)
    expect(desk.locator("#tcState")).to_have_text("Locked")
    source.click("#pause")
    expect(desk.locator("#tcState")).to_have_text("Signal lost")
    held = wait_for(lambda s: s.get("syncHold"))
    assert held["time"] == held["external"]["position"] and held["state"] == "paused"
    expect(desk.locator("#resume")).to_be_disabled()
    shot(desk, "Signal hold")
    source.click('[data-time="45"]')
    source.click("#play")
    expect(desk.locator("#resume")).to_be_enabled()
    expect(desk.locator("#nextNumber")).to_contain_text("On Resume")
    assert state()["time"] == held["time"]
    desk.click("#resume")
    expect(desk.locator("#confirm")).to_be_visible()
    # A locate during review must invalidate the dialog as well as the server command.
    source.click('[data-time="75"]')
    expect(desk.locator("#confirm")).not_to_be_visible()
    expect(desk.locator("#resume")).to_be_enabled()
    assert state()["time"] == held["time"]
    desk.click("#resume")
    shot(desk, "Confirm rejoin")
    desk.click("#accept")
    joined = wait_for(lambda s: s["state"] == "playing" and s["time"] >= 75)
    assert joined["cue"] != held["cue"] and not joined["syncHold"]
    desk.click("#blackout")
    wait_for(lambda s: s["manualBlackout"])
    source.click('[data-time="105"]')
    wait_for(lambda s: s["external"]["locked"] and s["external"]["position"] >= 105)
    desk.click("#restore")
    desk.click("#accept")
    live = wait_for(lambda s: s["time"] >= 105 and not s["blackout"])
    shot(desk, "Following clock")
    # Jump, deliberately rejoin near the end and let the last label finish playback.
    source.fill("#seconds", "118")
    source.click("#locate")
    wait_for(lambda s: s["syncHold"] and s["external"]["locked"])
    desk.click("#resume")
    desk.click("#accept")
    ended = wait_for(lambda s: s["state"] == "ended")
    assert ended["blackout"] and not ended["lit"]
    source.click("#zero")
    expect(desk.locator("#go")).to_be_enabled()
    desk.click("#go")
    wait_for(lambda s: s["state"] == "playing" and 0 <= s["time"] < 5)
    source.click("#pause")
    desk.click("#stop")
    desk.click("#accept")
    wait_for(lambda s: s["state"] == "stopped")
    print(f"Loopback pre-roll, unattended playback, hold, rejoin, blackout, replay and stop OK. "
          f"Accepted {live['external']['accepted']} labels. Renderers {live['renderers']}, missed {live['missed']}.")


with tempfile.TemporaryDirectory() as folder, sync_playwright() as pw:
    work = Path(folder)
    errors = []
    browser = pw.chromium.launch(channel="chrome", headless=True, args=["--mute-audio"])
    ctx = browser.new_context(viewport={"width": 1440, "height": 940}, service_workers="block")
    ctx.set_default_timeout(10000)
    ctx.on("weberror", lambda event: errors.append(str(event.error)))
    studio(ctx, work)
    if local:
        with server(work, "player.mjs", "Show.oap", "--timecode", "timecode.json") as origin:
            with server(work, "clockPractice.mjs", "timecode.json", "--show", "Show.oap") as sender:
                rehearse(ctx, work, origin, sender)
    assert not errors, errors
    browser.close()
