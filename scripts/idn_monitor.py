"""Read identity and status from one IDN-Hello peer. No streaming or configuration."""

import argparse
import ipaddress
import json
from pathlib import Path
import secrets
import socket
import struct
import sys
import threading
import time

# ILDA IDN-Hello draft 2022-03-27, sections 2, 4.1 and 7.1.
PORT = 7255
HOST = "127.0.0.1"
SCHEMA = "open-ambilight/idn-hello-1"
STATUS = {"malfunction": 0x80, "offline": 0x40, "excluded": 0x20, "occupied": 0x10, "realtime": 0x01}


def request(sequence, group=0):
    """A header-only discovery request with no payload."""
    if (
        type(sequence) is not int
        or sequence not in range(65536)
        or type(group) is not int
        or group not in range(16)
    ):
        raise ValueError("Invalid sequence or client group")
    return struct.pack(">BBH", 0x10, group, sequence)


def identity(data, sequence, group=0):
    if len(data) < 44 or data[:4] != b"\x11" + request(sequence, group)[1:]:
        raise ValueError("Expected the matching IDN-Hello identification reply")
    length, version, status, reserved = data[4:8]
    if length != len(data) - 4 or version >> 4 != 0 or reserved:
        raise ValueError("Unexpected IDN-Hello header size or version")
    count = data[8]
    if count < 2 or count > 15 or any(data[9 + count : 24]):
        raise ValueError("Invalid unit ID length or padding")
    category = data[9]
    if count != {1: 7, 16: 9}.get(category, count):
        raise ValueError("Unexpected identifier length for unit category")
    unit = f"{category:02X}-" + data[10 : 9 + count].hex().upper()
    host = data[24:44].rstrip(b"\0").decode("utf-8")
    if "\0" in host:
        raise ValueError("Invalid host name padding")
    return dict(
        hostName=host,
        unitId=unit,
        version=f"{version >> 4}.{version & 15}",
        flags={key: bool(status & mask) for key, mask in STATUS.items()},
        statusByte=status,
    )


def service_map(data, sequence, group=0):
    """IDN-Hello §4.2, relay entries precede service entries."""
    if len(data) < 8 or data[:4] != b"\x13" + request(sequence, group)[1:]:
        raise ValueError("Expected a matching IDN-Hello service map")
    header, stride, relays, services = data[4:8]
    if header < 4 or stride < 24 or len(data) != 4 + header + stride * (relays + services):
        raise ValueError("Invalid service table length")
    result = {"relays": [], "services": []}
    seen_relays, seen_ids, defaults = set(), set(), set()
    for i in range(relays + services):
        start = 4 + header + stride * i
        ident, kind, flags, via = data[start:start+4]
        name = data[start+4:start+24].rstrip(b"\0").decode("utf-8")
        if any(ord(c) < 32 for c in name):
            raise ValueError("Invalid service name")
        if i < relays:
            if ident or kind or flags or not via or via in seen_relays:
                raise ValueError("Invalid relay entry")
            seen_relays.add(via)
            result["relays"].append({"relay": via, "name": name})
        else:
            if (not ident or ident in seen_ids or (via and via not in seen_relays)
                    or flags & ~1 or (flags and kind in defaults)):
                raise ValueError("Invalid service route or duplicate default")
            if flags:
                defaults.add(kind)
            seen_ids.add(ident)
            result["services"].append(dict(id=ident, type=kind, default=bool(flags), relay=via, name=name))
    return result


def endpoints(interface, peer):
    if not isinstance(interface, str) or "/" not in interface:
        raise ValueError("Specify a local interface with its subnet prefix")
    local = ipaddress.IPv4Interface(interface)
    remote = ipaddress.IPv4Address(peer)
    if (
        local.network.prefixlen == 0
        or remote not in local.network
        or remote.is_loopback != local.ip.is_loopback
    ):
        raise ValueError("Use a single known peer on the selected interface subnet")
    reserved = (
        {local.network.network_address, local.network.broadcast_address}
        if local.network.prefixlen <= 30
        else set()
    )
    for address in (local.ip, remote):
        if address in reserved or address.is_multicast or address.is_reserved or int(address) >> 24 == 0:
            raise ValueError("Use unicast IPv4 addresses")
    return str(local.ip), str(remote)


def identify(interface, peer, timeout=1, group=0, *, services=False, _test_port=None):
    local, destination = endpoints(interface, peer)
    if type(timeout) not in (float, int) or not 0.05 <= timeout <= 5:
        raise ValueError("Timeout must be between 0.05 and 5 seconds")
    simulation = _test_port is not None
    if simulation and (local != HOST or destination != HOST):
        raise ValueError("Simulation requires loopback")
    sequence = secrets.randbits(16)
    request(sequence, group)
    endpoint = destination, _test_port if simulation else PORT
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as client:
        client.bind((local, 0))
        # Connect the UDP socket to one peer so unrelated datagrams cannot match.
        client.connect(endpoint)
        rejected = 0

        def exchange(command, seq, decode, label):
            nonlocal rejected
            probe = bytes([command]) + request(seq, group)[1:]
            client.settimeout(timeout)
            start = time.monotonic()
            if client.send(probe) != len(probe):
                raise OSError("Incomplete IDN-Hello request")
            while True:
                remaining = start + timeout - time.monotonic()
                try:
                    if remaining <= 0:
                        raise TimeoutError
                    client.settimeout(remaining)
                    raw = client.recv(65535)
                except TimeoutError as error:
                    raise TimeoutError(
                        f"No matching {label} reply from {destination}. Rejected {rejected}."
                    ) from error
                elapsed = time.monotonic() - start
                try:
                    return decode(raw, seq, group), round(elapsed * 1000, 3)
                except ValueError:
                    rejected += 1

        row, elapsed = exchange(0x10, sequence, identity, "identification")
        if services:
            row["serviceMap"], row["mapRoundTripMs"] = exchange(
                0x12, (sequence+1) & 65535, service_map, "service map"
            )
        return dict(schema=SCHEMA, simulation=simulation, peer=destination, port=endpoint[1],
                    clientGroup=group, roundTripMs=elapsed, rejected=rejected, **row)


def check(services=False):
    """Use an ephemeral loopback port. The test peer never joins a lighting network."""
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as peer:
        peer.bind((HOST, 0))
        peer.settimeout(2)

        def answer():
            raw, client = peer.recvfrom(128)
            if len(raw) != 4 or raw[:2] != b"\x10\0":
                return
            reply = b"\x11" + raw[1:] + bytes.fromhex("28 01 00 00 07 01 12 34 56 78 9a bc") + bytes(8)
            peer.sendto(reply + b"Rehearsal".ljust(20, b"\0"), client)
            if services:
                raw, target = peer.recvfrom(128)
                if target == client and raw[:2] == b"\x12\0" and len(raw) == 4:
                    table = bytes([4,24,1,2]) + bytes([0,0,0,4]) + b"Remote".ljust(20,b"\0")
                    table += bytes([7,1,1,0]) + b"Main".ljust(20,b"\0")
                    table += bytes([9,1,0,4]) + b"Side".ljust(20,b"\0")
                    peer.sendto(b"\x13" + raw[1:] + table, client)

        worker = threading.Thread(target=answer, daemon=True)
        worker.start()
        result = identify(HOST + "/8", HOST, services=services, _test_port=peer.getsockname()[1])
        worker.join(timeout=1)
        if result["unitId"] != "01-123456789ABC" or result["hostName"] != "Rehearsal":
            raise ValueError("Loopback identity mismatch")
        return result


def main():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    action = parser.add_mutually_exclusive_group(required=True)
    action.add_argument("--check", action="store_true", help="Verify a synthetic peer on loopback")
    action.add_argument("--peer", help="One known IDN-Hello device IPv4 address")
    parser.add_argument("--interface", help="Local IPv4 with subnet prefix")
    parser.add_argument("--timeout", type=float, default=1, help="Wait 0.05 to 5 seconds")
    parser.add_argument("--group", type=int, default=0, help="Client group 0 to 15")
    parser.add_argument("--services", action="store_true", help="Also read the relay and service map")
    parser.add_argument(
        "--output", type=Path, help="Create a new JSON report without overwriting a file"
    )
    args = parser.parse_args()
    if bool(args.interface) != bool(args.peer):
        parser.error("Use --interface together with --peer or use --check alone")
    try:
        data = check(args.services) if args.check else identify(
            args.interface, args.peer, args.timeout, args.group, services=args.services)
        text = json.dumps(data, indent=2)
        if args.output:
            with args.output.open("x", encoding="utf8") as report:
                report.write(text + "\n")
        print(text)
    except (OSError, ValueError) as exc:
        print(json.dumps({"error": str(exc)}), file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
