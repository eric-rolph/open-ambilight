"""Observe one console's UDP OSC feedback. Eos health queries require --eos-query.
No playback commands, OSC forwarding or native console session membership.
See docs/console-session.md.
"""

import argparse
from collections import OrderedDict
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import re
import secrets
import socket
import threading
import time

if __package__:
    from .console_input import ORIGIN, ipv4
    from .show_protocols import OSC_LIMIT, console_reading, decode_osc, encode_osc
else:
    from console_input import ORIGIN, ipv4
    from show_protocols import OSC_LIMIT, console_reading, decode_osc, encode_osc


FRESH, LOST, PERIOD = 3, 10, 1
SCHEMA = "open-ambilight/console-session-1"
META = {"/eos/out/get/session": "Session", "/eos/out/get/version": "Version"}


def ma_signal(event, prefix, fader_range):
    path, tags, args = event["path"], event["tags"], event["args"]
    base = "/" + prefix + "/" if prefix else "/"
    if not path.startswith(base) or event["timeTag"] is not None:
        return
    addr = path[len(base) :]
    if re.fullmatch(r"(?:Page[1-9]\d{0,5}/)?Fader[1-9]\d{0,5}", addr) and tags == "i":
        n = args[0]
        if n < 0 or (fader_range and n > fader_range):
            return
        val = f"{n} raw" if not fader_range else f"{n}/{fader_range} · {n / fader_range:.1%}"
        return "Executor", path, val
    # These are console-local object addresses. No inference of sequence numbers.
    if not re.fullmatch(r"\d{1,6}(?:\.\d{1,6}){1,14}", addr) or tags not in ("si", "sif", "sii"):
        return
    name, mode = args[:2]
    if not re.fullmatch(r"[\w +.-]{1,48}", name):
        return
    if tags == "si" and mode in (0, 1):
        return "Button", path + " · " + name, "Pressed" if mode else "Released"
    if tags == "sif" and mode == 3 and 0 <= args[2] <= 100:
        return "Object fader", path + " · " + name, f"{args[2]:.1f}%"
    if tags == "sii" and 0 <= mode <= 3 and -100 <= args[2] <= 100:
        return "Fader delta", path + " · " + name, f"{args[2]:+d}% · mode {mode}"


class Desk:
    """Single UDP owner. The HTTP reader shares a lock, never a socket or a command queue."""

    def __init__(self, desk, source, *, eos_query=None, prefix="", fader_range=None):
        if desk not in ("eos", "ma3") or (
            eos_query is not None and (desk != "eos" or not 1 <= eos_query <= 65535)
        ):
            raise ValueError("Choose Eos for optional health queries and specify its OSC input port")
        if desk != "ma3" and (prefix or fader_range is not None):
            raise ValueError("Prefix and fader range apply only to grandMA3")
        if not re.fullmatch(r"[A-Za-z0-9_.-]{0,48}", prefix) or (
            fader_range is not None and not 1 <= fader_range <= 2**31 - 1
        ):
            raise ValueError("Use a short OSC prefix without slashes and a positive integer fader range")
        self.desk, self.source, self.port = desk, ipv4(source), eos_query
        self.prefix, self.fader_range = prefix, fader_range
        self.rows = OrderedDict()
        self.lock = threading.Lock()
        self.echo = self.last = self.rtt = self.challenge = None
        self.next_ping = self.next_info = 0
        self.expect = set()
        self.rejected = self.missed = self.errors = 0

    def queries(self, now):
        """Called from the UDP thread only. All outbound payloads are constructed here."""
        if not self.port or now < self.next_ping:
            return []
        if self.challenge is not None:
            self.missed += 1
        self.challenge = secrets.token_hex(12)
        self.sent, self.next_ping = now, now + PERIOD
        return [encode_osc("/eos/ping", "s", [self.challenge])]

    def receive(self, packet, sender, now):
        try:
            events = decode_osc(packet) if sender == self.source else []
        except ValueError:
            events = []
        if not events:
            self.rejected += 1
            return []
        replies = []
        for event in events:
            path, tags, args = event["path"], event["tags"], event["args"]
            if event["timeTag"] not in (None, "1"):
                self.rejected += 1
                continue
            if self.desk == "ma3":
                signal = ma_signal(event, self.prefix, self.fader_range)
            elif path in ("/eos/out/ping", "/eos/out/ping/"):
                if not self.challenge or tags != "s" or args != [self.challenge] or now >= self.next_ping:
                    self.rejected += 1
                    continue
                if self.echo is None or now - self.echo >= LOST:
                    self.rows.clear()
                    self.next_info = now
                self.rtt = round(1000 * (now - self.sent))
                self.echo, self.challenge = now, None
                if now >= self.next_info:
                    self.next_info = now + 5
                    self.expect = set(META)
                    replies = [encode_osc(p.replace("/out/", "/"), "", []) for p in META]
                continue
            elif path in META:
                # OSC does not echo a transaction ID for metadata. Show bounded raw values.
                if (
                    path not in self.expect
                    or now >= self.next_info - 3
                    or not tags
                    or any(t not in "ifsdTF" for t in tags)
                ):
                    self.rejected += 1
                    continue
                self.expect.remove(path)
                signal = META[path], tags, " · ".join(map(str, args))[:160]
            elif path in ("/eos/out/active/cue/text", "/eos/out/pending/cue/text") and tags == "s":
                signal = "Cue text", path.split("/")[3], args[0][:160]
            else:
                signal = console_reading(event) if path.startswith("/eos/out/") else None
                if signal and signal[0] == "Eos event" and len(args[0]) > 128:
                    # Do not compare a truncated label with a shorter Studio cue.
                    signal = signal[0], signal[1], "Long label · " + args[0][:128] + "…"
            if not signal:
                self.rejected += 1
                continue
            if self.last is not None and now - self.last >= LOST:
                self.rows.clear()
            self.last = now
            kind, address, value = signal
            key = kind, address.split("/")[0] if kind.startswith("Eos ") else "" if path in META else address
            self.rows[key] = (address, value, now)
            self.rows.move_to_end(key)
            if len(self.rows) > 64:
                self.rows.popitem(last=False)
        return replies

    def snapshot(self, now):
        # An unrelated cue or even valid metadata must never rescue a missed health probe.
        last = self.echo if self.port else self.last
        age = None if last is None else max(0, now - last)
        status = (
            "waiting"
            if age is None
            else "silent"
            if age >= LOST
            else "stale"
            if age >= FRESH
            else "responding"
            if self.port
            else "receiving"
        )
        rows = (
            [
                dict(kind=k[0], address=a, value=v, ageMs=max(0, int(1000 * (now - stamp))))
                for k, (a, v, stamp) in reversed(self.rows.items())
            ]
            if status not in ("waiting", "silent")
            else []
        )
        return dict(
            schema=SCHEMA,
            desk=self.desk,
            source=self.source,
            mode="query" if self.port else "passive",
            status=status,
            ageMs=None if age is None else int(age * 1000),
            rttMs=self.rtt if status == "responding" else None,
            ignored=self.rejected,
            missed=self.missed,
            sendErrors=self.errors,
            rows=rows,
        )


def monitor(desk, udp, stop):
    udp.settimeout(0.1)
    outbound = []
    while not stop.is_set():
        with desk.lock:
            outbound.extend(desk.queries(time.monotonic()))
        for payload in outbound:
            try:
                udp.sendto(payload, (desk.source, desk.port))
            except OSError:
                with desk.lock:
                    desk.errors += 1
        outbound.clear()
        try:
            packet, (sender, _) = udp.recvfrom(OSC_LIMIT + 1)
        except (TimeoutError, ConnectionResetError):
            pass
        except OSError as exc:
            if getattr(exc, "winerror", None) != 10040:  # Windows truncation
                raise
            with desk.lock:
                desk.rejected += 1
        else:
            with desk.lock:
                outbound.extend(desk.receive(packet, sender, time.monotonic()))


def server(desk, port=5209):
    class Status(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def do_GET(self):
            if (
                self.headers.get("Host") != f"127.0.0.1:{self.server.server_port}"
                or self.headers.get("Origin") not in (None, ORIGIN)
                or self.path != "/api/console-session"
            ):
                return self.send_error(403)
            with desk.lock:
                body = json.dumps(desk.snapshot(time.monotonic())).encode()
            self.send_response(200)
            self.send_header("Access-Control-Allow-Origin", ORIGIN)
            self.send_header("Content-Type", "application/json")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

    return ThreadingHTTPServer(("127.0.0.1", port), Status)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--desk", required=True, choices=("eos", "ma3"))
    parser.add_argument("--source", required=True, type=ipv4, help="Only accept UDP from this desk IP")
    parser.add_argument("--interface", type=ipv4, default="127.0.0.1")
    parser.add_argument("--listen", type=int, required=True, help="Local UDP port for console feedback")
    parser.add_argument(
        "--eos-query", type=int, help="Opt in to ping/session/version requests to this Eos port"
    )
    parser.add_argument("--prefix", default="", help="MA OSC prefix without slash")
    parser.add_argument("--fader-range", type=int, help="MA FaderRange, otherwise only raw values are shown")
    args = parser.parse_args()
    if not 1 <= args.listen <= 65535 or (args.interface == args.source and args.listen == args.eos_query):
        parser.error("Choose a valid feedback port distinct from a local desk input")
    try:
        desk = Desk(
            args.desk, args.source, eos_query=args.eos_query, prefix=args.prefix, fader_range=args.fader_range
        )
    except ValueError as exc:
        parser.error(str(exc))
    stop = threading.Event()
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as udp, server(desk) as http:
        udp.bind((args.interface, args.listen))
        thread = threading.Thread(target=http.serve_forever, daemon=True)
        thread.start()
        print(
            f"OSC feedback on {args.interface}:{args.listen} from {desk.source} · "
            + (f"Eos queries enabled on port {desk.port}" if desk.port else "passive")
            + " · Ctrl+C to stop"
        )
        try:
            monitor(desk, udp, stop)
        except KeyboardInterrupt:
            pass
        finally:
            http.shutdown()
            thread.join()


if __name__ == "__main__":
    main()
