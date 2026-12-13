"""Exercise a Studio export and an isolated, rehearsal-only player in Chrome.

Run python scripts/smoke_player.py [Studio URL] [path to player.mjs] with Studio already serving.
"""
from contextlib import contextmanager
import hashlib
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import time

from playwright.sync_api import expect, sync_playwright


@contextmanager
def player(work):
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        address, port = listener.getsockname()
    process = subprocess.Popen(
        ["node", sys.argv[2] if len(sys.argv) > 2 else "scripts/player.mjs", "--port", str(port)],
        cwd=Path(__file__).resolve().parents[1],
        env={**os.environ, "HOME": str(work), "USERPROFILE": str(work)},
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
            raise RuntimeError(f"Player did not start on {port}. Exit code {process.poll()}")
        yield f"http://{address}:{port}"
    finally:
        if process.poll() is None:
            process.terminate()
            try:
                process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait()


url = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:5191/"
with tempfile.TemporaryDirectory() as folder, player(Path(folder)) as origin, sync_playwright() as pw:
    work = Path(folder)
    browser = pw.chromium.launch(channel="chrome", headless=True, args=["--mute-audio"])
    context = browser.new_context(viewport={"width": 1440, "height": 900}, service_workers="block")
    context.set_default_timeout(10000)
    errors = []

    def page(target):
        tab = context.new_page()
        tab.on("pageerror", lambda e: errors.append(e.stack))
        tab.goto(target, timeout=30000)
        return tab

    def key(tab):
        return tab.locator('meta[name="player-key"]').get_attribute("content")

    def state():
        response = context.request.get(origin + "/api/state", headers={"X-Player-Key": session})
        assert response.ok
        data = response.json()
        assert not data["fault"] and data["bridge"] is None and not data["outputActive"]
        return data

    def command_status(token, source):
        return context.request.post(
            origin + "/api/command",
            headers={"Origin": source, "X-Player-Key": token},
            data={"action": "blackout"},
        ).status

    studio = page(url + "?show=effects&at=44")
    studio.locator('[data-act="project"]:visible').first.click()
    studio.locator("[data-phase=prep]").click()
    studio.locator('[data-act="independent"]:visible').first.click()
    snapshot = work / "show.oap"
    with studio.expect_download(timeout=20000) as download:
        studio.locator("#op-save").click()
    download.value.save_as(snapshot)
    raw = snapshot.read_bytes()
    digest = hashlib.sha256(raw[:-32]).digest()
    assert raw[:4] == b"OAP1" and digest == raw[-32:]

    desk = page(origin)
    old_key = key(desk)
    damaged = work / "damaged.oap"
    damaged.write_bytes(raw[:-1] + bytes([raw[-1] ^ 1]))
    desk.locator("#file").set_input_files(damaged)
    expect(desk.locator("#note")).to_contain_text("checksum mismatch")
    with desk.expect_file_chooser() as picker:
        desk.locator("#open").click()
    picker.value.set_files(snapshot)
    expect(desk.locator("#go")).to_be_enabled(timeout=40000)
    session = key(desk)
    assert session != old_key
    assert command_status(old_key, origin) == 403
    assert command_status(session, "https://example.invalid") == 403
    info = context.request.get(origin + "/api/show", headers={"X-Player-Key": session}).json()
    assert info["digest"] == digest.hex() and info["fixtures"] == 400
    assert context.request.post(
        origin + "/api/load",
        headers={"Origin": origin, "X-Player-Key": session, "Content-Type": "application/octet-stream"},
        data=raw,
    ).status == 409
    assert state()["state"] == "ready" and state()["blackout"]
    print("400-fixture export, checksum validation, session rotation and origin checks OK")

    desk.locator("#go").click()
    expect(desk.locator("#pause")).to_be_enabled()
    expect(desk.locator("#samples i")).to_have_count(60)
    desk.wait_for_function("() => !!document.querySelector('#samples i:not([data-hex=\"#000000\"])')")
    samples = desk.locator("#samples i").evaluate_all("cells => cells.map(c => c.dataset.hex)")
    desk.wait_for_function(
        "before => [...document.querySelectorAll('#samples i')].some((c,i) => c.dataset.hex !== before[i])",
        arg=samples,
    )
    before = state()
    studio.close()
    desk.close()
    assert not context.pages
    time.sleep(3)
    desk = page(origin)
    expect(desk.locator("#pause")).to_be_enabled()
    after = state()
    assert key(desk) == session and after["renderers"] == 2
    assert after["time"] >= before["time"] + 2.8 and after["frames"] >= before["frames"] + 80
    print(f"Reconnected at {after['time']:.2f} s with {after['frames']} frames and two renderers")

    desk.locator("#blackout").click()
    expect(desk.locator("#restore")).to_be_visible()
    expect(desk.locator("#lights")).to_have_text("0 / 400 lit")
    expect(desk.locator('#samples i[data-hex="#000000"]')).to_have_count(60)
    frozen = state()
    frozen_text = desk.locator("#clock").inner_text()
    desk.wait_for_timeout(300)
    assert frozen["manualBlackout"] and state()["time"] == frozen["time"]
    desk.locator("#restore").click()
    desk.locator("#accept").click()
    expect(desk.locator("#pause")).to_be_enabled()
    desk.wait_for_function("() => !!document.querySelector('#samples i:not([data-hex=\"#000000\"])')")
    expect(desk.locator("#clock")).not_to_have_text(frozen_text)
    assert state()["time"] > frozen["time"]
    desk.locator("#stop").click()
    desk.locator("#accept").click()
    expect(desk.locator("#reopen")).to_be_visible()
    stopped = state()
    assert stopped["state"] == "stopped" and stopped["blackout"] and stopped["renderers"] == 0
    assert not errors, errors
    browser.close()

    journal, = (work / ".open-ambilight" / "player").glob("*.jsonl")
    events = [json.loads(line) for line in journal.read_text(encoding="utf-8").splitlines()]
    assert events[0]["digest"] == digest.hex() and events[0]["output"] is None
    assert [e["command"]["action"] for e in events if "command" in e] == ["go", "blackout", "restore"]
    assert events[-1]["event"] == "Stopped" and events[-1]["sent"] == 0
    print("Rendered meter, blackout hold, restore, stop and isolated rehearsal journal OK")
