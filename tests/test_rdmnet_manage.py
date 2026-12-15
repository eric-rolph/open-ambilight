"""RPT maintenance tests. Only the loopback transport test opens a private socket."""

import io
import json
import shutil
import socket
import struct
import subprocess
import tempfile
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import patch

from scripts import rdmnet_manage as net
from scripts import rig_discovery as rig

IP = "127.0.0.2"
LOCAL = rig.interface("127.0.0.1/8")
CID = bytes.fromhex("11223344556647778899aabbccddeeff")
BROKER = bytes.fromhex("00112233445546778899AABBCCDDEEFF")
DEVICE = bytes.fromhex("00112233445546778899AABBCCDDEEF1")
SOURCE = bytes.fromhex("7ff010203040")
B_UID = bytes.fromhex("7ff000000003")
DEST = bytes.fromhex("7ff000000004")
CHILD = bytes.fromhex("7ff000000005")
ALL_CONTROLLERS = bytes.fromhex("fffcffffffff")
ALL_DEVICES = bytes.fromhex("ffffffffffff")


def demo():
    return net.draft(rig.demo(), CHILD.hex(), {"label": "Wash 12"}, device_cid=DEVICE.hex(), endpoint=5)


def pdu(data):
    return struct.pack(">BH", 240, 3 + len(data)) + data


def message(data):
    return b"ASC-E1.17\0\0\0" + struct.pack(">I", len(data)) + data


def broker_packet(vector, data):
    return message(pdu(b"\0\0\0\x09" + BROKER + pdu(struct.pack(">H", vector) + data)))


def notification(cmd, sequence, endpoint, payload, *, status=0, outer=None, inner=None):
    ack = cmd[20] == 0x30 and status == 0
    outer = outer or (ALL_CONTROLLERS if ack else SOURCE)
    inner = inner or (ALL_DEVICES if ack else SOURCE)
    msg = (
        bytes((204, 1, 24 + len(payload))) + inner + cmd[3:9] + bytes((cmd[15], status, 0, 0, 0, cmd[20] + 1))
    )
    msg += cmd[21:23] + bytes([len(payload)]) + payload
    body = pdu(b"\0\0\0\x01" + pdu(cmd) + pdu(msg + struct.pack(">H", sum(msg))))
    header = (
        b"\0\0\0\x03"
        + DEST
        + struct.pack(">H", endpoint)
        + outer
        + bytes(2)
        + struct.pack(">IB", sequence, 0)
    )
    return pdu(b"\0\0\0\x05" + DEVICE + pdu(header + body))


class RptMessages(unittest.TestCase):
    def test_studio_export_matches_both_offline_tools(self):
        root = Path(__file__).resolve().parents[1]
        if not shutil.which("node") or not (root / "node_modules" / "jiti").is_dir():
            self.skipTest("Install Studio dependencies for the cross-language draft test.")
        source = """
            const jiti = require('jiti').createJiti(process.cwd() + '/probe.cjs');
            const drafts = jiti('./src/studio/rdmDraft.ts');
            const data = JSON.parse(require('node:fs').readFileSync(0,'utf8'));
            const gateway = data.brokers[0].clients[0], port = gateway.endpoints[0];
            console.log(JSON.stringify([
                drafts.makeRdmDraft(data, data.fixtures[0].uid, 'startAddress', '99'),
                drafts.makeRdmnetDraft(data, gateway.cid, port.number, port.responders[0].uid, 'Wash 12')
            ]));
        """
        inventory = rig.demo()
        result = subprocess.check_output(
            ["node", "-e", source], cwd=root, input=json.dumps(inventory).encode(), timeout=20
        )
        art, rpt = json.loads(result)
        expected = net.manage.draft(inventory, inventory["fixtures"][0]["uid"], {"startAddress": 99})
        self.assertEqual(net.manage.validate(art), expected)
        self.assertEqual(net.validate(rpt), demo())

    def test_set_ack_has_two_different_broadcast_destinations(self):
        request = net.manage.command(SOURCE, CHILD, 5, 0x82, "Wash 12")

        def parse(raw):
            return rig.rpt_payload(raw, BROKER, DEVICE, DEST, 5, 5, request)

        good = notification(request, 5, 5, b"")
        self.assertEqual(parse(good), b"")
        self.assertIsNone(parse(notification(request, 4, 5, b"")))
        self.assertIsNone(parse(notification(request, 5, 6, b"")))
        other = net.manage.command(SOURCE, CHILD, 5, 0x82, "Wash 13")
        for bad in [
            notification(request, 5, 5, b"", outer=SOURCE),
            notification(request, 5, 5, b"", inner=SOURCE),
            notification(request, 5, 5, b"", inner=SOURCE, outer=SOURCE),
            notification(other, 5, 5, b""),
            good[:-1] + bytes([good[-1] ^ 1]),
            notification(request, 5, 5, b"\0\x03", status=2),
        ]:
            with self.assertRaises(ValueError):
                parse(bad)

    def test_stale_routes_and_ambiguous_gateways_fail(self):
        inventory = rig.demo()
        plan = demo()
        broker = inventory["brokers"][0]
        net.bind_device(plan, broker, rig.uid_text(SOURCE))
        device = broker["clients"][0]
        for update in [{"role": "controller"}, {"bindingCid": CID.hex().upper()}, {"uid": "7FF0:12345678"}]:
            with self.assertRaises(ValueError):
                net.bind_device(plan, {**broker, "clients": [{**device, **update}]}, rig.uid_text(SOURCE))
        with self.assertRaises(ValueError):
            net.bind_device(
                plan, {**broker, "clients": [device, {**device, "cid": CID.hex()}]}, rig.uid_text(SOURCE)
            )
        port = device["endpoints"][0]
        port["type"] = "virtual"
        with self.assertRaisesRegex(ValueError, "physical"):
            net.draft(inventory, CHILD.hex(), {"label": "Wash"}, device_cid=DEVICE.hex(), endpoint=5)
        for delta in [
            {"change": {"startAddress": 130}},
            {"deviceUid": "FFFD:1234FFFF"},
            {"deviceUid": "8001:00000000"},
            {"endpoint": 0},
            {"brokerCid": plan["deviceCid"]},
        ]:
            with self.assertRaises(ValueError):
                net.validate({**plan, **delta})

    def test_offline_draft_and_missing_confirmation(self):
        with (
            tempfile.TemporaryDirectory() as folder,
            patch.object(socket, "socket", side_effect=AssertionError("offline")),
        ):
            path = Path(folder) / "source.json"
            draft = Path(folder) / "edit.json"
            path.write_text(json.dumps(rig.demo()))
            net.main(
                [
                    "draft",
                    str(path),
                    "--uid",
                    CHILD.hex(),
                    "--device-cid",
                    DEVICE.hex(),
                    "--endpoint",
                    "5",
                    "--label",
                    "Wash 12",
                    "--output",
                    str(draft),
                ]
            )
            with redirect_stdout(io.StringIO()) as out:
                net.main(["review", str(draft)])
            self.assertEqual(json.loads(out.getvalue())["draft"], demo())
            for simulated in (True, False):
                plan = {**demo(), "ip": IP, "simulated": simulated}
                with self.assertRaises(ValueError):
                    net.commission(
                        plan,
                        LOCAL,
                        IP,
                        SOURCE.hex(),
                        controller_cid=CID.hex(),
                        port=8888,
                        scope="default",
                        apply=True,
                    )

    def test_only_exact_physical_endpoint_counter_and_members(self):
        plan = demo()
        client = net.Rpt(None, time.monotonic() + 12, BROKER, CID, SOURCE, plan)
        topology = {"endpoints": [{"number": 5, "type": "physical"}], "endpointChange": 3}
        members = {"responders": [{"uid": rig.uid_text(CHILD)}], "responderChange": 2}
        for a, b in [
            ({"endpointChange": 2}, {}),
            ({"endpoints": []}, {}),
            ({}, {"responderChange": 3}),
            ({}, {"responders": []}),
        ]:
            with (
                patch.object(client, "topology", side_effect=[{**topology, **a}, {**members, **b}]),
                self.assertRaises(ValueError),
            ):
                client.preflight(plan, CHILD)
        for target, pid, value in [(CHILD, 0xF0, 42), (DEST, 0x82, "No"), (CHILD, 0x60, "No")]:
            with self.assertRaises(ValueError):
                client.query(target, pid, value)


class TcpLoopback(unittest.TestCase):
    def test_pinned_gateway_label_roundtrip(self):
        self.enterContext(
            patch.object(Path, "home", return_value=Path(self.enterContext(tempfile.TemporaryDirectory())))
        )
        label = b"Practice wash"
        writes = []

        def serve(server):
            nonlocal label
            for applying in (False, True):
                sock, address = server.accept()
                self.assertEqual(address[0], "127.0.0.1")
                with sock:
                    end = time.monotonic() + 4
                    request = rig.exact(sock, 387, end)
                    self.assertEqual(request[-39:-17], CID + SOURCE)
                    sock.sendall(broker_packet(2, b"\0\0\0\x01" + B_UID + SOURCE))
                    self.assertEqual(rig.exact(sock, 44, end)[-2:], b"\0\x06")
                    device = pdu(b"\0\0\0\x05" + DEVICE + DEST + bytes(17))
                    sock.sendall(broker_packet(7, request[-46:] + device))
                    for seq, pid in enumerate(
                        [0x900, 0x90B, 0x60, 0x82] + ([0x82, 0x60, 0x82] if applying else []), 1
                    ):
                        data = rig.acn_block(sock, end)
                        endpoint = 5 if seq >= 3 else 0
                        self.assertEqual(data[7:23], CID)
                        self.assertEqual(
                            data[30:51], SOURCE + bytes(2) + DEST + struct.pack(">HIB", endpoint, seq, 0)
                        )
                        cmd = data[61:]
                        self.assertEqual(cmd[3:15], (CHILD if endpoint else DEST) + SOURCE)
                        self.assertEqual(cmd[20:23], struct.pack(">BH", 0x30 if seq == 5 else 0x20, pid))
                        self.assertEqual(cmd[15], seq)
                        self.assertEqual(int.from_bytes(cmd[-2:], "big"), sum(cmd[:-2]))
                        if seq == 5:
                            label = cmd[24:-2]
                            writes.append(label)
                            payload = b""
                        else:
                            payload = {
                                0x900: bytes.fromhex("00000003 000501"),
                                0x90B: bytes.fromhex("0005 00000002") + CHILD,
                                0x60: bytes.fromhex("0100 0066 0101 00000001 0008 0101 0014 0000 00"),
                                0x82: label,
                            }[pid]
                        reply = message(notification(cmd, seq, endpoint, payload))
                        sock.sendall(reply[:24])
                        sock.sendall(reply[24:])
                    self.assertEqual(rig.exact(sock, 46, end)[-4:], b"\0\x0e\0\0")

        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as server, ThreadPoolExecutor(1) as pool:
            server.bind((IP, 0))
            server.settimeout(3)
            server.listen(1)
            port = server.getsockname()[1]
            run = pool.submit(serve, server)
            plan = {**demo(), "ip": IP, "port": port, "simulated": False}
            params = dict(controller_cid=CID.hex(), port=port, scope="default")
            proof = net.commission(plan, LOCAL, IP, SOURCE.hex(), **params)
            self.assertFalse(writes)
            result = net.commission(
                plan, LOCAL, IP, SOURCE.hex(), **params, apply=True, confirm=proof["confirm"]
            )
            run.result()
            self.assertEqual(result["status"], "verified")
            with self.assertRaisesRegex(ValueError, "already consumed"):
                net.manage.consume(proof["confirm"])
            self.assertEqual(result["after"]["label"], "Wash 12")
            self.assertEqual(writes, [b"Wash 12"])


if __name__ == "__main__":
    unittest.main()
