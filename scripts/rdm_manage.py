"""Review or commission one ordinary lighting fixture over a dedicated ArtRdm port.

'draft' and 'review' are offline. 'check' performs targeted read-only queries.
Only 'apply' can send a single SET, following a fresh, matching preflight.
"""

import argparse
import hashlib
import hmac
import ipaddress
import json
import os
import re
import secrets
import socket
import struct
import time
from pathlib import Path

if __package__:
    from . import rig_discovery as rig
else:
    import rig_discovery as rig


SCHEMA = "open-ambilight/rdm-change-1"
IDENTITY = ("modelId", "softwareVersionId", "personality", "footprint", "startAddress", "label")
TARGET = ("ip", "universe", "uid", *IDENTITY)
FIXTURE_TYPES = (0x0100, 0x0101, 0x0102, 0x0103, 0x01FF)
DEVICE_LABEL = 0x0082
DMX_START_ADDRESS = 0x00F0
MAX_RESPONDERS = 128
VALID_SECONDS = 300


def unique_keys(pairs):
    result = dict(pairs)
    if len(result) != len(pairs):
        raise ValueError("Duplicate JSON field.")
    return result


def load_json(path, limit):
    with path.open("rb") as source:
        raw = source.read(limit + 1)
    if len(raw) > limit:
        raise ValueError("Input too large.")
    value = json.loads(raw.decode("utf-8-sig"), object_pairs_hook=unique_keys)
    if not isinstance(value, dict):
        raise ValueError("Expected a JSON object.")
    return value


def number(value, key, lo, hi):
    if type(value) is not int or not lo <= value <= hi:
        raise ValueError(f"{key} must be an integer from {lo} through {hi}.")
    return value


def uid(value):
    if not isinstance(value, str):
        raise ValueError("Missing fixture or controller UID.")
    parsed = rig.parse_uid(value)
    if parsed[0] & 128 or parsed[:2] == b"\0\0":
        raise ValueError("Use one static, assigned RDM UID.")
    return parsed


def label(value, *, current=False):
    if (
        not isinstance(value, str)
        or not re.fullmatch(r"[ -~]{0,32}", value)
        or value != value.strip()
        or (not value and not current)
    ):
        raise ValueError("Use a printable ASCII label up to 32 bytes without outer spaces.")
    return value


def validate(plan):
    if (
        set(plan) != {"schema", "simulated", *TARGET, "change"}
        or plan["schema"] != SCHEMA
        or type(plan["simulated"]) is not bool
        or not isinstance(plan["ip"], str)
        or not isinstance(plan["change"], dict)
        or set(plan["change"]) not in ({"label"}, {"startAddress"})
    ):
        raise ValueError("Expected one rdm-change-1 draft with a label OR a startAddress change.")
    rig.unicast(ipaddress.IPv4Address(plan["ip"]))
    if rig.uid_text(uid(plan["uid"])) != plan["uid"]:
        raise ValueError("Use the canonical uppercase UID with a colon.")
    number(plan["universe"], "Art-Net address", 0, 32767)
    return validate_fixture(plan)


def validate_fixture(plan):
    number(plan["modelId"], "Model", 0, 65535)
    number(plan["softwareVersionId"], "Firmware version", 0, 0xFFFFFFFF)
    number(plan["personality"], "Personality", 0, 255)
    width = number(plan["footprint"], "DMX footprint", 1, 512)
    number(plan["startAddress"], "Current DMX start", 1, 513 - width)
    label(plan["label"], current=True)
    key, value = next(iter(plan["change"].items()))
    if key == "label":
        label(value)
    else:
        number(value, "New DMX start", 1, 513 - width)
    if value == plan[key]:
        raise ValueError("The requested value already matches the draft.")
    return plan


def supported(row):
    if row.get("productCategory") not in FIXTURE_TYPES or row.get("subDevices") != 0:
        raise ValueError("Requires one ordinary lighting fixture without sub-devices.")


def conflicts(plan, devices):
    if "startAddress" not in plan["change"]:
        return
    first = plan["change"]["startAddress"]
    end = first + plan["footprint"]
    for row in devices:
        if row["uid"] == plan["uid"]:
            continue
        if row.get("subDevices") != 0:
            raise ValueError("Cannot prove slot use for a responder with missing data or sub-devices.")
        width = number(row.get("footprint"), "Other fixture footprint", 0, 512)
        if not width:
            continue
        start = number(row.get("startAddress"), "Other fixture start", 1, 513 - width)
        if first < start + width and start < end:
            raise ValueError(f"Slot {max(start, first)} overlaps responder {row['uid']}.")


def draft(inventory, target, change):
    fixtures = inventory.get("fixtures")
    if (
        inventory.get("schema") != "open-ambilight/discovery-1"
        or not isinstance(fixtures, list)
        or not all(isinstance(r, dict) for r in fixtures)
    ):
        raise ValueError("Expected a discovery-1 inventory.")
    wanted = rig.uid_text(uid(target))
    found = [r for r in fixtures if rig.uid_text(uid(r.get("uid"))) == wanted]
    if len(found) != 1:
        raise ValueError("Choose a single, uniquely identified fixture.")
    row = found[0]
    supported(row)
    plan = validate(
        {
            "schema": SCHEMA,
            "simulated": inventory.get("simulated"),
            **{k: row.get(k) for k in TARGET},
            "change": change,
        }
    )
    conflicts(
        plan, [r for r in fixtures if r.get("ip") == row["ip"] and r.get("universe") == row["universe"]]
    )
    return plan


def command(controller, fixture, tx, pid, change=None):
    """Only typed, root-level label and address management. No generic PID or raw SET."""
    if pid not in (rig.DEVICE_INFO, DEVICE_LABEL, DMX_START_ADDRESS):
        raise ValueError("Unsupported RDM parameter.")
    if controller == fixture:
        raise ValueError("Controller UID collides with fixture UID.")
    for party in (controller, fixture):
        uid(rig.uid_text(party))
    param = b""
    if change is not None:
        if pid == DEVICE_LABEL:
            param = label(change).encode("ascii")
        elif pid == DMX_START_ADDRESS:
            param = struct.pack(">H", number(change, "DMX start", 1, 512))
        else:
            raise ValueError("DEVICE_INFO is read-only.")
    command = 0x30 if param else 0x20
    msg = (
        bytes((0xCC, 1, 24 + len(param)))
        + fixture
        + controller
        + struct.pack(">BBBHBHB", tx, 1, 0, 0, command, pid, len(param))
        + param
    )
    return msg + struct.pack(">H", sum(msg) & 0xFFFF)


def packet(universe, controller, fixture, tx, pid, change=None):
    # ArtRdm excludes start code CC but the RDM checksum includes it.
    prefix = rig.header(0x8300) + b"\x01" + bytes(8) + rig.target(universe, 0)
    return prefix + command(controller, fixture, tx, pid, change)[1:]


def response(raw, request):
    if len(raw) < 49 or raw[:10] != request[:10] or raw[21:24] != request[21:24]:
        return None
    if (
        raw[26:32] != request[32:38]
        or raw[32:38] != request[26:32]
        or raw[38] != request[38]
        or raw[41:43] != b"\0\0"
        or raw[43] != request[43] + 1
        or raw[44:46] != request[44:46]
    ):
        return None
    if int.from_bytes(raw[10:12], "big") < 14 or raw[12] != 1:
        raise ValueError("Unsupported ArtRdm version.")
    payload = rig.response_data(b"\xcc" + raw[24:])
    return decode(int.from_bytes(request[44:46], "big"), payload, request[43] == 0x30)


def decode(pid, payload, writing=False):
    if writing:
        if payload:
            raise ValueError("Expected a zero-length SET acknowledgment.")
        return True
    if pid == DMX_START_ADDRESS:
        if len(payload) != 2:
            raise ValueError("Expected a two-byte DMX start address.")
        return number(int.from_bytes(payload, "big"), "DMX start", 1, 512)
    if pid == DEVICE_LABEL:
        if len(payload) > 32:
            raise ValueError("Invalid DEVICE_LABEL length.")
        return label(payload.rstrip(b"\0").decode("ascii"), current=True)
    return rig.decode_get(pid, b"", payload)


class Gateway:
    def __init__(self, sock, local, node, universe, controller):
        self.sock = sock
        self.local = local
        self.node = node
        self.universe = universe
        self.controller = controller
        self.tx = secrets.randbelow(256)
        self.deadline = time.monotonic() + 30

    def exchange(self, request, timeout):
        remaining = self.deadline - time.monotonic()
        if remaining <= 0:
            raise TimeoutError("Commissioning deadline exceeded.")
        for raw, _ in rig.exchange(self.sock, self.local, self.node, request, min(remaining, timeout)):
            yield raw

    def port(self):
        # Retain the original output index. The discovery UI filters non-DMX ports.
        match = None
        for raw in self.exchange(rig.poll(universe=self.universe), 3):
            if raw[:10] != rig.ART + b"\x00\x21":
                continue
            node = rig.poll_reply(raw, self.node)
            indexes = [i for i in range(raw[173]) if raw[174 + i] & 0xBF == 0x80]
            for i, port in zip(indexes, node["ports"], strict=True):
                if port["address"] != self.universe:
                    continue
                if not port["rdm"] or any(port[k] for k in ("transmitting", "merging", "short", "sacn")):
                    raise ValueError(
                        "Expected an idle Art-Net output with RDM enabled and no reported short."
                    )
                found = {"bind": node["bind"], "port": i + 1, "mac": raw[201:207].hex()}
                if match is not None and match != found:
                    raise ValueError("Multiple outputs share this Art-Net address.")
                match = found
        if match is None:
            raise ValueError("No matching ArtPollReply output.")
        return match

    def inventory(self, port):
        def packets():
            for raw in self.exchange(rig.tod_request(self.universe), 3):
                block = rig.tod_block(raw, self.universe)
                if block:
                    if block[0] != (port["bind"], port["port"]):
                        raise ValueError("ArtTodData bind or port disagrees with ArtPollReply.")
                    yield raw

        result = rig.report()
        responders = rig.read_table(packets(), self.universe, result)
        if result["warnings"]:
            raise ValueError(result["warnings"][0])
        if not 1 <= len(responders) <= MAX_RESPONDERS or self.controller in responders:
            raise ValueError("Expected 1–128 responders with distinct, non-controller UIDs.")
        return responders

    def query(self, target, pid, value=None):
        self.tx = (self.tx + 1) & 255
        request = packet(self.universe, self.controller, target, self.tx, pid, value)
        for raw in self.exchange(request, 1):
            decoded = response(raw, request)
            if decoded is not None:
                return decoded
        raise TimeoutError(f"No matching reply from {rig.uid_text(target)} to PID 0x{pid:04X}.")

    def read_target(self, target):
        row = self.query(target, rig.DEVICE_INFO)
        supported(row)
        if self.query(target, DMX_START_ADDRESS) != row.get("startAddress"):
            raise ValueError("DEVICE_INFO and DMX_START_ADDRESS disagree.")
        row["label"] = self.query(target, DEVICE_LABEL)
        return row

    def preflight(self, plan, target):
        port = self.port()
        responders = self.inventory(port)
        if target not in responders:
            raise ValueError("Target missing from current gateway inventory.")
        others = []
        if "startAddress" in plan["change"]:
            for device in responders:
                if device != target:
                    others.append({"uid": rig.uid_text(device), **self.query(device, rig.DEVICE_INFO)})
            conflicts(plan, others)
        # Check target last, immediately before decisions about sending a single SET.
        current = self.read_target(target)
        for field in IDENTITY:
            if current.get(field) != plan[field]:
                raise ValueError(f"Target {field} has changed. Collect a new inventory.")
        return {
            "route": port,
            "responders": [rig.uid_text(r) for r in responders],
            "otherDevices": others,
            "current": current,
        }


def digest(value):
    return hashlib.sha256(
        json.dumps(value, sort_keys=True, separators=(",", ":")).encode("ascii")
    ).hexdigest()


def stamp(token):
    if not isinstance(token, str) or not re.fullmatch(r"[0-9]{10}-[0-9a-f]{16}-[0-9a-f]{24}", token):
        raise ValueError("Use the confirmation token from a successful check.")
    issued = int(token[:10])
    if not 0 <= time.time() - issued < VALID_SECONDS:
        raise ValueError("Confirmation expired or invalid. Run check again.")
    return issued


def consume(token):
    """Reserve a single SET attempt in this operator's local profile, even if the ACK is lost."""
    stamp(token)
    try:
        folder = Path.home() / ".open-ambilight" / "rdm-used"
        folder.mkdir(mode=0o700, parents=True, exist_ok=True)
        # Exclusive creation is the decision point across concurrent CLI processes.
        with (folder / digest(token)).open("xb") as marker:
            marker.write(b"1")
            marker.flush()
            os.fsync(marker.fileno())
    except FileExistsError as exc:
        raise ValueError("Confirmation already consumed or storage blocked. Run check again.") from exc
    except (OSError, RuntimeError) as exc:
        raise ValueError("Cannot reserve local confirmation storage. No SET attempted.") from exc


def commission(plan, local, node, controller, *, apply=False, confirm=None):
    validate(plan)
    if plan["simulated"]:
        raise ValueError("Simulated inventories are offline only.")
    if node != plan["ip"] or rig.peer(local, node) != node:
        raise ValueError("The selected gateway must match the reviewed on-link IPv4 address.")
    responder = uid(plan["uid"])
    sender = uid(controller)
    if responder == sender:
        raise ValueError("The controller UID must differ from the responder.")
    if apply:
        stamp(confirm)
    receipt = {
        "schema": "open-ambilight/rdm-receipt-1",
        "draft": plan,
        "sha256": digest(plan),
        "controllerUid": rig.uid_text(sender),
        "interface": str(local),
    }
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
        sock.bind((str(local.ip), rig.PORT))
        connection = Gateway(sock, local, node, plan["universe"], sender)
        return transact(connection, plan, responder, receipt, apply, confirm)


def transact(connection, plan, responder, receipt, apply, confirm):
    """One decision, no automated SET retries, immediate identity and value readback."""
    evidence = connection.preflight(plan, responder)
    issued = stamp(confirm) if apply else int(time.time())
    # Review checksum, not authentication. A different route, responder set,
    # device identity, slot allocation, controller, or draft needs a new check.
    nonce = confirm.split("-")[1] if apply else secrets.token_hex(8)
    token = f"{issued}-{nonce}-{digest([issued, nonce, receipt, evidence])[:24]}"
    receipt.update(
        route=evidence["route"],
        responderCount=len(evidence["responders"]),
        before=evidence["current"],
        checkedAt=issued,
    )
    if not apply:
        return {**receipt, "status": "checked", "confirm": token, "expiresAt": issued + VALID_SECONDS}
    if not hmac.compare_digest(confirm, token):
        raise ValueError("Review no longer matches this plan or equipment. Run check again.")
    if connection.deadline - time.monotonic() < 5:
        raise TimeoutError("Insufficient time for SET and readback. No SET attempted.")
    name, desired = next(iter(plan["change"].items()))
    pid = DEVICE_LABEL if name == "label" else DMX_START_ADDRESS
    consume(token)
    receipt.update(attemptedAt=int(time.time()), acknowledged=False)
    try:
        connection.query(responder, pid, desired)
        receipt["acknowledged"] = True
        actual = connection.read_target(responder)
        receipt["after"] = actual
        if actual != {**evidence["current"], name: desired}:
            raise ValueError("Readback differs from the expected identity or value.")
    except (OSError, ValueError) as exc:
        # Never resend a SET or assume a timeout means a rejected change.
        return {
            **receipt,
            "status": "unverified",
            "error": str(exc),
            "action": "Inspect the responder and refresh inventory before any further change.",
        }
    return {**receipt, "status": "verified", "verifiedAt": int(time.time())}


def cli_main(argv, description, prepare_draft, check_plan, execute, *, rpt=False):
    cli = argparse.ArgumentParser(description=description, allow_abbrev=False)
    commands = cli.add_subparsers(dest="command", required=True)
    prepare = commands.add_parser(
        "draft", help="Prepare one change from a discovery-1 inventory offline.", allow_abbrev=False
    )
    prepare.add_argument("inventory", type=Path)
    prepare.add_argument("--uid", required=True)
    changes = prepare.add_mutually_exclusive_group(required=True)
    changes.add_argument("--label")
    if rpt:
        prepare.add_argument("--device-cid", required=True, help="Connected RPT gateway CID.")
        prepare.add_argument("--endpoint", required=True, type=int, help="Physical gateway endpoint.")
    else:
        changes.add_argument("--start-address", type=int)
    prepare.add_argument("--output", type=Path, help="New draft JSON path. Defaults to stdout.")
    for action, title in (
        ("review", "Inspect one change offline."),
        ("check", "Read the actual isolated port and issue a five-minute review token."),
        ("apply", "Repeat the live check, send one SET, verify and print the receipt."),
    ):
        sub = commands.add_parser(action, help=title, allow_abbrev=False)
        sub.add_argument("draft", type=Path)
        if action != "review":
            sub.add_argument(
                "--interface", required=True, help="Local lighting IPv4 interface with CIDR prefix."
            )
            sub.add_argument("--controller-uid", required=True, help="Assigned static controller UID.")
            sub.add_argument("--node", required=True, help="Reviewed unicast peer IPv4 address.")
            if rpt:
                sub.add_argument("--cid", required=True, help="Persistent local controller CID.")
                sub.add_argument("--scope", required=True, help="Reviewed broker scope.")
                sub.add_argument("--port", required=True, type=int, help="Reviewed broker TCP port.")
        if action == "apply":
            sub.add_argument("--confirm", required=True, help="The exact confirmation token from check.")
    args = cli.parse_args(argv)
    try:
        if args.command == "draft":
            change = (
                {"label": args.label}
                if getattr(args, "start_address", None) is None
                else {"startAddress": args.start_address}
            )
            selector = {"device_cid": args.device_cid, "endpoint": args.endpoint} if rpt else {}
            result = prepare_draft(load_json(args.inventory, 8_388_608), args.uid, change, **selector)
            if args.output:
                with args.output.open("x", encoding="utf-8") as target:
                    target.write(json.dumps(result, indent=2) + "\n")
                return 0
        else:
            plan = check_plan(load_json(args.draft, 8192))
            if args.command == "review":
                result = {"status": "offline", "draft": plan, "sha256": digest(plan)}
            else:
                route = {"controller_cid": args.cid, "port": args.port, "scope": args.scope} if rpt else {}
                result = execute(
                    plan,
                    rig.interface(args.interface),
                    args.node,
                    args.controller_uid,
                    apply=args.command == "apply",
                    confirm=getattr(args, "confirm", None),
                    **route,
                )
    except (ValueError, OSError, RecursionError) as exc:
        cli.error(str(exc))
    print(json.dumps(result, indent=2))
    return 3 if result.get("status") == "unverified" else 0


def main(argv=None):
    return cli_main(argv, __doc__, draft, validate, commission)


if __name__ == "__main__":
    raise SystemExit(main())
