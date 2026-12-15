"""Commission a single physical downstream lighting fixture label over RDMnet RPT.

Only apply can write. No endpoint, gateway, broadcast, address or arbitrary PID writes.
"""

import ipaddress
import time
import uuid

if __package__:
    from . import rdm_manage as manage, rig_discovery as rig
else:
    import rdm_manage as manage
    import rig_discovery as rig

SCHEMA = "open-ambilight/rdmnet-label-1"
BINDINGS = (
    "brokerCid",
    "brokerUid",
    "deviceCid",
    "deviceUid",
    "bindingCid",
    "endpoint",
    "endpointChange",
    "responderChange",
)


def cid(value, *, allow_nil=False):
    if not isinstance(value, str):
        raise ValueError("Expected a CID.")
    ident = uuid.UUID(value)
    if not allow_nil and ident.int == 0:
        raise ValueError("Expected a nonzero CID.")
    return ident.hex.upper()


def validate(plan):
    if (
        set(plan)
        != {"schema", "simulated", "ip", "scope", "port", *BINDINGS, "uid", *manage.IDENTITY, "change"}
        or plan["schema"] != SCHEMA
        or type(plan["simulated"]) is not bool
        or not isinstance(plan["ip"], str)
        or not isinstance(plan["scope"], str)
        or not 1 <= len(plan["scope"].encode()) <= 62
        or not plan["scope"].isprintable()
        or not isinstance(plan["change"], dict)
        or set(plan["change"]) != {"label"}
    ):
        raise ValueError("Expected one complete rdmnet-label-1 draft.")
    rig.unicast(ipaddress.IPv4Address(plan["ip"]))
    for key in ("brokerCid", "deviceCid", "bindingCid"):
        if cid(plan[key], allow_nil=key == "bindingCid") != plan[key]:
            raise ValueError("Use canonical uppercase 32-character CIDs.")
    if plan["deviceCid"] == plan["brokerCid"]:
        raise ValueError("Device and broker CIDs must be distinct.")
    for key in ("brokerUid", "deviceUid", "uid"):
        if not isinstance(plan[key], str) or rig.uid_text(rig.parse_uid(plan[key])) != plan[key]:
            raise ValueError("Expected canonical, non-broadcast UIDs.")
        value = rig.parse_uid(plan[key])
        if (value[:2] == b"\xff\xfd" and value[4:] == b"\xff\xff") or (
            value[0] & 128 and value[2:] == bytes(4)
        ):
            raise ValueError("Manufacturer broadcasts and dynamic UID requests are excluded.")
    if len({plan["brokerUid"], plan["deviceUid"], plan["uid"]}) != 3:
        raise ValueError("Broker, gateway and responder UIDs must be distinct.")
    manage.uid(plan["uid"])
    manage.number(plan["port"], "TCP port", 1, 65535)
    manage.number(plan["endpoint"], "Endpoint", 1, 63999)
    for key in ("endpointChange", "responderChange"):
        manage.number(plan[key], key, 0, 0xFFFFFFFF)
    return manage.validate_fixture(plan)


def single(rows, key, value):
    if not isinstance(rows, list) or any(not isinstance(x, dict) for x in rows):
        raise ValueError(f"Missing list for {key}. Refresh the device inventory.")
    matches = [x for x in rows if x.get(key) == value]
    if len(matches) != 1:
        raise ValueError(f"Expected one RDMnet {key} match.")
    return matches[0]


def draft(inventory, target, change, *, device_cid, endpoint):
    brokers = inventory.get("brokers")
    if (
        inventory.get("schema") != "open-ambilight/discovery-1"
        or not isinstance(brokers, list)
        or len(brokers) != 1
        or not isinstance(brokers[0], dict)
    ):
        raise ValueError("Use one direct broker clients inventory.")
    broker = brokers[0]
    ips = broker.get("addresses")
    if not isinstance(ips, list) or len(ips) != 1:
        raise ValueError("The inventory must identify exactly one broker address.")
    device = single(broker.get("clients"), "cid", cid(device_cid))
    port = single(device.get("endpoints"), "number", endpoint)
    row = single(port.get("responders"), "uid", rig.uid_text(manage.uid(target)))
    if device.get("role") != "device" or port.get("type") != "physical":
        raise ValueError("Only physical endpoints on an RPT device are supported.")
    manage.supported(row)
    return validate(
        {
            "schema": SCHEMA,
            "simulated": inventory.get("simulated"),
            "change": change,
            "scope": broker.get("scope"),
            "ip": ips[0],
            "port": broker.get("port"),
            "brokerCid": broker.get("cid"),
            "brokerUid": broker.get("uid"),
            "deviceCid": device["cid"],
            "deviceUid": device.get("uid"),
            "bindingCid": device.get("bindingCid"),
            "endpoint": endpoint,
            "endpointChange": device.get("endpointChange"),
            "responderChange": port.get("responderChange"),
            **{k: row.get(k) for k in ("uid", *manage.IDENTITY)},
        }
    )


class Rpt:
    def __init__(self, sock, deadline, broker, source_cid, source_uid, plan):
        self.sock = sock
        self.deadline = deadline
        self.broker = broker
        self.cid = source_cid
        self.controller = source_uid
        self.device = rig.parse_uid(plan["deviceUid"])
        self.device_cid = bytes.fromhex(plan["deviceCid"])
        self.endpoint = plan["endpoint"]
        self.target = manage.uid(plan["uid"])
        self.seq = 0

    def exchange(self, endpoint, cmd):
        self.seq += 1
        remaining = self.deadline - time.monotonic()
        if remaining <= 0:
            raise TimeoutError("RPT review deadline exceeded.")
        self.sock.settimeout(remaining)
        self.sock.sendall(rig.rpt_request(self.cid, self.controller, self.device, endpoint, self.seq, cmd))
        end = min(self.deadline, time.monotonic() + 2)
        for _ in range(32):
            data = rig.acn_block(self.sock, end)
            if data[3:7] == b"\0\0\0\x09":
                if len(data) == 28 and data[7:23] == self.broker and data[26:] == b"\0\x0f":
                    continue
                raise ConnectionError("Broker interrupted RPT commissioning.")
            raw = rig.rpt_payload(data, self.broker, self.device_cid, self.device, endpoint, self.seq, cmd)
            if raw is not None:
                return raw
        raise ValueError("Too many unrelated RPT messages.")

    def topology(self, pid, param=b""):
        cmd = rig.rdm_get(self.controller, self.device, self.seq + 1, pid, param)
        return rig.decode_endpoints(pid, param, self.exchange(0, cmd))

    def query(self, target, pid, value=None):
        if (
            target != self.target
            or pid not in (rig.DEVICE_INFO, manage.DEVICE_LABEL)
            or (value is not None and pid != manage.DEVICE_LABEL)
        ):
            raise ValueError("RPT supports one reviewed responder and DEVICE_LABEL only.")
        cmd = manage.command(self.controller, target, self.seq + 1, pid, value)
        return manage.decode(pid, self.exchange(self.endpoint, cmd), value is not None)

    def read_target(self, target):
        row = self.query(target, rig.DEVICE_INFO)
        manage.supported(row)
        row["label"] = self.query(target, manage.DEVICE_LABEL)
        return row

    def preflight(self, plan, target):
        topology = self.topology(rig.ENDPOINT_LIST)
        port = single(topology["endpoints"], "number", self.endpoint)
        if port["type"] != "physical" or topology["endpointChange"] != plan["endpointChange"]:
            raise ValueError("Endpoint type or change counter differs. Refresh the inventory.")
        members = self.topology(rig.ENDPOINT_RESPONDERS, self.endpoint.to_bytes(2, "big"))
        if members["responderChange"] != plan["responderChange"]:
            raise ValueError("Responder list changed. Refresh the inventory.")
        single(members["responders"], "uid", plan["uid"])
        responders = sorted(member["uid"] for member in members["responders"])
        if rig.uid_text(self.controller) in responders:
            raise ValueError("Controller UID collision on the selected endpoint.")
        current = self.read_target(target)
        for field in manage.IDENTITY:
            if current.get(field) != plan[field]:
                raise ValueError(f"Target {field} changed. Refresh the inventory.")
        return {"route": {k: plan[k] for k in BINDINGS}, "responders": responders, "current": current}


def bind_device(plan, broker, controller):
    if (broker["cid"], broker["uid"]) != (plan["brokerCid"], plan["brokerUid"]):
        raise ValueError("Broker identity changed.")
    clients = broker["clients"]
    entry = single(clients, "cid", plan["deviceCid"])
    if (
        entry["role"] != "device"
        or entry["bindingCid"] != plan["bindingCid"]
        or single(clients, "uid", plan["deviceUid"]) != entry
        or any(c["uid"] in (controller, plan["brokerUid"]) for c in clients)
    ):
        raise ValueError("Gateway binding, UID or client role changed.")


def commission(plan, local, node, controller, *, controller_cid, port, scope, apply=False, confirm=None):
    validate(plan)
    if plan["simulated"]:
        raise ValueError("Simulated inventories are offline only.")
    if (rig.peer(local, node), port, scope) != (plan["ip"], plan["port"], plan["scope"]):
        raise ValueError("Select the exact on-link broker address, port and scope from the draft.")
    source_cid = cid(controller_cid)
    source = manage.uid(controller)
    identifier = rig.uid_text(source)
    if source_cid in (plan["deviceCid"], plan["brokerCid"]) or identifier in (
        plan["brokerUid"],
        plan["deviceUid"],
        plan["uid"],
    ):
        raise ValueError("Controller identity collision.")
    if apply:
        manage.stamp(confirm)
    receipt = {
        "schema": "open-ambilight/rdmnet-receipt-1",
        "draft": plan,
        "sha256": manage.digest(plan),
        "controllerUid": identifier,
        "controllerCid": source_cid,
        "interface": str(local),
    }
    report = rig.report()
    with rig.broker_session(
        local, node, port, scope, bytes.fromhex(source_cid), source, result=report, timeout=12
    ) as session:
        sock, end, broker, info = session
        bind_device(plan, info, identifier)
        link = Rpt(sock, end, broker, bytes.fromhex(source_cid), source, plan)
        result = manage.transact(link, plan, manage.uid(plan["uid"]), receipt, apply, confirm)
    result["warnings"] = report["warnings"]
    return result


def main(argv=None):
    return manage.cli_main(argv, __doc__, draft, validate, commission, rpt=True)


if __name__ == "__main__":
    raise SystemExit(main())
