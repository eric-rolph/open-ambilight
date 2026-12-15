"""Read-only, one-shot lighting inventory. Run 'python scripts/rig_discovery.py demo' offline.

Art-Net 4 revision 1.4dp, ANSI E1.20 RDM GET, E1.33 RPT and E1.37-7 inventory.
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
from contextlib import contextmanager
from pathlib import Path

ART = b"Art-Net\0"
PORT = 6454
SERVICE = "_rdmnet._tcp.local."
DEVICE_INFO = 0x0060
SUPPORTED_PARAMETERS = 0x0050
COUNTERS = {0x0400: "deviceHours", 0x0401: "lampHours", 0x0402: "lampStrikes", 0x0405: "powerCycles"}
LIGHTING_CATEGORIES = (0x0100, 0x0101, 0x0102, 0x0103, 0x01FF)
LABELS = {0x0080: "model", 0x0081: "manufacturer", 0x0082: "label"}
SOFTWARE_LABEL, PERSONALITY_DESCRIPTION = 0x00C0, 0x00E1
SENSOR_DEFINITION, SENSOR_VALUE = 0x0200, 0x0201
ENDPOINT_LIST, ENDPOINT_RESPONDERS = 0x0900, 0x090B
ENDPOINT_TO_UNIVERSE, ENDPOINT_MODE, ENDPOINT_LABEL = 0x0903, 0x0904, 0x0905
RDM_TRAFFIC_ENABLE, DISCOVERY_STATE = 0x0906, 0x0907
ENDPOINT_DETAIL = (ENDPOINT_TO_UNIVERSE, ENDPOINT_MODE, RDM_TRAFFIC_ENABLE, DISCOVERY_STATE)
ENDPOINT_QUERIES = (*ENDPOINT_DETAIL, ENDPOINT_LABEL, ENDPOINT_RESPONDERS)
MAX_SENSORS = 8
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


def rdm_get(controller, fixture, tx, pid, param=b""):
    uid_text(controller)
    uid_text(fixture)
    if controller == fixture or not (
        (pid in (DEVICE_INFO, *LABELS, SOFTWARE_LABEL, ENDPOINT_LIST) and param == b"")
        or (pid in (SUPPORTED_PARAMETERS, *COUNTERS) and param == b"")
        or (pid == PERSONALITY_DESCRIPTION and len(param) == 1 and param[0] > 0)
        or (pid in (SENSOR_DEFINITION, SENSOR_VALUE) and len(param) == 1 and param[0] != 255)
        or (pid in ENDPOINT_QUERIES and len(param) == 2 and 1 <= int.from_bytes(param, "big") <= 63999)
    ):
        raise ValueError("Expected one other responder and a supported inventory GET.")
    body = (
        bytes((204, 1, 24 + len(param)))
        + fixture
        + controller
        + struct.pack(">BBBHBHB", tx, 1, 0, 0, 0x20, pid, len(param))
        + param
    )
    return body + struct.pack(">H", sum(body) & 0xFFFF)


def get_request(universe, controller, fixture, tx, pid, param=b""):
    # E1.20 checksum includes 0xCC. ArtRdm omits it from the transmitted payload.
    msg = rdm_get(controller, fixture, tx, pid, param)
    return header(0x8300) + b"\x01" + bytes(8) + target(universe, 0) + msg[1:]


def get_reply(raw, universe, controller, fixture, tx, pid, param=b""):
    if len(raw) < 49 or raw[:10] != ART + b"\x00\x83" or raw[21:24] != target(universe, 0):
        return None
    msg = b"\xcc" + raw[24:]
    if int.from_bytes(raw[10:12], "big") < 14 or raw[12] != 1:
        raise ValueError("Invalid ArtRdm version.")
    if not matches(msg, controller, fixture, tx, pid):
        return None
    return decode_get(pid, param, response_data(msg))


def matches(msg, controller, fixture, tx, pid):
    return (
        len(msg) >= 26
        and msg[3:9] == controller
        and msg[9:15] == fixture
        and msg[15] == tx
        and msg[18:21] == b"\0\0\x21"
        and msg[21:23] == struct.pack(">H", pid)
    )


def response_data(msg, more=False):
    if (
        msg[:2] != b"\xcc\x01"
        or len(msg) != msg[2] + 2
        or msg[2] != 24 + msg[23]
        or sum(msg[:-2]) & 0xFFFF != int.from_bytes(msg[-2:], "big")
    ):
        raise ValueError("Invalid RDM version, length or checksum.")
    payload = msg[24:-2]
    if msg[16] == 2 and len(payload) == 2:
        raise ValueError("RDM NACK 0x" + payload.hex().upper())
    if msg[16] != (3 if more else 0):
        raise ValueError("Deferred, incomplete or unsupported RDM response.")
    return payload


def decode_get(pid, param, payload):
    if pid == SUPPORTED_PARAMETERS:
        if param or len(payload) % 2 or len(payload) > 2048:
            raise ValueError("Invalid or oversized supported parameter list.")
        codes = [entry[0] for entry in struct.iter_unpack(">H", payload)]
        if len(set(codes)) != len(codes):
            raise ValueError("Duplicate PID in supported parameter list.")
        return {"supportedParameters": sorted(codes)}
    if pid in COUNTERS:
        if param or len(payload) != 4:
            raise ValueError("Invalid service counter.")
        return {COUNTERS[pid]: int.from_bytes(payload, "big")}
    if pid in (ENDPOINT_LIST, *ENDPOINT_QUERIES):
        return decode_endpoints(pid, param, payload)
    if pid in (SENSOR_DEFINITION, SENSOR_VALUE):
        if len(param) != 1 or payload[:1] != param:
            raise ValueError("Mismatched sensor number.")
        if pid == SENSOR_VALUE and len(payload) == 9:
            return struct.unpack(">hhhh", payload[1:])
        if pid != SENSOR_DEFINITION or not 13 <= len(payload) <= 45:
            raise ValueError("Invalid sensor payload length.")
        num, kind, unit, prefix, lo, hi, low, high, flags = struct.unpack(">BBBBhhhhB", payload[:13])
        if lo > hi or low > high or flags & ~3:
            raise ValueError("Invalid sensor limits or support flags.")
        return {
            "number": num,
            "description": clean(payload[13:]),
            "type": kind,
            "unit": unit,
            "prefix": prefix,
            "min": None if lo == -32768 else lo,
            "max": None if hi == 32767 else hi,
            "normalMin": None if low == -32768 else low,
            "normalMax": None if high == 32767 else high,
            "recordSupport": flags,
        }
    if pid == SOFTWARE_LABEL and len(payload) <= 32:
        return {"softwareLabel": clean(payload)}
    if pid == PERSONALITY_DESCRIPTION:
        if not 3 <= len(payload) <= 35 or payload[:1] != param:
            raise ValueError("Invalid personality description or number.")
        size = int.from_bytes(payload[1:3], "big")
        if size > 512:
            raise ValueError("Invalid personality footprint.")
        return {"personalityLabel": clean(payload[3:]), "personalitySlots": size}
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


def read_feedback(row, get, sensor_limit, result, mode_details=False, sensor_first=0, service=False):
    for pid in (DEVICE_INFO, *LABELS):
        try:
            row.update(get(pid))
        except ValueError as exc:
            warn(result, f"{row['uid']} GET 0x{pid:04X} · {exc}")
            if pid == DEVICE_INFO:
                return
    if mode_details:
        try:
            row.update(get(SOFTWARE_LABEL))
        except ValueError as exc:
            warn(result, f"{row['uid']} · Firmware label · {exc}")
        if row["personality"]:
            try:
                row.update(get(PERSONALITY_DESCRIPTION, bytes([row["personality"]])))
                if row["personalitySlots"] != row["footprint"]:
                    warn(result, f"{row['uid']} · Personality and DEVICE_INFO footprints disagree.")
            except ValueError as exc:
                warn(result, f"{row['uid']} · Personality description · {exc}")
    if service and row["productCategory"] in LIGHTING_CATEGORIES:
        try:
            row.update(get(SUPPORTED_PARAMETERS))
        except ValueError as exc:
            warn(result, f"{row['uid']} · Supported parameters unavailable · {exc}")
        for pid, name in COUNTERS.items():
            if pid in row.get("supportedParameters", ()):
                try:
                    row.update(get(pid))
                except ValueError as exc:
                    warn(result, f"{row['uid']} · {name} · {exc}")
    if not sensor_limit or not row["sensors"]:
        return
    row["readings"] = []
    if sensor_first >= row["sensors"]:
        warn(result, f"{row['uid']} · Sensor {sensor_first} is outside the reported range.")
        return
    stop = min(row["sensors"], sensor_first + sensor_limit)
    if sensor_first:
        warn(result, f"{row['uid']} · Requested sensors {sensor_first}–{stop - 1} of {row['sensors']}.")
    elif row["sensors"] > sensor_limit:
        warn(result, f"{row['uid']} · Only the first {sensor_limit} sensor(s) requested.")
    for number in range(sensor_first, stop):
        try:
            param = bytes([number])
            sensor = get(SENSOR_DEFINITION, param)
            present, lowest, highest, recorded = get(SENSOR_VALUE, param)
            sensor["value"] = present
            if sensor["recordSupport"] & 2:
                sensor.update(lowest=lowest, highest=highest)
            if sensor["recordSupport"] & 1:
                sensor["recorded"] = recorded
            sensor["sampledAt"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
            row["readings"].append(sensor)
            low, high = sensor["normalMin"], sensor["normalMax"]
            if (low is not None and present < low) or (high is not None and present > high):
                warn(result, f"{row['uid']} · Sensor {number} outside device-reported normal range.")
        except ValueError as exc:
            warn(result, f"{row['uid']} · Sensor {number} · {exc}")


def read_rdm(
    sock, local, node, universe, controller, limit, result, sensor_limit=0, mode_details=False,
    sensor_first=0, service=False
):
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

        def get(pid, param=b""):
            nonlocal tx
            tx = (tx + 1) & 255
            request = get_request(universe, controller, fixture, tx, pid, param)
            for raw, _ in exchange(sock, local, node, request, 0.8):
                fields = get_reply(raw, universe, controller, fixture, tx, pid, param)
                if fields is not None:
                    return fields
            raise ValueError("No matching reply.")

        read_feedback(row, get, sensor_limit, result, mode_details, sensor_first, service)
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


def acn_block(sock, end):
    head = exact(sock, 16, end)
    size = int.from_bytes(head[12:], "big")
    if head[:12] != ACN or not 28 <= size <= 28 + 46 * MAX_FIXTURES:
        raise ValueError("Invalid broker preamble or unsupported block length.")
    data = exact(sock, size, end)
    if (
        int.from_bytes(data[:3], "big") != (0xF00000 | size)
        or not any(data[7:23])
        or int.from_bytes(data[23:26], "big") != (0xF00000 | (size - 23))
    ):
        raise ValueError("Invalid or unsupported broker PDU.")
    return data


def receive_broker(sock, end, expected):
    for _ in range(16):
        data = acn_block(sock, end)
        if data[3:7] != b"\0\0\0\x09":
            raise ValueError("Expected broker PDU.")
        vector = int.from_bytes(data[26:28], "big")
        if vector == expected:
            return data[7:23], data[28:]
        if vector != 15 or len(data) != 28:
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


def decode_endpoints(pid, param, payload):
    if pid == ENDPOINT_LIST:
        if len(payload) < 4 or (len(payload) - 4) % 3 or len(payload) > 4 + 3 * MAX_FIXTURES:
            raise ValueError("Invalid RPT endpoint list.")
        indexed = {}
        for number, kind in struct.iter_unpack(">HB", payload[4:]):
            if not 1 <= number <= 63999 or kind > 1 or number in indexed:
                raise ValueError("Invalid or duplicate endpoint.")
            indexed[number] = {"number": number, "type": "physical" if kind else "virtual"}
        return {"endpointChange": int.from_bytes(payload[:4], "big"), "endpoints": list(indexed.values())}
    if len(param) != 2 or payload[:2] != param or not 1 <= int.from_bytes(param, "big") <= 63999:
        raise ValueError("Mismatched RPT endpoint.")
    # E1.37-7 sections 6.4–6.8. Zero means unpatched, not sACN U1. Never derive a
    # universe from the endpoint index, which belongs to a different namespace.
    if pid == ENDPOINT_TO_UNIVERSE and len(payload) == 4:
        universe = int.from_bytes(payload[2:], "big")
        if universe <= 63999 or universe == 65535:
            return {"dmxUniverse": universe}
    if pid == ENDPOINT_MODE and len(payload) == 3 and payload[2] <= 2:
        return {"endpointMode": ("disabled", "input", "output")[payload[2]]}
    if pid == ENDPOINT_LABEL and 2 <= len(payload) <= 34:
        return {"endpointLabel": clean(payload[2:])}
    if pid == RDM_TRAFFIC_ENABLE and len(payload) == 3 and payload[2] <= 1:
        return {"rdmEnabled": bool(payload[2])}
    if pid == DISCOVERY_STATE and len(payload) == 5:
        count, state = struct.unpack(">HB", payload[2:])
        states = {0: "incomplete", 1: "incremental", 2: "full", 4: "idle"}
        if state in states and (state or count == 0) and (count <= 63999 or count == 0xFFFF):
            return {"discoveryState": states[state], "deviceCount": None if count == 0xFFFF else count}
    if pid != ENDPOINT_RESPONDERS:
        raise ValueError("Invalid endpoint detail response.")
    if len(payload) < 6 or (len(payload) - 6) % 6 or len(payload) > 6 + 6 * MAX_FIXTURES:
        raise ValueError("Invalid RPT responder list.")
    uids = [uid_text(payload[i : i + 6]) for i in range(6, len(payload), 6)]
    if len(set(uids)) != len(uids):
        raise ValueError("Duplicate RPT endpoint responder.")
    return {
        "responderChange": int.from_bytes(payload[2:6], "big"),
        "responders": [{"uid": uid} for uid in uids],
    }


def rpt_request(cid, uid, device, endpoint, seq, cmd):
    # E1.33 7.5.2. The RPT destination is the gateway. The embedded RDM GET
    # can address a responder behind it. The NULL endpoint is the gateway itself.
    rpt = struct.pack(">I6sH6sHIB", 1, uid, 0, device, endpoint, seq, 0)
    request = ext_pdu(b"\0\0\0\x01" + ext_pdu(cmd))
    root = ext_pdu(b"\0\0\0\x05" + cid + ext_pdu(rpt + request))
    return ACN + struct.pack(">I", len(root)) + root


def rpt_payload(data, broker_cid, device_cid, device, endpoint, seq, cmd):
    """Validate an RPT notification against its original command before decoding the PID."""
    if data[3:7] != b"\0\0\0\x05" or len(data) < 56:
        raise ValueError("Invalid RPT root or header.")
    vector, source, src_end, dest, dst_end, tx, reserved = struct.unpack_from(">I6sH6sHIB", data, 26)
    # A SET ACK is addressed to all controllers. Its embedded RDM response
    # has the all-devices destination. The echoed command must still be ours.
    set_ack = cmd[20] == 0x30 and dest == b"\xff\xfc" + b"\xff" * 4
    if (source, src_end, dst_end, tx) != (device, endpoint, 0, seq) or (dest != cmd[9:15] and not set_ack):
        return None  # Unsolicited update, other endpoint or stale transaction.
    if reserved or int.from_bytes(data[51:54], "big") != 0xF00000 | (len(data) - 51):
        raise ValueError("Invalid RPT payload length or reserved field.")
    if vector == 2 and data[7:23] in (device_cid, broker_cid):
        raise ValueError("RPT status 0x" + data[54:56].hex().upper())
    if data[7:23] != device_cid or vector != 3 or data[54:58] != b"\0\0\0\x01":
        raise ValueError("Unexpected RPT sender or notification.")
    offset = 58
    echo = ext_pdu(cmd)
    if data[offset : offset + len(echo)] != echo:
        raise ValueError("Original RPT command mismatch.")
    offset += len(echo)
    if offset == len(data):
        raise ValueError("Missing RPT response.")
    # ACK_OVERFLOW fragments must form one complete notification ending in ACK.
    payload = bytearray()
    pid = int.from_bytes(cmd[21:23], "big")
    while offset < len(data):
        flags = int.from_bytes(data[offset : offset + 3], "big")
        size = flags & 0xFFFFF
        if flags >> 20 != 15 or not 29 <= size <= 260 or offset + size > len(data):
            raise ValueError("Invalid RPT command length.")
        msg = data[offset + 3 : offset + size]
        offset += size
        if cmd[20] == 0x30:
            rdm_dest = b"\xff" * 6 if set_ack else cmd[9:15]
            if (
                msg[3:9] != rdm_dest
                or msg[9:15] != cmd[3:9]
                or msg[15] != cmd[15]
                or msg[18:23] != b"\0\0\x31" + cmd[21:23]
                or offset != len(data)
                or (msg[16] == 0) != set_ack
            ):
                raise ValueError("Mismatched RPT SET response.")
        elif not matches(msg, dest, cmd[3:9], cmd[15], pid):
            raise ValueError("Mismatched RPT response.")
        payload.extend(response_data(msg, more=offset < len(data)))
    return bytes(payload)


def rpt_response(data, broker_cid, device_cid, device, endpoint, seq, cmd):
    payload = rpt_payload(data, broker_cid, device_cid, device, endpoint, seq, cmd)
    if payload is None:
        return None
    return decode_get(int.from_bytes(cmd[21:23], "big"), cmd[24:-2], payload)


def rpt_reader(sock, end, cid, uid, broker, row):
    """Create read-only endpoint queries sharing one transaction budget per broker session."""
    device_cid = bytes.fromhex(row["cid"])
    device = parse_uid(row["uid"])
    seq = 0

    def query(endpoint, fixture):
        def get(pid, param=b""):
            nonlocal seq
            remaining = end - time.monotonic()
            if seq >= 160 or remaining <= 0:
                raise TimeoutError("RPT request budget exhausted.")
            seq += 1
            cmd = rdm_get(uid, fixture, seq & 255, pid, param)
            sock.settimeout(remaining)
            sock.sendall(rpt_request(cid, uid, device, endpoint, seq, cmd))
            deadline = min(end, time.monotonic() + 2)
            for _ in range(32):
                try:
                    data = acn_block(sock, deadline)
                except ValueError as exc:
                    # A partial stream record makes further packet boundaries uncertain.
                    raise ConnectionError(str(exc)) from exc
                if data[3:7] == b"\0\0\0\x09":
                    if len(data) == 28 and data[7:23] == broker and data[26:] == b"\0\x0f":
                        continue
                    raise ConnectionError("Broker interrupted RPT feedback.")
                fields = rpt_response(data, broker, device_cid, device, endpoint, seq, cmd)
                if fields is not None:
                    return fields
            raise TimeoutError("Too many unrelated RPT messages.")

        return get

    return query


def inspect_device(sock, end, cid, uid, broker, row, args, result):
    device = parse_uid(row["uid"])
    query = rpt_reader(sock, end, cid, uid, broker, row)
    try:
        root = query(0, device)
        sensor_first = getattr(args, "sensor_first", 0)
        service = getattr(args, "service", False)
        read_feedback(row, root, args.sensor_limit, result, args.mode_details, sensor_first, service)
        selected = getattr(args, "endpoint", None)
        if selected is None and not args.endpoint_limit:
            return
        row.update(root(ENDPOINT_LIST))
        remaining = args.responder_limit
        total = 0
        ports = row["endpoints"][: args.endpoint_limit]
        if selected is not None:
            ports = [p for p in row["endpoints"] if p["number"] == selected]
            if not ports:
                raise ValueError(f"Endpoint {selected} missing from the gateway's current list.")
        elif len(row["endpoints"]) > args.endpoint_limit:
            warn(result, f"Responder lists limited to the first {args.endpoint_limit} endpoints.")
        for port in ports:
            number = port["number"]
            if getattr(args, "endpoint_details", False) and port["type"] == "physical":
                for pid in (*ENDPOINT_DETAIL, ENDPOINT_LABEL):
                    try:
                        port.update(root(pid, number.to_bytes(2, "big")))
                    except ValueError as exc:
                        warn(result, f"Endpoint {number} GET 0x{pid:04X} · {exc}")
            try:
                listing = root(ENDPOINT_RESPONDERS, number.to_bytes(2, "big"))
            except ValueError as exc:
                warn(result, f"Endpoint {number} · {exc}")
                continue
            total += len(listing["responders"])
            if total > MAX_FIXTURES:
                raise ValueError("RPT responder inventory limit exceeded.")
            port.update(listing)
            for fixture in port["responders"][:remaining]:
                target_uid = parse_uid(fixture["uid"])
                read_feedback(
                    fixture,
                    query(number, target_uid),
                    args.sensor_limit,
                    result,
                    args.mode_details,
                    sensor_first,
                    service,
                )
                remaining -= 1
        if total > args.responder_limit:
            warn(result, f"Responder feedback limited to {args.responder_limit} of {total} UIDs.")
    except (OSError, ValueError) as exc:
        warn(result, "RPT inventory incomplete. " + str(exc))


@contextmanager
def broker_session(local, node, port, scope, cid, uid, *, result=None, timeout=6):
    if not 1 <= port <= 65535:
        raise ValueError("Specify the broker TCP port.")
    connect = client_connect(cid, uid, scope)
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind((str(local.ip), 0))
        sock.settimeout(3)
        sock.connect((node, port))
        end = time.monotonic() + timeout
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
            info = {
                "name": "Direct broker",
                "host": node,
                "addresses": [node],
                "port": port,
                "scope": scope,
                "cid": sender.hex().upper(),
                "uid": uid_text(broker_uid),
                "clients": client_list(payload, cid),
            }
            yield sock, end, sender, info
        finally:
            try:
                sock.sendall(broker_packet(cid, 14, b"\x00\x00"))
            except OSError:
                if result is None:
                    raise
                warn(result, "RPT disconnect delivery could not be confirmed.")


def read_clients(local, node, port, scope, cid, uid, *, args=None, result=None):
    with broker_session(local, node, port, scope, cid, uid, result=result) as (sock, end, sender, info):
        if args and args.device_uid:
            target = uid_text(parse_uid(args.device_uid))
            selected = [c for c in info["clients"] if c["uid"] == target]
            if (
                len(selected) != 1
                or selected[0]["role"] != "device"
                or selected[0]["cid"] == info["cid"]
                or target in (info["uid"], uid_text(uid))
            ):
                raise ValueError("Select one unique RPT device UID from the current client list.")
            inspect_device(sock, end, cid, uid, sender, selected[0], args, result)
        return info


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
                "modelId": 100 + n,
                "softwareVersionId": 1,
                "productCategory": 0x0102 if n == 0 else 0x0101,
                "subDevices": 0,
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
    result["fixtures"][0].update(
        sensors=1,
        readings=[
            {
                "number": 0,
                "description": "LED engine",
                "type": 0,
                "unit": 1,
                "prefix": 1,
                "min": -400,
                "max": 1250,
                "normalMin": 0,
                "normalMax": 700,
                "recordSupport": 2,
                "value": 523,
                "lowest": 222,
                "highest": 551,
            }
        ],
    )
    result["brokers"][0]["clients"][0].update(
        label="Practice gateway",
        endpointChange=3,
        endpoints=[
            {
                "number": 5,
                "type": "physical",
                "endpointMode": "output",
                "endpointLabel": "Practice output",
                "rdmEnabled": True,
                "dmxUniverse": 0,
                "discoveryState": "idle",
                "deviceCount": 1,
                "responderChange": 2,
                "responders": [
                    {
                        "uid": "7FF0:00000005",
                        "model": "Practice wash",
                        "modelId": 102,
                        "softwareVersionId": 1,
                        "productCategory": 0x0101,
                        "subDevices": 0,
                        "personality": 1,
                        "personalityCount": 1,
                        "label": "Practice wash",
                        "startAddress": 20,
                        "footprint": 8,
                    }
                ],
            }
        ],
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
    if args.command in ("clients", "rdm"):
        if not 0 <= args.sensor_first <= 254 or (args.sensor_first and not args.sensor_limit):
            raise ValueError("Choose a first sensor from 0–254 and set --sensor-limit.")
        if not 0 <= args.sensor_limit <= MAX_SENSORS or (
            (args.sensor_limit or args.mode_details or args.service) and not args.controller_uid
        ):
            raise ValueError("Use a controller UID and request at most eight sensors.")
    if args.command == "clients":
        if args.device_uid:
            parse_uid(args.device_uid)
        if not 0 <= args.endpoint_limit <= 32 or not 0 <= args.responder_limit <= 32:
            raise ValueError("Endpoint and responder limits must be 0–32.")
        if args.endpoint is not None and not 1 <= args.endpoint <= 63999:
            raise ValueError("Select one physical or virtual endpoint from 1–63999.")
        if (
            args.sensor_limit or args.endpoint_limit or args.endpoint or args.mode_details or args.service
        ) and not args.device_uid:
            raise ValueError("Specify one --device-uid for RPT feedback.")
        if (args.responder_limit or args.endpoint_details) and not (args.endpoint_limit or args.endpoint):
            raise ValueError(
                "Set --endpoint or --endpoint-limit before requesting endpoint details or responder feedback."
            )
        result["brokers"].append(
            read_clients(
                local,
                to,
                args.port,
                args.scope,
                uuid.UUID(args.cid).bytes,
                parse_uid(args.controller_uid),
                args=args,
                result=result,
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
            read_rdm(
                sock,
                local,
                to,
                args.universe,
                controller,
                args.limit,
                result,
                args.sensor_limit,
                args.mode_details,
                args.sensor_first,
                args.service,
            )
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
        if command in ("rdm", "clients"):
            sub.add_argument(
                "--service", action="store_true",
                help="Read supported parameters and advertised hour, strike and cycle counters on lighting fixtures.",
            )
            sub.add_argument(
                "--sensor-first", type=int, default=0, help="First zero-based sensor index (0–254)."
            )
            sub.add_argument(
                "--mode-details",
                action="store_true",
                help="Read firmware and active personality descriptions.",
            )
            sub.add_argument(
                "--sensor-limit",
                type=int,
                default=0,
                help="Read up to 0–8 sensors per queried device. Default off.",
            )
        if command == "rdm":
            sub.add_argument("--controller-uid", help="Assigned controller UID. Enables read-only RDM GET.")
            sub.add_argument("--limit", type=int, default=32, help="Max UIDs for sequential GET. Default 32.")
        if command == "brokers":
            sub.add_argument("--scope", help="Select one exact broker scope. Default all scopes.")
        if command == "clients":
            sub.add_argument(
                "--endpoint-details",
                action="store_true",
                help="Read physical endpoint routing, mode, label, RDM enable and discovery status.",
            )
            sub.add_argument("--node", required=True, help="Explicit broker IPv4 address.")
            sub.add_argument("--port", required=True, type=int, help="Broker TCP port.")
            sub.add_argument("--scope", default="default", help="Scope at this broker.")
            sub.add_argument("--cid", required=True, help="Assigned controller component UUID.")
            sub.add_argument("--controller-uid", required=True, help="Unique static controller UID.")
            sub.add_argument("--device-uid", help="One listed RPT device for optional read-only feedback.")
            endpoints = sub.add_mutually_exclusive_group()
            endpoints.add_argument(
                "--endpoint", type=int, help="Read one exact endpoint ID, regardless of list order."
            )
            endpoints.add_argument(
                "--endpoint-limit",
                type=int,
                default=0,
                help="Read responder lists for up to 0–32 endpoints. Default off.",
            )
            sub.add_argument(
                "--responder-limit",
                type=int,
                default=0,
                help="Read identity of up to 0–32 downstream responders in total. Default off.",
            )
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
