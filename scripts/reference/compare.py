"""Run via isolate.sh in two new network namespaces. Compare receiver callbacks with Studio data."""
import base64
import hashlib
import json
from pathlib import Path
import socket
import struct
import subprocess
import sys
import tempfile
import time

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
import bridge


def check(ok, message):
    if not ok:
        raise ValueError(message)


def unpack(sample):
    data = base64.b64decode(sample["data"], validate=True)
    check(struct.unpack_from(">4sHH", data) == (b"OAD2", 101, 0), "Expected a 101-universe Studio frame.")
    frame = dict(struct.iter_unpack(">H512s", data[8:8 + 101 * 514]))
    check(set(frame) == set(range(1, 102)), "Incomplete universe list.")
    return frame


def compare(ns, binary, frames, mode):
    expected = {(u, i): slots for i, frame in enumerate(frames) for u, slots in frame.items()}
    with tempfile.TemporaryFile() as output, subprocess.Popen(
        ["nsenter", "-t", ns, "-n", binary], stdout=output, stderr=subprocess.PIPE, stdin=subprocess.PIPE
    ) as receiver:
        try:
            ready = receiver.stderr.readline()
            check(ready == b"READY\n", f"Receiver did not start: {ready!r}")
            time.sleep(0.75)
            sender = bridge.SacnBridge("192.0.2.17", source_ip="192.0.2.18", priority=120,
                                       synchronization=63999, multicast=mode == "multicast")
            try:
                for frame in frames:
                    for universe, slots in frame.items():
                        sender.send_universe(universe, slots)
                    sender.synchronize()
                    time.sleep(0.025)
                time.sleep(0.3)
            finally:
                sender._sock.close()
            _, err = receiver.communicate(b"\n", timeout=4)
            check(receiver.returncode == 0, f"Receiver failed: {err!r}")
        finally:
            if receiver.poll() is None:
                receiver.kill()
        output.seek(0)
        got = {}
        for u, seq, prio, sync, slots in struct.iter_unpack(">BBBH512s", output.read()):
            check((prio, sync) == (120, 63999), f"Unexpected priority or sync address on U{u}.")
            check((u, seq) in expected and (u, seq) not in got, f"Unexpected or duplicate U{u} sequence {seq}.")
            check(expected[u, seq] == slots, f"Slot mismatch on U{u} sequence {seq}.")
            got[u, seq] = slots
        missing = sorted(expected.keys() - got.keys())
        check(not missing, f"Missing {len(missing)} packets in {mode}. First missing pairs {missing[:8]}")
        return dict(mode=mode, transport="IPv4 UDP between isolated Linux network namespaces",
                    samples=len(frames), universes=101, packets=len(got), expected=len(expected),
                    priority=120, syncAddress=63999, bytesCompared=len(got) * 512, slotErrors=0,
                    scope="Receiver levels and metadata. Excludes sync latch, playback timing and physical equipment.")


def main(ns, binary, source, revision, results):
    check({name for _, name in socket.if_nameindex()} == {"lo", "lab0"}, "Run through isolate.sh.")
    check(Path("/proc/self/ns/net").readlink() != Path(f"/proc/{int(ns)}/ns/net").readlink(),
          "Expected a separate receiver network.")
    content = Path(source).read_bytes()
    frames = [unpack(row) for row in json.loads(content)["rows"]]
    check(len(frames) == 32, "Expected one sample per Nightfall cue.")
    reports = [compare(ns, binary, frames, mode) for mode in ("unicast", "multicast")]
    for report in reports:
        report.update(receiver="ETCLabs/sACN " + revision, samplesSha256=hashlib.sha256(content).hexdigest())
        path = Path(results) / ("sACN-" + report["mode"] + ".json")
        with path.open("x", encoding="utf8") as f:
            json.dump(report, f, indent=2)
        print(report["mode"], report["packets"], "matched")


if __name__ == "__main__":
    main(*sys.argv[1:])
