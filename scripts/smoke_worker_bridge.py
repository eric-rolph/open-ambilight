"""Qualify the 400-fixture browser worker against the Python Studio bridge.

Run with Chrome and Playwright using a loopback production preview URL.
Only HTTP crosses loopback. The real Art-Net and sACN serializers write to
the same memory-only datagram sinks used by the standalone player test.
"""
import sys
import time
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright
from smoke_player_bridge import Desk, HOST, bridge, simulated_bridge


UNIVERSES = set(range(1, 102))
# Extended Red Rocks patch, by universe bank. Each physical mode must fit
# entirely within one universe. Axis offsets are zero-based within a fixture.
BANKS = (
    # start universe, count, width, first axis byte, number of axis bytes
    (1, 96, 65, 0, 4),    # Rivale
    (15, 48, 54, 2, 4),   # VL3600
    (21, 24, 15, 0, 4),   # Rogue R2X
    (22, 24, 68, 0, 4),   # Lucius
    (26, 48, 89, 0, 2),   # X4 Bar
)


def fixtures(bank):
    start, count, width = bank[:3]
    per_universe = 512 // width
    for i in range(count):
        yield start + i // per_universe, i % per_universe * width


def axes(frame):
    result = bytearray()
    for bank in BANKS:
        offset, size = bank[3:]
        for u, slot in fixtures(bank):
            result.extend(frame[u][slot + offset:slot + offset + size])
    return result


def connected_dark(held):
    # In a connected blackout VL selectors are off and rotation words
    # centered. On disconnect the bridge clears the three bytes together.
    result = {u: bytearray(slots) for u, slots in held.items()}
    for u, start in fixtures(BANKS[1]):
        for selector in (20, 24, 38, 41):
            i = start + selector - 1
            assert result[u][i:i + 3] == bytes(3)
            result[u][i + 1:i + 3] = b"\x7f\xff"
    return result


class TouringDesk(Desk):
    def __init__(self):
        super().__init__()
        self.timestamps = []
        self.mask = None
        self.errors = []

    def _frame(self, path, body):
        # Require the same OAD2 hold mask across the session. Independently
        # verify pan and tilt coverage for 192 heads plus 48 motorized bars.
        mask = body[8 + 514 * len(UNIVERSES):]
        if self.mask is None:
            assert body[:8] == b"OAD2\x00\x65\x00\x00"
            assert len(mask) == 64 * len(UNIVERSES)
            for bank in BANKS:
                offset, size = bank[3:]
                for u, slot in fixtures(bank):
                    for i in range(slot + offset, slot + offset + size):
                        assert mask[(u - 1) * 64 + i // 8] & (1 << (i % 8)), (u, i)
            assert not any(mask[35 * 64:]), "RGB tile or apron slot retained"
            self.mask = mask
        assert mask == self.mask
        return super()._frame(path, body)

    def _transmit(self, data, terminate=False):
        # Desk decodes every emitted universe and compares both transports
        # with their input. Retain timestamps only for a live session.
        assert data.keys() == UNIVERSES
        if not self.count:
            assert data == connected_dark(self._dark), "First transmitted frame was not dark"
        super()._transmit(data, terminate)
        if self._token:
            self.timestamps.append(self._last_send)

    def request(self, path, token, body):
        try:
            return super().request(path, token, body)
        except Exception as error:
            self.errors.append(repr(error))
            raise


def exercise(browser, base, desk, port):
    endpoint = f"http://{HOST}:{port}"
    site = urlsplit(base)
    context = browser.new_context(service_workers="block", viewport={"width": 1500, "height": 950})

    def local_only(route):
        request = route.request
        url = urlsplit(request.url)
        if request.url in [endpoint + bridge.STUDIO_ROUTE + suffix for suffix in ("", "/open", "/stop")]:
            if request.method in ("POST", "OPTIONS"):
                return route.continue_()
        if request.method in ("GET", "HEAD") and (site.scheme, site.netloc) == (url.scheme, url.netloc):
            return route.continue_()
        return route.abort()

    context.route("**/*", local_only)
    context.add_init_script("""localStorage.setItem('open-ambilight-settings-v2',
        JSON.stringify({bridgeUrl: '%s'}))""" % endpoint)
    page = context.new_page()
    page.on("pageerror", lambda error: desk.errors.append(str(error)))
    page.set_default_timeout(18000)
    q = page.locator
    panel = q("#dialog.wd-desk[open]")

    def state(key, value):
        expect(panel).to_have_attribute("data-" + key, value, timeout=18000)

    def sample(groups):
        target = desk.count + groups
        deadline = time.monotonic() + 6
        while desk.count < target and not desk.errors and time.monotonic() < deadline:
            page.wait_for_timeout(40)
        count, frames, held = desk.capture()
        assert not desk.errors, desk.errors
        assert count >= target and held and desk._token, (count, target, q("#wdMessage").text_content())
        return frames[-1][0], held

    page.goto(base + "?show=nightfall&mix=redrocks&panel=workerDesk", wait_until="domcontentloaded")
    state("state", "ready")
    state("universes", "101")
    q("#wdClock").select_option("40")
    q("#wdReview").click()
    expect(q("#wdRoute")).to_contain_text(endpoint)
    q("#verifiedModes").check()
    q("#wdConfirm").check()
    assert not desk._token and desk.count == 0
    q("#wdConnect").click()
    state("output", "connected")
    state("blackout", "true")
    dark, held = sample(4)
    assert dark == connected_dark(held), "Opening levels were not dark"

    q("#wdGo").click()
    state("state", "playing")
    state("blackout", "false")
    first = len(desk.timestamps)
    start, _ = sample(4)
    changed, _ = sample(65)
    times = desk.timestamps[first:]
    assert changed != start and axes(changed) != axes(start), "Touring rig did not move"
    hz = (len(times) - 1) / (times[-1] - times[0])
    gap = max(b - a for a, b in zip(times, times[1:]))
    assert 0 < hz <= 40.1, hz
    q("#wdGo").click()
    state("state", "paused")
    live, aim = sample(5)
    assert live != connected_dark(aim) and any(axes(live))
    assert axes(live) == axes(aim) and len(axes(live)) == 864
    q("#wdBlackout").click()
    state("blackout", "true")
    blank, _ = sample(5)
    assert blank == connected_dark(aim), "Blackout altered held slots or left lighting active"
    q("#wdBlackout").click()
    state("blackout", "false")
    restored, _ = sample(5)
    assert restored == live, "Paused lighting changed on restore"

    q("#wdClose").click()
    expect(panel).to_have_count(0)
    count, history, held = desk.capture()
    assert not held and not desk._token and not desk.errors, desk.errors
    assert history[-6:] == [(aim, False)] * 3 + [(aim, True)] * 3, "Stop did not preserve held slots"
    assert count == len(desk.timestamps) + 6
    print(f"PASS Nightfall 400 fixtures, 101 universes, 864 axis bytes. "
          f"{len(times)} playback groups at {hz:.2f} Hz with a 40 Hz target, peak gap {gap * 1000:.1f} ms. "
          f"{(count - 3) * 101} Art-Net and {count * 101} sACN packets in memory including release.")
    context.close()


if __name__ == "__main__":
    base = (sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:5302/").rstrip("/") + "/"
    if not __debug__ or urlsplit(base).hostname not in (HOST, "localhost", "::1"):
        raise SystemExit("Use a loopback Studio URL and keep Python assertions enabled.")
    with sync_playwright() as pw, simulated_bridge(TouringDesk()) as (desk, port):
        browser = pw.chromium.launch(channel="chrome", headless=True, args=["--mute-audio"])
        try:
            exercise(browser, base, desk, port)
        finally:
            browser.close()
