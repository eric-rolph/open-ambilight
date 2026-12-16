"""Exercise paired loss, recovery and handback. Loopback only. Capture sACN in memory."""
from contextlib import closing, contextmanager, ExitStack
from collections import Counter
import argparse
import json
import multiprocessing
import os
from pathlib import Path
import socket
import subprocess
from tempfile import TemporaryDirectory, TemporaryFile
from zipfile import ZipFile
from functools import partial
from hashlib import sha256
import time
from statistics import median
import ssl
from http.client import HTTPConnection, HTTPSConnection

from smoke_clock_bridge import CLOCK, HOST, send_label
from smoke_player_bridge import ROOT, player, request, simulated_bridge, wait_for
from smoke_player_routes import prepare
from smoke_standby import Capture, PLAN

SECOND = "127.0.0.3"

# Warm the primary and the simulated gateway on real synchronized packets
# before the second pair of renderers starts chasing. Count this entire
# window in sync-gap measurements, including the very first interval.
PRIMARY_PREROLL = 20
PAIR_PREROLL = 10


def health_sample(api, role, samples):
    state = api()
    keys = ("frames", "missed", "p95", "sent", "skipped", "renderers", "state", "outputActive", "fault")
    row = {key: state.get(key) for key in keys}
    external = state.get("external") or {}
    row.update(locked=external.get("locked"), labelAgeMs=external.get("ageMs"))
    samples[role] = row
    if state.get("fault") or state["renderers"] != 2:
        if state.get("initialFault"):
            row["initialFault"] = state["initialFault"]
        # Retain renderer drop notices even when a subsequent bridge shutdown
        # becomes the top-level fault. No auth headers or local file paths.
        row["rendererEvents"] = [s for s in state.get("log", []) if "Renderer " in s]
        raise AssertionError(f"Player fault before handover ({role}): {row}")
    return state


def record_authority_stop(log, readiness):
    # The player may see only an HTTP 409. Keep the authority's first stop
    # reason separately. Do not include the command line, tickets or paths.
    log.seek(0)
    for line in log:
        text = line.decode("utf-8", errors="replace").strip()
        print(text, flush=True)
        if text.startswith("Pair stopped · "):
            reason = text.removeprefix("Pair stopped · ")
            if reason != "Authority shut down.":
                readiness.setdefault("authorityStop", reason[:300])


class SplitClock:
    def __init__(self, sender):
        self.sender = sender

    def sendto(self, packet, dest):
        for host in (HOST, SECOND):
            self.sender.sendto(packet, (host, dest[1]))


def clock_source(stop, result):
    """Separate the 25 fps source from the gateway's packet decoding and HTTP threads."""
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sender:
        sender.bind((HOST, 0))
        split = SplitClock(sender)
        origin = time.monotonic()
        previous = origin
        frame = sent = 0
        longest = 0.0
        while not stop.wait(max(0, origin + frame / 25 - time.monotonic())):
            # Never manufacture a burst to hide a missed label.
            frame = max(frame, int((time.monotonic() - origin) * 25))
            send_label(split, 25 + frame)
            now = time.monotonic()
            if sent:
                longest = max(longest, now - previous)
            previous = now
            sent += 1
            frame += 1
        result.send(dict(sent=sent, omitted=frame-sent, maxSendGapMs=round(longest*1000, 3)))
        result.close()


@contextmanager
def isolated_clock(stats):
    # Never fork the gateway, its sockets or active threads into the source.
    ctx = multiprocessing.get_context("spawn")
    stop = ctx.Event()
    read, write = ctx.Pipe(duplex=False)
    with read, write, closing(ctx.Process(target=clock_source, args=(stop, write), daemon=True)) as proc:
        proc.start()
        write.close()
        try:
            yield stop
        finally:
            stop.set()
            proc.join(3)
            if proc.is_alive():
                proc.kill()
                proc.join()
            if proc.exitcode != 0 or not read.poll():
                raise RuntimeError(f"Isolated timecode source failed ({proc.exitcode})")
            stats.update(read.recv())
            print("ArtTimeCode source:", stats, flush=True)


class PulseCapture(Capture):
    """Timestamp complete synchronized frames at the simulated output, not the UI."""
    def __init__(self, plan, universes):
        self.expected = set(universes)
        self.times = []
        self.leases = set()
        self.sequences = {}
        self.terminations = Counter()
        self.identities = set()
        self.release_frames = 0
        self.fail_universe = None
        self.pulses_at_failure = None
        super().__init__(plan)

    def capture(self, packet, target):
        # The base capture independently decodes wire addresses, sync and
        # fixture bytes and rejects a changed source CID, group or priority.
        size = super().capture(packet, target)
        pulse = len(packet) == 49
        self.identities.add(self.cid)
        stream = 'sync' if pulse else int.from_bytes(packet[113:115], 'big') - 100
        if not pulse and packet[112] & 0x40:
            self.terminations[stream] += 1
        seq = packet[44] if pulse else packet[111]
        if stream == self.fail_universe and self._token:
            self.pulses_at_failure = self.pulses
            self.fail_universe = None
            raise OSError("Injected universe send error")
        if stream in self.sequences:
            assert seq == (self.sequences[stream] + 1) % 256, (stream, seq)
        self.sequences[stream] = seq
        if pulse:
            assert self._token
            self.leases.add(self._token)
            self.times.append(time.monotonic())
        return size

    def _transmit(self, data, terminate=False):
        assert data.keys() == self.expected
        if not self._token and not terminate:
            self.release_frames += 1
        super()._transmit(data, terminate)

    def gaps(self, start):
        times = self.times[max(0, start - 1):]
        return [round((b-a)*1000, 3) for a,b in zip(times, times[1:])]

    def record(self, measurements, name, first, elapsed):
        gaps = self.gaps(first)
        assert gaps
        measurements.append(dict(event=name, reportedActiveMs=round(elapsed*1000, 3),
                                 maxSyncGapMs=max(gaps), observedIntervals=len(gaps)))

    def verdict(self, failure, fixtures, measurements):
        assert len(self.leases) == len(self.identities) == 1 and self._token is None
        assert self.release_frames == 3 and self.terminated == 3 * len(self.expected)
        assert self.terminations == {universe: 3 for universe in self.expected}
        assert self.pulses == len(self.times) and self.pulses > 1
        gaps = sorted(self.gaps(1))
        return dict(scenario=failure, passed=True, fixtures=fixtures, universes=len(self.expected),
                    syncPulses=self.pulses, maxSyncGapMs=max(gaps), medianSyncGapMs=round(median(gaps),3),
                    bridgeLeases=len(self.leases), sourceCids=len(self.identities), transferWindows=measurements,
                    releaseFrames=self.release_frames, terminations=self.terminated,
                    elapsedMs=round((time.monotonic()-self.times[0])*1000,3))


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


def run(folder, failure, touring=False, tls=False, browser=None, takeover_ms=None, packaged=False, *,
        clock_stats=None, readiness=None):
    if readiness is None:
        readiness = {}
    entry = ROOT / "scripts/player.mjs"
    package_hash = None
    if packaged:
        kit = ROOT / "dist/Open-Ambilight-Player.zip"
        package_hash = sha256(kit.read_bytes()).hexdigest()
        with ZipFile(kit) as archive:
            archive.extractall(folder / "player")
        entry = folder / "player/player.mjs"
    launch = partial(player, entry=entry)
    snapshot, (routes, _) = tour(folder) if touring else prepare(folder)
    plan = {**PLAN, "routes": [{**PLAN["routes"][0], "last": 101}]} if touring else PLAN
    universes = 101 if touring else 11
    end_packets = universes * 3
    clock, other = folder / "primary-clock.json", folder / "backup-clock.json"
    clock.write_text(json.dumps(CLOCK), encoding="utf-8")
    other.write_text(json.dumps({**CLOCK, "bind": SECOND}), encoding="utf-8")
    routes.write_text(json.dumps(plan), encoding="utf-8")
    base = ["node", str(entry), str(snapshot), "--routes", str(routes),
            "--timecode", str(clock), "--pair", "authority"]
    if takeover_ms is not None:
        base.extend(["--takeover-ms", str(takeover_ms)])
    report = json.loads(subprocess.check_output([*base, "--inspect"], cwd=ROOT, timeout=30))
    assert report["pair"] and report["routePlan"] == plan
    assert report["takeoverMs"] == (takeover_ms or 250)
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

    with (closing(PulseCapture(plan, report["universes"])) as desk,
          simulated_bridge(desk) as (_, bridge_port), TemporaryFile() as authority_log):
        measurements = []
        def verdict():
            return {**desk.verdict(failure, len(report['fixtures']), measurements),
                    "reviewSha256": review, "snapshotSha256": report["sha256"], "packageSha256": package_hash}

        process = subprocess.Popen([*base, "--port", str(port), "--tickets", str(tickets),
                                    "--review", review, "--bridge", f"http://127.0.0.1:{bridge_port}"],
                                   cwd=ROOT, env={**os.environ, "NODE_USE_ENV_PROXY": "0"}, stdout=authority_log)
        try:
            wait_for(lambda: (tickets / "backup.json").exists(), "tickets")
            with (
                launch(snapshot, port, (routes, review), timecode=clock, pair=tickets / "primary.json",
                       pair_tls=credential("primary"), takeover_ms=takeover_ms) as primary,
                launch(snapshot, port, (routes, review), timecode=other, pair=tickets / "backup.json",
                       pair_tls=credential("backup"), takeover_ms=takeover_ms) as backup,
                ExitStack() as restarts,
            ):
                if browser:
                    page = browser.new_page()
                    page.set_default_timeout(5000)
                    page.goto(primary.origin)
                    page.get_by_text("Armed · primary", exact=True).wait_for()
                    assert page.locator("#handover").is_disabled()
                with isolated_clock(clock_stats if clock_stats is not None else {}) as mute:
                    def healthy(api):
                        role = "primary" if api is primary else "backup" if api is backup else "returning"
                        return health_sample(api, role, latest)

                    latest = {}
                    readiness.update(stage="clock lock", latest=latest)
                    wait_for(lambda: healthy(primary)["external"]["locked"] and
                             healthy(backup)["external"]["locked"], "lock")
                    assert desk._token is None and not desk.frames

                    readiness["stage"] = "primary GO"
                    primary("go")
                    wait_for(lambda: healthy(primary)["outputActive"], "primary output")
                    assert "synchronized standby" in primary("handover", expected=400)["error"]
                    # A simultaneous cold start of all five render paths can
                    # starve a worker on a shared runner. Keep testing actual
                    # output, with no clock pauses, retries or deadline changes.
                    readiness["stage"] = "primary pre-roll"
                    wait_for(lambda: healthy(primary)["outputActive"] and desk.pulses >= PRIMARY_PREROLL,
                             "synchronized primary pre-roll")
                    readiness["primaryPulses"] = desk.pulses
                    assert not healthy(backup)["outputActive"] and not desk.terminated
                    readiness["stage"] = "backup GO"
                    backup("go")
                    wait_for(lambda: healthy(backup)["pair"].get("eligible"), "synchronized standby")
                    readiness["stage"] = "paired pre-roll"
                    qualified = desk.pulses

                    def paired():
                        owner, standby = healthy(primary), healthy(backup)
                        assert owner["outputActive"] and not standby["outputActive"] and not desk.terminated
                        return desk.pulses >= qualified + PAIR_PREROLL

                    wait_for(paired, "synchronized paired pre-roll")
                    assert healthy(backup)["pair"]["eligible"] and latest["backup"]["locked"]
                    readiness.update(stage="qualified", pairedPulses=desk.pulses - qualified,
                                     atQualification=latest.copy())
                    token, before = desk._token, desk.pulses
                    headers = {"Authorization": "Bearer " + json.loads(
                        (tickets / "primary.json").read_text(encoding="utf-8"))["ticket"]}
                    assert query("/pair/stop", "{}")[0] == 403
                    if tls:
                        assert query("/pair/stop", "{}", headers, "backup")[0] == 403
                    assert query("/pair/frame", '{"nonce":"stale"}', headers)[0] == 409
                    assert query("/pair/join", json.dumps({"review": review}), headers)[0] == 409
                    if failure in ("authority", "bridge", "clock", "universe"):
                        if failure in ("authority", "bridge"):
                            desk.disconnect.set()
                        if failure == "authority":
                            process.kill()
                            process.wait(timeout=3)
                        if failure == "clock":
                            mute.set()
                        if failure == "universe":
                            desk.fail_universe = report["universes"][universes//2]
                        wait_for(lambda: primary()["fault"] and backup()["fault"], "both players stopped")
                        wait_for(lambda: desk._token is None and desk.terminated == end_packets, "bridge expiry")
                        assert not primary()["outputActive"] and not backup()["outputActive"]
                        if failure == "universe":
                            assert desk.pulses == desk.pulses_at_failure, "partial frame synchronized"
                        return verdict()
                    if failure == "stop":
                        assert not primary("stop")["fault"]
                        wait_for(lambda: backup()["fault"], "backup stopped")
                        assert desk._token is None and desk.terminated == end_packets
                        return verdict()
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
                        backup = restarts.enter_context(launch(
                            snapshot, port, (routes,review), timecode=other,
                            pair=tickets/"backup-spare.json",pair_tls=credential("backup"),takeover_ms=takeover_ms))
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
                    if failure == "handover":
                        wait_for(lambda: healthy(primary)["pair"].get("eligible"), "primary sees standby")
                        assert "synchronized standby" in backup("handover", expected=400)["error"]
                        if browser:
                            page.locator("#handover").click()
                            page.locator("#cancel").click()
                            assert primary()["outputActive"] and not backup()["outputActive"]
                            page.locator("#handover").click()
                            before, started = desk.pulses, time.monotonic()
                            page.locator("#accept").click()
                            page.get_by_text("Primary retired.", exact=False).wait_for()
                            result = primary()
                        else:
                            before, started = desk.pulses, time.monotonic()
                            result = primary("handover")
                        assert result["state"] == "stopped" and not result["fault"] and not result["outputActive"]
                        assert result["pair"]["planned"] and result["pair"]["owner"] == "backup"
                    else:
                        before, started = desk.pulses, time.monotonic()
                        primary.process.kill()
                        primary.process.wait(timeout=3)
                    wait_for(lambda: healthy(backup)["outputActive"], "automatic takeover")
                    elapsed = time.monotonic() - started
                    assert backup()["pair"]["epoch"] == 2
                    if failure == "replace":
                        assert query("/pair/stop", "{}", old, "backup")[0]==409
                    assert query("/pair/stop", "{}", headers)[0] == 409
                    wait_for(lambda: desk.pulses > before + 5, "continued output")
                    desk.record(measurements, "handover" if failure == "handover" else "primary loss",
                                before, elapsed)
                    assert desk._token == token and token and not desk.terminated
                    if failure == "failback":
                        returning = {"Authorization": "Bearer " + json.loads(
                            (tickets / "primary-return.json").read_text(encoding="utf-8"))["ticket"]}
                        joining = json.dumps({"review":review})
                        assert query("/pair/join", joining, returning)[0] == 409
                        assert backup("failback", expected=400)["error"]
                        assert backup("recover", generation=-1, expected=400)["error"]
                        if browser:
                            page.goto(backup.origin)
                            page.locator("#recover").click()
                            page.locator("#cancel").click()
                            assert backup()["pair"]["recovery"] == "available"
                            page.locator("#recover").click()
                            page.locator("#accept").click()
                            page.get_by_text("Press GO on the returning primary", exact=False).wait_for()
                        else:
                            assert backup("recover")["pair"]["recovery"] == "open"
                        assert query("/pair/join", joining, headers)[0] == 409
                        assert query("/pair/stop", "{}", headers)[0] == 409
                        assert query("/pair/join", '{"review":"wrong"}', returning)[0] == 409
                        if tls:
                            assert query("/pair/join", joining, returning, "backup")[0] == 403
                        recovered = restarts.enter_context(launch(
                            snapshot, port, (routes,review), timecode=clock,
                            pair=tickets/"primary-return.json", pair_tls=credential("primary"),takeover_ms=takeover_ms))
                        wait_for(lambda:recovered()["external"]["locked"], "recovery lock")
                        assert not recovered("go")["outputActive"]
                        wait_for(lambda:healthy(backup)["pair"]["canReturn"], "handback alignment")
                        assert healthy(backup)["outputActive"] and not recovered()["outputActive"]
                        assert query("/pair/join", joining, returning)[0] == 409
                        assert query("/pair/stop", "{}", headers)[0] == 409
                        assert recovered("failback", expected=400)["error"]
                        assert backup("failback", generation=-1, expected=400)["error"]
                        if browser:
                            page.locator("#failback").click()
                            page.locator("#cancel").click()
                            assert backup()["outputActive"] and not recovered()["outputActive"]
                            page.locator("#failback").click()
                            first, mark = desk.pulses, time.monotonic()
                            page.locator("#accept").click()
                        else:
                            first, mark = desk.pulses, time.monotonic()
                            assert not backup("failback")["outputActive"]
                        wait_for(lambda:healthy(recovered)["outputActive"], "returned primary")
                        returned = time.monotonic() - mark
                        wait_for(lambda:healthy(backup)["pair"]["eligible"], "fresh standby qualification")
                        assert not backup()["outputActive"] and recovered()["pair"]["epoch"] == 3
                        assert desk._token == token and not desk.terminated
                        assert query("/pair/stop", "{}", headers)[0] == 409
                        desk.record(measurements, "operator failback", first, returned)
                        first, mark = desk.pulses, time.monotonic()
                        recovered.process.kill()
                        recovered.process.wait(timeout=3)
                        wait_for(lambda:healthy(backup)["outputActive"], "second takeover")
                        regained = time.monotonic() - mark
                        assert backup()["pair"]["epoch"] == 4 and backup()["pair"]["recovery"] == "spent"
                        assert backup("recover", expected=400)["error"]
                        assert query("/pair/stop", "{}", returning)[0] == 409
                        assert query("/pair/stop", "{}", headers)[0] == 409
                        wait_for(lambda:desk.pulses > first + 5, "second takeover output")
                        desk.record(measurements, "second primary loss", first, regained)
                        assert desk._token == token and not desk.terminated
                    assert not backup("blackout")["fault"]
                    assert desk._token is None and desk.terminated == end_packets
                    return verdict()
        finally:
            process.terminate()
            process.wait(timeout=5)
            record_authority_stop(authority_log, readiness)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--touring", action="store_true", help="Run with the extended 400-fixture Nightfall show")
    parser.add_argument("--packaged", action="store_true", help="Test the built player ZIP on all stations")
    parser.add_argument("--tls", action="store_true", help="Use independent mTLS credentials on loopback")
    parser.add_argument("--browser", action="store_true", help="Drive handover, replacement and failback through Chrome")
    parser.add_argument("--takeover-ms", type=int, choices=(125,250), help="Primary watchdog in ms (default 250)")
    parser.add_argument("--max-sync-gap-ms", type=int, help="Fail if any interval between sync pulses exceeds this budget")
    parser.add_argument("--report", type=Path, help="Save lab evidence to a new JSON file")
    cases = ("primary","handover","replace","failback","stop","clock","universe","bridge","authority")
    parser.add_argument("--scenario", choices=cases, action="append", help="Select individual scenarios")
    options = parser.parse_args()
    if not __debug__:
        parser.error("Run with Python assertions enabled.")
    if options.max_sync_gap_ms is not None and options.max_sync_gap_ms <= 0:
        parser.error("Choose a positive sync gap budget.")
    if options.report and options.report.exists():
        parser.error("Choose a new report path.")
    evidence = dict(version=1, scope="One host, loopback ArtTimeCode, simulated sACN gateway",
                    tls=options.tls, touring=options.touring, takeoverMs=options.takeover_ms or 250,
                    maxSyncGapBudgetMs=options.max_sync_gap_ms, passed=False, scenarios=[])
    try:
        for failure in options.scenario or cases:
            evidence["pending"] = failure
            source = evidence["pendingClock"] = {}
            readiness = evidence["pendingReadiness"] = {}
            with TemporaryDirectory() as root:
                if failure in ("handover", "replace", "failback") and options.browser:
                    from playwright.sync_api import sync_playwright
                    with sync_playwright() as pw, pw.chromium.launch(channel="chrome") as browser:
                        result = run(Path(root), failure, options.touring, options.tls, browser, options.takeover_ms, options.packaged, clock_stats=source, readiness=readiness)
                else:
                    result = run(Path(root), failure, options.touring, options.tls, takeover_ms=options.takeover_ms, packaged=options.packaged, clock_stats=source, readiness=readiness)
                result["clockSource"] = evidence.pop("pendingClock")
                result["readiness"] = evidence.pop("pendingReadiness")
                evidence["scenarios"].append(result)
                if options.max_sync_gap_ms and result["maxSyncGapMs"] > options.max_sync_gap_ms:
                    result["passed"] = False
                    result["error"] = f"Observed {result['maxSyncGapMs']} ms sync gap exceeds {options.max_sync_gap_ms} ms"
                    raise SystemExit(f"FAIL {failure}: {result['error']}")
                print(f"PASS {failure}, {result['fixtures']} fixtures, {result['universes']} universes, "
                      f"one lease, {result['terminations']} terminations, {result['syncPulses']} sync pulses, "
                      f"longest gap {result['maxSyncGapMs']} ms", flush=True)
                for event in result["transferWindows"]:
                    print(f"  {event['event']}, active in {event['reportedActiveMs']} ms, "
                          f"longest gap {event['maxSyncGapMs']} ms", flush=True)
        del evidence["pending"]
        evidence["passed"] = True
    finally:
        if options.report:
            with options.report.open("x", encoding="utf-8") as out:
                json.dump(evidence, out, indent=2)
                out.write("\n")
