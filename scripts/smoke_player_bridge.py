"""Run a reviewed player snapshot twice against an isolated Studio bridge.

Usage: python scripts/smoke_player_bridge.py PATH.oap
Choose a show with an illuminated opening and at least one enabled moving head.
Only ephemeral loopback HTTP listeners are used. Both UDP outputs are in memory.
"""

from collections import deque
from contextlib import contextmanager
from http.client import HTTPConnection
from http.server import HTTPServer
import json
import os
from pathlib import Path
import re
import socket
import subprocess
import sys
from tempfile import TemporaryDirectory
import threading
import time

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import bridge  # noqa: E402

HOST = "127.0.0.1"


class Wire:
    """Decode the actual sender datagrams without opening a UDP socket."""

    def __init__(self, port):
        self.port = port
        self.slots = {}

    def sendto(self, packet, address):
        assert address == (HOST, self.port)
        if self.port == 6454:
            assert packet.startswith(b"Art-Net\0\x00\x50") and len(packet) == 530
            universe = int.from_bytes(packet[14:16], "little") + 1
        else:
            assert packet[4:13] == b"ASC-E1.17" and len(packet) == 638
            assert bool(packet[112] & 0x40) == self.terminate
            universe = int.from_bytes(packet[113:115], "big")
        assert universe not in self.slots
        self.slots[universe] = packet[-512:]


class Desk(bridge.StudioDmx):
    def __init__(self):
        art, sacn = bridge.ArtNetBridge(), bridge.SacnBridge()
        # Never pass an IP to either constructor. That would allocate a UDP socket.
        art._sock, sacn._sock = Wire(6454), Wire(5568)
        art.ip = sacn.ip = HOST
        super().__init__(art, sacn)
        self.history = deque(maxlen=8)
        self.count = 0
        self.disconnect = threading.Event()

    def _transmit(self, data, terminate=False):
        art, sacn = self.artnet._sock, self.sacn._sock
        art.slots, sacn.slots, sacn.terminate = {}, {}, terminate
        super()._transmit(data, terminate)
        assert art.slots == ({} if terminate else data)
        assert sacn.slots == data
        self.history.append((data, terminate))
        self.count += 1

    def capture(self):
        with self._lock:
            return self.count, list(self.history), self._dark


@contextmanager
def simulated_bridge(desk=None):
    if desk is None:
        desk = Desk()

    class Server(HTTPServer):
        def service_actions(self):
            desk.expire()

    with Server((HOST, 0), None) as server:
        endpoint = f"http://{HOST}:{server.server_port}"
        handler = bridge.make_handler(
            ".", *([None] * 5), desk.artnet, desk.sacn, *([None] * 6),
            endpoint, server.server_port, desk,
        )

        class Local(handler):
            def do_POST(self):
                if self.path not in {bridge.STUDIO_ROUTE + s for s in ("", "/open", "/stop")}:
                    return self.send_error(404)
                if desk.disconnect.is_set():
                    # Drop all requests, including /stop. The watchdog must act independently.
                    self.close_connection = True
                    return
                try:
                    super().do_POST()
                except (ConnectionResetError, BrokenPipeError):
                    # A fault-injection test may kill the writer mid-acknowledgement.
                    if not desk.disconnect.is_set():
                        raise

            def do_GET(self):
                self.send_error(404)

            do_HEAD = do_GET

        server.RequestHandlerClass = Local
        thread = threading.Thread(target=server.serve_forever, args=(0.02,), daemon=True)
        thread.start()
        try:
            yield desk, server.server_port
        finally:
            server.shutdown()
            thread.join()
            desk.expire(closing=True)


def request(port, path, body=None, headers=None):
    client = HTTPConnection(HOST, port, timeout=3)
    try:
        client.request("GET" if body is None else "POST", path, body, headers or {})
        response = client.getresponse()
        return response.status, response.read()
    finally:
        client.close()


def wait_for(check, what, timeout=6):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        result = check()
        if result:
            return result
        time.sleep(0.025)
    raise AssertionError("Timed out waiting for " + what)


@contextmanager
def player(snapshot, bridge_port, routing=None, *, timecode=None, standby=False, pair=None, pair_tls=None,
           takeover_ms=None, entry="scripts/player.mjs"):
    if routing:
        routes, digest = routing
    else:
        with snapshot.open("rb") as f:
            f.seek(-32, os.SEEK_END)
            digest = f.read().hex()
    with socket.socket() as s:
        s.bind((HOST, 0))
        port = s.getsockname()[1]
    origin = f"http://{HOST}:{port}"
    scheme = "https" if pair_tls else "http"
    command = ["node", str(entry), str(snapshot), "--port", str(port),
               "--bridge", f"{scheme}://{HOST}:{bridge_port}", "--review", digest]
    if pair_tls:
        command.extend(["--pair-tls", str(pair_tls)])
    if takeover_ms is not None:
        command.extend(["--takeover-ms", str(takeover_ms)])
    if routing:
        command.extend(["--routes", str(routes)])
    if standby:
        command.append("--standby")
    if pair:
        command.extend(["--pair", str(pair)])
    if timecode:
        command.extend(["--timecode", str(timecode)])
    env = {**os.environ, "NODE_USE_ENV_PROXY": "0", "NO_PROXY": HOST}
    with TemporaryDirectory(prefix="oap-smoke-") as journal_home:
        with run_console(command, {**env, "HOME": journal_home, "USERPROFILE": journal_home}, port, origin) as api:
            yield api


@contextmanager
def run_console(command, env, port, origin):
    process = subprocess.Popen(command, cwd=ROOT, env=env)
    try:
        def ready():
            if process.poll() is not None:
                raise AssertionError(f"Player exited during startup ({process.returncode})")
            try:
                code, page = request(port, "/")
            except ConnectionError:
                return None
            assert code == 200, code
            return re.search(rb"""(?:name=["']player-key["']\s+content=|const key = )["']([a-f0-9]{64})["']""", page)

        key = wait_for(ready, "player console", 25).group(1).decode()
        headers = {"X-Player-Key": key, "Origin": origin, "Content-Type": "application/json"}

        def api(action=None, *, expected=200, generation=None):
            path, body = "/api/state", None
            if action:
                state = api()
                data = {"action": action, "cue": state["cue"], "revision": state["revision"]}
                if action in {"take", "handover", "replace", "recover", "failback"}:
                    data["sampledAt"] = state["sampledAt"]
                if state.get("external") and action in {"go", "resume", "restore", "take", "handover", "replace", "recover", "failback"}:
                    data["generation"] = state["external"]["generation"] if generation is None else generation
                body = json.dumps(data)
                path = "/api/command"
            code, raw = request(port, path, body, headers)
            assert code == expected, (action, code, raw[:200])
            return json.loads(raw)

        api.origin = origin
        api.process = process
        yield api
    finally:
        if process.poll() is None:
            process.terminate()
        try:
            process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait()


def exercise(snapshot, lose_link, *, desk=None, routing=None):
    with simulated_bridge(desk) as (desk, port), player(snapshot, port, routing) as api:
        def steady():
            count, frames, held = desk.capture()
            if count > since + 2 and held and frames[-1] == frames[-2]:
                return frames[-1][0], held
            return None

        state = api()
        assert state["state"] == "ready" and state["blackout"] and state["bridge"]
        assert not state["outputActive"] and desk._token is None and desk.count == 0
        assert api("go")["state"] == "playing"
        wait_for(lambda: api()["sent"] > 0, "the first acknowledged player output")
        code, response = request(port, bridge.STUDIO_ROUTE + "/open", b"", {
            "Content-Type": "application/octet-stream", "X-Studio-Session": "open",
        })
        assert code == 400 and b"already in use" in response, (code, response[:100])

        def lit():
            count, frames, held = desk.capture()
            return count >= 4 and held and frames[-1][0] != held

        wait_for(lit, "a lit opening cue")
        assert api("pause")["state"] == "paused"
        since = desk.count
        live, aim = wait_for(steady, "a stable paused frame")
        assert live != aim, "Choose a snapshot with visible light in the opening cue"
        assert any(any(slots) for slots in aim.values()), "Choose a snapshot with moving heads"
        if lose_link:
            desk.disconnect.set()
            fault = wait_for(lambda: api().get("fault"), "player bridge fault")
            assert api()["state"] == "stopped"
        else:
            assert api("blackout")["blackout"]
            since = desk.count
            assert wait_for(steady, "manual blackout")[0] == aim, "Blackout changed aim or left light on"
            assert not api("restore")["blackout"]
            since = desk.count
            assert wait_for(steady, "restored cue")[0] == live, "Restore changed the paused cue"
            assert api("stop")["state"] == "stopped"

        def released():
            _, frames, held = desk.capture()
            # Three full dark frames precede the sACN stream termination packets.
            return not held and frames[-6:] == [(aim, False)] * 3 + [(aim, True)] * 3

        wait_for(released, "watchdog release" if lose_link else "stop release", bridge.STUDIO_TIMEOUT + 4)
        end = api()
        assert end["state"] == "stopped" and end["blackout"] and not end["outputActive"]
        assert bool(end["fault"]) == lose_link, end["fault"]
        desk.disconnect.clear()
        count = desk.count
        time.sleep(0.25)
        assert count == desk.count and desk._token is None, "Stopped player resumed output"
        print(f"Verified {len(live)} universes, {count} frames, Art-Net + sACN in memory. "
              + (f"Lost link, watchdog held aim. Fault: {fault}" if lose_link
                 else "Exclusive lease, GO, pause, blackout, restore and stop."))


if __name__ == "__main__":
    if len(sys.argv) != 2 or not __debug__:
        raise SystemExit("Usage: python scripts/smoke_player_bridge.py PATH.oap (assertions required)")
    for drop in (False, True):
        exercise(Path(sys.argv[1]).resolve(strict=True), drop)
