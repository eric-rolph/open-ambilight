"""Local OSC and PosiStageNet monitor. Incoming packets never control the show."""

import argparse
from contextlib import closing
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import ipaddress
import json
from pathlib import Path
import socket
import threading
import time
from urllib.parse import urlsplit

if __package__:
    from . import show_protocols as wire
else:
    import show_protocols as wire


HOST, PORT = "127.0.0.1", 5199
STUDIO = "http://127.0.0.1:5191"
DEFAULT_PORTS = {"osc": 9000, "psn": 56565}
STATIC = {
    "/": ("show-control.html", "text/html"),
    "/control.js": ("show-control.js", "text/javascript"),
    "/control.css": ("show-control.css", "text/css"),
}
require = wire.require


def ipv4(value):
    ip = ipaddress.IPv4Address(value)
    require(
        not ip.is_multicast and not ip.is_unspecified and not ip.is_reserved and int(ip) >> 24 != 0,
        "Use an explicit unicast IPv4 address",
    )
    return str(ip)


def port_number(port):
    return wire.integer(port, 1024, 65535)


def target(value, allow_group=False):
    if not value:
        return None
    ip, port = value
    return (wire.PSN_GROUP if allow_group and ip == wire.PSN_GROUP else ipv4(ip), port_number(int(port)))


class Listener:
    def __init__(self, protocol, interface, source, group=None):
        self.protocol = protocol
        self.interface = interface
        self.source = source
        self.group = group
        self.port = DEFAULT_PORTS[protocol]
        self.lock = threading.Lock()
        self.sock = self.worker = None
        self.limit = wire.OSC_LIMIT if protocol == "osc" else wire.PSN_LIMIT
        self.reset()

    def reset(self):
        self.monitor = wire.OscMonitor() if self.protocol == "osc" else wire.PsnMonitor()
        self.received = self.rejected = self.filtered = 0
        self.error = ""

    def start(self, port):
        wire.integer(port, 0, 65535)  # Port 0 is reserved for isolated self-tests.
        with self.lock:
            require(self.sock is None, "Stop listening before changing ports")
            sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            try:
                if self.group:
                    sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
                    sock.bind(("", port))
                    sock.setsockopt(
                        socket.IPPROTO_IP,
                        socket.IP_ADD_MEMBERSHIP,
                        socket.inet_aton(self.group) + socket.inet_aton(self.interface),
                    )
                else:
                    sock.bind((self.interface, port))
                sock.settimeout(0.15)
                self.port = sock.getsockname()[1]
                self.reset()
                self.sock = sock
                self.worker = threading.Thread(target=self.read, args=(sock,), daemon=True)
                self.worker.start()
            except Exception:
                self.sock = self.worker = None
                sock.close()
                raise

    def read(self, sock):
        while True:
            with self.lock:
                if self.sock is not sock:
                    return
            try:
                data, address = sock.recvfrom(65535)
            except socket.timeout:
                continue
            except OSError as exc:
                with self.lock:
                    if self.sock is sock:
                        self.error = str(exc)
                        self.sock = None
                        sock.close()
                return
            with self.lock:
                if self.sock is not sock:
                    return
                if address[0] != self.source:
                    self.filtered += 1
                    continue
                try:
                    require(len(data) <= self.limit, "Packet size")
                    self.monitor.accept(data, time.monotonic())
                    self.received += 1
                except ValueError:
                    self.rejected += 1

    def status(self):
        with self.lock:
            return dict(
                listening=self.sock is not None,
                port=self.port,
                group=self.group,
                received=self.received,
                rejected=self.rejected,
                filtered=self.filtered,
                error=self.error,
                **self.monitor.status(time.monotonic()),
            )

    def stop(self):
        with self.lock:
            sock, worker = self.sock, self.worker
            self.sock = self.worker = None
            self.reset()
        if sock:
            sock.close()
        if worker:
            worker.join(timeout=0.5)


def deliver(sock, data, peer):
    if sock.sendto(data, peer) != len(data):
        raise OSError("Incomplete UDP write")


class Control:
    def __init__(self, interface=HOST, source=HOST, allow_osc=None, allow_psn=None, multicast=False):
        self.interface, self.source = ipv4(interface), ipv4(source)
        self.osc = Listener("osc", self.interface, self.source)
        self.psn = Listener("psn", self.interface, self.source, wire.PSN_GROUP if multicast else None)
        self.targets = {"osc": target(allow_osc), "psn": target(allow_psn, True)}
        self.lock = threading.Lock()
        self.sequence = 0

    def close(self):
        with self.lock:
            self.osc.stop()
            self.psn.stop()

    def status(self):
        return dict(
            interface=self.interface,
            source=self.source,
            allowedTarget=self.targets["osc"],
            allowedPsn=self.targets["psn"],
            osc=self.osc.status(),
            psn=self.psn.status(),
        )

    def run(self, body):
        require(isinstance(body, dict), "Use a JSON object")
        protocol, action = body.get("protocol"), body.get("action")
        require(protocol in ("osc", "psn"), "Unknown protocol")
        listener = self.osc if protocol == "osc" else self.psn
        with self.lock:
            command = {"protocol", "action"}
            if action == "listen" and body.keys() == command | {"port"}:
                listener.start(port_number(body["port"]))
            elif action == "stop" and body.keys() == command:
                listener.stop()
            elif action == "send" or action == "preview":
                if action == "send":
                    command.add("destination")
                    expected = self.targets[protocol]
                    require(
                        expected and body.get("destination") == list(expected),
                        "Destination changed or not configured. Review the approved target.",
                    )
                if protocol == "osc":
                    require(body.keys() == command | {"path", "tags", "args"}, "Use path, tags and args")
                    packets = [wire.encode_osc(body["path"], body["tags"], body["args"])]
                else:
                    require(
                        body.keys() == command | {"id", "name", "position"}, "Use id, name and position"
                    )
                    packets = wire.tracker_pair(
                        body["id"],
                        body["name"],
                        body["position"],
                        time.monotonic_ns() // 1000,
                        self.sequence,
                    )
                if action == "preview":
                    return dict(hex=[p.hex(" ") for p in packets])
                peer = self.targets[protocol]
                require(peer, "No destination approved. Restart with an explicit --allow-" + protocol)
                if protocol == "osc" and listener.sock:
                    # Use the listening endpoint for consoles that respond to source port.
                    with listener.lock:
                        if listener.sock is None:
                            raise OSError("OSC listener closed")
                        deliver(listener.sock, packets[0], peer)
                else:
                    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as out:
                        out.settimeout(0.25)
                        out.bind((self.interface, 0))
                        if peer[0] == wire.PSN_GROUP:
                            out.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_TTL, 1)
                            out.setsockopt(
                                socket.IPPROTO_IP,
                                socket.IP_MULTICAST_IF,
                                socket.inet_aton(self.interface),
                            )
                        for p in packets:
                            deliver(out, p, peer)
                if protocol == "psn":
                    self.sequence = (self.sequence + 1) % 256
                return dict(submitted=len(packets), target=peer)
            else:
                raise ValueError("Unsupported request")
        return self.status()

    def query(self, path, key):
        with self.osc.lock:
            if self.osc.sock is None:
                return 503, {"error": "Start OSC reception first"}
            if key == "HOST_INFO":
                return 200, dict(
                    NAME="Open Ambilight preview",
                    OSC_IP=self.interface,
                    OSC_PORT=self.osc.port,
                    OSC_TRANSPORT="UDP",
                    EXTENSIONS=dict(ACCESS=True, DESCRIPTION=True, VALUE=True),
                )
            tree = wire.query_tree(self.osc.monitor.values)
        for part in path.strip("/").split("/") if path != "/" else ():
            tree = tree.get("CONTENTS", {}).get(part)
            if tree is None:
                return 404, {"error": "Unknown OSC path"}
        if key:
            return (200, {key: tree[key]}) if key in tree else (204, None)
        return 200, tree


def verify(timeout=2):
    """Use fresh ephemeral UDP sockets. Never address real consoles or join groups."""
    with closing(Control()) as control:
        control.osc.start(0)
        control.psn.start(0)
        control.targets.update(osc=(HOST, control.osc.port), psn=(HOST, control.psn.port))
        control.run(
            dict(
                protocol="osc",
                action="send",
                path="/open-ambilight/preview/level",
                tags="f",
                args=[0.5],
                destination=list(control.targets["osc"]),
            )
        )
        control.run(
            dict(
                protocol="psn",
                action="send",
                id=7,
                name="Rehearsal",
                position=[1.25, 2, -3],
                destination=list(control.targets["psn"]),
            )
        )
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            data = control.status()
            if data["osc"]["received"] and data["psn"]["received"] >= 2:
                track = data["psn"]["trackers"][0]
                require(
                    track["id"] == 7
                    and track["name"] == "Rehearsal"
                    and track["position"] == [1.25, 2, -3],
                    "PSN mismatch",
                )
                require(
                    control.query("/open-ambilight/preview/level", "VALUE") == (200, {"VALUE": [0.5]}),
                    "OSC mismatch",
                )
                return dict(
                    verified=True,
                    address=HOST,
                    oscMessages=1,
                    psnDatagrams=2,
                    position=track["position"],
                )
            time.sleep(0.01)
    raise ValueError("Loopback timed out")


def unique(items):
    obj = dict(items)
    require(len(obj) == len(items), "Duplicate fields")
    return obj


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def permitted(self, write=False):
        address = f"{HOST}:{self.server.server_port}"
        origin = self.headers.get("Origin")
        return self.headers.get_all("Host") == [address] and (
            origin == "http://" + address or (not write and origin in (None, STUDIO))
        )

    def respond(self, code, body, mime="application/json"):
        data = body if isinstance(body, bytes) else json.dumps(body, allow_nan=False).encode()
        self.send_response(code)
        if self.headers.get("Origin") == STUDIO and self.path == "/api/status":
            self.send_header("Access-Control-Allow-Origin", STUDIO)
        self.send_header("Content-Type", mime + "; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header(
            "Content-Security-Policy", "default-src 'self'; frame-ancestors 'none'; base-uri 'none'"
        )
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Length", str(len(data) if code != 204 else 0))
        self.end_headers()
        if code != 204:
            self.wfile.write(data)

    def do_GET(self):
        if not self.permitted():
            return self.respond(403, {"error": "Use the local monitor address"})
        if self.path == "/api/status":
            return self.respond(200, self.server.control.status())
        if self.path in STATIC and (self.path != "/" or "text/html" in self.headers.get("Accept", "")):
            path, mime = STATIC[self.path]
            return self.respond(200, Path(__file__).with_name(path).read_bytes(), mime)
        url = urlsplit(self.path)
        self.respond(*self.server.control.query(url.path, url.query))

    def do_POST(self):
        if (
            not self.permitted(True)
            or self.path != "/api/control"
            or self.headers.get("X-Ambilight") != "operator"
            or self.headers.get_content_type() != "application/json"
            or "Transfer-Encoding" in self.headers
        ):
            return self.respond(403, {"error": "Use the local monitor controls"})
        try:
            lengths = self.headers.get_all("Content-Length") or []
            require(len(lengths) == 1 and 0 < int(lengths[0]) <= 32768, "Check request length")
            self.connection.settimeout(2)
            body = json.loads(self.rfile.read(int(lengths[0])).decode("utf-8"), object_pairs_hook=unique)
            result = verify() if body == {"action": "check"} else self.server.control.run(body)
        except (ValueError, RecursionError, OSError) as exc:
            return self.respond(400, {"error": str(exc)[:256]})
        self.respond(200, result)


class ShowControlServer(ThreadingHTTPServer):
    def __init__(self, control=None, port=PORT):
        self.control = control or Control()
        super().__init__((HOST, port), Handler)

    def server_close(self):
        super().server_close()
        self.control.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--interface", default=HOST, help="Local IPv4 for UDP")
    parser.add_argument("--source", default=HOST, help="Only accepted source IPv4 for both monitors")
    parser.add_argument("--osc-listen", type=int, metavar="PORT")
    parser.add_argument("--psn-listen", type=int, metavar="PORT")
    parser.add_argument("--psn-multicast", action="store_true", help="Join 236.10.10.10 on PSN listen")
    parser.add_argument(
        "--allow-osc", nargs=2, metavar=("IP", "PORT"), help="Only allowed OSC destination"
    )
    parser.add_argument(
        "--allow-psn", nargs=2, metavar=("IP", "PORT"), help="Only allowed PSN destination"
    )
    parser.add_argument("--check", action="store_true", help="Run loopback self-test and exit")
    options = parser.parse_args()
    try:
        if options.check:
            print(json.dumps(verify()))
            return
        with closing(
            Control(
                options.interface,
                options.source,
                options.allow_osc,
                options.allow_psn,
                options.psn_multicast,
            )
        ) as control:
            if options.osc_listen is not None:
                control.osc.start(port_number(options.osc_listen))
            if options.psn_listen is not None:
                control.psn.start(port_number(options.psn_listen))
            with ShowControlServer(control) as server:
                print(
                    f"Open http://{HOST}:{PORT}/ for the show monitor. Press Ctrl+C to stop.", flush=True
                )
                server.serve_forever()
    except KeyboardInterrupt:
        pass
    except (ValueError, OSError) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()
