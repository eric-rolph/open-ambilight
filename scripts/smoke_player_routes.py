"""Exercise a generated, routed show through real player workers and an isolated bridge.

Run python scripts/smoke_player_routes.py after npm ci. HTTP is loopback only.
All Art-Net and sACN senders use simulated UDP sockets.
"""

from collections import deque
from contextlib import closing
from copy import deepcopy
import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import threading
from unittest.mock import patch

from smoke_player_bridge import ROOT, bridge, exercise, player, simulated_bridge

PLAN = {"version": 1, "routes": [
    {"protocol": "artnet", "ip": "127.0.0.2", "first": 1, "last": 4, "start": 200},
    {"protocol": "artnet", "ip": "127.0.0.3", "first": 4, "last": 8, "start": 30},
    {"protocol": "sacn", "ip": "127.0.0.4", "first": 8, "last": 15, "start": 5100},
]}

# Explicit wire address to Studio universe, independent of the routing implementation.
ART_A = {200: 1, 201: 2, 202: 3, 203: 4}
ART_B = {30: 4, 31: 5, 32: 6, 33: 7, 34: 8}
SACN = {5100: 8, 5103: 11, 5105: 13, 5107: 15}


def prepare(folder):
    snapshot = folder / "arena.oap"
    routes = folder / "routes.json"
    routes.write_text(json.dumps(PLAN), encoding="utf-8")
    # Put three moving heads on sparse universes to check that offsets survive
    # the gaps, and that sACN holds the mechanical channels through blackout.
    generate = """
        import { writeFile } from 'node:fs/promises';
        import { createJiti } from 'jiti';
        const jiti = createJiti(import.meta.url);
        const { createShow } = await jiti.import('./src/studio/presets.ts');
        const { packPlayer } = await jiti.import('./src/studio/playerPackage.ts');
        const show = createShow('arena');
        show.fixtures.filter(f => f.profile === 'head').slice(0, 3)
          .forEach((f, i) => f.dmxUniverse = 11 + 2 * i);
        const { bytes } = await packPlayer({ show, mode: 'timeline', audio: 'clock', sensitivity: 1 });
        await writeFile(process.argv[1], bytes);
    """
    subprocess.run(["node", "--input-type=module", "-e", generate, str(snapshot)],
                   cwd=ROOT, check=True, timeout=30)
    result = subprocess.run(["node", "scripts/player.mjs", str(snapshot), "--inspect", "--routes", str(routes)],
                            cwd=ROOT, stdout=subprocess.PIPE, check=True, timeout=30)
    report = json.loads(result.stdout)
    assert report["routePlan"] == PLAN
    assert report["universes"] == [1, 2, 3, 4, 5, 6, 7, 8, 11, 13, 15]
    assert report["coverage"] == {"mirrored": [4, 8], "packets": 13, "used": [4, 5, 4], "missing": []}
    assert report["reviewSha256"] != report["sha256"]
    return snapshot, (routes, report["reviewSha256"])


class RoutedDesk(bridge.StudioDmx):
    def __init__(self, plan):
        # Only the sender constructors see this mock. The HTTP server and player
        # communicate over their own ephemeral loopback ports.
        with patch.object(bridge.socket, "socket") as udp:
            udp.return_value.sendto.side_effect = self.record
            routes = bridge.StudioRoutes(plan)
            assert udp.call_count == 3
        super().__init__(bridge.ArtNetBridge(), bridge.SacnBridge(), routes=routes)
        self.disconnect = threading.Event()
        self.history = deque(maxlen=8)
        self.count = self.packets = self.terminations = 0
        self.frame = {}
        self.calls = []

    def request(self, path, token, body):
        self.calls.append(path)
        return super().request(path, token, body)

    def record(self, packet, address):
        self.packets += 1
        ip, port = address
        if port == 6454:
            assert packet.startswith(b"Art-Net\0\x00\x50") and len(packet) == 530
            output = int.from_bytes(packet[14:16], "little")
            terminate = False
        else:
            assert port == 5568 and packet[4:13] == b"ASC-E1.17" and len(packet) == 638
            output = int.from_bytes(packet[113:115], "big")
            terminate = bool(packet[112] & 0x40)
            self.terminations += int(terminate)
        key = (ip, port, output, terminate)
        assert key not in self.frame
        self.frame[key] = packet[-512:]
        return len(packet)

    def _transmit(self, data, terminate=False):
        self.frame = {}
        super()._transmit(data, terminate)
        expected = {("127.0.0.4", 5568, out, terminate): data[u] for out, u in SACN.items()}
        if not terminate:
            expected.update({("127.0.0.2", 6454, out, False): data[u] for out, u in ART_A.items()})
            expected.update({("127.0.0.3", 6454, out, False): data[u] for out, u in ART_B.items()})
        assert self.frame == expected
        self.history.append((data, terminate))
        self.count += 1

    def capture(self):
        with self._lock:
            return self.count, list(self.history), self._dark

    def close(self):
        self.routes.close()


def mismatch(snapshot, routing):
    moved = deepcopy(PLAN)
    moved["routes"][0]["start"] += 1
    with (
        closing(RoutedDesk(moved)) as desk,
        simulated_bridge(desk) as (_, port),
        player(snapshot, port, routing) as api,
    ):
        assert "route plan" in api("go", expected=400)["error"].lower()
        state = api()
        assert state["state"] == "stopped" and state["fault"] and state["blackout"]
        assert not state["outputActive"] and state["sent"] == 0
        assert desk.calls == [bridge.STUDIO_ROUTE + action for action in ("/open", "/stop")]
        assert desk._token is None and desk.packets == 0
        print("Changed bridge plan rejected before the first datagram. Unused lease released.")


if __name__ == "__main__":
    if len(sys.argv) != 1 or not __debug__:
        raise SystemExit("Usage: python scripts/smoke_player_routes.py (assertions required)")
    with TemporaryDirectory(prefix="oap-routes-") as folder:
        snapshot, routing = prepare(Path(folder))
        mismatch(snapshot, routing)
        for drop in (False, True):
            with closing(RoutedDesk(PLAN)) as desk:
                exercise(snapshot, drop, desk=desk, routing=routing)
                assert desk.terminations == 3 * len(SACN)
                assert desk.packets == (desk.count - 3) * 13 + desk.terminations
                assert all(any(desk.history[-1][0][u]) for u in (11, 13, 15))
                print(f"Verified {desk.packets} datagrams across 3 endpoints, 2 mirrors and sparse remaps.")
