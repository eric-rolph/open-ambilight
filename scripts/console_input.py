"""Opt-in console preview. Receive unicast ArtDmx or E1.31 from one configured IPv4 source.

Example: python scripts/console_input.py --protocol artnet --interface 192.168.1.20 --source 192.168.1.10
Stop with Ctrl+C. No network discovery, multicast, output, rebroadcast or recording.
See https://art-net.org.uk/downloads/art-net.pdf and
https://tsp.esta.org/tsp/documents/docs/ANSI_E1-31-2018.pdf.
"""

import argparse
from dataclasses import dataclass
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import ipaddress
import socket
import struct
import threading
import time

ORIGIN = "http://127.0.0.1:5191"
HOST, PORT = "127.0.0.1", 5194
PORTS = {"artnet": 6454, "sacn": 5568}
MAX_RECORDS = 4096
TIMEOUT = 2.5


@dataclass(frozen=True)
class Reading:
    universe: int
    sequence: int
    identity: bytes
    slots: bytes
    terminated: bool = False


def artdmx(raw: bytes) -> Reading | None:
    """Read only ArtDmx, ignoring ArtPoll, management and other opcodes."""
    if not 20 <= len(raw) <= 530 or raw[:10] != b"Art-Net\0\x00\x50":
        return None
    version, sequence = struct.unpack_from(">HB", raw, 10)
    universe, = struct.unpack_from("<H", raw, 14)
    length, = struct.unpack_from(">H", raw, 16)
    if version < 14 or universe > 32767 or length != len(raw) - 18 or length % 2:
        return None
    return Reading(universe, sequence, raw[13:14], raw[18:])


def sacn(raw: bytes) -> Reading | None:
    """Only unsynchronized DMX start code zero, without priority merging or per-address priority."""
    if not 126 <= len(raw) <= 638 or raw[:16] != b"\0\x10\0\0ASC-E1.17\0\0\0":
        return None
    if raw[18:22] != b"\0\0\0\x04" or raw[40:44] != b"\0\0\0\x02":
        return None
    for offset in (16, 38, 115):
        field, = struct.unpack_from(">H", raw, offset)
        if field != (0x7000 | (len(raw) - offset)):
            return None
    priority, sync, sequence, options, universe = struct.unpack_from(">BHBBH", raw, 108)
    if priority > 200 or sync or options & 0xA0 or not 1 <= universe <= 63999:
        return None
    count, = struct.unpack_from(">H", raw, 123)
    if raw[117:123] != b"\x02\xa1\0\0\0\x01" or count != len(raw) - 125 or raw[125]:
        return None
    return Reading(universe, sequence, raw[22:38], raw[126:], bool(options & 0x40))


def ipv4(value: str) -> str:
    try:
        address = ipaddress.IPv4Address(value)
    except ValueError as exc:
        raise argparse.ArgumentTypeError("Specify an IPv4 address") from exc
    if address.is_unspecified or address.is_multicast or address.is_reserved:
        raise argparse.ArgumentTypeError("Specify one unicast IPv4 address")
    return str(address)


class Console:
    def __init__(self, protocol: str, source: str, start: int | None):
        self.protocol = protocol
        self.source = ipv4(source)
        if protocol not in PORTS:
            raise ValueError("Expected artnet or sacn")
        low, high = (0, 32767) if protocol == "artnet" else (1, 63999)
        self.start = low if start is None else start
        if not low <= self.start <= high:
            raise ValueError(f"Start universe must be between {low} and {high}")
        self._lock = threading.Lock()
        self._data: dict[int, tuple[float, Reading]] = {}
        self._expire_at = 0.0

    def receive(self, raw: bytes, sender: str) -> None:
        if sender != self.source:
            return
        art = self.protocol == "artnet"
        packet = artdmx(raw) if art else sacn(raw)
        if packet is None:
            return
        universe = packet.universe - self.start + 1
        if not 1 <= universe <= 32768:
            return
        now = time.monotonic()
        with self._lock:
            if now >= self._expire_at:
                self._expire(now)
                self._expire_at = now + 0.5
            prior = self._data.get(universe)
            if prior and now - prior[0] < TIMEOUT:
                previous = prior[1]
                if previous.identity != packet.identity:
                    return  # One CID or physical port per universe until loss or termination.
                # Art-Net sequence zero disables sequencing. E1.31 includes zero in its wrap.
                if not (art and (not previous.sequence or not packet.sequence)):
                    delta = (previous.sequence - packet.sequence) % (255 if art else 256)
                    if delta < 20 and not packet.terminated:
                        return
            if packet.terminated:
                self._data.pop(universe, None)
            elif prior or len(self._data) < MAX_RECORDS:
                self._data[universe] = now, packet

    def _expire(self, now: float) -> None:
        for u in [u for u, (ts, _) in self._data.items() if now - ts >= TIMEOUT]:
            del self._data[u]

    def snapshot(self) -> bytes:
        # Big endian OAC1, protocol, reserved, first wire universe, record count.
        # The length preserves omitted trailing slots, which are unknown, not live levels.
        with self._lock:
            now = time.monotonic()
            self._expire(now)
            records = list(self._data.items())
        out = bytearray(struct.pack(">4sBBHH", b"OAC1", int(self.protocol == "sacn"), 0, self.start, len(records)))
        for u, (ts, packet) in records:
            out.extend(struct.pack(">HHH", u, int((now - ts) * 1000), len(packet.slots)))
            out.extend(packet.slots)
        return bytes(out)


def handler(console: Console):
    class Web(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def reply(self, options=False):
            if (self.client_address[0] != HOST or self.headers.get("Host") != f"{HOST}:{PORT}"
                    or self.headers.get("Origin") != ORIGIN or self.path != "/api/console"
                    or self.headers.get("Transfer-Encoding") or self.headers.get("Content-Length", "0") != "0"
                    or (not options and self.headers.get("X-Studio-Input") != "console")):
                self.send_error(403)
                return
            body = b"" if options else console.snapshot()
            self.send_response(204 if options else 200)
            self.send_header("Access-Control-Allow-Origin", ORIGIN)
            self.send_header("Access-Control-Allow-Headers", "X-Studio-Input")
            self.send_header("Access-Control-Allow-Methods", "POST, OPTIONS")
            self.send_header("Content-Type", "application/octet-stream")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            if body:
                self.wfile.write(body)

        def do_OPTIONS(self):
            self.reply(options=True)

        def do_POST(self):
            self.reply()

    return Web


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--protocol", required=True, choices=PORTS)
    parser.add_argument("--interface", required=True, type=ipv4, help="Local IPv4 address to receive on")
    parser.add_argument("--source", required=True, type=ipv4, help="Console IPv4 address to accept")
    parser.add_argument("--start-universe", type=int, help="Wire universe mapped to Studio universe 1")
    args = parser.parse_args()
    try:
        console = Console(args.protocol, args.source, args.start_universe)
    except ValueError as exc:
        parser.error(str(exc))
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as udp:
        if hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
            udp.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        udp.bind((args.interface, PORTS[args.protocol]))
        udp.settimeout(0.5)
        with ThreadingHTTPServer((HOST, PORT), handler(console)) as web:
            threading.Thread(target=web.serve_forever, daemon=True).start()
            print(f"Preview only. {args.protocol} from {args.source} on {args.interface}. "
                  f"Universe {console.start} maps to Studio 1. Ctrl+C stops the receiver.", flush=True)
            try:
                while True:
                    try:
                        raw, (peer, _) = udp.recvfrom(65535)
                    except socket.timeout:
                        continue
                    console.receive(raw, peer)
            except KeyboardInterrupt:
                pass
            finally:
                web.shutdown()


if __name__ == "__main__":
    main()
