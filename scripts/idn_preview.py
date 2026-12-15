"""Listen to a dedicated copy of an IDN-RT graphic channel. No acknowledgements or output."""
import argparse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import socket
import struct
import threading
import time

if __package__:
    from .idn_monitor import endpoints, PORT
else:
    from idn_monitor import endpoints, PORT

ORIGIN = "http://127.0.0.1:5191"
SCHEMA = "open-ambilight/idn-preview-1"
FRESH = 0.5
MAX_SEGMENTS = 1500
MAX_FRAGMENT_BYTES = 512 * 1024
MAX_FRAGMENTS = 256


def layout(raw):
    """IDN-Stream revision 002 section 3.4. Restrict preview to known fields."""
    fields = {}
    previous = None
    size = 0
    for (tag,) in struct.iter_unpack(">H", raw):
        if tag == 0x4010 and previous and fields[previous][1] < 4:
            start, width = fields[previous]
            fields[previous] = (start, width + 1)
            size += 1
            continue
        previous = None
        if not tag or tag >> 8 == 0x11:
            continue
        if tag == 0x4000:
            size += 1
            continue
        key = {0x4200: "x", 0x4210: "y", 0x4220: "z", 0x5C10: "i", 0x5C20: "brush",
               0x4100: "scale", 0x4101: "hint"}.get(tag)
        if 0x5000 <= tag <= 0x53FF:
            nm = tag & 1023
            if 380 <= nm <= 780:
                key = "b" if nm < 500 else "g" if nm < 590 else "r"
        if not key or key in fields or (key in ("scale","hint") and {"scale","hint"} & fields.keys()):
            raise ValueError("Unsupported or duplicate graphic descriptor")
        fields[key] = size, 1
        previous = key if key not in ("scale","hint") else None
        size += 1
    if not {"x", "y"} <= fields.keys() or not {"r", "g", "b", "i"} & fields.keys():
        raise ValueError("Missing XY or color")
    return fields, size


def segments(body, config, first, wave):
    fields, step = config
    if len(body) % step or len(body) > 8192 * step:
        raise ValueError("Invalid or oversized graphic samples")
    count = len(body) // step
    if (wave and count < 20) or (not wave and count == 1):
        raise ValueError("Too few samples")
    result = []
    prev = first
    clipped = False
    for offset in range(0, len(body), step):
        def value(key, default=0):
            if key not in fields:
                return default
            start, width = fields[key]
            at = offset + start
            if key in ("x", "y"):
                return int.from_bytes(body[at:at + min(2, width)], "big", signed=True) << (8 if width == 1 else 0)
            return body[at]  # preview uses high byte only

        point = (value("x"), value("y"))
        hint = value("hint", value("scale"))
        intensity = value("i", 255) >> (2 * ((hint >> 4) & 3)) if "i" in fields else 255
        if "hint" in fields and not hint & 1:
            intensity = 0
        rgb = tuple((value(key) >> (2 * (hint >> 6))) * intensity // 255 for key in "rgb") \
            if {"r", "g", "b"} & fields.keys() else (intensity,) * 3
        if prev is not None and any(rgb) and prev != point:
            if len(result) < MAX_SEGMENTS:
                result.append((*prev, *point, *rgb))
            else:
                clipped = True
        prev = point
    return result, prev, count, clipped


class Preview:
    def __init__(self, peer, channel, group=0, source_port=None):
        if channel not in range(64) or group not in range(16) or (
            source_port is not None and not 1 <= source_port <= 65535
        ):
            raise ValueError("Check channel, client group and source port")
        self.peer, self.channel, self.group = peer, channel, group
        self.fixed_port = source_port
        self.lock = threading.Lock()
        self.received = self.rejected = self.gaps = self.discontinuities = self.acks = 0
        self.clear("Waiting for a configured channel", new_link=True)

    def clear(self, reason, new_link=False):
        self.last_point = self.config = self.expected = self.seen = self.frame = None
        self.pending = None
        self.reason = reason
        if new_link:
            self.sequence = self.link_time = None
            self.port = self.fixed_port

    def expire(self, now):
        if self.link_time is not None and now - self.link_time >= FRESH:
            self.clear("Stream expired", new_link=True)
        elif self.seen is not None and now - self.seen >= FRESH:
            self.clear("Channel stale")
        elif self.pending and now - self.pending[0] >= FRESH:
            self.rejected += 1
            self.clear("Incomplete frame expired")

    def feed(self, data, source, now):
        with self.lock:
            self.expire(now)
            if source[0] != self.peer or (self.port is not None and source[1] != self.port):
                return
            if len(data) < 4 or data[1] != self.group or data[0] not in (64, 65, 68, 69, 70):
                return
            command, _, seq = struct.unpack_from(">BBH", data)
            if self.sequence is not None:
                delta = (seq - self.sequence) & 65535
                if not 0 < delta < 32768:
                    self.rejected += 1
                    return
                if delta > 1:
                    self.gaps += delta - 1
                    self.clear("Sequence gap · waiting for configuration")
            self.port, self.sequence, self.link_time = source[1], seq, now
            if command in (65, 69):
                self.acks += 1
            if command in (68, 69, 70):
                # Preserve the sequence fence through the link's expiry. A
                # delayed configured frame must not reopen a closed stream.
                self.clear("Link ended")
                return
            if len(data) == 4:
                return
            try:
                self.message(data[4:], now)
            except ValueError as error:
                self.rejected += 1
                self.clear(str(error))

    def message(self, data, now):
        if len(data) < 8:
            raise ValueError("Incomplete stream header")
        length, route, kind, timestamp = struct.unpack_from(">HBBI", data)
        if length != len(data) or length > 0xFF00 or route < 128:
            raise ValueError("Invalid channel header")
        if route & 63 != self.channel:
            return
        if kind not in (0, 1, 2, 3, 0xc0):
            raise ValueError("Unsupported data")
        body = data[8:]
        fragments = 1
        if kind == 0xc0:
            # IDN-Stream §2.2: continuation timestamps advance by one per
            # fragment, not by sample duration. CCLF now indicates the end.
            if not self.pending or not body:
                raise ValueError("Unexpected frame fragment")
            started, base, fragments, chunk = self.pending
            if (timestamp != (base + fragments) & 0xffffffff or fragments >= MAX_FRAGMENTS
                    or len(chunk) + len(body) > MAX_FRAGMENT_BYTES):
                raise ValueError("Invalid frame fragment sequence or size")
            chunk.extend(body)
            fragments += 1
            if not route & 64:
                self.pending = (started, base, fragments, chunk)
                return
            self.pending = None
            timestamp, body, kind = base, chunk, 2
        elif self.pending:
            self.pending = None
            self.rejected += 1
        if fragments == 1 and route & 64:
            if len(body) < 4:
                raise ValueError("Missing configuration")
            words, flags, service, mode = body[:4]
            end = 4 + words * 4
            if end > len(body) or flags & ~0x33:
                raise ValueError("Invalid configuration")
            if flags & 2:
                self.clear("Channel closed")
                return
            if flags & 1:
                if mode not in (1, 2):
                    raise ValueError("Unsupported service mode")
                updated = (service, mode, flags & 0x30, layout(body[4:end]))
                if updated != self.config:
                    self.clear("Waiting for samples")
                    self.config = updated
            elif words:
                raise ValueError("Unrouted configuration")
            body = body[end:]
        if not kind and not body:
            return
        if kind == 3:
            if not self.config or self.config[1] != 2 or not body:
                raise ValueError("Missing frame configuration or data")
            self.pending = (now, timestamp, 1, bytearray(body))
            self.seen = self.frame = None
            self.reason = "Assembling frame"
            return
        if not self.config or len(body) < 4:
            raise ValueError("Waiting for graphic configuration")
        service, mode, match, config = self.config
        if mode != kind or body[0] & 0x30 != match or body[0] & (0xcf if kind == 1 else 0xce):
            raise ValueError("Graphic mode or configuration mismatch")
        duration = int.from_bytes(body[1:4], "big")
        wave = kind == 1
        if wave and not duration:
            raise ValueError("Missing wave duration")
        if wave and self.expected is not None and self.expected != timestamp:
            self.last_point = None
            self.discontinuities += 1
        lines, point, count, clipped = segments(body[4:], config, self.last_point if wave else None, wave)
        self.expected = (timestamp + duration) & 0xFFFFFFFF if wave else None
        self.last_point, self.seen = point, now
        self.received += 1
        self.reason = "Receiving graphic samples"
        self.frame = dict(kind="wave" if wave else "frame", timestampUs=timestamp, durationUs=duration,
                          samples=count, service=service, clipped=clipped, segments=lines,
                          fragments=fragments, flattened="z" in config[0])

    def snapshot(self, now=None):
        with self.lock:
            if now is None:
                now = time.monotonic()
            self.expire(now)
            return dict(schema=SCHEMA, channel=self.channel, group=self.group, peer=self.peer, port=self.port,
                        state=self.reason, received=self.received, rejected=self.rejected, gaps=self.gaps,
                        discontinuities=self.discontinuities, ackRequests=self.acks,
                        ageMs=round(1000 * (now - self.seen)) if self.seen is not None else None,
                        frame=self.frame)


def ingest(listener, preview, stop):
    listener.settimeout(.15)
    while not stop.is_set():
        try:
            raw, address = listener.recvfrom(65535)
        except socket.timeout:
            continue
        preview.feed(raw, address, time.monotonic())


def server(preview, port=5210):
    class Status(BaseHTTPRequestHandler):
        timeout = 2
        def log_message(self, *args):
            pass

        def do_GET(self):
            if (self.path != "/api/idn-preview" or self.headers.get("Origin") not in (None, ORIGIN)
                    or self.headers.get("Host") != f"127.0.0.1:{self.server.server_port}"):
                return self.send_error(403)
            raw = json.dumps(preview.snapshot(), separators=(",", ":")).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(raw)))
            self.send_header("Access-Control-Allow-Origin", ORIGIN)
            self.send_header("Cache-Control", "no-store")
            try:
                self.end_headers()
                self.wfile.write(raw)
            except ConnectionError:
                # Leaving the monitor cancels an in-flight browser read.
                self.close_connection = True

    return ThreadingHTTPServer(("127.0.0.1", port), Status)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--interface", required=True)
    parser.add_argument("--peer", required=True)
    parser.add_argument("--channel", type=int, required=True)
    parser.add_argument("--group", type=int, default=0)
    parser.add_argument("--source-port", type=int)
    args = parser.parse_args()
    local, peer = endpoints(args.interface, args.peer)
    preview = Preview(peer, args.channel, args.group, args.source_port)
    stop = threading.Event()
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as listener, server(preview) as api:
        listener.bind((local, PORT))
        worker = threading.Thread(target=ingest, args=(listener, preview, stop), daemon=True)
        worker.start()
        print("Receive only. Studio on port 5191 can view one copied stream. No IDN replies or projector output.")
        try:
            api.serve_forever()
        except KeyboardInterrupt:
            pass
        finally:
            stop.set()
            worker.join(1)


if __name__ == "__main__":
    main()
