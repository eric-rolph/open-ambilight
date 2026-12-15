"""Observe one console's OSC feedback. Eos queries require --eos-query or --eos-tcp.
No playback commands, OSC forwarding or native console session membership.
See docs/console-session.md.
"""

import argparse
from collections import OrderedDict
from contextlib import suppress
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import re
import secrets
import socket
import sys
import threading
import time

if __package__:
    from .console_input import ORIGIN, ipv4
    from .console_stream import OscStream, framed
    from .show_protocols import OSC_LIMIT, console_key, console_reading, decode_osc, encode_osc, ma_signal
else:
    from console_input import ORIGIN, ipv4
    from console_stream import OscStream, framed
    from show_protocols import OSC_LIMIT, console_key, console_reading, decode_osc, encode_osc, ma_signal


FRESH, LOST, PERIOD = 3, 10, 1
SCHEMA = "open-ambilight/console-session-1"
FOCUS = "/eos/subscribe/param/pan/tilt"
META = {"/eos/out/get/session": "Session", "/eos/out/get/version": "Version"}
PATCH_TAGS = "issssiii" + "s" * 11 + "ii"
UID = re.compile(r"[a-fA-F0-9]{8}(?:-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}")


class PatchRead:
    """One Eos TCP /get/patch/channel/part request. No text fields, gel or notes are retained."""

    def __init__(self, channel, part, now):
        self.path = f"/eos/get/patch/{channel}/{part}"
        self.prefix = self.path.replace("/get/", "/out/get/") + "/"
        self.started = now
        self.target = dict(channel=channel, part=part)
        self.parts = []
        self.patch = None
        self.extra = {}

    def accept(self, path, tags, args, now):
        if not path.startswith(self.prefix) or now - self.started >= 2:
            return False
        suffix = path[len(self.prefix) :]
        portion = re.fullmatch(r"list/([0-9]{1,2})/([0-9]{1,2})", suffix)
        if portion:
            # OSC list convention. Only accept consecutive parts on this TCP stream.
            start, count = map(int, portion.groups())
            if (
                start != len(self.parts)
                or not count
                or start + count > len(PATCH_TAGS)
                or len(args) != count
                or tags != PATCH_TAGS[start : start + count]
            ):
                return False
            values = self.parts + args
            if len(values) >= 2 and (values[0] < -1 or not UID.fullmatch(values[1])):
                return False
            if len(values) >= 20:
                first, intensity = values[5:7]
                end = values[20] if len(values) == 21 else None
                if (
                    not 0 <= first <= 16777216
                    or not 0 <= intensity <= 16777216
                    or not 0 <= values[19] <= 9999
                    or (end is not None and (not first <= end <= 16777216 or bool(first) != bool(end)))
                ):
                    return False
                self.patch = dict(
                    **self.target,
                    index=values[0],
                    uid=values[1].lower(),
                    label=values[2][:160],
                    manufacturer=values[3][:160],
                    model=values[4][:160],
                    start=first,
                    intensity=intensity,
                    end=end,
                    partCount=values[19],
                )
                self.received = now
            self.parts = [None if 7 <= i <= 18 else v for i, v in enumerate(values)]
            return True
        # ETC's OSC Get and Dictionary spell the Augment3d suffix differently.
        aux = re.fullmatch(r"augment(?:ed)?3d/(position|beam)", suffix)
        if (
            not aux
            or aux[1] in self.extra
            or not tags.startswith("is")
            or args[0] < -1
            or not UID.fullmatch(args[1])
        ):
            return False
        if aux[1] == "position":
            if tags != "isffffffi":
                return False
            value = dict(xyz=args[2:5], orientation=args[5:8], fpe=args[8])
        else:
            if not tags.startswith("isfsi") or not 0 <= args[4] <= 16:
                return False
            if tags[:-1] != "isfsi" + "ff" * args[4] + "ssf" or tags[-1] not in "TF":
                return False
            value = dict(
                angle=args[2],
                color=args[3][:80],
                shutters=args[5:-4],
                gobo=args[-4][:80],
                name=args[-3][:80],
                rotation=args[-2],
                hidden=args[-1],
            )
        self.extra[aux[1]] = (args[0], args[1].lower(), value)
        return True

    def snapshot(self, now):
        if not self.patch:
            return None
        data = dict(self.patch, ageMs=max(0, int(1000 * (now - self.received))))
        for key, (index, uid, value) in self.extra.items():
            if uid == data["uid"] and index == data["index"]:
                data[key] = value
        return data


class Desk:
    """Single transport owner. The HTTP reader shares a lock, never a socket or a command queue."""

    def __init__(
        self,
        desk,
        source,
        *,
        eos_query=None,
        prefix="",
        fader_range=None,
        framing=None,
        watch_focus=False,
        patch=None,
    ):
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
        if framing is not None and (framing not in ("length", "slip") or not eos_query):
            raise ValueError("TCP needs an Eos query port and length or SLIP framing")
        if watch_focus and not framing:
            raise ValueError("Focus subscription requires Eos TCP")
        if patch is not None and (
            not framing
            or not isinstance(patch, (tuple, list))
            or len(patch) != 2
            or not all(type(n) is int for n in patch)
            or not 1 <= patch[0] <= 999999
            or not 0 <= patch[1] <= 9999
        ):
            raise ValueError("Patch monitoring requires Eos TCP, channel 1–999999 and part 0–9999")
        self.watch_patch = tuple(patch) if patch is not None else None
        self.framing, self.watch_focus = framing, watch_focus
        self.connection = self.failures = 0
        self.desk, self.source, self.port = desk, ipv4(source), eos_query
        self.prefix, self.fader_range = prefix, fader_range
        self.rows = OrderedDict()
        self.lock = threading.Lock()
        self.rejected = self.missed = self.errors = 0
        self.reset_link("connecting")

    def reset_link(self, state):
        self.link_state = state
        self.patch_read = None
        self.subscribed = False
        self.rows.clear()
        self.echo = self.last = self.rtt = self.challenge = None
        self.next_ping = self.next_info = 0
        self.expect = set()

    def queries(self, now):
        """Only the transport owner issues queries. Never accept browser command data."""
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
        outstanding = self.patch_read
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
                    if self.watch_patch:
                        self.patch_read = PatchRead(*self.watch_patch, now)
                        replies.append(encode_osc(self.patch_read.path, "", []))
                if self.watch_focus and not self.subscribed:
                    replies.append(encode_osc(FOCUS, "i", [1]))
                    self.subscribed = True
                continue
            elif path.startswith("/eos/out/get/patch/"):
                if not outstanding or not outstanding.accept(path, tags, args, now):
                    self.rejected += 1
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
            else:
                signal = console_reading(event) if path.startswith("/eos/out/") else None
            if not signal:
                self.rejected += 1
                continue
            if self.last is not None and now - self.last >= LOST:
                self.rows.clear()
            self.last = now
            kind, address, value = signal
            key = console_key(kind, address, self.rows)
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
        result = dict(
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
        if self.framing:
            result["stream"] = dict(
                framing=self.framing,
                port=self.port,
                state=self.link_state,
                connection=self.connection,
                failures=self.failures,
                watchFocus=self.watch_focus,
            )
            if self.watch_patch:
                channel, part = self.watch_patch
                result["stream"]["watchPatch"] = dict(channel=channel, part=part)
                if self.patch_read and status in ("responding", "stale"):
                    patch = self.patch_read.snapshot(now)
                    if patch:
                        result["patch"] = patch
        return result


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


def send_frames(sock, framing, packets):
    for packet in packets:
        sock.sendall(framed(packet, framing))


def watch_connection(desk, sock, stop):
    """One already connected Eos session. The reader is the only writer on this socket."""
    parser = OscStream(desk.framing)
    started = time.monotonic()
    sock.settimeout(0.1)
    with desk.lock:
        desk.connection += 1
        desk.reset_link("connected")
    try:
        while not stop.is_set():
            now = time.monotonic()
            with desk.lock:
                if now - (desk.echo if desk.echo is not None else started) >= LOST:
                    raise TimeoutError("Eos OSC echo expired")
                requests = desk.queries(now)
            send_frames(sock, desk.framing, requests)
            try:
                data = sock.recv(8192)
            except TimeoutError:
                continue
            if not data:
                raise ConnectionError("Eos closed the stream")
            for packet in parser.feed(data):
                with desk.lock:
                    replies = desk.receive(packet, desk.source, time.monotonic())
                send_frames(sock, desk.framing, replies)
    finally:
        if desk.subscribed and (stop.is_set() or sys.exc_info()[0] is KeyboardInterrupt):
            # A failed or lost stream cannot be relied on for an unsubscribe.
            with suppress(OSError):
                send_frames(sock, desk.framing, [encode_osc(FOCUS, "i", [0])])


def monitor_tcp(desk, interface, stop):
    """Reconnect only to the operator's selected peer, with bounded backoff."""
    if not desk.framing:
        raise ValueError("Configure an Eos OSC TCP session")
    delay = 0.25
    try:
        while not stop.is_set():
            with desk.lock:
                desk.reset_link("connecting")
            try:
                with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
                    sock.settimeout(1.5)
                    sock.bind((interface, 0))
                    sock.connect((desk.source, desk.port))
                    watch_connection(desk, sock, stop)
            except (OSError, ValueError) as exc:
                with desk.lock:
                    if desk.echo is not None:
                        delay = 0.25
                    if isinstance(exc, ValueError):
                        desk.rejected += 1
                    desk.failures += 1
                    desk.reset_link("retrying")
                stop.wait(delay)
                delay = min(delay * 2, 8.0)
    finally:
        with desk.lock:
            desk.reset_link("stopped")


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
            try:
                self.end_headers()
                self.wfile.write(body)
            except ConnectionError:
                # A tab switch can cancel an in-flight observation.
                self.close_connection = True

    return ThreadingHTTPServer(("127.0.0.1", port), Status)


def parse_args(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("--desk", required=True, choices=("eos", "ma3"))
    parser.add_argument("--source", required=True, type=ipv4, help="Console IPv4 address")
    parser.add_argument("--interface", type=ipv4, default="127.0.0.1")
    transport = parser.add_mutually_exclusive_group(required=True)
    transport.add_argument("--listen", type=int, help="Local UDP port for feedback")
    transport.add_argument(
        "--eos-tcp", type=int, help="Connect to this Eos OSC TCP port and query link health"
    )
    parser.add_argument("--framing", choices=("length", "slip"), help="Eos OSC 1.0 length or 1.1 SLIP")
    parser.add_argument("--watch-focus", action="store_true", help="Subscribe to Eos pan and tilt on TCP")
    parser.add_argument(
        "--patch",
        type=int,
        nargs=2,
        metavar=("CHANNEL", "PART"),
        help="Read one Eos channel part after a matching TCP ping",
    )
    parser.add_argument("--eos-query", type=int, help="Opt in to ping/session/version over UDP to this port")
    parser.add_argument("--prefix", default="", help="MA OSC prefix without slash")
    parser.add_argument("--fader-range", type=int, help="MA FaderRange, otherwise only raw values are shown")
    args = parser.parse_args(argv)
    if args.eos_tcp is not None:
        if args.eos_query is not None or not args.framing or args.desk != "eos":
            parser.error("--eos-tcp requires --desk eos and --framing. Omit --eos-query")
    elif args.framing or args.watch_focus:
        parser.error("--framing and --watch-focus require --eos-tcp")
    elif not 1 <= args.listen <= 65535 or (args.interface == args.source and args.listen == args.eos_query):
        parser.error("Choose a valid feedback port distinct from a local desk input")
    try:
        desk = Desk(
            args.desk,
            args.source,
            eos_query=args.eos_tcp if args.framing else args.eos_query,
            framing=args.framing,
            watch_focus=args.watch_focus,
            patch=args.patch,
            prefix=args.prefix,
            fader_range=args.fader_range,
        )
    except ValueError as exc:
        parser.error(str(exc))
    return args, desk


def main():
    args, desk = parse_args()
    stop = threading.Event()
    with server(desk) as http:
        thread = threading.Thread(target=http.serve_forever, daemon=True)
        thread.start()
        try:
            if desk.framing:
                focus = " · pan and tilt requested" if desk.watch_focus else ""
                if desk.watch_patch:
                    focus += f" · patch {desk.watch_patch[0]} part {desk.watch_patch[1]}"
                print(f"Eos OSC TCP {desk.framing} · {desk.source}:{desk.port}{focus} · Ctrl+C to stop")
                monitor_tcp(desk, args.interface, stop)
            else:
                with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as udp:
                    udp.bind((args.interface, args.listen))
                    print(
                        f"OSC feedback on {args.interface}:{args.listen} from {desk.source} · "
                        + (f"Eos queries enabled on port {desk.port}" if desk.port else "passive")
                        + " · Ctrl+C to stop"
                    )
                    monitor(desk, udp, stop)
        except KeyboardInterrupt:
            pass
        finally:
            http.shutdown()
            thread.join()


if __name__ == "__main__":
    main()
