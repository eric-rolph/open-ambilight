"""Commission one downstream lighting fixture label or DMX start address over RDMnet RPT.

Only apply can write. Address edits require a verified unpatched output.
No endpoint configuration, gateway, broadcast or arbitrary PID writes.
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
ADDRESS_SCHEMA = "open-ambilight/rdmnet-address-1"
ADDRESS_ROUTE = {"endpointMode": "output", "dmxUniverse": 0, "rdmEnabled": True, "discoveryState": "idle"}
MAX_PORT = 32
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


def layout(port):
    """Pin every physical UID and range, including peers untouched by this change."""
    for name, expected in ADDRESS_ROUTE.items():
        if type(port.get(name)) is not type(expected) or port.get(name) != expected:
            raise ValueError(
                "Require unpatched output, enabled RDM and idle discovery. Read --endpoint-details."
            )
    rows = port.get("responders")
    count = manage.number(port.get("deviceCount"), "Discovered device count", 1, MAX_PORT)
    if not isinstance(rows, list) or count != len(rows):
        raise ValueError("Incomplete responder list. Check endpoint discovery and read every responder.")
    slots = []
    for row in rows:
        if not isinstance(row, dict):
            raise ValueError("Malformed endpoint responder.")
        manage.supported(row)
        device = rig.uid_text(manage.uid(row.get("uid")))
        width = manage.number(row.get("footprint"), "Responder footprint", 1, 512)
        start = manage.number(row.get("startAddress"), "Responder address", 1, 513 - width)
        slots.append({"uid": device, "startAddress": start, "footprint": width})
    return sorted(slots, key=lambda row: row["uid"])


def validate_layout(plan):
    slots = plan["slots"]
    if not isinstance(slots, list) or not 1 <= len(slots) <= MAX_PORT:
        raise ValueError("Expected a complete, bounded port patch.")
    seen = set()
    for slot in slots:
        if not isinstance(slot, dict) or set(slot) != {"uid", "startAddress", "footprint"}:
            raise ValueError("Expected UID and DMX range for every responder.")
        device = rig.uid_text(manage.uid(slot["uid"]))
        if device != slot["uid"] or device in seen or device in (plan["brokerUid"], plan["deviceUid"]):
            raise ValueError("Duplicate, noncanonical or ambiguous responder UID.")
        seen.add(device)
        width = manage.number(slot["footprint"], "DMX footprint", 1, 512)
        manage.number(slot["startAddress"], "DMX address", 1, 513 - width)
    target = single(slots, "uid", plan["uid"])
    if any(plan[k] != target[k] for k in ("startAddress", "footprint")):
        raise ValueError("The reviewed slot map disagrees with the selected fixture.")
    if slots != sorted(slots, key=lambda row: row["uid"]):
        raise ValueError("Expected the responder list in UID order.")
    occupied = set()
    for row in slots:
        first = plan["change"]["startAddress"] if row is target else row["startAddress"]
        for slot in range(first, first + row["footprint"]):
            if slot in occupied:
                raise ValueError(f"Slot {slot} overlaps another endpoint responder.")
            occupied.add(slot)


def validate(plan):
    address = plan.get("schema") == ADDRESS_SCHEMA
    keys = {"schema", "simulated", "ip", "scope", "port", *BINDINGS, "uid", *manage.IDENTITY, "change"}
    if address:
        keys.add("slots")
    if (
        set(plan) != keys
        or plan["schema"] not in (SCHEMA, ADDRESS_SCHEMA)
        or type(plan["simulated"]) is not bool
        or not isinstance(plan["ip"], str)
        or not isinstance(plan["scope"], str)
        or not 1 <= len(plan["scope"].encode()) <= 62
        or not plan["scope"].isprintable()
        or not isinstance(plan["change"], dict)
        or set(plan["change"]) != ({"startAddress"} if address else {"label"})
    ):
        raise ValueError("Expected an rdmnet-label-1 or rdmnet-address-1 draft.")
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
    manage.validate_fixture(plan)
    if address:
        validate_layout(plan)
    return plan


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
    address = "startAddress" in change
    return validate(
        {
            "schema": ADDRESS_SCHEMA if address else SCHEMA,
            **({"slots": layout(port)} if address else {}),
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
        self.address = plan["schema"] == ADDRESS_SCHEMA
        self.slots = plan.get("slots")
        self.reviewed = plan["change"]
        self.binding = {k: plan[k] for k in BINDINGS}
        self.attempted = False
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
        allowed = manage.DMX_START_ADDRESS if self.address else manage.DEVICE_LABEL
        approved = next(iter(self.reviewed.values()))
        if (
            target != self.target
            or pid not in (rig.DEVICE_INFO, manage.DEVICE_LABEL, allowed)
            or (
                value is not None
                and (pid != allowed or type(value) is not type(approved) or value != approved)
            )
        ):
            raise ValueError("Only the reviewed single responder change is permitted.")
        cmd = manage.command(self.controller, target, self.seq + 1, pid, value)
        if value is not None:
            if self.attempted:
                raise ValueError("Only one SET attempt is permitted.")
            self.attempted = True
        return manage.decode(pid, self.exchange(self.endpoint, cmd), value is not None)

    def read_target(self, target):
        row = self.query(target, rig.DEVICE_INFO)
        manage.supported(row)
        row["label"] = self.query(target, manage.DEVICE_LABEL)
        if self.address:
            if self.query(target, manage.DMX_START_ADDRESS) != row.get("startAddress"):
                raise ValueError("DEVICE_INFO and DMX_START_ADDRESS disagree.")
            if self.attempted:
                self.check_endpoint()
        return row

    def check_endpoint(self):
        topology = self.topology(rig.ENDPOINT_LIST)
        port = single(topology["endpoints"], "number", self.endpoint)
        if port["type"] != "physical" or topology["endpointChange"] != self.binding["endpointChange"]:
            raise ValueError("Endpoint type or change counter differs. Refresh the inventory.")
        members = self.topology(rig.ENDPOINT_RESPONDERS, self.endpoint.to_bytes(2, "big"))
        if members["responderChange"] != self.binding["responderChange"]:
            raise ValueError("Responder list changed. Refresh the inventory.")
        single(members["responders"], "uid", rig.uid_text(self.target))
        responders = sorted(member["uid"] for member in members["responders"])
        if rig.uid_text(self.controller) in responders:
            raise ValueError("Controller UID collision on the selected endpoint.")
        if self.address:
            if responders != [r["uid"] for r in self.slots]:
                raise ValueError("Responder membership changed since the draft.")
            expected = {**ADDRESS_ROUTE, "deviceCount": len(responders)}
            actual = {}
            for pid in (
                rig.ENDPOINT_MODE,
                rig.RDM_TRAFFIC_ENABLE,
                rig.DISCOVERY_STATE,
                rig.ENDPOINT_TO_UNIVERSE,
            ):
                actual.update(self.topology(pid, self.endpoint.to_bytes(2, "big")))
            if actual != expected:
                raise ValueError("Unpatched physical output and complete idle discovery required.")
        return responders

    def preflight(self, plan, target):
        responders = self.check_endpoint()
        others = []
        if self.address:
            for slot in self.slots:
                other = manage.uid(slot["uid"])
                if other == target:
                    continue
                # No SET or generic parameter path to peer devices.
                cmd = manage.command(self.controller, other, self.seq + 1, rig.DEVICE_INFO)
                info = manage.decode(rig.DEVICE_INFO, self.exchange(self.endpoint, cmd))
                manage.supported(info)
                cmd = manage.command(self.controller, other, self.seq + 1, manage.DMX_START_ADDRESS)
                start = manage.decode(manage.DMX_START_ADDRESS, self.exchange(self.endpoint, cmd))
                if (
                    start != info.get("startAddress")
                    or start != slot["startAddress"]
                    or info["footprint"] != slot["footprint"]
                ):
                    raise ValueError("Another responder's address or footprint has changed.")
                others.append({"uid": slot["uid"], **info})
        current = self.read_target(target)
        for field in manage.IDENTITY:
            if current.get(field) != plan[field]:
                raise ValueError(f"Target {field} changed. Refresh the inventory.")
        route = dict(self.binding)
        if self.address:
            self.check_endpoint()
            route.update(ADDRESS_ROUTE, deviceCount=len(responders))
        return {"route": route, "responders": responders, "current": current, "otherDevices": others}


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
        local,
        node,
        port,
        scope,
        bytes.fromhex(source_cid),
        source,
        result=report,
        timeout=30 if plan["schema"] == ADDRESS_SCHEMA else 12,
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
