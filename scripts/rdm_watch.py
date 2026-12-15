"""Record one lighting sensor over ArtRdm or RDMnet. GET only. No periodic discovery broadcasts."""

import argparse
import json
import secrets
import socket
import sys
import time
import uuid
from pathlib import Path

if __package__:
    from . import rig_discovery as rig
else:
    import rig_discovery as rig


SCHEMA = "open-ambilight/rdm-watch-1"
MAX_SAMPLES = 360


class Changed(ValueError):
    """A route or sensor mismatch requires a new operator selection."""


def same(first, value, what):
    if first is not None and first != value:
        raise Changed(f"{what} changed. Verify the target and start a new trace.")
    return value


class Sensor:
    """Pin the first route, DEVICE_INFO and sensor definition, even before the first value arrives."""

    def __init__(self, args):
        self.local = rig.interface(args.interface)
        self.node = rig.peer(self.local, args.node)
        self.controller = rig.parse_uid(args.controller_uid)
        self.fixture = rig.parse_uid(args.uid)
        self.number = args.sensor
        if not 0 <= self.number <= 254:
            raise ValueError("Select one zero-based sensor from 0 to 254.")
        if self.controller == self.fixture or self.controller[0] & 128 or self.controller[:2] == bytes(2):
            raise ValueError("Select a distinct assigned static controller UID.")
        self.tx = secrets.randbelow(256)
        self.target = dict(
            transport=args.transport, node=self.node, uid=rig.uid_text(self.fixture), sensor=self.number
        )
        self.route = self.info = self.definition = None
        if args.transport == "artnet":
            self.target.update(universe=rig.address(args.universe))
        else:
            self.cid = uuid.UUID(args.cid).bytes
            rig.client_connect(self.cid, self.controller, args.scope)
            self.device = rig.parse_uid(args.device_uid)
            self.endpoint = args.endpoint
            if (
                not 1 <= args.port <= 65535
                or not 0 <= self.endpoint <= 63999
                or self.device == self.controller
                or (self.endpoint == 0) != (self.device == self.fixture)
            ):
                raise ValueError("Select a broker port and matching RPT device or downstream endpoint.")
            self.target.update(
                port=args.port, scope=args.scope, deviceUid=rig.uid_text(self.device), endpoint=self.endpoint
            )

    def sample(self, get):
        self.info = same(self.info, get(rig.DEVICE_INFO), "Device identity or mode")
        if (
            self.info["productCategory"] not in (0x0100, 0x0101, 0x0102, 0x0103, 0x01FF)
            or self.number >= self.info["sensors"]
        ):
            raise Changed("Select a reported sensor on an ordinary lighting fixture.")
        param = bytes([self.number])
        self.definition = same(self.definition, get(rig.SENSOR_DEFINITION, param), "Sensor definition")
        return get(rig.SENSOR_VALUE, param)[0]

    def read(self):
        if self.target["transport"] == "artnet":
            with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
                sock.bind((str(self.local.ip), rig.PORT))

                def get(pid, param=b""):
                    self.tx = (self.tx + 1) & 255
                    fields = (self.target["universe"], self.controller, self.fixture, self.tx, pid, param)
                    packet = rig.get_request(*fields)
                    for raw, _ in rig.exchange(sock, self.local, self.node, packet, 0.8):
                        answer = rig.get_reply(raw, *fields)
                        if answer is not None:
                            return answer
                    raise TimeoutError("No matching ArtRdm response.")

                return self.sample(get)
        with rig.broker_session(
            self.local, self.node, self.target["port"], self.target["scope"], self.cid, self.controller
        ) as (sock, end, broker, info):
            rows = [c for c in info["clients"] if c["uid"] == self.target["deviceUid"]]
            if not rows:
                raise ValueError("RPT device absent from client list.")
            if (
                len(rows) != 1
                or rows[0]["role"] != "device"
                or rows[0]["cid"] == info["cid"]
                or info["uid"] in (rows[0]["uid"], self.target["uid"])
            ):
                raise Changed("Ambiguous RPT device or broker identity.")
            row = rows[0]
            self.route = same(
                self.route,
                dict(
                    brokerCid=info["cid"],
                    brokerUid=info["uid"],
                    deviceCid=row["cid"],
                    bindingCid=row["bindingCid"],
                ),
                "Broker or device",
            )
            query = rig.rpt_reader(sock, end, self.cid, self.controller, broker, row)
            if self.endpoint:
                root = query(0, self.device)
                ports = root(rig.ENDPOINT_LIST)["endpoints"]
                if {"number": self.endpoint, "type": "physical"} not in ports:
                    raise Changed("Physical endpoint missing or changed.")
                rows = root(rig.ENDPOINT_RESPONDERS, self.endpoint.to_bytes(2, "big"))["responders"]
                if not any(item["uid"] == self.target["uid"] for item in rows):
                    raise ValueError("Responder absent from endpoint list.")
            return self.sample(query(self.endpoint, self.fixture))


def now_ms():
    return time.time_ns() // 1_000_000


def record(stream, args, source=None):
    """Flush each complete JSON line so an operator can inspect a running or interrupted trace."""
    demo = source is None
    target = dict(transport="artnet", node="192.0.2.20", universe=0, uid="7FF0:00000001", sensor=0)
    example = (505, 554, 593, 676, 717, 740, None, None, 665, 583, 532, 523)
    count = len(example) if demo else args.samples
    interval = args.interval
    start = now_ms() - (count - 1) * interval * 1000 if demo else now_ms()

    def write(**entry):
        stream.write(json.dumps(entry, separators=(",", ":")) + "\n")
        stream.flush()

    write(
        schema=SCHEMA,
        run=uuid.uuid4().hex,
        simulated=demo,
        start=start,
        interval=interval,
        samples=count,
        target=target if demo else source.target,
    )
    described = False
    reason = "complete"
    missing = 0
    try:
        for i in range(count):
            if i and not demo:
                time.sleep(interval)
            data = {}
            try:
                if demo:
                    value = example[i]
                    if value is None:
                        raise TimeoutError("No matching ArtRdm response.")
                    fixture = rig.demo()["fixtures"][0]
                    definition = {
                        k: v
                        for k, v in fixture["readings"][0].items()
                        if k not in ("value", "lowest", "highest")
                    }
                else:
                    value = source.read()
                    definition = source.definition
                if not described:
                    data["definition"] = definition
                    if not demo:
                        data["device"] = source.info
                        if source.route:
                            data["route"] = source.route
                    described = True
                data["value"] = value
                low, high = definition["normalMin"], definition["normalMax"]
                note = (
                    "outside reported range"
                    if ((low is not None and value < low) or (high is not None and value > high))
                    else "received"
                )
            except (OSError, ValueError) as exc:
                note = data["error"] = str(exc)[:300] or "Read failed."
                missing += 1
                if isinstance(exc, Changed):
                    reason = "target changed"
            stamp = start + i * interval * 1000 if demo else now_ms()
            write(at=stamp, **data)
            print(f"{i + 1}/{count} · {note}", file=sys.stderr, flush=True)
            if reason != "complete":
                break
    except KeyboardInterrupt:
        reason = "stopped"
    write(finished=reason)
    return 0 if reason == "complete" and (demo or not missing) else 1


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    modes = parser.add_subparsers(dest="transport", required=True)
    for transport in ("demo", "artnet", "rpt"):
        cmd = modes.add_parser(transport, allow_abbrev=False)
        cmd.add_argument("--output", required=True, type=Path, help="New local .jsonl file")
        if transport == "demo":
            cmd.set_defaults(interval=5)
            continue
        cmd.add_argument("--interface", required=True, help="IPv4 address with CIDR prefix")
        cmd.add_argument("--node", required=True, help="Gateway or broker IPv4 address")
        cmd.add_argument("--controller-uid", required=True)
        cmd.add_argument("--uid", required=True, help="One approved lighting fixture UID")
        cmd.add_argument("--sensor", type=int, required=True)
        cmd.add_argument("--samples", type=int, default=12)
        cmd.add_argument(
            "--interval", type=int, default=15, help="Seconds between completed reads and next poll"
        )
        if transport == "artnet":
            cmd.add_argument("--universe", type=int, required=True)
        else:
            cmd.add_argument("--port", required=True, type=int)
            cmd.add_argument("--scope", default="default")
            cmd.add_argument("--cid", required=True, help="Controller CID")
            cmd.add_argument("--device-uid", required=True)
            cmd.add_argument(
                "--endpoint", type=int, default=0, help="Physical endpoint, or 0 for device itself"
            )
    args = parser.parse_args(argv)
    try:
        source = None
        if args.transport != "demo":
            minimum = 15 if args.transport == "rpt" else 5
            if not 1 <= args.samples <= MAX_SAMPLES or not minimum <= args.interval <= 300:
                raise ValueError(f"Use 1–{MAX_SAMPLES} samples at {minimum}–300 second intervals.")
            source = Sensor(args)
        with args.output.open("x", encoding="utf-8", newline="\n") as stream:
            return record(stream, args, source)
    except (ValueError, OSError) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    sys.exit(main())
