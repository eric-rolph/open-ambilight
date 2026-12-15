"""Hard-kill a chasing player. Loopback only. All lighting datagrams captured in memory."""
from contextlib import closing
import argparse
import json
import os
from pathlib import Path
import socket
import subprocess
from tempfile import TemporaryDirectory
import time

from smoke_clock_bridge import CLOCK, HOST, running_clock
from smoke_player_bridge import ROOT, player, request, simulated_bridge, wait_for
from smoke_player_routes import prepare
from smoke_standby import Capture, PLAN

SECOND = "127.0.0.3"


class SplitClock:
    def __init__(self, sender):
        self.sender = sender

    def sendto(self, packet, dest):
        for host in (HOST, SECOND):
            self.sender.sendto(packet, (host, dest[1]))


def tour(folder):
    snapshot = folder / "nightfall.oap"
    generate = """
        import {writeFile} from 'node:fs/promises';
        import {createJiti} from 'jiti';
        const jiti = createJiti(import.meta.url);
        const {productionNightfall} = await jiti.import('./src/studio/nightfallRig.ts');
        const {packPlayer} = await jiti.import('./src/studio/playerPackage.ts');
        const show = productionNightfall(false, 'redrocks');
        if (show.fixtures.length !== 400) throw Error('Incorrect tour rig.');
        const {bytes} = await packPlayer({show, mode:'timeline', audio:'nightfall', sensitivity:1});
        await writeFile(process.argv[1], bytes);
    """
    subprocess.run(["node", "--input-type=module", "-e", generate, str(snapshot)],
                   cwd=ROOT, check=True, timeout=45)
    return snapshot, (folder / "routes.json", None)


def run(folder, failure, touring=False):
    snapshot, (routes, _) = tour(folder) if touring else prepare(folder)
    plan = {**PLAN, "routes": [{**PLAN["routes"][0], "last": 101}]} if touring else PLAN
    universes = 101 if touring else 11
    end_packets = universes * 3
    clock, other = folder / "primary-clock.json", folder / "backup-clock.json"
    clock.write_text(json.dumps(CLOCK), encoding="utf-8")
    other.write_text(json.dumps({**CLOCK, "bind": SECOND}), encoding="utf-8")
    routes.write_text(json.dumps(plan), encoding="utf-8")
    base = ["node", "scripts/player.mjs", str(snapshot), "--routes", str(routes),
            "--timecode", str(clock), "--pair", "authority"]
    report = json.loads(subprocess.check_output([*base, "--inspect"], cwd=ROOT, timeout=30))
    assert report["pair"] and report["routePlan"] == plan
    assert len(report["universes"]) == universes
    review = report["reviewSha256"]
    tickets = folder / "tickets"
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    with closing(Capture(plan)) as desk, simulated_bridge(desk) as (_, bridge_port):
        process = subprocess.Popen([*base, "--port", str(port), "--tickets", str(tickets),
                                    "--review", review, "--bridge", f"http://127.0.0.1:{bridge_port}"],
                                   cwd=ROOT, env={**os.environ, "NODE_USE_ENV_PROXY": "0"})
        try:
            wait_for(lambda: (tickets / "backup.json").exists(), "tickets")
            with (
                player(snapshot, port, (routes, review), timecode=clock, pair=tickets / "primary.json") as primary,
                player(snapshot, port, (routes, review), timecode=other, pair=tickets / "backup.json") as backup,
                socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sender,
            ):
                sender.bind((HOST, 0))
                with running_clock(SplitClock(sender), 25):
                    wait_for(lambda: primary()["external"]["locked"] and backup()["external"]["locked"], "lock")
                    assert desk._token is None and not desk.frames
                    primary("go")
                    wait_for(lambda: primary()["outputActive"], "primary output")
                    backup("go")
                    wait_for(lambda: backup()["pair"].get("eligible"), "synchronized standby")
                    assert not backup()["outputActive"]
                    token, before = desk._token, desk.pulses
                    headers = {"Authorization": "Bearer " + json.loads(
                        (tickets / "primary.json").read_text(encoding="utf-8"))["ticket"]}
                    assert request(port, "/pair/stop", "{}")[0] == 403
                    assert request(port, "/pair/frame", '{"nonce":"stale"}', headers)[0] == 409
                    assert request(port, "/pair/join", json.dumps({"review": review}), headers)[0] == 409
                    if failure == "authority":
                        desk.disconnect.set()
                        process.kill()
                        process.wait(timeout=3)
                        wait_for(lambda: primary()["fault"] and backup()["fault"], "both players stopped")
                        wait_for(lambda: desk._token is None and desk.terminated == end_packets, "bridge expiry")
                        assert not primary()["outputActive"] and not backup()["outputActive"]
                        print("PASS authority killed, both desks stopped and bridge expired")
                        return
                    if failure == "stop":
                        assert not primary("stop")["fault"]
                        wait_for(lambda: backup()["fault"], "backup stopped")
                        assert desk._token is None and desk.terminated == end_packets
                        print("PASS deliberate primary stop inhibited takeover")
                        return
                    started = time.monotonic()
                    primary.process.kill()
                    primary.process.wait(timeout=3)
                    wait_for(lambda: backup()["outputActive"], "automatic takeover")
                    elapsed = time.monotonic() - started
                    assert backup()["pair"]["epoch"] == 2
                    assert request(port, "/pair/stop", "{}", headers)[0] == 409
                    wait_for(lambda: desk.pulses > before + 5, "continued output")
                    assert desk._token == token and token and not desk.terminated
                    assert not backup("blackout")["fault"]
                    assert desk._token is None and desk.terminated == end_packets
                    print(f"PASS primary killed, backup reported active in {elapsed:.3f} s, "
                          f"{desk.pulses} sync pulses, {universes} universes, one lease and {end_packets} final terminations")
        finally:
            process.terminate()
            process.wait(timeout=5)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--touring", action="store_true", help="Run with the extended 400-fixture Nightfall show")
    options = parser.parse_args()
    for failure in ("primary", "stop", "authority"):
        with TemporaryDirectory() as root:
            run(Path(root), failure, options.touring)
