"""Read-only, one-shot lighting inventory. Run 'python scripts/rig_discovery.py demo' offline.

Art-Net 4 revision 1.4dp, ANSI E1.20 RDM GET and E1.33 broker discovery.
No gateway reconfiguration, forced discovery, lighting output or device SET.
"""

import argparse
import ipaddress
import json
import re
import secrets
import socket
import struct
import time
import uuid
from pathlib import Path

ART = b"Art-Net\0"
PORT = 6454
SERVICE = "_rdmnet._tcp.local."
DEVICE_INFO = 0x0060
LABELS = {0x0080: "model", 0x0081: "manufacturer", 0x0082: "label"}
MAX_NODES = 1024
MAX_FIXTURES = 4096
MAX_BROKERS = 64


def report(simulated=False):
    return {
        "schema": "open-ambilight/discovery-1",
        "simulated": simulated,
        "nodes": [],
        "fixtures": [],
        "brokers": [],
        "warnings": [],
    }


def warn(result, note):
    notes = result["warnings"]
    if note not in notes:
        if len(notes) < 100:
            notes.append(note)
        elif len(notes) == 100:
            notes.append("Additional warnings omitted.")


def clean(raw):
    value = raw.split(b"\0", 1)[0].decode("utf-8", "replace")
    return "".join(ch if ch.isprintable() else " " for ch in value).strip()


def header(opcode):
    return ART + struct.pack("<H", opcode) + b"\0\x0e"


def address(value):
    if not 0 <= value <= 32767:
        raise ValueError("Art-Net port addresses range from 0 through 32767.")
    return value


def poll(targeted=False, universe=None):
    # Targeted mode is required for a unicast ArtPoll.
    targeted = targeted or universe is not None
    top, bottom = (32767 if targeted else 0, 0) if universe is None else (address(universe), universe)
    return header(0x2000) + struct.pack(">BBHHHH", 0x20 if targeted else 0, 0, top, bottom, 0, 0)


def poll_reply(raw, sender):
    if len(raw) < 207 or raw[:10] != ART + b"\x00\x21" or raw[14:16] != b"\x36\x19":
        raise ValueError("Invalid ArtPollReply header.")
    if socket.inet_ntoa(raw[10:14]) != sender:
        raise ValueError("ArtPollReply source and reported address differ.")
    # Older senders omit BindIndex, GoodOutputB and later fields.
    p = raw.ljust(217, b"\0")
    if p[172] or p[173] > 4:
        raise ValueError("Invalid ArtPollReply port count.")
    ports = []
    for i in range(p[173]):
        if not p[174 + i] & 128 or p[174 + i] & 63:  # DMX512 outputs only
            continue
        status = p[182 + i]
        ports.append(
            {
                "address": ((p[18] & 127) << 8) | ((p[19] & 15) << 4) | (p[190 + i] & 15),
                "transmitting": bool(status & 128),
                "merging": bool(status & 8),
                "short": bool(status & 4),
                "sacn": bool(status & 1),
                "rdm": bool(p[23] & 2) and not bool(p[213 + i] & 128),
            }
        )
    return {
        "ip": sender,
        "bind": p[211] or 1,
        "name": clean(p[44:108]) or clean(p[26:44]) or sender,
        "report": clean(p[108:172]),
        "ports": ports,
    }


def uid_text(uid):
    if len(uid) != 6 or uid[2:] == b"\xff" * 4 or uid[:2] == b"\xff\xff" or not any(uid):
        raise ValueError("Expected a single, non-broadcast RDM UID.")
    return (uid[:2].hex() + ":" + uid[2:].hex()).upper()


def parse_uid(value):
    if not re.fullmatch(r"[0-9a-fA-F]{4}:?[0-9a-fA-F]{8}", value):
        raise ValueError("Use a 48-bit RDM UID such as 1234:56789ABC.")
    uid = bytes.fromhex(value.replace(":", ""))
    uid_text(uid)
    return uid


def target(universe, command):
    return bytes((address(universe) >> 8, command, universe & 255))


def tod_request(universe):
    # Read one gateway's cached Table of Devices. Never send ArtTodControl.
    return header(0x8000) + bytes(9) + bytes((address(universe) >> 8, 0, 1, universe & 255)) + bytes(31)


def tod_block(raw, universe):
    if len(raw) < 28 or raw[:10] != ART + b"\x00\x81" or (raw[21] << 8 | raw[23]) != address(universe):
        return None
    if int.from_bytes(raw[10:12], "big") < 14 or raw[12] != 1 or not 1 <= raw[13] <= 4:
        raise ValueError("Invalid or unsupported ArtTodData header.")
    if raw[22] == 255:
        raise ValueError("Gateway reports that discovery is incomplete or unavailable.")
    total, block, count = struct.unpack_from(">HBB", raw, 24)
    if (
        raw[22]
        or count > 200
        or count > total
        or total > MAX_FIXTURES
        or len(raw) != 28 + 6 * count
        or (total == 0 and block)
        or (total and (not count or block >= total))
    ):
        raise ValueError("Invalid or too large ArtTodData block.")
    uids = tuple(raw[i : i + 6] for i in range(28, len(raw), 6))
    for uid in uids:
        uid_text(uid)
    return (raw[20] or 1, raw[13]), total, block, uids


def read_table(packets, universe, result):
    tables, invalid, used = {}, set(), 0
    # A gateway can have more than one port listening to one Art-Net address.
    for raw in packets:
        try:
            decoded = tod_block(raw, universe)
        except ValueError as exc:
            warn(result, str(exc))
            return []
        if decoded is None:
            continue
        key, total, block, uids = decoded
        expected, parts = tables.setdefault(key, (total, {}))
        if block not in parts:
            used += len(uids)
            if used > MAX_FIXTURES:
                warn(result, "Fixture inventory limit exceeded.")
                return []
        if total != expected or parts.setdefault(block, uids) != uids:
            invalid.add(key)
    if not tables:
        warn(result, "No ArtTodData for the selected address.")
    responders = set()
    for key, (total, parts) in tables.items():
        combined = [uid for index in sorted(parts) for uid in parts[index]]
        if (
            key in invalid
            or sorted(parts) != list(range(len(parts)))
            or len(combined) != total
            or len(set(combined)) != total
        ):
            warn(result, f"Incomplete or inconsistent table for bind {key[0]}, port {key[1]}.")
            continue
        if responders.intersection(combined):
            warn(result, "Duplicate UID across physical ports. GET queries skipped.")
            return []
        responders.update(combined)
    return sorted(responders)


def get_request(universe, controller, fixture, tx, pid):
    uid_text(controller)
    uid_text(fixture)
    if controller == fixture or pid not in (DEVICE_INFO, *LABELS):
        raise ValueError("Request must target a different UID and a supported identity PID.")
    # E1.20 checksum includes 0xCC. ArtRdm omits it from the transmitted payload.
    body = b"\xcc\x01\x18" + fixture + controller + struct.pack(">BBBHBHB", tx, 1, 0, 0, 0x20, pid, 0)
    return (
        header(0x8300)
        + b"\x01"
        + bytes(8)
        + target(universe, 0)
        + body[1:]
        + struct.pack(">H", sum(body) & 0xFFFF)
    )


def get_reply(raw, universe, controller, fixture, tx, pid):
    if len(raw) < 49 or raw[:10] != ART + b"\x00\x83" or raw[21:24] != target(universe, 0):
        return None
    msg = b"\xcc" + raw[24:]
    if (
        msg[3:9] != controller
        or msg[9:15] != fixture
        or msg[15] != tx
        or msg[18:21] != b"\0\0\x21"
        or msg[21:23] != struct.pack(">H", pid)
    ):
        return None
    if (
        int.from_bytes(raw[10:12], "big") < 14
        or raw[12] != 1
        or msg[1] != 1
        or len(msg) != msg[2] + 2
        or msg[2] != 24 + msg[23]
        or sum(msg[:-2]) & 0xFFFF != int.from_bytes(msg[-2:], "big")
    ):
        raise ValueError("Invalid ArtRdm version, length or checksum.")
    payload = msg[24:-2]
    if msg[16] == 2 and len(payload) == 2:
        raise ValueError("RDM NACK 0x" + payload.hex().upper())
    if msg[16]:
        raise ValueError("Deferred or unsupported RDM response.")
    if pid in LABELS and len(payload) <= 32:
        return {LABELS[pid]: clean(payload)}
    if pid != DEVICE_INFO or len(payload) != 19:
        raise ValueError("Invalid RDM identity payload.")
    version, model, category, software, size, mode, modes, start, children, sensors = struct.unpack(
        ">HHHIHBBHHB", payload
    )
    if (
        version >> 8 != 1
        or size > 512
        or mode > modes
        or (modes and not mode)
        or (not size and start != 65535)
        or (size and not 1 <= start <= 513 - size)
    ):
        raise ValueError("Invalid RDM version, personality, address or footprint.")
    data = {
        "footprint": size,
        "personality": mode,
        "personalityCount": modes,
        "modelId": model,
        "productCategory": category,
        "softwareVersionId": software,
        "subDevices": children,
        "sensors": sensors,
    }
    if size:
        data["startAddress"] = start
    return data


def check_ports(result):
    occupied = {}
    for f in result["fixtures"]:
        if "startAddress" not in f:
            continue
        start = f["startAddress"]
        conflict = False
        for slot in range(start, start + f["footprint"]):
            previous = occupied.setdefault((f["ip"], f["universe"], slot), f["uid"])
            if previous != f["uid"] and not conflict:
                warn(result, f"{previous} and {f['uid']} overlap on Art-Net {f['universe']} at slot {slot}.")
                conflict = True


def unicast(ip):
    if ip.is_unspecified or ip.is_multicast or ip.is_reserved or int(ip) >> 24 == 0:
        raise ValueError("Use one unicast IPv4 address.")
    return ip


def interface(value):
    if "/" not in value:
        raise ValueError("Include a network prefix, for example 192.0.2.10/24.")
    local = ipaddress.IPv4Interface(value)
    net = local.network
    if not 8 <= net.prefixlen <= 30 or unicast(local.ip) in (net.network_address, net.broadcast_address):
        raise ValueError("Use an interface host address on a /8 through /30 lighting subnet.")
    return local


def peer(local, value):
    remote = unicast(ipaddress.IPv4Address(value))
    if remote not in local.network or remote in (
        local.ip,
        local.network.network_address,
        local.network.broadcast_address,
    ):
        raise ValueError("Choose another unicast host on the specified lighting subnet.")
    return str(remote)


def exchange(sock, local, to, request, seconds):
    if sock.sendto(request, (to, PORT)) != len(request):
        raise OSError("Incomplete discovery request.")
    broadcast = to == str(local.network.broadcast_address)
    end = time.monotonic() + seconds
    for _ in range(8192):
        remaining = end - time.monotonic()
        if remaining <= 0:
            return
        sock.settimeout(remaining)
        try:
            raw, (ip, port) = sock.recvfrom(65535)
        except TimeoutError:
            return
        if port != PORT or (not broadcast and ip != to) or not raw.startswith(ART):
            continue
        try:
            sender = peer(local, ip)
        except ValueError:
            continue
        yield raw, sender
    raise ValueError("Discovery traffic limit reached. Retry on an isolated link.")


def read_nodes(sock, local, to, universe, result):
    broadcast = to == str(local.network.broadcast_address)
    if broadcast:
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
    nodes = {}
    for raw, ip in exchange(sock, local, to, poll(not broadcast, universe), 3):
        if raw[:10] != ART + b"\x00\x21":
            continue
        try:
            node = poll_reply(raw, ip)
        except ValueError as exc:
            warn(result, ip + " " + str(exc))
            continue
        if universe is not None and not any(p["address"] == universe for p in node["ports"]):
            continue
        nodes[ip, node["bind"]] = node
        if len(nodes) == MAX_NODES:
            warn(result, "Node limit reached. Review the selected Art-Net range.")
            break
    result["nodes"] = [nodes[key] for key in sorted(nodes)]
    if not nodes:
        warn(result, "No matching ArtPollReply received.")


def read_rdm(sock, local, node, universe, controller, limit, result):
    packets = exchange(sock, local, node, tod_request(universe), 3)
    uids = read_table((raw for raw, _ in packets), universe, result)
    tx = secrets.randbelow(256)
    if controller and controller in uids:
        raise ValueError("Controller UID collides with a fixture UID.")
    if controller and len(uids) > limit:
        warn(result, f"GET limited to the first {limit} UIDs. Other rows show cached UIDs only.")
    for index, fixture in enumerate(uids):
        row = {"ip": node, "universe": universe, "uid": uid_text(fixture)}
        result["fixtures"].append(row)
        if not controller or index >= limit:
            continue
        for pid in (DEVICE_INFO, *LABELS):
            tx = (tx + 1) & 255
            request = get_request(universe, controller, fixture, tx, pid)
            try:
                for raw, _ in exchange(sock, local, node, request, 0.8):
                    fields = get_reply(raw, universe, controller, fixture, tx, pid)
                    if fields is not None:
                        row.update(fields)
                        break
                else:
                    raise ValueError("No matching reply.")
            except ValueError as exc:
                warn(result, f"{row['uid']} GET 0x{pid:04X} · {exc}")
                if pid == DEVICE_INFO:
                    break
    check_ports(result)


def broker_record(info, scope):
    """Interpret the required identity fields in E1.33 v1 DNS-SD TXT data."""
    txt = {key.lower(): value for key, value in info.properties.items()}

    def field(key):
        value = txt.get(key)
        if not isinstance(value, bytes) or not value:
            raise ValueError("Incomplete RDMnet TXT record.")
        return value.decode("utf-8")

    advertised = field(b"e133scope")
    if (
        field(b"txtvers") != "1"
        or field(b"e133vers") != "1"
        or len(advertised.encode()) > 62
        or not advertised.isprintable()
    ):
        raise ValueError("Invalid broker scope or unsupported broker version.")
    if scope and advertised != scope:
        return None
    cid = field(b"cid")
    if not re.fullmatch(r"[0-9a-fA-F]{32}|[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}", cid):
        raise ValueError("Invalid broker CID.")
    cid = cid.replace("-", "").upper()
    uid = uid_text(parse_uid(field(b"uid")))
    ips = sorted({str(unicast(ipaddress.IPv4Address(a))) for a in info.parsed_addresses() if ":" not in a})
    name = info.name[: -len(SERVICE) - 1]
    if (
        not info.name.lower().endswith("." + SERVICE)
        or not name
        or len(name.encode()) > 63
        or not name.isprintable()
        or not info.server
        or not info.server.isprintable()
        or not ips
        or not info.port
        or not 1 <= info.port <= 65535
        or not int(cid, 16)
    ):
        raise ValueError("Invalid RDMnet broker identity or endpoint.")
    return {
        "name": name,
        "host": info.server.rstrip("."),
        "port": info.port,
        "addresses": ips,
        "scope": advertised,
        "cid": cid,
        "uid": uid,
        "model": clean(txt.get(b"model") or b""),
        "manufacturer": clean(txt.get(b"manuf") or b""),
    }


class BrokerNames:
    def __init__(self):
        self.names = set()
        self.full = False

    def add_service(self, zc, kind, name):
        if len(self.names) >= MAX_BROKERS:
            self.full = True
        else:
            self.names.add(name)

    update_service = add_service

    def remove_service(self, zc, kind, name):
        self.names.discard(name)


def read_brokers(local, scope, result):
    try:
        from zeroconf import IPVersion, ServiceBrowser, Zeroconf
    except ImportError as exc:
        raise ValueError("Install the optional zeroconf package for RDMnet broker discovery.") from exc
    if scope and (len(scope.encode()) > 62 or not scope.isprintable()):
        raise ValueError("A scope must have 1–62 printable UTF-8 bytes.")
    # The service browser has its own callback thread. Stop it before taking
    # the snapshot. Never initiate TCP sessions with advertised endpoints.
    names = BrokerNames()
    with Zeroconf(interfaces=[str(local.ip)], ip_version=IPVersion.V4Only) as zc:
        browser = ServiceBrowser(zc, SERVICE, listener=names)
        try:
            time.sleep(3)
        finally:
            browser.cancel()
        if names.full:
            warn(result, "Broker service limit reached.")
        deadline = time.monotonic() + 5
        for name in sorted(names.names):
            remaining = int((deadline - time.monotonic()) * 1000)
            if remaining <= 0:
                warn(result, "Broker resolution time limit reached.")
                break
            info = zc.get_service_info(SERVICE, name, timeout=min(remaining, 750))
            if not info:
                warn(result, "Incomplete broker advertisement.")
                continue
            try:
                row = broker_record(info, scope)
            except ValueError as exc:
                warn(result, "Ignored broker advertisement. " + str(exc))
                continue
            if row:
                result["brokers"].append(row)
    if not result["brokers"]:
        warn(result, "No matching RDMnet broker found on the selected interface.")


# RDMnet V1 broker inventory (E1.33 sections 6.3.1 and 6.3.2).
# One Root PDU and one broker message per TCP block, no inherited headers.
ACN = b"ASC-E1.17\0\0\0"


def ext_pdu(body):
    return (0xF00000 | (len(body) + 3)).to_bytes(3, "big") + body


def broker_packet(cid, vector, body=b""):
    root = ext_pdu(struct.pack(">I", 9) + cid + ext_pdu(struct.pack(">H", vector) + body))
    return ACN + struct.pack(">I", len(root)) + root


def client_connect(cid, uid, scope):
    if len(cid) != 16 or not any(cid) or uid[0] & 128:
        raise ValueError("Specify your controller's CID and static RDM UID.")
    if not scope or len(scope.encode()) > 62 or not scope.isprintable():
        raise ValueError("A scope must have 1–62 printable UTF-8 bytes.")
    # RPT controller. No binding, no incremental client updates.
    entry = ext_pdu(struct.pack(">I", 5) + cid + uid + b"\x01" + bytes(16))
    return broker_packet(cid, 1, struct.pack(">63sH231sB", scope.encode(), 1, b"local.", 0) + entry)


def exact(sock, count, end):
    data = bytearray()
    while len(data) < count:
        remaining = end - time.monotonic()
        if remaining <= 0:
            raise ValueError("Broker inventory deadline exceeded.")
        sock.settimeout(remaining)
        chunk = sock.recv(count - len(data))
        if not chunk:
            raise ValueError("Broker closed connection before completing the response.")
        data.extend(chunk)
    return bytes(data)


def receive_broker(sock, end, expected):
    for _ in range(16):
        head = exact(sock, 16, end)
        size = int.from_bytes(head[12:], "big")
        if head[:12] != ACN or not 28 <= size <= 28 + 46 * MAX_FIXTURES:
            raise ValueError("Invalid broker preamble or unsupported block length.")
        data = exact(sock, size, end)
        if (
            int.from_bytes(data[:3], "big") != (0xF00000 | size)
            or data[3:7] != b"\0\0\0\x09"
            or not any(data[7:23])
            or int.from_bytes(data[23:26], "big") != (0xF00000 | (size - 23))
        ):
            raise ValueError("Invalid or unsupported broker PDU.")
        vector = int.from_bytes(data[26:28], "big")
        if vector == expected:
            return data[7:23], data[28:]
        if vector != 15 or size != 28:
            raise ValueError(f"Unexpected broker vector 0x{vector:04X}. Redirects are never followed.")
    raise ValueError("Broker did not send the requested record.")


def client_list(payload, own_cid):
    if len(payload) % 46:
        raise ValueError("Incomplete or non-RPT client list.")
    clients, seen = [], set()
    for i in range(0, len(payload), 46):
        entry = payload[i : i + 46]
        cid = entry[7:23]
        if entry[:7] != b"\xf0\0\x2e\0\0\0\x05" or entry[29] > 1 or cid in seen or not any(cid):
            raise ValueError("Invalid or duplicate RPT client entry.")
        seen.add(cid)
        if cid != own_cid:
            clients.append(
                {
                    "cid": cid.hex().upper(),
                    "uid": uid_text(entry[23:29]),
                    "role": "controller" if entry[29] else "device",
                    "bindingCid": entry[30:].hex().upper(),
                }
            )
    return clients


def read_clients(local, node, port, scope, cid, uid):
    if not 1 <= port <= 65535:
        raise ValueError("Specify the broker TCP port.")
    connect = client_connect(cid, uid, scope)
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind((str(local.ip), 0))
        sock.settimeout(3)
        sock.connect((node, port))
        end = time.monotonic() + 6
        sock.sendall(connect)
        sender, reply = receive_broker(sock, end, 2)
        if len(reply) != 16:
            raise ValueError("Invalid broker Connect Reply.")
        status, version, broker_uid, assigned = struct.unpack(">HH6s6s", reply)
        if status:
            raise ValueError(f"Broker rejected the connection with code 0x{status:04X}.")
        try:
            if version != 1 or assigned != uid or sender == cid or broker_uid == uid:
                raise ValueError("Broker version or identity mismatch.")
            sock.sendall(broker_packet(cid, 6))
            origin, payload = receive_broker(sock, end, 7)
            if origin != sender:
                raise ValueError("Broker CID changed during client listing.")
            return {
                "name": "Direct broker",
                "host": node,
                "addresses": [node],
                "port": port,
                "scope": scope,
                "cid": sender.hex().upper(),
                "uid": uid_text(broker_uid),
                "clients": client_list(payload, cid),
            }
        finally:
            sock.sendall(broker_packet(cid, 14, b"\x00\x00"))


def demo():
    """A fictional mixed rig for reviewing the report without socket access."""
    result = report(True)
    ip = "192.0.2.20"
    result["nodes"].append(
        {
            "ip": ip,
            "name": "Practice gateway",
            "bind": 1,
            "report": "#0001 [0001] Normal",
            "ports": [
                {
                    "address": u,
                    "transmitting": True,
                    "merging": False,
                    "short": False,
                    "sacn": False,
                    "rdm": True,
                }
                for u in range(2)
            ],
        }
    )
    for n, (model, footprint) in enumerate((("Profile", 65), ("Pixel bar", 89))):
        result["fixtures"].append(
            {
                "ip": ip,
                "universe": n,
                "uid": f"7FF0:{n + 1:08X}",
                "manufacturer": "Example",
                "model": model,
                "label": f"Practice {n + 1}",
                "startAddress": 1,
                "footprint": footprint,
                "personality": 2,
                "personalityCount": 2,
            }
        )
    result["brokers"].append(
        {
            "name": "Practice broker",
            "host": "practice.local",
            "port": 8888,
            "scope": "default",
            "addresses": ["192.0.2.21"],
            "cid": "00112233445546778899AABBCCDDEEFF",
            "uid": "7FF0:00000003",
            "clients": [
                {
                    "cid": "00112233445546778899AABBCCDDEEF1",
                    "uid": "7FF0:00000004",
                    "role": "device",
                    "bindingCid": "0" * 32,
                }
            ],
        }
    )
    result["warnings"].append("Simulated inventory. No devices were queried.")
    return result


def discover(args):
    if args.command == "demo":
        return demo()
    result = report()
    local = interface(args.interface)
    if args.command == "brokers":
        read_brokers(local, args.scope, result)
        return result
    to = peer(local, args.node) if args.node else str(local.network.broadcast_address)
    if args.command == "clients":
        result["brokers"].append(
            read_clients(
                local, to, args.port, args.scope, uuid.UUID(args.cid).bytes, parse_uid(args.controller_uid)
            )
        )
        return result
    if args.universe is not None:
        address(args.universe)
    controller = None
    if args.command == "rdm":
        if not 1 <= args.limit <= 512:
            raise ValueError("GET limit must be between 1 and 512.")
        if args.controller_uid:
            controller = parse_uid(args.controller_uid)
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
        sock.bind((str(local.ip), PORT))
        if args.command == "artnet":
            read_nodes(sock, local, to, args.universe, result)
        else:
            read_rdm(sock, local, to, args.universe, controller, args.limit, result)
    return result


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    for command, help_text in [
        ("demo", "Generate a fictional report entirely offline."),
        ("artnet", "Collect one round of ArtPollReply feedback."),
        ("rdm", "Read one cached ArtTod table and optional identity GETs via ArtRdm."),
        ("brokers", "Browse RDMnet brokers via IPv4 DNS-SD on one interface."),
        ("clients", "Join one named RDMnet broker briefly to read the RPT client list."),
    ]:
        sub = commands.add_parser(command, help=help_text)
        sub.add_argument("--output", type=Path, help="New JSON path. Defaults to stdout.")
        if command != "demo":
            sub.add_argument("--interface", required=True, help="Local lighting interface with CIDR prefix.")
        if command in ("artnet", "rdm"):
            group = sub.add_mutually_exclusive_group(required=True)
            group.add_argument("--node", help="One gateway IPv4 address on this subnet.")
            if command == "artnet":
                group.add_argument(
                    "--broadcast", action="store_true", help="Send one subnet-directed ArtPoll."
                )
            sub.add_argument(
                "--universe", required=command == "rdm", type=int, help="Art-Net address, 0–32767."
            )
        if command == "rdm":
            sub.add_argument("--controller-uid", help="Assigned controller UID. Enables read-only RDM GET.")
            sub.add_argument("--limit", type=int, default=32, help="Max UIDs for sequential GET. Default 32.")
        if command == "brokers":
            sub.add_argument("--scope", help="Select one exact broker scope. Default all scopes.")
        if command == "clients":
            sub.add_argument("--node", required=True, help="Explicit broker IPv4 address.")
            sub.add_argument("--port", required=True, type=int, help="Broker TCP port.")
            sub.add_argument("--scope", default="default", help="Scope at this broker.")
            sub.add_argument("--cid", required=True, help="Assigned controller component UUID.")
            sub.add_argument("--controller-uid", required=True, help="Unique static controller UID.")
    args = parser.parse_args(argv)
    try:
        if args.output and args.output.exists():
            raise ValueError("Output exists. Choose a new filename.")
        data = json.dumps(discover(args), ensure_ascii=True, indent=2)
        if args.output:
            with args.output.open("x", encoding="utf-8") as f:
                f.write(data + "\n")
        else:
            print(data)
    except (ValueError, OSError) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()
