"""Hard-kill a chasing player. Loopback only. All lighting datagrams captured in memory."""
from contextlib import closing, ExitStack
import argparse
import json
import os
from pathlib import Path
import socket
import subprocess
from tempfile import TemporaryDirectory
import time
import ssl
from http.client import HTTPConnection, HTTPSConnection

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


def secure_request(folder, port, path, body, headers, role):
    identity = json.loads((folder / (role + ".pair-tls.json")).read_text())
    context = ssl.create_default_context(cadata=identity["ca"])
    credentials = folder / (role + ".pem")
    credentials.write_text(identity["key"] + identity["cert"], encoding="ascii")
    context.load_cert_chain(credentials)
    with closing(HTTPSConnection("127.0.0.1", port, context=context, timeout=3)) as client:
        client.request("POST", path, body, headers)
        with client.getresponse() as reply:
            return reply.status, reply.read()


def run(folder, failure, touring=False, tls=False, browser=None):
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
    identity = folder / "identities"
    if tls:
        from provision_pair import provision
        provision(identity, "127.0.0.1", port)
        base.extend(["--pair-tls", str(identity / "authority.pair-tls.json")])

    def credential(role):
        return identity / (role + ".pair-tls.json") if tls else None

    def query(path, data, headers=None, role="primary"):
        if tls:
            return secure_request(identity, port, path, data, headers or {}, role)
        return request(port, path, data, headers)

    with closing(Capture(plan)) as desk, simulated_bridge(desk) as (_, bridge_port):
        process = subprocess.Popen([*base, "--port", str(port), "--tickets", str(tickets),
                                    "--review", review, "--bridge", f"http://127.0.0.1:{bridge_port}"],
                                   cwd=ROOT, env={**os.environ, "NODE_USE_ENV_PROXY": "0"})
        try:
            wait_for(lambda: (tickets / "backup.json").exists(), "tickets")
            with (
                player(snapshot, port, (routes, review), timecode=clock, pair=tickets / "primary.json",
                       pair_tls=credential("primary")) as primary,
                player(snapshot, port, (routes, review), timecode=other, pair=tickets / "backup.json",
                       pair_tls=credential("backup")) as backup,
                socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sender,
                ExitStack() as restarts,
            ):
                sender.bind((HOST, 0))
                if browser:
                    page = browser.new_page()
                    page.set_default_timeout(5000)
                    page.goto(primary.origin)
                    page.get_by_text("Armed · primary", exact=True).wait_for()
                    assert page.locator("#handover").is_disabled()
                with running_clock(SplitClock(sender), 25):
                    wait_for(lambda: primary()["external"]["locked"] and backup()["external"]["locked"], "lock")
                    assert desk._token is None and not desk.frames
                    def healthy(api):
                        state = api()
                        if state.get("fault"):
                            raise AssertionError("Player fault before handover: " + state["fault"])
                        return state

                    primary("go")
                    wait_for(lambda: healthy(primary)["outputActive"], "primary output")
                    assert "synchronized standby" in primary("handover", expected=400)["error"]
                    backup("go")
                    wait_for(lambda: healthy(backup)["pair"].get("eligible"), "synchronized standby")
                    assert not backup()["outputActive"]
                    token, before = desk._token, desk.pulses
                    headers = {"Authorization": "Bearer " + json.loads(
                        (tickets / "primary.json").read_text(encoding="utf-8"))["ticket"]}
                    assert query("/pair/stop", "{}")[0] == 403
                    if tls:
                        assert query("/pair/stop", "{}", headers, "backup")[0] == 403
                    assert query("/pair/frame", '{"nonce":"stale"}', headers)[0] == 409
                    assert query("/pair/join", json.dumps({"review": review}), headers)[0] == 409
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
                    if failure == "replace":
                        def credentials(file):
                            ticket = json.loads((tickets/file).read_text(encoding="utf-8"))
                            return {"Authorization":"Bearer " + ticket["ticket"]}

                        old, spare = credentials("backup.json"), credentials("backup-spare.json")
                        review_body = json.dumps({"review":review})
                        assert primary("replace",expected=400)["error"]
                        assert backup("replace",expected=400)["error"]
                        assert query("/pair/join", review_body, spare, "backup")[0] == 409
                        if not tls:
                            # Begin the request when the old standby is still joined.
                            # Delay its final byte until the authority has fenced it.
                            late = restarts.enter_context(closing(HTTPConnection("127.0.0.1", port, timeout=3)))
                            late.putrequest("POST", "/pair/stop")
                            late.putheader("Authorization", old["Authorization"])
                            late.putheader("Content-Length", "2")
                            late.endheaders(b"{")
                        backup.process.kill()
                        backup.process.wait(timeout=3)
                        wait_for(lambda: healthy(primary)["pair"]["replacement"]=="lost", "expired backup")
                        state = healthy(primary)
                        assert state["outputActive"] and not state["pair"]["eligible"]
                        assert state["pair"]["matches"]==0 and state["pair"]["peerAgeMs"] is None
                        if not tls:
                            late.send(b"}")
                            with late.getresponse() as response:
                                assert response.status==409
                                response.read()
                        assert query("/pair/stop", "{}", old, "backup")[0] == 409
                        assert query("/pair/join", review_body, spare, "backup")[0] == 409
                        assert primary("handover",expected=400)["error"]
                        assert primary("replace",generation=-1,expected=400)["error"]
                        if browser:
                            page.locator("#replace").click()
                            page.locator("#cancel").click()
                            assert primary()["pair"]["replacement"] == "lost"
                            page.locator("#replace").click()
                            page.locator("#accept").click()
                            page.get_by_text("Press GO on the replacement",exact=False).wait_for()
                            admission = primary()
                        else:
                            admission = primary("replace")
                        assert admission["pair"]["replacement"]=="open" and 0 < admission["pair"]["joinMs"] <= 60000
                        assert admission["outputActive"] and not admission["pair"]["eligible"]
                        assert primary("replace",expected=400)["error"]
                        assert query("/pair/join", '{"review":"wrong"}', spare, "backup")[0]==409
                        assert query("/pair/join", review_body, old, "backup")[0]==409
                        backup = restarts.enter_context(player(
                            snapshot, port, (routes,review), timecode=other,
                            pair=tickets/"backup-spare.json",pair_tls=credential("backup")))
                        wait_for(lambda:backup()["external"]["locked"],"replacement clock lock")
                        assert not backup("go")["outputActive"]
                        wait_for(lambda:healthy(backup)["pair"].get("eligible"),"replacement qualification")
                        state = healthy(primary)
                        assert healthy(backup)["pair"]["replacement"]=="replaced"
                        assert not backup()["outputActive"] and state["outputActive"]
                        assert query("/pair/stop", "{}", old, "backup")[0]==409
                        assert query("/pair/join", review_body, spare, "backup")[0]==409
                        assert desk._token==token and not desk.terminated and desk.pulses > before+5
                        before=desk.pulses
                        print("PASS backup loss, admission, old ticket fencing and independent standby lock")
                    started = time.monotonic()
                    if failure == "handover":
                        wait_for(lambda: healthy(primary)["pair"].get("eligible"), "primary sees standby")
                        assert "synchronized standby" in backup("handover", expected=400)["error"]
                        if browser:
                            page.locator("#handover").click()
                            page.locator("#cancel").click()
                            assert primary()["outputActive"] and not backup()["outputActive"]
                            page.locator("#handover").click()
                            page.locator("#accept").click()
                            page.get_by_text("Primary retired.", exact=False).wait_for()
                            result = primary()
                        else:
                            result = primary("handover")
                        assert result["state"] == "stopped" and not result["fault"] and not result["outputActive"]
                        assert result["pair"]["planned"] and result["pair"]["owner"] == "backup"
                    else:
                        primary.process.kill()
                        primary.process.wait(timeout=3)
                    wait_for(lambda: healthy(backup)["outputActive"], "automatic takeover")
                    elapsed = time.monotonic() - started
                    assert backup()["pair"]["epoch"] == 2
                    if failure == "replace":
                        assert query("/pair/stop", "{}", old, "backup")[0]==409
                    assert query("/pair/stop", "{}", headers)[0] == 409
                    wait_for(lambda: desk.pulses > before + 5, "continued output")
                    assert desk._token == token and token and not desk.terminated
                    assert not backup("blackout")["fault"]
                    assert desk._token is None and desk.terminated == end_packets
                    print(f"PASS {failure}, backup reported active in {elapsed:.3f} s, "
                          f"{desk.pulses} sync pulses, {universes} universes, one lease and {end_packets} final terminations")
        finally:
            process.terminate()
            process.wait(timeout=5)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--touring", action="store_true", help="Run with the extended 400-fixture Nightfall show")
    parser.add_argument("--tls", action="store_true", help="Use independent mTLS credentials on loopback")
    parser.add_argument("--browser", action="store_true", help="Drive handover and replacement through Chrome")
    options = parser.parse_args()
    for failure in ("primary", "handover", "replace", "stop", "authority"):
        with TemporaryDirectory() as root:
            if failure in ("handover", "replace") and options.browser:
                from playwright.sync_api import sync_playwright
                with sync_playwright() as pw, pw.chromium.launch(channel="chrome") as browser:
                    run(Path(root), failure, options.touring, options.tls, browser)
            else:
                run(Path(root), failure, options.touring, options.tls)
