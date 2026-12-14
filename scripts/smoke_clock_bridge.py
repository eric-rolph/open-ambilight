"""Run a routed player with a real loopback ArtTimeCode source and in-memory lighting.

Run python scripts/smoke_clock_bridge.py after npm ci. Requires 127.0.0.2:6454
to be available. The player binds it before any timecode packets are sent.
"""

from contextlib import closing, contextmanager
import json
from pathlib import Path
import socket
import subprocess
import sys
from tempfile import TemporaryDirectory
import threading
import time

from smoke_player_bridge import ROOT, player, simulated_bridge, wait_for
from smoke_player_routes import PLAN, RoutedDesk, SACN, prepare

HOST = "127.0.0.2"
CLOCK = {"version": 1, "protocol": "artnet", "bind": HOST, "source": HOST,
         "stream": 7, "rate": "25", "start": "01:00:00:00"}


def send_label(sender, relative, stream=7):
    seconds, frame = divmod(3600 * 25 + relative, 25)
    minutes, second = divmod(seconds, 60)
    hour, minute = divmod(minutes, 60)
    packet = b"Art-Net\0\x00\x97\x00\x0e\x00" + bytes([stream, frame, second, minute, hour, 1])
    sender.sendto(packet, (HOST, 6454))


@contextmanager
def running_clock(sender, first):
    # Follow a monotonic schedule even while the desk is waiting for an HTTP
    # response. An omitted label must never be supplied by the player itself.
    done = threading.Event()
    sent = []

    def run():
        origin = time.monotonic()
        while not done.is_set():
            frame = first + len(sent)
            send_label(sender, frame)
            sent.append(frame)
            done.wait(max(0, origin + len(sent) / 25 - time.monotonic()))

    thread = threading.Thread(target=run, daemon=True)
    thread.start()
    try:
        yield sent
    finally:
        done.set()
        thread.join()


def steady(desk):
    since, _, _ = desk.capture()

    def stable():
        count, history, dark = desk.capture()
        if count >= since + 4 and dark and history[-1] == history[-2]:
            return history[-1][0], dark

    return wait_for(stable, "three routed nodes to settle")


def illuminated(desk, previous=None):
    _, history, dark = desk.capture()
    return bool(history and dark and history[-1][0] != dark and history[-1][0] != previous)


def run(folder):
    snapshot, (routes, route_digest) = prepare(folder)
    clock = folder / "timecode.json"
    clock.write_text(json.dumps(CLOCK), encoding="utf-8")
    report = json.loads(subprocess.check_output(
        ["node", "scripts/player.mjs", str(snapshot), "--inspect", "--routes", str(routes),
         "--timecode", str(clock)], cwd=ROOT, timeout=30))
    assert report["routePlan"] == PLAN and report["timecode"] == CLOCK
    assert report["reviewSha256"] not in {route_digest, report["sha256"]}
    routing = routes, report["reviewSha256"]
    with (
        closing(RoutedDesk(PLAN)) as desk,
        simulated_bridge(desk) as (_, port),
        player(snapshot, port, routing, timecode=clock) as api,
        socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sender,
    ):
        sender.bind((HOST, 0))
        state = api()
        assert state["external"]["state"] == "waiting" and state["renderers"] == 2
        send_label(sender, -50, stream=8)
        wait_for(lambda: api()["external"]["rejected"] > 0, "rejection of the wrong stream")
        assert "lock" in api("go", expected=400)["error"].lower()
        assert desk.calls == [] and desk.count == 0

        with running_clock(sender, -25) as sent:
            wait_for(lambda: api()["external"]["locked"], "25 fps pre-roll lock")
            state = api("go")
            original = state["external"]["generation"]
            assert state["preRoll"] and state["blackout"] and state["time"] == 0
            pre, home = steady(desk)
            assert pre == home and any(any(slots) for slots in home.values())
            wait_for(lambda: api()["time"] >= 0.32, "opening cue")
            assert api()["lit"] > 0 and illuminated(desk)

        wait_for(lambda: api()["syncHold"], "hold after source loss")
        held = api()
        assert held["state"] == "paused" and held["external"]["state"] == "lost"
        assert held["time"] == sent[-1] / 25 and held["time"] == held["external"]["position"]
        assert held["cue"] == 1 and held["outputActive"] and not held["blackout"]
        live, aim = steady(desk)
        assert live != aim and "lock" in api("resume", expected=400)["error"].lower()

        with running_clock(sender, 46 * 25):
            wait_for(lambda: api()["external"]["locked"], "lock after locating to the drop")
            assert api()["external"]["position"] >= 46
            assert steady(desk) == (live, aim) and api()["syncHold"]
            assert "lock" in api("resume", generation=original, expected=400)["error"].lower()
            rejoined = api("resume")
            assert 46 <= rejoined["time"] < 75 and rejoined["cue"] == 4 and not rejoined["syncHold"]
            assert rejoined["state"] == "playing" and not rejoined["blackout"]
            wait_for(lambda: illuminated(desk, live), "the drop at all routed outputs")
            frozen = api("blackout")
            dark, pose = steady(desk)
            assert frozen["blackout"] and dark == pose
            assert all(any(dark[u]) for u in (11, 13, 15))
            assert api()["time"] == frozen["time"]
            restored = api("restore")
            assert restored["time"] > frozen["time"] and not restored["blackout"]
            wait_for(lambda: illuminated(desk), "restored lighting")
            assert api("pause")["state"] == "paused"
            _, last_pose = steady(desk)

        stopped = api("stop")
        assert stopped["state"] == "stopped" and not stopped["outputActive"] and not stopped["fault"]
        count, history, dark = desk.capture()
        assert desk._token is None and not dark
        assert history[-6:] == [(last_pose, False)] * 3 + [(last_pose, True)] * 3
        assert desk.terminations == 3 * len(SACN)
        assert desk.packets == (count - 3) * report["coverage"]["packets"] + desk.terminations
        print(f"PASS ArtTimeCode loopback, pre-roll, loss, stale resume, locate, blackout and stop. "
              f"{count} frames, {desk.packets} in-memory datagrams including {desk.terminations} terminations.")


if __name__ == "__main__":
    if len(sys.argv) != 1 or not __debug__:
        raise SystemExit("Usage: python scripts/smoke_clock_bridge.py (assertions required)")
    with TemporaryDirectory(prefix="oap-clock-") as tmp:
        run(Path(tmp))
