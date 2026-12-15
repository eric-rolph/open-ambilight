"""Real player workers + loopback ArtTimeCode. Capture all lighting packets in memory."""
from contextlib import closing
import json
from pathlib import Path
import socket
import subprocess
import sys
from tempfile import TemporaryDirectory
import threading
from unittest.mock import patch

from smoke_clock_bridge import CLOCK, HOST, running_clock
from smoke_player_bridge import ROOT, bridge, player, simulated_bridge, wait_for
from smoke_player_routes import prepare
from console_input import sacn, sync_packet

PLAN = {"version": 2, "routes": [
    {"protocol": "sacn", "ip": "192.0.2.42", "first": 1, "last": 15, "start": 101}],
    "transport": {"sourceIp": "192.0.2.1", "artSyncPrefix": 0, "sacnSync": 63999, "sacnPriority": 90}}


class Capture(bridge.StudioDmx):
    def __init__(self, plan=PLAN):
        with patch.object(bridge, "_dmx_socket") as fake:
            fake.return_value.sendto.side_effect = self.capture
            routes = bridge.StudioRoutes(plan)
            assert fake.call_count == 1
        super().__init__(bridge.ArtNetBridge(), bridge.SacnBridge(), routes=routes)
        self.disconnect = threading.Event()
        self.frames = self.pulses = self.terminated = 0
        self.cid = None

    def close(self):
        self.routes.close()

    def capture(self, packet, target):
        assert target == ("192.0.2.42", 5568)
        if len(packet) == 49:
            identity, group, _ = sync_packet(packet, False)
            assert identity == self.cid and group == 63999
            assert self.pending == {}
            self.pulses += 1
        else:
            row = sacn(packet, extended=True)
            self.cid = self.cid or row.identity
            assert row.identity == self.cid and row.priority == 90
            assert self.pending.pop(row.universe - 100) == row.slots
            assert row.sync == (63999 if self._token else 0)
            self.terminated += int(row.terminated)
        return len(packet)

    def _transmit(self, data, terminate=False):
        self.pending = dict(data)
        super()._transmit(data, terminate)
        assert not self.pending
        self.frames += 1


def run(folder, browser):
    snapshot, (routes, _) = prepare(folder)
    clock = folder / "timecode.json"
    clock.write_text(json.dumps(CLOCK), encoding="utf-8")
    routes.write_text(json.dumps(PLAN), encoding="utf-8")
    report = json.loads(subprocess.check_output([
        "node", "scripts/player.mjs", str(snapshot), "--inspect", "--standby",
        "--routes", str(routes), "--timecode", str(clock)], cwd=ROOT, timeout=30))
    assert report["standby"] and report["routePlan"] == PLAN
    with (
        closing(Capture()) as desk,
        simulated_bridge(desk) as (_, port),
        player(snapshot, port, (routes, report["reviewSha256"]), timecode=clock, standby=True) as api,
        socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sender,
    ):
        sender.bind((HOST, 0))
        if browser:
            page = browser.new_page()
            page.goto(api.origin)
            page.get_by_text("Silent standby", exact=True).wait_for(timeout=5000)
            assert page.locator("#take").is_disabled()
        with running_clock(sender, 25):
            wait_for(lambda: api()["external"]["locked"], "clock lock")
            assert api("go")["standby"]
            wait_for(lambda: api()["frames"] > 10, "silent chase")
            assert desk.frames == 0 and desk._token is None
        wait_for(lambda: api()["syncHold"], "clock interruption")
        assert "Standby" in api("take", expected=400)["error"]
        with running_clock(sender, 46*25):
            wait_for(lambda: api()["external"]["locked"], "relock")
            assert api("resume")["cue"] == 4
            assert desk.frames == 0 and desk._token is None
            if browser:
                page.locator("#take").click(timeout=5000)
                page.locator("#cancel").click()
                assert desk._token is None
                page.locator("#take").click()
                page.locator("#accept").click()
                page.get_by_text("Bridge active", exact=True).wait_for(timeout=5000)
            else:
                assert api("take")["awaitingFirstFrame"]
                wait_for(lambda: api()["outputActive"], "first bridge acknowledgement")
            wait_for(lambda: desk.pulses >= 10, "synchronized output")
            assert api("blackout")["blackout"]
            assert not api("stop")["fault"]
            assert desk._token is None and desk.terminated == 33 and desk.frames == desk.pulses + 6
            print(f"PASS silent chase, hold, rejoin, manual takeover, blackout and release. "
                  f"{desk.pulses} sync pulses, 11 sparse universes, {desk.terminated} terminations.")


if __name__ == "__main__":
    if not __debug__ or sys.argv[1:] not in ([], ["--browser"]):
        raise SystemExit("Usage: python scripts/smoke_standby.py [--browser] (assertions required)")
    with TemporaryDirectory() as tmp:
        if len(sys.argv) == 2:
            from playwright.sync_api import sync_playwright
            with sync_playwright() as playwright:
                with playwright.chromium.launch(channel="chrome") as browser:
                    run(Path(tmp), browser)
        else:
            run(Path(tmp), None)
