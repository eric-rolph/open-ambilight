"""Serve the standalone Follow desk over loopback. OSC output is opt-in."""

import argparse
import ipaddress
import json
import re
import socket
import struct
import threading
import time
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import NamedTuple

HOST = "127.0.0.1"
DIST = Path(__file__).resolve().parents[1] / "dist"
TIMEOUT = 0.5
MAX_BODY = 4096
MIME = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".wasm": "application/wasm",
    ".woff2": "font/woff2",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".webp": "image/webp",
}


class Position(NamedTuple):
    x: float
    depth: float
    height: float
    gain: float
    diameter: float


def unique(pairs):
    obj = dict(pairs)
    if len(obj) != len(pairs):
        raise ValueError("Duplicate key")
    return obj


def positions(raw):
    data = json.loads(raw.decode("utf-8"), object_pairs_hook=unique)
    if not isinstance(data, dict) or data.keys() != {"targets"}:
        raise ValueError("Expected targets")
    rows = data["targets"]
    if not isinstance(rows, list) or len(rows) > 8:
        raise ValueError("Use up to eight targets")
    targets = {}
    for row in rows:
        if not isinstance(row, dict) or row.keys() != {"slot", *Position._fields}:
            raise ValueError("Invalid target")
        slot = row["slot"]
        if type(slot) is not int or not 1 <= slot <= 8 or slot in targets:
            raise ValueError("Invalid or repeated slot")
        point = Position(*(row[k] for k in Position._fields))
        for value, (lo, hi) in zip(
            point, [(0, 1), (0, 1), (0, 15), (0, 1), (0.1, 250)], strict=True
        ):
            if type(value) not in (float, int) or not lo <= value <= hi:
                raise ValueError("Target outside stage limits")
        targets[slot] = point
    return targets


def packet(slot, point):
    # The fixed OSC address has 24 ASCII bytes, then NUL and three pad bytes.
    return struct.pack(
        ">28s8s5f", f"/open-ambilight/follow/{slot}".encode("ascii"), b",fffff", *point
    )


class Relay:
    def __init__(self, destination="", send=None):
        self.destination = destination
        self.send = send
        self.lock = threading.Lock()
        self.live = {}
        self.deadline = 0
        self.accepted = 0

    def _release(self, slot):
        self.send(packet(slot, self.live[slot]._replace(gain=0)))
        del self.live[slot]

    def _quiet(self):
        for slot in list(self.live):
            try:
                self._release(slot)
            except OSError:
                # UDP is best effort. Never schedule endless retries.
                del self.live[slot]

    def publish(self, targets, started=None):
        with self.lock:
            if self.send is None:
                return None
            # A request that was still being read when a newer release arrived
            # must never resurrect that slot after the operator left the desk.
            now = time.monotonic()
            if started is not None and (
                started < self.accepted or now - started >= TIMEOUT
            ):
                raise ValueError("Stale snapshot")
            self.accepted = now if started is None else started
            try:
                # A POST is a complete snapshot. Loss keeps the last position
                # instead of silently moving the target to a placeholder.
                sent = 0
                for slot in list(self.live):
                    if slot not in targets or not targets[slot].gain:
                        self._release(slot)
                        sent += 1
                for slot, point in targets.items():
                    if point.gain:
                        self.send(packet(slot, point))
                        self.live[slot] = point
                        sent += 1
                self.deadline = time.monotonic() + TIMEOUT
                return sent
            except OSError:
                self._quiet()
                raise

    def expire(self):
        with self.lock:
            if self.live and time.monotonic() >= self.deadline:
                self._quiet()

    def close(self):
        with self.lock:
            self._quiet()
            self.send = None


@contextmanager
def output(host, port):
    if host is None and port is None:
        yield Relay()
        return
    if not host or not port or not 1 <= port <= 65535:
        raise ValueError("Specify both --osc-host and --osc-port 1..65535.")
    # Resolve once at startup. No browser message can set the endpoint.
    family, kind, proto, _, addr = socket.getaddrinfo(
        host, port, type=socket.SOCK_DGRAM
    )[0]
    ip = ipaddress.ip_address(addr[0])
    checked = getattr(ip, "ipv4_mapped", None) or ip
    if (
        checked.is_multicast
        or checked.is_unspecified
        or str(checked) == "255.255.255.255"
    ):
        raise ValueError("Choose a single unicast OSC destination.")
    label = f"[{ip}]:{port}" if ip.version == 6 else f"{ip}:{port}"
    with socket.socket(family, kind, proto) as udp:
        udp.setblocking(False)
        yield Relay(label, lambda data: udp.sendto(data, addr))


def static_files(root):
    """Only the build graph reachable from follow.html, never the whole dist."""
    root = root.resolve()
    assets = root / "assets"
    candidates = {}
    if assets.is_dir() and assets.resolve() == assets:
        for asset in assets.iterdir():
            if (
                asset.suffix in MIME
                and asset.suffix != ".html"
                and asset.is_file()
                and asset.resolve() == asset
            ):
                candidates[asset.name] = asset
    for name in ("favicon.svg", "studio.svg", "icons.svg"):
        p = root / name
        if p.is_file() and p.resolve() == p:
            candidates[name] = p
    entry = root / "follow.html"
    if not entry.is_file() or entry.resolve() != entry:
        raise ValueError("Run npm run build to create dist/follow.html.")
    pending = [entry]
    files = {}
    while pending:
        path = pending.pop()
        data = path.read_bytes()
        files["/" + path.relative_to(root).as_posix()] = (MIME[path.suffix], data)
        if path.suffix in (".html", ".js", ".css"):
            for match in re.finditer(rb"[\w.-]+", data):
                dep = candidates.pop(match[0].decode("ascii"), None)
                if dep:
                    pending.append(dep)
    return files


class FollowHandler(BaseHTTPRequestHandler):
    timeout = 2

    def log_request(self, code="-", size="-"):
        pass

    def reply(self, status, value, mime="application/json"):
        data = value if isinstance(value, bytes) else json.dumps(value).encode()
        self.send_response(status)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        self.send_header(
            "Content-Security-Policy", "frame-ancestors 'none'; base-uri 'none'"
        )
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(data)

    def allowed(self, post=False):
        hosts = self.headers.get_all("Host", [])
        if len(hosts) != 1 or hosts[0] not in self.server.hosts:
            return False
        origins = self.headers.get_all("Origin", [])
        return (not post and not origins) or origins == [f"http://{hosts[0]}"]

    def do_GET(self):
        if not self.allowed():
            return self.reply(403, {"error": "Local requests only"})
        path = self.path.partition("?")[0]
        if path == "/api/follow/status":
            relay = self.server.relay
            return self.reply(
                200,
                {"active": relay.send is not None, "destination": relay.destination},
            )
        asset = self.server.files.get(path)
        if not asset:
            return self.reply(404, {"error": "Not found"})
        return self.reply(200, asset[1], asset[0])

    def reject_snapshot(self, status, reason):
        # A Windows close with unread request bytes can discard the error
        # response. Finish writing first, then discard a small bounded tail.
        self.close_connection = True
        self.reply(status, {"error": reason})
        try:
            self.connection.shutdown(socket.SHUT_WR)
            end = time.monotonic() + .05
            remaining = 2 * MAX_BODY
            while remaining > 0:
                delay = end - time.monotonic()
                if delay <= 0:
                    break
                self.connection.settimeout(delay)
                chunk = self.rfile.read1(remaining)
                if not chunk:
                    break
                remaining -= len(chunk)
        except OSError:
            pass

    def do_POST(self):
        started = time.monotonic()
        if not self.allowed(post=True):
            return self.reject_snapshot(403, "Use the local Follow desk")
        if self.path != "/api/follow/positions":
            return self.reject_snapshot(404, "Not found")
        types = self.headers.get_all("Content-Type", [])
        if len(types) != 1 or not re.fullmatch(
            r'application/json(?:\s*;\s*charset\s*=\s*(?:utf-8|"utf-8"))?',
            types[0],
            re.IGNORECASE,
        ):
            return self.reject_snapshot(415, "Expected application/json")
        lengths = self.headers.get_all("Content-Length", [])
        if (
            "Transfer-Encoding" in self.headers
            or "Content-Encoding" in self.headers
            or len(lengths) != 1
            or not re.fullmatch("[0-9]{1,8}", lengths[0])
        ):
            return self.reject_snapshot(400, "Invalid framing")
        size = int(lengths[0])
        if size > MAX_BODY:
            return self.reject_snapshot(413, "Snapshot too large")
        try:
            raw = self.rfile.read(size)
            if len(raw) != size:
                raise ValueError("Truncated snapshot")
            targets = positions(raw)
        except (ValueError, RecursionError, TimeoutError):
            return self.reply(400, {"error": "Invalid target snapshot"})
        try:
            sent = self.server.relay.publish(targets, started)
        except ValueError:
            return self.reply(409, {"error": "Stale target snapshot"})
        except OSError:
            return self.reply(503, {"error": "OSC send failed"})
        if sent is None:
            return self.reply(409, {"error": "OSC output is disabled"})
        return self.reply(200, {"ok": True, "sent": sent})


class FollowServer(ThreadingHTTPServer):
    def __init__(self, port, root, relay):
        self.files = static_files(root)
        self.relay = relay
        super().__init__((HOST, port), FollowHandler)
        self.hosts = {f"{name}:{self.server_port}" for name in (HOST, "localhost")}

    def service_actions(self):
        self.relay.expire()

    def server_close(self):
        self.relay.close()
        super().server_close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=5198)
    parser.add_argument("--osc-host")
    parser.add_argument("--osc-port", type=int)
    args = parser.parse_args()
    if not 1 <= args.port <= 65535 or args.port in (5191, 5192, 5193):
        parser.error("Use a separate local HTTP port, for example 5198.")
    try:
        with (
            output(args.osc_host, args.osc_port) as relay,
            FollowServer(args.port, DIST, relay) as server,
        ):
            print(
                f"Follow desk http://{HOST}:{server.server_port}/follow.html",
                flush=True,
            )
            print(f"OSC {relay.destination or 'disabled'}", flush=True)
            server.serve_forever(poll_interval=0.05)
    except KeyboardInterrupt:
        pass
    except (OSError, ValueError) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()
