"""Inspect a Studio player clock or send a finite ArtTimeCode or MTC rehearsal."""

import argparse
import ipaddress
import json
from pathlib import Path
import re
import socket
import time

RATES = {"24": (24, 1), "25": (25, 1), "29.97df": (30000, 1001), "30": (30, 1)}
HEADER = b"Art-Net\0\x00\x97\x00\x0e\x00"
PORT = 6454


def unique(pairs):
    result = dict(pairs)
    if len(result) != len(pairs):
        raise ValueError("Duplicate fields in player settings.")
    return result


def parse(raw):
    if len(raw) > 4096:
        raise ValueError("Use a player clock of 4 KiB or less.")
    cfg = json.loads(raw.decode("utf8"), object_pairs_hook=unique)
    if (
        not isinstance(cfg, dict)
        or set(cfg) != {"version", "protocol", "source", "bind", "rate", "start", "stream"}
        or type(cfg["version"]) is not int
        or cfg["version"] != 1
        or cfg["protocol"] != "artnet"
        or type(cfg["stream"]) is not int
        or not 0 <= cfg["stream"] <= 255
        or not all(isinstance(cfg[k], str) for k in ["source", "bind", "start", "rate"])
        or cfg["rate"] not in RATES
    ):
        raise ValueError("Use an ArtTimeCode player config.")
    for key in ("bind", "source"):
        ip = ipaddress.IPv4Address(cfg[key])
        if not 1 <= ip.packed[0] <= 223 or ip.packed[-1] in (0, 255):
            raise ValueError("Use unicast IPv4 addresses.")
    if not re.fullmatch(r"[0-9]{2}:[0-9]{2}:[0-9]{2}[:;][0-9]{2}", cfg["start"]):
        raise ValueError("Invalid clock label.")
    h, m, s, f = map(int, re.split("[:;]", cfg["start"]))
    drop = cfg["rate"] == "29.97df"
    nominal = 30 if drop else int(cfg["rate"])
    if (
        h > 23
        or m > 59
        or s > 59
        or f >= nominal
        or drop != (";" in cfg["start"])
        or (drop and m % 10 and s == 0 and f < 2)
    ):
        raise ValueError("Illegal frame number or clock format.")
    minutes = 60 * h + m
    origin = (minutes * 60 + s) * nominal + f - (2 * (minutes - minutes // 10) if drop else 0)
    return cfg, origin


def packet(cfg, frame):
    rate = cfg["rate"]
    if rate == "29.97df":
        blocks, remainder = divmod(frame % 2589408, 17982)
        frame = blocks * 18000 + remainder + max(0, (remainder - 2) // 1798) * 2
        nominal = 30
    else:
        nominal = int(rate)
    seconds, f = divmod(frame, nominal)
    return HEADER + bytes(
        (cfg["stream"], f, seconds % 60, seconds // 60 % 60, seconds // 3600 % 24, list(RATES).index(rate))
    )


def endpoints(cfg, interface, destination):
    local = ipaddress.IPv4Interface(interface)
    remote = ipaddress.IPv4Address(destination)
    if (
        str(local.ip) != cfg["source"]
        or str(remote) != cfg["bind"]
        or local.ip == remote
        or local.ip.is_loopback != remote.is_loopback
        or remote not in local.network
        or not local.network.prefixlen
        or local.network.network_address in (local.ip, remote)
        or local.network.broadcast_address in (local.ip, remote)
    ):
        raise ValueError("Specify distinct on-link unicast peers exactly matching the clock file.")
    return str(local.ip), str(remote)


def play(cfg, start, count, emit, now=time.monotonic_ns, sleep=time.sleep):
    n, d = RATES[cfg["rate"]]
    t0 = now()
    i = sent = 0
    while i < count:
        delta = now() - t0
        target = (i * 1_000_000_000 * d + n - 1) // n
        if delta < target:
            sleep((target - delta) / 1e9)
            continue
        # Skip late frames rather than releasing a backlog into a live chase.
        due = delta * n // (1_000_000_000 * d)
        if due - i > 2:
            raise TimeoutError("Host clock missed too many frames. Transmission stopped.")
        i = max(i, due)
        if i < count:
            emit(packet(cfg, start + i))
            sent += 1
        i += 1
    return sent


def mtc(cfg, start, count, device, emit, now=time.monotonic_ns, sleep=time.sleep, groups=None):
    if not 0 <= device <= 127 or count < 2 or count % 2:
        raise ValueError("Choose MTC device 0–127 and an even number of frames.")
    if groups is not None and not re.fullmatch(r"[0-9A-Fa-f]{8}", groups):
        raise ValueError("Specify exactly eight hexadecimal digits for MTC user bits.")
    n, d = RATES[cfg["rate"]]
    f, s, m, h, code = packet(cfg, start)[14:]
    emit(bytes([240, 127, device, 1, 1, h | code << 5, m, s, f, 247]))
    if groups:
        emit(bytes([240, 127, device, 1, 2, *(int(c, 16) for c in groups), 0, 247]))
    sleep(0.25)  # Allow a separate stopped locate before running.
    t0 = now()
    for i in range(0, count, 2):
        f, s, m, h, code = packet(cfg, start + i)[14:]
        values = (f, s, m, h | code << 5)
        for part in range(8):
            deadline = t0 + (i * 4 + part) * 1_000_000_000 * d // (4 * n)
            while (remaining := deadline - now()) > 0:
                sleep(remaining / 1e9)
            if -remaining >= 1_000_000_000 * d // (4 * n):
                raise TimeoutError("Missed a MIDI quarter frame. Transmission stopped.")
            nibble = (values[part // 2] >> (4 * (part % 2))) & 15
            emit(bytes([241, (part << 4) | nibble]))


def main():
    cli = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    cli.add_argument("clock", type=Path)
    cli.add_argument("--frames", type=int, required=True, help="1 to 1080000 frames, including any pre-roll")
    cli.add_argument("--preroll", type=int, default=0, help="Start this many frames before the show")
    cli.add_argument("--send", action="store_true", help="Transmit a clock that can trigger equipment")
    cli.add_argument("--interface", help="Sender IPv4 with subnet prefix")
    cli.add_argument("--to", help="Receiver IPv4 for unicast")
    cli.add_argument("--midi-port", help="Exact output port name for MTC instead of UDP")
    cli.add_argument("--device", type=int, help="MTC Full Frame device ID")
    cli.add_argument("--groups", help="MTC user bits in group order as eight hexadecimal digits")
    args = cli.parse_args()
    if not 0 <= args.preroll < args.frames <= 1080000:
        cli.error("Choose a finite frame count larger than the nonnegative pre-roll.")
    try:
        with args.clock.open("rb") as file:
            cfg, origin = parse(file.read(4097))
        start = origin - args.preroll
        if args.midi_port is not None or args.device is not None or args.groups is not None:
            if (
                args.to is not None
                or args.interface is not None
                or not args.midi_port
                or args.device is None
                or not 0 <= args.device <= 127
                or args.frames % 2
            ):
                cli.error("For MIDI use --midi-port, --device 0–127 and even --frames without UDP options.")
            if args.groups is not None and not re.fullmatch(r"[0-9A-Fa-f]{8}", args.groups):
                cli.error("Specify exactly eight hexadecimal digits for MTC user bits.")
            print(
                f"MTC {cfg['rate']} fps, {args.frames} frames to {args.midi_port!r}, locate ID {args.device}"
            )
            if not args.send:
                print("Inspection only. No MIDI access.")
                return
            try:
                import mido

                if mido.get_output_names().count(args.midi_port) != 1:
                    cli.error("Use one exact, unique MIDI output name.")
                with mido.open_output(args.midi_port, autoreset=False) as out:
                    mtc(
                        cfg,
                        start,
                        args.frames,
                        args.device,
                        lambda raw: out.send(mido.Message.from_bytes(raw)),
                        groups=args.groups,
                    )
            except ImportError:
                cli.error("MTC sending requires mido and python-rtmidi.")
            print("MTC sent locally. Receipt unknown.")
            return
        print(f"{cfg['source']} -> {cfg['bind']} UDP {PORT}, stream {cfg['stream']}, {cfg['rate']} fps")
        print(f"First {packet(cfg, start).hex()}  Last {packet(cfg, start + args.frames - 1).hex()}")
        if not args.send:
            print("Inspection only. No network access.")
            return
        if not args.interface or not args.to:
            cli.error("--send needs both --interface and --to.")
        source, destination = endpoints(cfg, args.interface, args.to)
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as udp:
            udp.bind((source, PORT))
            udp.connect((destination, PORT))
            sent = play(cfg, start, args.frames, udp.send)
            print(f"{sent} packets sent locally, {args.frames - sent} late labels skipped. Receipt unknown.")
    except (OSError, ValueError, RecursionError) as error:
        cli.error(str(error))


if __name__ == "__main__":
    main()
