"""Exercise Studio's dedicated playback worker against a fully simulated bridge.

Run with Python Playwright and Chrome against a local Vite dev or preview URL.
Only static asset reads on the supplied site are allowed through the HTTP router.
"""
import json
import sys
import time
from urllib.parse import unquote, urlsplit

from playwright.sync_api import expect, sync_playwright


base = (sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:5302/").rstrip("/") + "/"
site = urlsplit(base)
if site.scheme not in ("http", "https") or site.hostname not in ("localhost", "127.0.0.1", "::1"):
    raise SystemExit("Supply a loopback Studio URL.")
bridge = "http://127.0.0.1:8080/api/studio/dmx"
cors = {
    "Access-Control-Allow-Origin": f"{site.scheme}://{site.netloc}",
    "Access-Control-Allow-Headers": "Content-Type, X-Studio-Session",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
}


class MockBridge:
    def __init__(self):
        self.frames = []
        self.stops = []
        self.opens = 0
        self.token = None
        self.errors = []

    def route(self, route):
        req = route.request
        url = urlsplit(req.url)
        if "/api/" not in unquote(url.path).lower():
            if req.method in ("GET", "HEAD") and (url.scheme, url.netloc) == (site.scheme, site.netloc):
                return route.continue_()
            return route.abort()
        try:
            assert req.url in (bridge + "/open", bridge, bridge + "/stop"), req.url
            if req.method == "OPTIONS":
                return route.fulfill(status=204, headers=cors)
            assert req.method == "POST", req.method
            assert req.headers["content-type"] == "application/octet-stream"
            token = req.headers["x-studio-session"]
            now = time.time_ns() // 1_000_000
            if req.url.endswith("/open"):
                assert token == "open" and self.token is None, "Unexpected session request"
                self.opens += 1
                self.token = "test-" + str(self.opens)
                data = dict(ok=True, token=self.token, version=1, outputs=["Art-Net"],
                            maxUniverse=32768, maxUniverses=4096, holdMask=True)
            else:
                assert self.token and token == self.token, "Frame or stop without the active token"
                if req.url.endswith("/stop"):
                    self.stops.append(now)
                    self.token = None
                    data = dict(ok=True)
                else:
                    body = req.post_data_buffer
                    assert len(body) == 522 and body[:10] == b"OAD1\x00\x01\x00\x00\x00\x01", "Invalid U1 packet"
                    assert not any(body[370:]), "Nonzero slots beyond 120 RGB pixels"
                    self.frames.append((now, body[10:370]))
                    data = dict(ok=True, universes=1)
            return route.fulfill(json=data, headers=cors)
        except Exception as error:
            self.errors.append(f"{req.url} {error}")
            return route.abort()


def stall(target, duration_ms):
    # Stall a single Chrome thread while the Python HTTP observer stays responsive.
    return target.evaluate("""ms => {
        const start = Date.now(), deadline = performance.now() + ms;
        while (performance.now() < deadline) {}
        return [start, Date.now()];
    }""", duration_ms)


def exercise(page, mock):
    q = page.locator
    desk = q("#dialog.wd-desk[open]")

    def state(name, value):
        expect(desk).to_have_attribute("data-" + name, value, timeout=15000)

    def snapshot():
        return desk.evaluate("e => ({...e.dataset})")

    def ticks(count):
        target = int(snapshot()["ticks"]) + count
        page.wait_for_function("n => +document.querySelector('#dialog').dataset.ticks >= n", arg=target)

    def open_show(show):
        page.goto(base + "?show=" + show + "&panel=workerDesk", wait_until="domcontentloaded")
        state("state", "ready")
        state("output", "preview")
        expect(q("#wdGrid")).to_be_visible()
        expect(q("#wdGo")).to_be_enabled()
        assert not mock.token and not mock.errors, mock.errors

    def select(selector, value):
        control = q(selector)
        if control.input_value() != value:
            control.select_option(value)
            state("state", "ready")
        expect(control).to_have_value(value)

    def close():
        q("#wdClose").click()
        expect(desk).to_have_count(0)

    def review_skip():
        # Force a real missed deadline in the isolated preview. The UI and the
        # simulated bridge stay responsive while only the clock worker stalls.
        state("output", "preview")
        state("state", "playing")
        assert not mock.opens
        q("#wdHistory > summary").click()
        expect(q("#wdEvent")).to_have_value("peak")
        workers = [w for w in page.workers if "playbackClock.worker" in urlsplit(w.url).path]
        assert len(workers) == 1, [w.url for w in page.workers]
        start = snapshot()
        stall(workers[0], 110)
        page.wait_for_function("n => +document.querySelector('#dialog').dataset.skipped >= n",
                               arg=int(start["skipped"]) + 3)
        with page.expect_download() as saved:
            q("#wdSaveTiming").click()
        report = json.loads(saved.value.path().read_text(encoding="utf-8"))
        assert report["format"] == "open-ambilight.playback-timing.v1" and report["rate"] == 44
        assert report["missed"] >= int(start["skipped"]) + 3
        event = next((e for e in report["events"] if e["tick"] > int(start["ticks"])
                      and e["gapMs"] >= 100 and e["skipped"] >= 3), None)
        assert event and event["state"] == "playing" and event["time"] > float(start["time"]), report
        assert report["peak"]["gapMs"] >= event["gapMs"]
        tick = str(event["tick"])
        q("#wdEvent").select_option(tick)
        target = float(q("#wdEvent option:checked").get_attribute("data-time"))
        assert target == event["time"]
        expect(q("#wdLocate")).to_be_disabled()
        q("#wdGo").click()
        state("state", "paused")
        expect(q("#wdEvent")).to_have_value(tick)
        expect(q("#wdLocate")).to_be_enabled()
        assert float(snapshot()["time"]) > target
        q("#wdLocate").click()
        page.wait_for_function("t => +document.querySelector('#dialog').dataset.time === t", arg=target)
        ticks(3)
        state("state", "paused")
        state("cue", str(event["cue"]))
        assert float(snapshot()["time"]) == target
        print("PASS simulated worker stall, timing export and paused locate", event)

    def connect():
        opens = mock.opens
        first = len(mock.frames)
        q("#wdReview").click()
        expect(q("#wdConfirm")).not_to_be_checked()
        expect(q("#wdConnect")).to_be_disabled()
        assert mock.opens == opens, "Output opened before review"
        if q("#verifiedModes").is_visible():
            q("#verifiedModes").check()
            expect(q("#wdConnect")).to_be_disabled()
        q("#wdConfirm").check()
        q("#wdConnect").click()
        state("output", "connected")
        expect(q("#wdLocate")).to_be_disabled()
        ticks(5)
        initial = mock.frames[first:]
        assert mock.opens == opens + 1 and initial and all(not any(f) for _, f in initial), mock.errors

    open_show("nightfall&mix=redrocks")
    select("#wdClock", "44")
    ticks(3)
    before = snapshot()
    assert int(before["universes"]) == 101, before
    expect(q("#wdUniverse option")).to_have_count(int(before["universes"]))
    expect(q("#wdReview")).to_be_hidden()
    grid = q("#wdGrid")
    dark = grid.evaluate("c => c.toDataURL()")
    q("#wdGo").click()
    state("state", "playing")
    state("blackout", "false")
    starting = snapshot()
    ticks(45)
    played = snapshot()
    assert float(played["time"]) > 0.8, played
    elapsed = float(played["time"]) - float(starting["time"])
    deadlines = sum(int(played[k]) - int(starting[k]) for k in ("ticks", "skipped"))
    assert abs(deadlines - elapsed * 44) <= 2, (starting, played)
    assert grid.evaluate("c => c.toDataURL()") != dark, "Grid never changed on GO"
    q("#wdUniverse").select_option("1")
    ticks(3)
    grid.press("ArrowDown")
    expect(q("#wdAddress")).to_have_text("2.033")
    q("#wdBlackout").click()
    state("blackout", "true")
    frozen = snapshot()["time"]
    ticks(5)
    assert snapshot()["time"] == frozen
    q("#wdBlackout").click()
    state("blackout", "false")
    ticks(4)
    assert float(snapshot()["time"]) > float(frozen)
    q("#wdGo").click()
    state("state", "paused")
    q("#wdTime").evaluate("""input => {
        input.value = '42';
        input.dispatchEvent(new Event('change', {bubbles:true}));
    }""")
    page.wait_for_function("Math.abs(+document.querySelector('#dialog').dataset.time - 42) < 0.05")
    ticks(6)
    assert abs(float(snapshot()["time"]) - 42) < 0.05, snapshot()
    q("#wdGo").click()
    state("state", "playing")
    ticks(6)
    assert float(snapshot()["time"]) > 42
    review_skip()
    q("#wdReset").click()
    state("state", "ready")
    select("#wdMode", "stack")
    ticks(3)
    expect(q("#wdEvent")).to_have_value("peak")
    expect(q("#wdLocate")).to_be_disabled()
    q("#wdCue").select_option("2")
    q("#wdGo").click()
    state("state", "playing")
    state("cue", "2")
    q("#wdGo").click()
    state("cue", "3")
    close()
    assert not mock.opens and not mock.errors, mock.errors
    print("PASS Nightfall 44 Hz preview, timeline controls, seek, stack.",
          played["universes"], "universes,", played["ticks"], "ticks,", played["skipped"], "missed")

    open_show("strip")
    state("universes", "1")
    select("#wdClock", "40")
    connect()
    q("#wdGo").click()
    state("state", "playing")
    ticks(12)
    assert any(any(f) for _, f in mock.frames)
    master = q("#wdMaster")
    level = master.input_value()
    master.fill("0")
    ticks(10)
    assert all(not any(f) for _, f in mock.frames[-3:]), "Master at zero left pixels lit"
    master.fill(level)
    ticks(8)
    assert any(any(f) for _, f in mock.frames[-3:]), "Master did not restore the strip"
    q("#wdBlackout").click()
    state("blackout", "true")
    ticks(6)
    assert all(not any(f) for _, f in mock.frames[-3:])
    q("#wdBlackout").click()
    state("blackout", "false")
    ticks(8)
    assert any(any(f) for _, f in mock.frames[-4:])

    start, end = stall(page, 400)
    state("output", "connected")
    during = [(t, f) for t, f in mock.frames if start + 10 <= t <= end - 10]
    assert len(during) >= 6 and during[-1][0] - during[0][0] >= 200, "DMX stalled with UI"
    assert len(during) <= 1 + (end - start) / 25, "DMX exceeded the bridge clock"
    assert len({f for _, f in during}) >= 3, "DMX repeated a frozen look"
    ticks(8)  # Let the UI renew its lease before the longer stall.
    start, end = stall(page, 1650)
    state("output", "preview")
    state("state", "ready")
    state("blackout", "true")
    expect(q("#wdMessage")).to_contain_text("heartbeat lost")
    assert len(mock.stops) == 1 and start < mock.stops[0] < end, (start, mock.stops, end)
    stopped = len(mock.frames)
    ticks(12)
    assert len(mock.frames) == stopped and mock.opens == 1 and mock.token is None
    connect()
    q("#wdGo").click()
    state("state", "playing")
    ticks(8)
    assert any(any(f) for _, f in mock.frames[stopped:])
    close()
    assert len(mock.stops) == mock.opens == 2 and mock.token is None
    assert not mock.errors, mock.errors
    print("PASS 40 Hz strip, blackout and restore,", len(during),
          "frames during 400 ms UI stall. Watchdog stopped after", mock.stops[0] - start, "ms.")


with sync_playwright() as pw:
    browser = pw.chromium.launch(channel="chrome", headless=True, args=["--mute-audio"])
    context = browser.new_context(service_workers="block", viewport={"width": 1500, "height": 950})
    mock = MockBridge()
    context.route("**/*", mock.route)
    page = context.new_page()
    page.set_default_timeout(15000)
    page.on("pageerror", lambda error: mock.errors.append(str(error)))
    try:
        exercise(page, mock)
    except Exception:
        print("Worker desk failure", mock.errors, page.evaluate("""() => {
            const e = document.querySelector('#dialog');
            return {...e?.dataset, text:(e || document.body).innerText.slice(0,750)};
        }"""))
        raise
    finally:
        browser.close()
