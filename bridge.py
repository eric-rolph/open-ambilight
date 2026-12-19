"""
Open Ambilight v3.0 - Universal Hardware, Telemetry & Network LED Bridge.
Serves the built web UI (dist/) and forwards RGB/RGBW frames posted to POST /api/frame
simultaneously to any combination of:
  1) MSI Mystic Light 761-byte Motherboard ARGB (--msi-jargb 1|2|3|jaf)
  2) Universal PC RGB via OpenRGB SDK (--openrgb) -> ASUS, Gigabyte, ASRock, MSI, Corsair, Razer, Lian Li, NZXT, GPUs, RAM
  3) USB Serial Microcontrollers (--serial-port COMx --serial-protocol adalight|tpm2) -> Arduino, ESP32, ESP8266, RP2040, Teensy
  4) WLED 60 FPS Realtime UDP (--wled-ip <IP>) -> DRGB / DNRGB / DRGBW on UDP 21324
  5) DDP 60 FPS (--ddp-ip <IP>) -> Distributed Display Protocol on UDP 4048 (WLED, QuinLED, Falcon, Kulp, FPP, ESPixelStick)
  6) Art-Net DMX 60 FPS (--artnet-ip <IP>) -> Multi-universe Art-Net 4 on UDP 6454 (PixLite, Advatek, Madrix, Stage/DMX)
  7) sACN / E1.31 60 FPS (--sacn-ip <IP>) -> Multi-universe Streaming ACN on UDP 5568 (Falcon F16V4, HolidayCoro, ESPixelStick)

Also exposes v3.0 Companion APIs (zero extra hardware required):
  - GET  /api/telemetry -> Live CPU load, RAM load, NVIDIA GPU temp/load
  - GET  /api/info      -> LAN URL for Phone Remote QR Code
  - GET/POST /api/state -> 2-way Desktop <-> Phone state synchronization
  - GET/POST /api/alert -> Webhook alert pulse overlay (Pomodoro, Discord, Home Assistant, CI/CD)
  - POST /api/studio/dmx[/open|/stop] -> addressed DMX, loopback only
    with --studio-dmx. Studio owns the selected DMX outputs until restart.
    --dmx-usb-pro PORT outputs one patch universe on an ENTTEC DMX USB Pro.
    --studio-routes FILE splits or mirrors universe ranges. Version 2 routes add
    ArtSync and sACN priority, synchronized output and multicast discovery.
    --dmx-source-ip binds every DMX output to a specific local IPv4 address.
"""

from __future__ import annotations

import argparse
import colorsys
import ctypes
import http.server
import ipaddress
import json
import os
import re
import socket
import struct
import subprocess
import sys
import threading
import time
import urllib.request
from urllib.parse import urlsplit
import uuid
from typing import Any


MSI_VID = 0x0DB0
MSI_PID_761 = 0x0076

DEFAULT_HIDAPI_PATHS = [
    r"C:\Users\ericr\Documents\antigravity\openrgb\OpenRGB Windows 64-bit\hidapi-hotplug.dll",
    "hidapi-hotplug.dll",
    "hidapi.dll",
    "libhidapi-hidraw.so.0",
    "libhidapi.dylib",
]


def get_local_ip() -> str:
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(("10.255.255.255", 1))
        ip = s.getsockname()[0]
    except Exception:
        ip = "127.0.0.1"
    finally:
        s.close()
    return ip


def strip_white_to_rgb(raw: bytes, bpp: int) -> bytes:
    """Convert 4-byte RGBW/GRBW back to 3-byte RGB for 3-channel-only controllers."""
    if bpp == 3:
        return raw
    out = bytearray((len(raw) // 4) * 3)
    oi = 0
    for i in range(0, len(raw) - 3, 4):
        w = raw[i + 3]
        out[oi] = min(255, raw[i] + w)
        out[oi + 1] = min(255, raw[i + 1] + w)
        out[oi + 2] = min(255, raw[i + 2] + w)
        oi += 3
    return bytes(out)


class Msi761Bridge:
    """Thread-safe native 761-byte HID bridge for MSI Mystic Light X870/B850/Z890 motherboards."""

    HEADER_MAP: dict[str, tuple[int, int, str]] = {
        "1": (0x04, 0x00, "JARGB_V2_1"),
        "jargb1": (0x04, 0x00, "JARGB_V2_1"),
        "2": (0x04, 0x01, "JARGB_V2_2"),
        "jargb2": (0x04, 0x01, "JARGB_V2_2"),
        "3": (0x04, 0x02, "JARGB_V2_3"),
        "jargb3": (0x04, 0x02, "JARGB_V2_3"),
        "jaf": (0x08, 0x00, "JAF_1"),
    }

    def __init__(self, header: str | None = None, hw_leds: int = 96, hidapi_dll: str | None = None) -> None:
        self._lock = threading.Lock()
        self._hid: Any = None
        self._dev: Any = None
        self.hw_leds = max(1, min(240, hw_leds))
        self.header_name = ""
        self._hdr0 = 0x04
        self._hdr1 = 0x00
        self._pkt: Any = None

        if not header:
            return

        key = header.strip().lower()
        if key not in self.HEADER_MAP:
            raise SystemExit(f"Unsupported --msi-jargb value '{header}'. Use 1, 2, 3, or jaf.")
        self._hdr0, self._hdr1, self.header_name = self.HEADER_MAP[key]

        dll_candidates = [hidapi_dll] if hidapi_dll else []
        dll_candidates.extend(DEFAULT_HIDAPI_PATHS)
        hid = None
        for path in dll_candidates:
            if not path:
                continue
            try:
                hid = ctypes.CDLL(path)
                break
            except OSError:
                continue

        if hid is None:
            raise SystemExit("Could not locate hidapi DLL (pass --hidapi-dll <path-to-hidapi-hotplug.dll>).")

        hid.hid_init.restype = ctypes.c_int
        hid.hid_open.argtypes = [ctypes.c_ushort, ctypes.c_ushort, ctypes.c_wchar_p]
        hid.hid_open.restype = ctypes.c_void_p
        hid.hid_get_feature_report.argtypes = [ctypes.c_void_p, ctypes.POINTER(ctypes.c_ubyte), ctypes.c_size_t]
        hid.hid_get_feature_report.restype = ctypes.c_int
        hid.hid_send_feature_report.argtypes = [ctypes.c_void_p, ctypes.POINTER(ctypes.c_ubyte), ctypes.c_size_t]
        hid.hid_send_feature_report.restype = ctypes.c_int
        hid.hid_close.argtypes = [ctypes.c_void_p]

        hid.hid_init()
        dev = hid.hid_open(MSI_VID, MSI_PID_761, None)
        if not dev:
            raise SystemExit("Could not open MSI Mystic Light HID device (0DB0:0076).")

        self._hid = hid
        self._dev = dev

        rbuf = (ctypes.c_ubyte * 290)()
        rbuf[0] = 0x50
        hid.hid_get_feature_report(dev, rbuf, 290)
        rbuf51 = (ctypes.c_ubyte * 500)()
        rbuf51[0] = 0x51
        hid.hid_get_feature_report(dev, rbuf51, 500)

        self._send_config(self.hw_leds)

        self._pkt = (ctypes.c_ubyte * 761)()
        self._pkt[0] = 0x51
        self._pkt[1] = 0x09
        self._pkt[2] = self._hdr0
        self._pkt[3] = self._hdr1
        self._pkt[4] = 0x00
        self._pkt[5] = 0x00
        self._pkt[6] = self.hw_leds & 0xFF

    def _send_config(self, count: int) -> None:
        cfg = (ctypes.c_ubyte * 290)()
        cfg[0] = 0x50
        active_row = [0x09, 0xFF, 0x00, 0x00, 0x00, 0xFF, 0x00, 0x00, 0x00, 0xFF, 0xFF, 0xFF, 0xFF, 0x03, 0x15, count & 0xFF]
        for row in range(4):
            base = 1 + row * 16
            for j, val in enumerate(active_row):
                cfg[base + j] = val
        tail_row = [0x09, 0xFF, 0x00, 0x00, 0x00, 0xFF, 0x00, 0x00, 0x00, 0xFF, 0xFF, 0xFF, 0xFF, 0x03, 0x95, 0x1E]
        base17 = 1 + 17 * 16
        for j, val in enumerate(tail_row):
            cfg[base17 + j] = val
        cfg[289] = 0x00
        self._hid.hid_send_feature_report(self._dev, cfg, 290)

    @property
    def connected(self) -> bool:
        return self._dev is not None

    def send_frame(self, raw_bytes: bytes, bpp: int = 3) -> int:
        if not self.connected:
            return 0
        rgb_bytes = strip_white_to_rgb(raw_bytes, bpp)
        if len(rgb_bytes) < 3:
            return 0
        num_leds = min(240, len(rgb_bytes) // 3)
        payload = bytearray(rgb_bytes[: num_leds * 3])
        with self._lock:
            if num_leds != self.hw_leds:
                self.hw_leds = num_leds
                self._send_config(num_leds)
                self._pkt[6] = num_leds & 0xFF
            ctypes.memset(ctypes.byref(self._pkt, 7), 0, 754)
            ctypes.memmove(ctypes.byref(self._pkt, 7), (ctypes.c_ubyte * len(payload)).from_buffer(payload), len(payload))
            self._hid.hid_send_feature_report(self._dev, self._pkt, 761)
        return num_leds

    def close(self) -> None:
        with self._lock:
            if self._dev is not None:
                try:
                    ctypes.memset(ctypes.byref(self._pkt, 7), 0, 754)
                    self._hid.hid_send_feature_report(self._dev, self._pkt, 761)
                except Exception:
                    pass
                try:
                    self._hid.hid_close(self._dev)
                except Exception:
                    pass
                self._dev = None


class OpenRgbBridge:
    """Universal Motherboard & PC RGB Bridge via OpenRGB SDK (ASUS, Gigabyte, ASRock, MSI, Corsair, Razer, Lian Li, NZXT)."""

    def __init__(self, enabled: bool = False, host: str = "127.0.0.1", port: int = 6742,
                 device_idx: int = -1, zone_idx: int = -1) -> None:
        self._lock = threading.Lock()
        self._cli: Any = None
        self._rgb_color_cls: Any = None
        self.device_idx = device_idx
        self.zone_idx = zone_idx
        self.target_label = "All Devices"
        if not enabled:
            return
        try:
            from openrgb import OpenRGBClient  # type: ignore[import-untyped]
            from openrgb.utils import RGBColor  # type: ignore[import-untyped]
        except ImportError as exc:
            raise SystemExit("openrgb-python is required for --openrgb: pip install openrgb-python") from exc

        self._cli = OpenRGBClient(address=host, port=port, name="OpenAmbilightBridge")
        self._rgb_color_cls = RGBColor
        for d in self._cli.devices:
            try:
                d.set_mode("Direct")
            except Exception:
                pass
        self._update_label()

    def _update_label(self) -> None:
        if not self._cli:
            self.target_label = ""
            return
        if 0 <= self.device_idx < len(self._cli.devices):
            dev = self._cli.devices[self.device_idx]
            if 0 <= self.zone_idx < len(dev.zones):
                self.target_label = f"{dev.name} / {dev.zones[self.zone_idx].name}"
            else:
                self.target_label = dev.name
        else:
            self.target_label = f"All ({len(self._cli.devices)} devices)"

    @property
    def connected(self) -> bool:
        return self._cli is not None

    def list_zones(self) -> list[dict[str, Any]]:
        if not self._cli:
            return []
        zones: list[dict[str, Any]] = []
        with self._lock:
            for d_idx, dev in enumerate(self._cli.devices):
                for z_idx, z in enumerate(dev.zones):
                    zones.append({
                        "deviceIndex": d_idx,
                        "deviceName": dev.name,
                        "zoneIndex": z_idx,
                        "zoneName": z.name,
                        "ledCount": len(z.leds),
                    })
        return zones

    def select_target(self, device_idx: int, zone_idx: int) -> None:
        with self._lock:
            self.device_idx = device_idx
            self.zone_idx = zone_idx
            self._update_label()

    def send_frame(self, raw_bytes: bytes, bpp: int = 3) -> int:
        if not self.connected:
            return 0
        rgb_bytes = strip_white_to_rgb(raw_bytes, bpp)
        num_src = len(rgb_bytes) // 3
        if num_src == 0:
            return 0
        RGBColor = self._rgb_color_cls
        src_colors = [RGBColor(rgb_bytes[i * 3], rgb_bytes[i * 3 + 1], rgb_bytes[i * 3 + 2]) for i in range(num_src)]

        def map_to_len(n: int) -> list[Any]:
            if n <= 0:
                return []
            if n == num_src:
                return src_colors
            return [src_colors[min(num_src - 1, int(i * num_src / n))] for i in range(n)]

        with self._lock:
            try:
                if 0 <= self.device_idx < len(self._cli.devices):
                    dev = self._cli.devices[self.device_idx]
                    if 0 <= self.zone_idx < len(dev.zones):
                        z = dev.zones[self.zone_idx]
                        if len(z.leds) > 0:
                            z.set_colors(map_to_len(len(z.leds)), fast=True)
                    elif len(dev.leds) > 0:
                        dev.set_colors(map_to_len(len(dev.leds)), fast=True)
                else:
                    for dev in self._cli.devices:
                        if len(dev.leds) > 0:
                            dev.set_colors(map_to_len(len(dev.leds)), fast=True)
            except Exception:
                pass
        return num_src

    def close(self) -> None:
        with self._lock:
            if self._cli is not None:
                try:
                    self._cli.disconnect()
                except Exception:
                    pass
                self._cli = None


def _complete_pixels(raw: bytes, bpp: int) -> bool:
    return bpp in (3, 4) and len(raw) >= bpp and len(raw) % bpp == 0


class SerialBridge:
    """Thread-safe pyserial bridge supporting both Adalight and TPM2 protocols."""

    def __init__(self, port: str | None = None, baudrate: int = 115200, protocol: str = "adalight") -> None:
        self.port_name = port
        self.baudrate = baudrate
        self.protocol = protocol.lower()
        self._lock = threading.Lock()
        self._ser: Any = None
        if port:
            try:
                import serial  # type: ignore[import-untyped]
            except ImportError as exc:
                raise SystemExit("pyserial is required for --serial-port: pip install pyserial") from exc
            self._ser = serial.Serial(port, baudrate=baudrate, timeout=0.5)
            time.sleep(1.8)

    @property
    def connected(self) -> bool:
        return self._ser is not None and bool(getattr(self._ser, "is_open", False))

    def send_frame(self, raw_bytes: bytes, bpp: int = 3) -> int:
        if not self.connected or not _complete_pixels(raw_bytes, bpp):
            return 0
        num_leds = len(raw_bytes) // bpp
        if self.protocol == "tpm2":
            plen = len(raw_bytes)
            if plen > 65535:
                raise ValueError("TPM2 supports at most 65535 payload bytes.")
            packet = b"\xc9\xda" + plen.to_bytes(2, "big") + raw_bytes + b"\x36"
        else:
            count = num_leds - 1
            if count > 65535:
                raise ValueError("Adalight supports at most 65536 pixels.")
            hi = (count >> 8) & 0xFF
            lo = count & 0xFF
            chk = hi ^ lo ^ 0x55
            packet = bytes([0x41, 0x64, 0x61, hi, lo, chk]) + raw_bytes
        with self._lock:
            if self._ser.write(packet) != len(packet):
                raise OSError("Incomplete serial strip frame write.")
        return num_leds

    def close(self) -> None:
        with self._lock:
            if self._ser is not None:
                try:
                    self._ser.close()
                except Exception:
                    pass
                self._ser = None


class WledUdpBridge:
    """60 FPS WLED Realtime UDP sender (DRGB / DNRGB / DRGBW on port 21324)."""

    def __init__(self, ip: str | None = None, port: int = 21324, timeout_sec: int = 5) -> None:
        self.ip = ip
        self.port = port
        self.timeout_sec = max(1, min(255, timeout_sec))
        self._sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM) if ip else None

    @property
    def connected(self) -> bool:
        return self._sock is not None and bool(self.ip)

    def send_frame(self, raw_bytes: bytes, bpp: int = 3) -> int:
        if not self.connected or not _complete_pixels(raw_bytes, bpp):
            return 0
        num_leds = len(raw_bytes) // bpp
        if bpp == 4 and num_leds <= 367:
            # Protocol 3: DRGBW
            pkt = bytes([3, self.timeout_sec]) + raw_bytes
            self._sock.sendto(pkt, (self.ip, self.port))
        elif bpp == 3 and num_leds <= 490:
            # Protocol 2: DRGB
            pkt = bytes([2, self.timeout_sec]) + raw_bytes
            self._sock.sendto(pkt, (self.ip, self.port))
        else:
            # Protocol 4: DNRGB (multi-packet chunked for >490 LEDs)
            rgb_bytes = strip_white_to_rgb(raw_bytes, bpp)
            total = len(rgb_bytes) // 3
            chunk_leds = 489
            for start in range(0, total, chunk_leds):
                end = min(total, start + chunk_leds)
                hdr = bytes([4, self.timeout_sec, (start >> 8) & 0xFF, start & 0xFF])
                self._sock.sendto(hdr + rgb_bytes[start * 3 : end * 3], (self.ip, self.port))
        return num_leds

    def close(self) -> None:
        if self._sock:
            self._sock.close()
            self._sock = None


class DdpBridge:
    """60 FPS Distributed Display Protocol (DDP, UDP port 4048) — WLED, QuinLED, Falcon, Kulp, FPP, xLights."""

    def __init__(self, ip: str | None = None, port: int = 4048) -> None:
        self.ip = ip
        self.port = port
        self._seq = 1
        self._sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM) if ip else None

    @property
    def connected(self) -> bool:
        return self._sock is not None and bool(self.ip)

    def send_frame(self, raw_bytes: bytes, bpp: int = 3) -> int:
        if not self.connected or not _complete_pixels(raw_bytes, bpp):
            return 0
        data_type = 0x1B if bpp == 4 else 0x0B  # RGBW 8-bit vs RGB 8-bit
        max_payload = 1440  # Divisible by 3 and 4, fits standard 1500 MTU
        total_len = len(raw_bytes)
        for offset in range(0, total_len, max_payload):
            chunk = raw_bytes[offset : offset + max_payload]
            is_last = (offset + len(chunk)) >= total_len
            flags = 0x41 if is_last else 0x40  # VER1 + PUSH on last packet
            header = struct.pack("!BBBBIH", flags, self._seq & 0x0F, data_type, 1, offset, len(chunk))
            self._sock.sendto(header + chunk, (self.ip, self.port))
        self._seq = (self._seq % 15) + 1
        return total_len // bpp

    def close(self) -> None:
        if self._sock:
            self._sock.close()
            self._sock = None


def _dmx_socket(source_ip: str | None, source_port: int = 0) -> socket.socket:
    """Use the OS-selected route by default. An explicit source is mandatory once requested."""
    if source_ip is None:
        return socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        address = ipaddress.IPv4Address(source_ip)
    except ValueError as exc:
        raise ValueError("--dmx-source-ip requires a local unicast IPv4 address.") from exc
    if address.packed[0] == 0 or address.is_multicast or address.is_reserved:
        raise ValueError("--dmx-source-ip requires a local unicast IPv4 address.")
    udp = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        udp.bind((str(address), source_port))
        # Some operating systems select a multicast interface separately from
        # the socket's source address. Keep both on the requested interface.
        udp.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_IF, address.packed)
    except OSError as exc:
        udp.close()
        raise OSError(f"Cannot bind --dmx-source-ip {address}. Check the local adapter address. {exc}") from exc
    return udp


def _send_lighting_packet(udp: socket.socket, packet: bytes, destination: tuple[str, int]) -> None:
    # UDP sends a complete datagram or fails. Treat a partial write as a fault
    # even for a transport adapter that reports the count without raising.
    sent = udp.sendto(packet, destination)
    if isinstance(sent, int) and sent != len(packet):
        raise OSError(f"Incomplete datagram to {destination[0]}:{destination[1]}")


class ArtNetBridge:
    """60 FPS Art-Net 4 ArtDmx sender (UDP port 6454) with automatic multi-universe splitting."""

    def __init__(self, ip: str | None = None, start_universe: int = 0, port: int = 6454,
                 *, source_ip: str | None = None, shared_socket: socket.socket | None = None) -> None:
        self.ip = ip
        self.start_universe = start_universe
        self.port = port
        self._sequences: dict[int, int] = {}
        self._owned = shared_socket is None
        self._sock = shared_socket if shared_socket is not None else (_dmx_socket(source_ip) if ip else None)

    @property
    def connected(self) -> bool:
        return self._sock is not None and bool(self.ip)

    def send_universe(self, universe: int, data: bytes) -> None:
        seq = self._sequences.get(universe, 1)
        header = b"Art-Net\x00" + struct.pack("<H", 0x5000) + struct.pack(">HBB", 14, seq, 0)
        header += struct.pack("<H", universe) + struct.pack(">H", len(data))
        _send_lighting_packet(self._sock, header + data, (self.ip, self.port))
        self._sequences[universe] = (seq % 255) + 1

    def send_frame(self, raw_bytes: bytes, bpp: int = 3) -> int:
        if not self.connected or len(raw_bytes) < bpp:
            return 0
        # 510 bytes/universe for RGB (170 LEDs), 512 bytes/universe for RGBW (128 LEDs)
        per_uni = 512 if bpp == 4 else 510
        uni = self.start_universe
        for offset in range(0, len(raw_bytes), per_uni):
            chunk = raw_bytes[offset : offset + per_uni]
            if len(chunk) % 2 == 1:
                chunk += b"\x00"
            self.send_universe(uni, chunk)
            uni += 1
        return len(raw_bytes) // bpp

    def close(self) -> None:
        if self._sock:
            if self._owned:
                self._sock.close()
            self._sock = None


def _sacn_group(universe: int) -> str:
    return f"239.255.{universe >> 8}.{universe & 255}"


_ACN_PREAMBLE = b"\x00\x10\x00\x00ASC-E1.17\x00\x00\x00"
_SACN_NAME = b"Open Ambilight Studio".ljust(64, b"\x00")


class SacnBridge:
    """60 FPS Streaming ACN / E1.31 sender (UDP port 5568) with automatic multi-universe splitting."""

    def __init__(self, ip: str | None = None, start_universe: int = 1, port: int = 5568,
                 *, source_ip: str | None = None, priority: int = 100,
                 synchronization: int = 0, multicast: bool = False) -> None:
        self.ip = ip
        self.start_universe = max(1, start_universe)
        self.port = port
        self.priority = priority
        self.synchronization = synchronization
        self.multicast = multicast
        self._sync_sequence = 0
        self._advertise_at = 0.0
        self._cid = uuid.uuid4().bytes
        self._sequences: dict[int, int] = {}
        self._sock = _dmx_socket(source_ip) if ip else None

    @property
    def connected(self) -> bool:
        return self._sock is not None and bool(self.ip)

    def _build_e131_packet(self, universe: int, dmx_data: bytes, terminate: bool = False,
                           *, release: bool = False) -> bytes:
        prop_count = 1 + len(dmx_data)  # Start code (0x00) + channel bytes
        dmp_len = 10 + prop_count
        framing_len = 77 + dmp_len
        root_len = 22 + framing_len

        root = _ACN_PREAMBLE + struct.pack(">HI", 0x7000 | root_len, 4) + self._cid
        # E1.31 §6.2.6 bit 5 allows a fallback when synchronization is lost.
        # Release frames bypass synchronization entirely, even on sync failure.
        sync = 0 if release or terminate else self.synchronization
        options = 0x40 if terminate else (0x20 if sync else 0)
        sequence = self._sequences.get(universe, 0)
        framing = (
            struct.pack(">H", 0x7000 | framing_len)
            + struct.pack(">I", 0x00000002)
            + _SACN_NAME
            + struct.pack(">BHBBH", self.priority, sync, sequence, options, universe)
        )
        dmp = (
            struct.pack(">H", 0x7000 | dmp_len)
            + struct.pack(">BBHHH", 0x02, 0xA1, 0x0000, 0x0001, prop_count)
            + b"\x00"
            + dmx_data
        )
        return root + framing + dmp

    def _send(self, packet: bytes, universe: int) -> None:
        destination = _sacn_group(universe) if self.multicast else self.ip
        _send_lighting_packet(self._sock, packet, (destination, self.port))

    def send_universe(self, universe: int, data: bytes, terminate: bool = False,
                      *, release: bool = False) -> None:
        packet = self._build_e131_packet(universe, data, terminate, release=release)
        self._send(packet, universe)
        self._sequences[universe] = (self._sequences.get(universe, 0) + 1) & 0xFF

    def _extended(self, vector: int, payload: bytes) -> bytes:
        # E1.31 tables 4-2 and 4-3. Lengths start at the flags of that PDU.
        root = _ACN_PREAMBLE + struct.pack(">HI", 0x7000 | (28 + len(payload)), 8) + self._cid
        return root + struct.pack(">HI", 0x7000 | (6 + len(payload)), vector) + payload

    def synchronize(self) -> None:
        if self.synchronization:
            payload = struct.pack(">BHxx", self._sync_sequence, self.synchronization)
            self._send(self._extended(1, payload), self.synchronization)
            self._sync_sequence = (self._sync_sequence + 1) & 255

    def advertise(self, universes: list[int]) -> None:
        """Announce only the active multicast outputs for this CID."""
        if not self.multicast:
            return
        now = time.monotonic()
        if (universes and now < self._advertise_at) or (not universes and not self._advertise_at):
            return
        if universes and self.synchronization:
            universes.append(self.synchronization)
        universes.sort()
        last = max(0, (len(universes) - 1) // 512)
        for page in range(last + 1):
            part = universes[page * 512:(page + 1) * 512]
            pdu = struct.pack(">HIBB", 0x7000 | (8 + 2 * len(part)), 1, page, last)
            payload = _SACN_NAME + bytes(4) + pdu + struct.pack(f">{len(part)}H", *part)
            self._send(self._extended(2, payload), 64214)
        self._advertise_at = now + 10.0 if universes else 0.0

    def send_frame(self, raw_bytes: bytes, bpp: int = 3) -> int:
        if not self.connected or len(raw_bytes) < bpp:
            return 0
        per_uni = 512 if bpp == 4 else 510
        uni = self.start_universe
        for offset in range(0, len(raw_bytes), per_uni):
            chunk = raw_bytes[offset : offset + per_uni]
            self.send_universe(uni, chunk)
            uni += 1
        return len(raw_bytes) // bpp

    def close(self) -> None:
        if self._sock:
            self._sock.close()
            self._sock = None


class DmxUsbPro:
    """ENTTEC 70304 API v1.44, pp. 1 and 4. Output only, no device probing."""

    def __init__(self, port: str, universe: int = 1) -> None:
        if type(universe) is not int or not 1 <= universe <= 32768:
            raise ValueError("Choose a Studio universe from 1 to 32768.")
        if not isinstance(port, str) or not re.fullmatch(
            r"(?i:COM[1-9][0-9]*)|/dev/(?:ttyUSB[0-9]+|ttyACM[0-9]+|"
            r"(?:cu|tty)\.usbserial[\w.-]*|serial/by-id/[\w][\w.:-]*)", port, re.ASCII
        ):
            raise ValueError("Choose a local device such as COM5, /dev/ttyUSB0 or /dev/cu.usbserial-1234.")
        try:
            import serial
        except ImportError as exc:
            raise ValueError("Install pyserial with python -m pip install pyserial.") from exc
        self.universe = universe
        self.failed = False
        # The FTDI virtual COM baud setting does not set the DMX refresh rate.
        self._port = serial.Serial(port, baudrate=57600, timeout=0, write_timeout=0.25, exclusive=True)

    def transmit(self, slots: bytes) -> None:
        if len(slots) != 512:
            raise ValueError("DMX USB Pro requires a full 512-slot frame.")
        # Label 6, little-endian payload length 513, zero start code, 512 slots.
        packet = b"\x7e\x06\x01\x02\x00" + slots + b"\xe7"
        try:
            if self._port.write(packet) != len(packet):
                raise OSError("Incomplete serial write")
        except OSError as exc:
            self.failed = True
            raise OSError("DMX USB Pro write failed. Output state unknown. Check the adapter and restart the bridge.") from exc

    def close(self) -> None:
        self._port.close()


STUDIO_ROUTE = "/api/studio/dmx"
STUDIO_MAX_UNIVERSES = 4096
STUDIO_MAX_HEADS = 8192
STUDIO_MAX_BYTES = 8 + 514 * STUDIO_MAX_UNIVERSES + max(4 * STUDIO_MAX_HEADS, 64 * STUDIO_MAX_UNIVERSES)
STUDIO_TIMEOUT = 2.5
DARK = bytes(512)
ATMOS_ROUTE = STUDIO_ROUTE + "/atmosphere"
ATMOS_HEADER = 18  # One-use 16-byte nonce, output percent, fan percent.
ATMOS_TTL = 0.20
ATMOS_LIMIT = 1.0


class ManualAtmosphere:
    """One operator, one unit, one exclusive universe. No show data or saved levels."""

    def __init__(self, spec: str, max_universe: int) -> None:
        parts = spec.split(":")
        if (len(parts) != 3 or parts[0] not in ("haze-2dx", "fog-1600")
                or not all(value.isascii() and value.isdecimal() for value in parts[1:])):
            raise ValueError("Use --studio-atmosphere haze-2dx:UNIVERSE:CHANNEL or fog-1600:UNIVERSE:CHANNEL")
        self.kind = parts[0]
        self.universe, self.channel = int(parts[1]), int(parts[2])
        if not (1 <= self.universe <= max_universe and 1 <= self.channel <= (511 if self.hazer else 512)):
            raise ValueError("Atmosphere address exceeds the available universes or fixture footprint")
        self.nonce = b""
        self.until = self.deadline = self.cooldown = 0.0
        self.levels: bytes | None = None

    @property
    def hazer(self) -> bool:
        return self.kind == "haze-2dx"

    def describe(self) -> dict[str, Any]:
        return {"kind": self.kind, "universe": self.universe, "channel": self.channel, "version": 1}

    def renew(self, now: float) -> str:
        self.nonce = uuid.uuid4().bytes
        self.until = min(self.deadline, now + ATMOS_TTL)
        return self.nonce.hex()

    def begin(self, now: float) -> str:
        if self.nonce or now < self.cooldown:
            raise ValueError("Release the manual control and wait for the next press")
        self.deadline = now + ATMOS_LIMIT
        return self.renew(now)

    def clear(self) -> None:
        if self.levels is not None:
            # Require an equal rest after even a short operator request.
            self.cooldown = time.monotonic() + ATMOS_LIMIT
        self.nonce = b""
        self.levels = None

    def slots(self, header: bytes, now: float) -> bytes:
        if not self.nonce or now >= self.until or header[:16] != self.nonce or len(header) != ATMOS_HEADER:
            raise PermissionError("Manual control expired. Release and review the unit again.")
        level, fan = header[16:]
        valid_fan = 1 <= fan <= 100 if self.hazer else fan == 0
        if (not 1 <= level <= 25 or not valid_fan
                or (self.levels is not None and header[16:] != self.levels)):
            raise ValueError("Invalid manual level or attempted change during a hold")
        self.levels = header[16:]
        # CHAUVET DJ Hurricane Haze 2DX and Hurricane 1600 Rev. 2, p. 8.
        # 0–5 has no function. Only the two explicitly documented modes are supported.
        slots = bytearray(512)
        offset = self.channel - 1
        if self.hazer:
            slots[offset] = 6 + (249 * fan + 50) // 100
            offset += 1
        slots[offset] = 6 + (249 * level + 50) // 100
        return bytes(slots)


def is_local_studio_request(peer: str, host: str, origin: str | None) -> bool:
    """Check both ends plus browser origin, independent of the LAN companion API."""
    local = ("localhost", "127.0.0.1", "::1")
    if peer not in ("127.0.0.1", "::1"):
        return False
    try:
        for value in ["http://" + host] + ([origin] if origin is not None else []):
            parsed = urlsplit(value)
            if (parsed.scheme not in ("http", "https") or parsed.hostname not in local
                    or parsed.username is not None or parsed.path or parsed.query or parsed.fragment):
                return False
        return True
    except ValueError:
        return False


def read_dmx_frame(raw: bytes, max_universe: int) -> tuple[dict[int, bytes], dict[int, bytes]]:
    """Validate the entire OAD1 or OAD2 packet before sending any slot. See src/studio/patch.ts."""
    if len(raw) < 8 or raw[:4] not in (b"OAD1", b"OAD2"):
        raise ValueError("Expected an OAD1 or OAD2 frame")
    masked = raw[:4] == b"OAD2"
    count, heads = struct.unpack_from(">HH", raw, 4)
    directory = 8 + count * 514
    if (not 1 <= count <= STUDIO_MAX_UNIVERSES or heads > STUDIO_MAX_HEADS or (masked and heads)
            or len(raw) != directory + (count * 64 if masked else heads * 4)):
        raise ValueError("Invalid DMX frame size")
    data: dict[int, bytes] = {}
    previous = 0
    for offset in range(8, directory, 514):
        universe, = struct.unpack_from(">H", raw, offset)
        if not previous < universe <= max_universe:
            raise ValueError("Universe out of range or not strictly increasing")
        previous = universe
        data[universe] = raw[offset + 2:offset + 514]

    # Preserve reviewed mechanical channels on loss of input. A mask can only
    # retain a live value, never introduce a different value on disconnect.
    dark = dict.fromkeys(data, DARK)
    if masked:
        for i, (universe, slots) in enumerate(data.items()):
            offset = directory + 64 * i
            bits = int.from_bytes(raw[offset:offset + 64], "little")
            if not bits:
                continue
            held = bytearray(512)
            while bits:
                slot = (bits & -bits).bit_length() - 1
                held[slot] = slots[slot]
                bits &= bits - 1
            dark[universe] = bytes(held)
    elif heads:
        universes = list(data)
        aiming: dict[int, bytearray] = {}
        occupied: dict[int, int] = {}
        for offset in range(directory, len(raw), 4):
            record, slot = struct.unpack_from(">HH", raw, offset)
            if record >= count or slot > 504:
                raise ValueError("Invalid moving head address")
            u = universes[record]
            mask = 255 << slot
            if occupied.get(u, 0) & mask:
                raise ValueError("Overlapping moving heads")
            occupied[u] = occupied.get(u, 0) | mask
            if u not in aiming:
                aiming[u] = bytearray(512)
            aiming[u][slot:slot + 4] = data[u][slot:slot + 4]
        dark.update({u: bytes(slots) for u, slots in aiming.items()})
    return data, dark


def _route_object(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
    obj = dict(pairs)
    if len(obj) != len(pairs):
        raise ValueError("Duplicate key in Studio routes")
    return obj


def _route_ip(value: Any, label: str) -> ipaddress.IPv4Address:
    try:
        ip = ipaddress.IPv4Address(value) if isinstance(value, str) else None
    except ValueError:
        ip = None
    if (ip is None or str(ip) != value or not 1 <= ip.packed[0] <= 223
            or not 1 <= ip.packed[-1] <= 254):
        raise ValueError(f"{label} requires a unicast IPv4 address ending in 1–254")
    return ip


def _art_subnet(options: Any) -> ipaddress.IPv4Network | None:
    if not isinstance(options, dict) or options.keys() != {
            "sourceIp", "artSyncPrefix", "sacnPriority", "sacnSync"}:
        raise ValueError("Specify sourceIp, artSyncPrefix, sacnPriority and sacnSync in transport")
    ip = _route_ip(options["sourceIp"], "Transport sourceIp")
    prefix, priority, sync = options["artSyncPrefix"], options["sacnPriority"], options["sacnSync"]
    if type(priority) is not int or not 0 <= priority <= 200:
        raise ValueError("sACN priority must be an integer from 0 through 200")
    if type(sync) is not int or not 0 <= sync <= 63999:
        raise ValueError("Use 0 to disable sACN synchronization or an integer address from 1 through 63999")
    if type(prefix) is not int or (prefix != 0 and not 8 <= prefix <= 30):
        raise ValueError("Use 0 to disable ArtSync or an integer subnet prefix from 8 through 30")
    if not prefix:
        return None
    subnet = ipaddress.IPv4Network((ip, prefix), strict=False)
    if ip in (subnet.network_address, subnet.broadcast_address):
        raise ValueError("ArtSync sourceIp must be a host on the selected subnet")
    return subnet


def _validate_route_plan(plan: Any) -> ipaddress.IPv4Network | None:
    """Validate the entire file, including expanded limits, before opening sockets."""
    if (not isinstance(plan, dict) or type(plan.get("version")) is not int
            or plan["version"] not in (1, 2)):
        raise ValueError("Expected a Studio routes file with version 1 or 2")
    extended = plan["version"] == 2
    if plan.keys() != ({"version", "routes", "transport"} if extended else {"version", "routes"}):
        raise ValueError("Unexpected Studio route fields. Only version 2 requires transport")
    options = plan.get("transport")
    subnet = _art_subnet(options) if extended else None
    if not isinstance(plan["routes"], list) or not 1 <= len(plan["routes"]) <= 128:
        raise ValueError("Use 1 to 128 Studio routes")
    sources: set[tuple[str, str, int]] = set()
    targets: set[tuple[str, str, int]] = set()
    sacn: dict[int, bool] = {}
    art = False
    for i, row in enumerate(plan["routes"], 1):
        if not isinstance(row, dict) or row.keys() != {"protocol", "ip", "first", "last", "start"}:
            raise ValueError(f"Route {i} requires protocol, ip, first, last and start only")
        protocol, ip = row["protocol"], row["ip"]
        if protocol not in ("artnet", "sacn"):
            raise ValueError(f"Route {i} requires artnet or sacn")
        multicast = extended and protocol == "sacn" and ip == "multicast"
        if not multicast:
            address = _route_ip(ip, f"Route {i}")
            if protocol == "artnet":
                art = True
                if subnet and (address not in subnet or address in (subnet.network_address, subnet.broadcast_address)):
                    raise ValueError(f"Route {i} needs an Art-Net host on {subnet} for ArtSync")
        first, last, start = row["first"], row["last"], row["start"]
        if not all(type(value) is int for value in (first, last, start)) or not 1 <= first <= last <= 32768:
            raise ValueError(f"Route {i} needs integer universes with 1 <= first <= last <= 32768")
        low, high = (0, 32767) if protocol == "artnet" else (1, 63999)
        if start < low or start + last - first > high:
            raise ValueError(f"Route {i} requires output universes in {low}–{high}")
        if len(sources) + last - first + 1 > STUDIO_MAX_UNIVERSES:
            raise ValueError(f"Routes may cover at most {STUDIO_MAX_UNIVERSES} universes including mirrors")
        for u in range(first, last + 1):
            source = protocol, ip, u
            target = protocol, ip, start + u - first
            if source in sources:
                raise ValueError(f"Route {i} repeats Studio U{u} on {protocol} {ip}")
            if target in targets:
                raise ValueError(f"Route {i} overlaps output universe {target[2]} on {protocol} {ip}")
            if extended and protocol == "sacn":
                if target[2] == options["sacnSync"]:
                    raise ValueError(f"Route {i} uses the reserved sACN synchronization universe")
                if sacn.setdefault(target[2], multicast) != multicast:
                    raise ValueError(f"Route {i} mixes unicast and multicast on sACN universe {target[2]}")
            sources.add(source)
            targets.add(target)
    if subnet and not art:
        raise ValueError("ArtSync requires an Art-Net route")
    if extended and not sacn and (options["sacnSync"] or options["sacnPriority"] != 100):
        raise ValueError("sACN priority or synchronization requires an sACN route")
    return subnet


class StudioRoutes:
    """A fixed, sparse universe map with one sender per protocol and destination."""

    @classmethod
    def from_file(cls, path: str, source_ip: str | None = None) -> StudioRoutes:
        with open(path, "rb") as file:
            raw = file.read(65537)
        if len(raw) > 65536:
            raise ValueError("Studio routes file must be 65536 bytes or less")
        try:
            plan = json.loads(raw.decode("utf-8"), object_pairs_hook=_route_object)
        except RecursionError as exc:
            raise ValueError("Invalid nested Studio routes file") from exc
        return cls(plan, source_ip)

    def __init__(self, plan: dict[str, Any], source_ip: str | None = None) -> None:
        subnet = _validate_route_plan(plan)
        self.plan = {"version": plan["version"], "routes": [dict(row) for row in plan["routes"]]}
        settings = plan.get("transport")
        if settings:
            if source_ip is not None and source_ip != settings["sourceIp"]:
                raise ValueError("--dmx-source-ip must match the reviewed transport sourceIp")
            source_ip = settings["sourceIp"]
            self.plan["transport"] = dict(settings)
        self._art_udp: socket.socket | None = None
        self.art_sync = str(subnet.broadcast_address) if subnet else None
        self.senders: dict[tuple[str, str], ArtNetBridge | SacnBridge] = {}
        self.targets: dict[int, list[tuple[ArtNetBridge | SacnBridge, int]]] = {}
        protocols = set()
        try:
            for row in self.plan["routes"]:
                key = row["protocol"], row["ip"]
                protocols.add(row["protocol"])
                if key not in self.senders:
                    if row["protocol"] == "artnet":
                        if settings and self._art_udp is None:
                            # Art-Net 4 uses UDP 6454 in both directions. One socket
                            # per pinned interface keeps the sync and data sources equal.
                            self._art_udp = _dmx_socket(source_ip, 6454)
                        sender = ArtNetBridge(ip=row["ip"], source_ip=source_ip, shared_socket=self._art_udp)
                    else:
                        sender = SacnBridge(ip=row["ip"], source_ip=source_ip,
                                            priority=settings["sacnPriority"] if settings else 100,
                                            synchronization=settings["sacnSync"] if settings else 0,
                                            multicast=row["ip"] == "multicast")
                    self.senders[key] = sender
                    if isinstance(sender, SacnBridge) and sender.multicast:
                        sender._sock.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_TTL, 1)
                    # Never let a backed-up interface stall the next destination or watchdog.
                    sender._sock.setblocking(False)
                for u in range(row["first"], row["last"] + 1):
                    output = row["start"] + u - row["first"]
                    self.targets.setdefault(u, []).append((self.senders[key], output))
        except Exception:
            self.close()
            raise
        self.outputs = [name for code, name in (("artnet", "Art-Net"), ("sacn", "sACN")) if code in protocols]

    def _pulse(self) -> None:
        # Limit SO_BROADCAST to OpSync. A mismatched subnet must never make
        # an ArtDmx packet eligible for broadcast on the pinned interface.
        udp = self._art_udp
        udp.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
        try:
            _send_lighting_packet(udp, b"Art-Net\0\x00\x52\x00\x0e\x00\x00", (self.art_sync, 6454))
        finally:
            udp.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 0)

    def transmit(self, data: dict[int, bytes], terminate: bool, *, release: bool = False) -> None:
        failure = None
        art = False
        active: dict[SacnBridge, list[int]] = {}
        for u, slots in data.items():
            for sender, output in self.targets[u]:
                try:
                    if isinstance(sender, SacnBridge):
                        sender.send_universe(output, slots, terminate, release=release)
                        if sender.multicast or sender.synchronization:
                            active.setdefault(sender, []).append(output)
                    elif not terminate:
                        sender.send_universe(output, slots)
                        art = True
                except OSError as exc:
                    # A failed stream must not prevent blackout on the others.
                    failure = OSError(f"DMX send failed at {sender.ip}:{sender.port} universe {output}. {exc}")
        # Never deliberately latch an incomplete live frame. On failure the
        # Studio session revokes its token and attempts release on every output.
        if not terminate and art and self.art_sync and (not failure or release):
            try:
                self._pulse()
            except OSError as exc:
                failure = OSError(f"ArtSync failed at {self.art_sync}:6454. {exc}")
        if not failure:
            for sender, universes in active.items():
                try:
                    if terminate:
                        sender.advertise([])
                    elif not release:
                        sender.synchronize()
                        sender.advertise(universes)
                except OSError as exc:
                    failure = OSError(f"sACN sync or discovery failed at {sender.ip}:{sender.port}. {exc}")
                    break
        if failure:
            raise failure

    def close(self) -> None:
        for sender in self.senders.values():
            sender.close()
        if self._art_udp is not None:
            self._art_udp.close()
            self._art_udp = None


class StudioDmx:
    """One writer, fixed destinations from CLI, and a blackout watchdog."""

    def __init__(self, artnet: ArtNetBridge, sacn: SacnBridge, atmosphere: str | None = None,
                 *, routes: StudioRoutes | None = None, usb: DmxUsbPro | None = None) -> None:
        self.artnet, self.sacn = artnet, sacn
        self.routes = routes
        self.usb = usb
        self.max_universe = 32768
        self.outputs = []
        if usb is not None:
            if routes or artnet.connected or sacn.connected or atmosphere is not None:
                raise ValueError("DMX USB Pro requires a dedicated Studio lighting output.")
            self.max_universe = usb.universe
            self.outputs.append(f"ENTTEC DMX USB Pro · U{usb.universe}")
        if routes:
            if artnet.connected or sacn.connected or atmosphere is not None:
                raise ValueError("Studio routes require dedicated lighting outputs")
            self.outputs = routes.outputs
        if artnet.connected:
            self.outputs.append("Art-Net")
            self.max_universe = min(self.max_universe, 32768 - artnet.start_universe)
        if sacn.connected:
            self.outputs.append("sACN")
            self.max_universe = min(self.max_universe, 64000 - sacn.start_universe)
        if not self.outputs or self.max_universe < 1 or artnet.start_universe < 0:
            raise ValueError("Use a valid Art-Net or sACN output for Studio")
        if atmosphere is not None and len(self.outputs) != 1:
            raise ValueError("Manual atmosphere requires exactly one Art-Net or sACN destination")
        self.atmosphere = ManualAtmosphere(atmosphere, self.max_universe) if atmosphere is not None else None
        self._lock = threading.Lock()
        self._dark: dict[int, bytes] = {}
        self._token: str | None = None
        self._last_input = self._last_send = 0.0
        self._closed = False

    def request(self, path: str, token: str, body: bytes) -> dict[str, Any]:
        with self._lock:
            if self._closed:
                raise ValueError("Bridge is shutting down")
            # Reject a delayed frame even between the server's periodic expiry checks.
            if self._token and time.monotonic() - self._last_input >= STUDIO_TIMEOUT:
                self._stop()
            if path == STUDIO_ROUTE + "/open":
                if token != "open" or body:
                    raise ValueError("Invalid Studio handshake")
                if self._token:
                    raise ValueError("Studio DMX already in use. Disconnect the other desk first.")
                if self.usb and self.usb.failed:
                    raise OSError("DMX USB Pro is offline. Check the adapter and restart the bridge.")
                self._token = uuid.uuid4().hex
                self._last_input = time.monotonic()
                answer = {"ok": True, "version": 1, "holdMask": True, "token": self._token, "outputs": self.outputs,
                          "maxUniverse": self.max_universe, "maxUniverses": STUDIO_MAX_UNIVERSES}
                if self.routes:
                    answer["version"] = 2
                    answer["routePlan"] = self.routes.plan
                if self.usb:
                    answer.update(usbUniverse=self.usb.universe, maxUniverses=1)
                if self.atmosphere:
                    answer["atmosphere"] = self.atmosphere.describe()
                    answer["maxUniverses"] = STUDIO_MAX_UNIVERSES - 1
                return answer
            if not self._token or token != self._token:
                raise PermissionError("DMX session expired. Reconnect the desk.")
            if path == STUDIO_ROUTE + "/stop" and not body:
                self._stop()
                return {"ok": True}
            try:
                return self._frame(path, body)
            except (PermissionError, ValueError, OSError):
                self._release()
                raise

    def _release(self) -> None:
        unit = self.atmosphere
        if unit and unit.nonce:
            unit.clear()
            # Release is independent of the next lighting frame.
            failure = None
            for _ in range(3):
                try:
                    self._transmit({unit.universe: DARK})
                except OSError as exc:
                    failure = exc
            if failure:
                raise failure

    def _frame(self, path: str, body: bytes) -> dict[str, Any]:
        unit = self.atmosphere
        now = time.monotonic()
        if unit and unit.nonce and now >= unit.until:
            self._release()
        header = b""
        if unit and path == ATMOS_ROUTE + "/off" and not body:
            self._release()
            return {"ok": True}
        if unit and path == ATMOS_ROUTE + "/lease" and not body:
            if not self._dark or now - self._last_input >= ATMOS_TTL:
                raise PermissionError("Manual control requires a current, collision-free lighting frame")
            return {"ok": True, "lease": unit.begin(now)}
        if unit and path == ATMOS_ROUTE + "/hold":
            if len(body) <= ATMOS_HEADER:
                raise ValueError("Incomplete manual frame")
            header, body = body[:ATMOS_HEADER], body[ATMOS_HEADER:]
        elif path != STUDIO_ROUTE:
            raise ValueError("Invalid DMX request")
        data, dark = read_dmx_frame(body, 32768 if self.usb else self.max_universe)
        if self.usb and data.keys() != {self.usb.universe}:
            raise ValueError(f"DMX USB Pro requires a patch occupying only U{self.usb.universe}.")
        if self.routes:
            for u in data:
                if u not in self.routes.targets:
                    raise ValueError(f"No Studio route for U{u}")
        if unit:
            if unit.universe in data:
                raise ValueError(f"U{unit.universe} is reserved exclusively for manual atmosphere")
            if len(data) >= STUDIO_MAX_UNIVERSES:
                raise ValueError("Reserve one universe of bridge capacity for manual atmosphere")
            if not header:
                self._release()
            dark = {unit.universe: DARK, **dark}
        if self._dark and self._dark.keys() != dark.keys():
            raise ValueError("Disconnect before repatching")
        self._dark = dark
        result = {"ok": True, "universes": len(data)}
        if unit:
            # Reserve the whole universe even with legacy clients. Place it
            # first on the wire so a busy lighting patch cannot defer a stop.
            slots = unit.slots(header, time.monotonic()) if header else DARK
            data = {unit.universe: slots, **data}
        try:
            self._transmit(data)
        except OSError:
            # Revoke the writer before attempting blackout on all reachable outputs.
            # A direct unicast pair can fail partway through a frame just like a route.
            self._stop()
            raise
        self._last_input = time.monotonic()
        if unit and header:
            if self._last_input >= unit.until:
                self._release()
            else:
                result["lease"] = unit.renew(self._last_input)
        return result

    def _transmit(self, data: dict[int, bytes], terminate: bool = False) -> None:
        # Bound each stream to 40 complete frames/s, including repeated blackouts.
        wait = self._last_send + 0.025 - time.monotonic()
        if wait > 0:
            time.sleep(wait)
        self._last_send = time.monotonic()
        if self.usb:
            self.usb.transmit(data[self.usb.universe])
            return
        if self.routes:
            # _stop revokes the token before it sends the hold-mask release.
            self.routes.transmit(data, terminate, release=self._token is None)
            return
        unit = self.atmosphere
        if unit and unit.nonce and self._last_send >= unit.until:
            # The rate limiter can outlive the remaining lease.
            unit.clear()
            data[unit.universe] = DARK
        failure = None
        for u, slots in data.items():
            if unit and unit.nonce and time.monotonic() >= unit.until:
                # The lighting patch can span thousands of universes. Stop
                # promptly if its send loop outlives the operator heartbeat.
                self._release()
                if u == unit.universe:
                    slots = DARK
            if not terminate and self.artnet.connected:
                try:
                    self.artnet.send_universe(self.artnet.start_universe + u - 1, slots)
                except OSError as exc:
                    failure = exc
            if self.sacn.connected:
                try:
                    self.sacn.send_universe(self.sacn.start_universe + u - 1, slots, terminate)
                except OSError as exc:
                    failure = exc
        if failure:
            raise failure

    def _stop(self) -> None:
        self._token = None
        if self.atmosphere:
            self.atmosphere.clear()
        dark, self._dark = self._dark, {}
        if not dark:
            return
        failure = None
        # E1.31 receivers ignore levels in termination packets. First send real
        # dark data redundantly, then three termination packets on each stream.
        for step in range(6 if "sACN" in self.outputs else 3):
            try:
                self._transmit(dark, terminate=step >= 3)
            except OSError as exc:
                failure = exc
        if failure:
            raise failure

    def expire(self, closing: bool = False) -> None:
        with self._lock:
            if closing:
                self._closed = True
            if self._token and (closing or time.monotonic() - self._last_input >= STUDIO_TIMEOUT):
                try:
                    self._stop()
                except OSError as exc:
                    print(f"Studio blackout failed: {exc}", file=sys.stderr)
            elif self.atmosphere and self.atmosphere.nonce and time.monotonic() >= self.atmosphere.until:
                try:
                    self._release()
                except OSError as exc:
                    print(f"Atmosphere release failed: {exc}", file=sys.stderr)


def _avg_rgb(raw_bytes: bytes, bpp: int = 3) -> tuple[int, int, int]:
    rgb = strip_white_to_rgb(raw_bytes, bpp)
    n = len(rgb) // 3
    if n <= 0:
        return (0, 0, 0)
    r = sum(rgb[i * 3] for i in range(n)) // n
    g = sum(rgb[i * 3 + 1] for i in range(n)) // n
    b = sum(rgb[i * 3 + 2] for i in range(n)) // n
    return (r, g, b)


class GoveeLanBridge:
    """Zero-cloud Govee LAN API driver (local UDP port 4003 for Govee strips, Glide, Floor Lamps & TV kits)."""

    def __init__(self, ip: str | None = None, port: int = 4003) -> None:
        self.ip = ip
        self.port = port
        self._sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM) if ip else None
        self._last_tx = float("-inf")

    @property
    def connected(self) -> bool:
        return self._sock is not None and bool(self.ip)

    def send_frame(self, raw_bytes: bytes, bpp: int = 3) -> int:
        if not self.connected:
            return 0
        now = time.monotonic()
        if now - self._last_tx < 0.08:
            return len(raw_bytes) // bpp
        self._last_tx = now
        r, g, b = _avg_rgb(raw_bytes, bpp)
        pkt = json.dumps(
            {"msg": {"cmd": "colorwc", "data": {"color": {"r": r, "g": g, "b": b}, "colorTemInKelvin": 0}}}
        ).encode("utf-8")
        try:
            self._sock.sendto(pkt, (self.ip, self.port))
        except Exception:
            pass
        return len(raw_bytes) // bpp

    def close(self) -> None:
        if self._sock:
            self._sock.close()
            self._sock = None


class LifxLanBridge:
    """Zero-dependency LIFX LAN binary UDP driver (port 56700 SetColor HSBK at up to 20 FPS)."""

    def __init__(self, ip: str | None = None, port: int = 56700) -> None:
        self.ip = ip
        self.port = port
        self._sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM) if ip else None
        self._seq = 0
        self._last_tx = float("-inf")

    @property
    def connected(self) -> bool:
        return self._sock is not None and bool(self.ip)

    def send_frame(self, raw_bytes: bytes, bpp: int = 3) -> int:
        if not self.connected:
            return 0
        now = time.monotonic()
        if now - self._last_tx < 0.05:
            return len(raw_bytes) // bpp
        self._last_tx = now
        r, g, b = _avg_rgb(raw_bytes, bpp)
        h, s, v = colorsys.rgb_to_hsv(r / 255.0, g / 255.0, b / 255.0)
        hue = int(h * 65535) & 0xFFFF
        sat = int(s * 65535) & 0xFFFF
        bri = int(v * 65535) & 0xFFFF
        hdr = struct.pack(
            "<HHI8s6sBBQHH",
            49,
            0x1400,
            0x4F414D42,
            b"\x00" * 8,
            b"\x00" * 6,
            0,
            self._seq & 0xFF,
            0,
            102,
            0,
        )
        payload = struct.pack("<BHHHHI", 0, hue, sat, bri, 3500, 60)
        self._seq = (self._seq + 1) & 0xFF
        try:
            self._sock.sendto(hdr + payload, (self.ip, self.port))
        except Exception:
            pass
        return len(raw_bytes) // bpp

    def close(self) -> None:
        if self._sock:
            self._sock.close()
            self._sock = None


class HomeAssistantBridge:
    """Universal Smart Home Bridge via Home Assistant REST API (Matter, Zigbee, Hue, HomeKit, Nanoleaf, Wiz, Kasa)."""

    def __init__(self, url: str | None = None, token: str | None = None, entity_id: str | None = None) -> None:
        self.url = (url or "").strip().rstrip("/")
        self.token = (token or "").strip()
        self.entity_id = (entity_id or "").strip()
        self._lock = threading.Lock()
        self._last_tx = float("-inf")
        self._in_flight = False

    @property
    def connected(self) -> bool:
        return bool(self.url and self.token and self.entity_id)

    def _post_async(self, r: int, g: int, b: int) -> None:
        try:
            bri = max(r, g, b)
            body = json.dumps(
                {
                    "entity_id": self.entity_id,
                    "rgb_color": [r, g, b],
                    "brightness": max(1, bri),
                    "transition": 0.22,
                }
            ).encode("utf-8")
            req = urllib.request.Request(
                f"{self.url}/api/services/light/turn_on",
                data=body,
                headers={"Authorization": f"Bearer {self.token}", "Content-Type": "application/json"},
                method="POST",
            )
            with urllib.request.urlopen(req, timeout=1.2):
                pass
        except Exception:
            pass
        finally:
            with self._lock:
                self._in_flight = False

    def send_frame(self, raw_bytes: bytes, bpp: int = 3) -> int:
        if not self.connected:
            return 0
        now = time.monotonic()
        with self._lock:
            if self._in_flight:
                return 0
            if now - self._last_tx < 0.25:
                return len(raw_bytes) // bpp
            self._last_tx = now
            self._in_flight = True
        try:
            r, g, b = _avg_rgb(raw_bytes, bpp)
            threading.Thread(target=self._post_async, args=(r, g, b), daemon=True).start()
        except Exception:
            with self._lock:
                self._in_flight = False
            raise
        return len(raw_bytes) // bpp

    def close(self) -> None:
        pass


def detect_spotify_now_playing() -> dict[str, Any]:
    """Zero-dependency Windows Spotify.exe window-title detector for AI Show Director."""
    if sys.platform != "win32":
        return {"playing": False, "artist": "", "track": ""}
    found: list[str] = []
    try:
        user32 = ctypes.windll.user32
        kernel32 = ctypes.windll.kernel32
        PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
        EnumWindowsProc = ctypes.WINFUNCTYPE(ctypes.c_bool, ctypes.c_void_p, ctypes.c_void_p)

        def is_spotify_pid(pid: int) -> bool:
            hproc = kernel32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, pid)
            if not hproc:
                return False
            try:
                buf = ctypes.create_unicode_buffer(512)
                size = ctypes.c_uint32(512)
                if kernel32.QueryFullProcessImageNameW(hproc, 0, buf, ctypes.byref(size)):
                    return buf.value.lower().endswith("\\spotify.exe")
            finally:
                kernel32.CloseHandle(hproc)
            return False

        def cb(hwnd: int, _lparam: int) -> bool:
            if not user32.IsWindowVisible(hwnd):
                return True
            length = user32.GetWindowTextLengthW(hwnd)
            if length <= 0 or length > 260:
                return True
            pid = ctypes.c_uint32(0)
            user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
            if not is_spotify_pid(pid.value):
                return True
            buf = ctypes.create_unicode_buffer(length + 1)
            user32.GetWindowTextW(hwnd, buf, length + 1)
            title = buf.value.strip()
            if " - " in title and title.lower() not in ("spotify free", "spotify premium"):
                found.append(title)
            return True

        user32.EnumWindows(EnumWindowsProc(cb), 0)
    except Exception:
        pass

    if found:
        parts = found[0].split(" - ", 1)
        return {"playing": True, "artist": parts[0].strip(), "track": parts[1].strip()}
    return {"playing": False, "artist": "", "track": ""}


class TelemetryPoller:
    """Zero-dependency background PC telemetry collector (CPU, RAM, NVIDIA GPU temp/load)."""

    def __init__(self, interval_sec: float = 1.5) -> None:
        self._interval = interval_sec
        self._lock = threading.Lock()
        self._stop = threading.Event()
        self._prev_idle = 0
        self._prev_kernel = 0
        self._prev_user = 0
        self._snapshot: dict[str, Any] = {
            "cpuLoad": 0.0,
            "gpuLoad": 0.0,
            "gpuTemp": 0.0,
            "ramLoad": 0.0,
            "gpuName": "Detecting...",
            "live": True,
        }
        self._psutil: Any = None
        try:
            import psutil  # type: ignore[import-untyped]
            self._psutil = psutil
            psutil.cpu_percent(interval=None)
        except Exception:
            self._psutil = None

        self._thread = threading.Thread(target=self._run, daemon=True)
        self._thread.start()

    def _read_win_cpu_ram(self) -> tuple[float, float]:
        cpu = 0.0
        ram = 0.0
        if sys.platform != "win32":
            return cpu, ram
        try:
            class FILETIME(ctypes.Structure):
                _fields_ = [("dwLowDateTime", ctypes.c_uint32), ("dwHighDateTime", ctypes.c_uint32)]

            def ft_to_int(ft: FILETIME) -> int:
                return (ft.dwHighDateTime << 32) | ft.dwLowDateTime

            idle_ft, kernel_ft, user_ft = FILETIME(), FILETIME(), FILETIME()
            if ctypes.windll.kernel32.GetSystemTimes(ctypes.byref(idle_ft), ctypes.byref(kernel_ft), ctypes.byref(user_ft)):
                idle = ft_to_int(idle_ft)
                kernel = ft_to_int(kernel_ft)
                user = ft_to_int(user_ft)
                if self._prev_kernel or self._prev_user:
                    d_idle = idle - self._prev_idle
                    d_total = (kernel - self._prev_kernel) + (user - self._prev_user)
                    if d_total > 0:
                        cpu = max(0.0, min(100.0, (1.0 - (d_idle / d_total)) * 100.0))
                self._prev_idle, self._prev_kernel, self._prev_user = idle, kernel, user
        except Exception:
            pass

        try:
            class MEMORYSTATUSEX(ctypes.Structure):
                _fields_ = [
                    ("dwLength", ctypes.c_uint32),
                    ("dwMemoryLoad", ctypes.c_uint32),
                    ("ullTotalPhys", ctypes.c_uint64),
                    ("ullAvailPhys", ctypes.c_uint64),
                    ("ullTotalPageFile", ctypes.c_uint64),
                    ("ullAvailPageFile", ctypes.c_uint64),
                    ("ullTotalVirtual", ctypes.c_uint64),
                    ("ullAvailVirtual", ctypes.c_uint64),
                    ("ullAvailExtendedVirtual", ctypes.c_uint64),
                ]

            ms = MEMORYSTATUSEX()
            ms.dwLength = ctypes.sizeof(MEMORYSTATUSEX)
            if ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(ms)):
                ram = float(ms.dwMemoryLoad)
        except Exception:
            pass
        return cpu, ram

    def _read_nvidia_gpu(self) -> tuple[str, float, float]:
        try:
            kwargs: dict[str, Any] = {
                "capture_output": True,
                "text": True,
                "timeout": 1.2,
            }
            if sys.platform == "win32":
                kwargs["creationflags"] = 0x08000000  # CREATE_NO_WINDOW
            res = subprocess.run(
                [
                    "nvidia-smi",
                    "--query-gpu=name,temperature.gpu,utilization.gpu",
                    "--format=csv,noheader,nounits",
                ],
                **kwargs,
            )
            if res.returncode == 0 and res.stdout.strip():
                parts = [p.strip() for p in res.stdout.strip().splitlines()[0].split(",")]
                if len(parts) >= 3:
                    return parts[0], float(parts[1]), float(parts[2])
        except Exception:
            pass
        return "No NVIDIA GPU", 0.0, 0.0

    def _run(self) -> None:
        while not self._stop.is_set():
            if self._psutil is not None:
                try:
                    cpu = float(self._psutil.cpu_percent(interval=None))
                    ram = float(self._psutil.virtual_memory().percent)
                except Exception:
                    cpu, ram = self._read_win_cpu_ram()
            else:
                cpu, ram = self._read_win_cpu_ram()
            gpu_name, gpu_temp, gpu_load = self._read_nvidia_gpu()
            with self._lock:
                self._snapshot = {
                    "cpuLoad": round(cpu, 1),
                    "gpuLoad": round(gpu_load, 1),
                    "gpuTemp": round(gpu_temp, 1),
                    "ramLoad": round(ram, 1),
                    "gpuName": gpu_name,
                    "live": True,
                }
            self._stop.wait(self._interval)

    def get_snapshot(self) -> dict[str, Any]:
        with self._lock:
            return dict(self._snapshot)

    def stop(self) -> None:
        self._stop.set()


class BridgeStateStore:
    """Thread-safe shared UI state (2-way phone sync) and active webhook alert queue."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._state: dict[str, Any] = {"updatedAt": 0}
        self._alert: dict[str, Any] | None = None
        self._alert_id = 0

    def get_state(self) -> dict[str, Any]:
        with self._lock:
            return dict(self._state)

    def update_state(self, patch: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            for k in ("mode", "sceneId", "brightness", "isPowerOn", "speed", "solidColor"):
                if k in patch:
                    self._state[k] = patch[k]
            self._state["updatedAt"] = int(time.time() * 1000)
            return dict(self._state)

    def trigger_alert(self, color: str = "#22d3ee", duration_ms: int = 2500, style: str = "pulse") -> dict[str, Any]:
        with self._lock:
            self._alert_id += 1
            dur = max(400, min(30000, int(duration_ms)))
            now = time.monotonic()
            self._alert = {
                "id": self._alert_id,
                "color": str(color or "#22d3ee"),
                "duration": dur,
                "style": style if style in ("pulse", "flash", "wipe") else "pulse",
                "expires_at": now + (dur / 1000.0) + 1.5,
            }
            return dict(self._alert)

    def get_active_alert(self) -> dict[str, Any]:
        with self._lock:
            if not self._alert or time.monotonic() > self._alert["expires_at"]:
                return {"active": False, "id": self._alert_id}
            return {
                "active": True,
                "id": self._alert["id"],
                "color": self._alert["color"],
                "duration": self._alert["duration"],
                "style": self._alert["style"],
            }


class AudioSpectrumCapture:
    """Zero-popup PC audio 256-bin FFT streamer (uses sounddevice + numpy when available)."""

    def __init__(self, device_idx: int | None = None) -> None:
        self._lock = threading.Lock()
        self._device_idx = device_idx
        self._stream: Any = None
        self._active = False
        self._device_name = "Not started"
        self._error = ""
        self._bins: list[int] = [0] * 256
        self._started_once = False

    def ensure_started(self) -> bool:
        with self._lock:
            if self._active:
                return True
            if self._started_once and self._error:
                return False
            self._started_once = True
        try:
            import numpy as np  # type: ignore[import-untyped]
            import sounddevice as sd  # type: ignore[import-untyped]
        except Exception:
            with self._lock:
                self._error = "Install sounddevice & numpy for Bridge PC Audio: pip install sounddevice numpy"
            return False

        try:
            devices = sd.query_devices()
            chosen = self._device_idx
            if chosen is None:
                # Prefer pure digital loopback / Stereo Mix / VB-Cable if present on Windows
                keywords = ("stereo mix", "loopback", "what u hear", "cable output", "wave out")
                for idx, d in enumerate(devices):
                    if d.get("max_input_channels", 0) > 0:
                        name_l = str(d.get("name", "")).lower()
                        if any(k in name_l for k in keywords):
                            chosen = idx
                            break
                if chosen is None:
                    default_in = sd.default.device[0]
                    chosen = int(default_in) if default_in is not None and default_in >= 0 else None

            if chosen is None:
                with self._lock:
                    self._error = "No Windows audio input/loopback device found."
                return False

            dev_info = sd.query_devices(chosen)
            sr = int(dev_info.get("default_samplerate", 44100) or 44100)
            ch = min(2, max(1, int(dev_info.get("max_input_channels", 1))))
            window = np.hanning(512).astype(np.float32)

            def callback(indata: Any, frames: int, _time_info: Any, _status: Any) -> None:
                if frames < 512:
                    return
                mono = indata[:512, 0] if ch == 1 else indata[:512].mean(axis=1)
                spec = np.abs(np.fft.rfft(mono * window))[:256]
                # Match Web Audio AnalyserNode dB mapping (-90dB..0dB -> 0..255)
                db = 20.0 * np.log10(spec / 16.0 + 1e-6)
                norm = np.clip((db + 75.0) / 75.0, 0.0, 1.0)
                bins_u8 = (norm * 255.0).astype(np.uint8).tolist()
                with self._lock:
                    self._bins = bins_u8

            stream = sd.InputStream(
                device=chosen,
                channels=ch,
                samplerate=sr,
                blocksize=512,
                dtype="float32",
                callback=callback,
            )
            stream.start()
            with self._lock:
                self._stream = stream
                self._active = True
                self._device_name = str(dev_info.get("name", f"Device #{chosen}"))
                self._error = ""
            return True
        except Exception as exc:
            with self._lock:
                self._error = f"Audio capture error: {exc}"
                self._active = False
            return False

    def get_payload(self) -> dict[str, Any]:
        if not self._active:
            self.ensure_started()
        with self._lock:
            return {
                "active": self._active,
                "device": self._device_name,
                "error": self._error,
                "bins": list(self._bins),
            }

    def close(self) -> None:
        with self._lock:
            if self._stream is not None:
                try:
                    self._stream.stop()
                    self._stream.close()
                except Exception:
                    pass
                self._stream = None
            self._active = False


class ReusableThreadingHTTPServer(http.server.ThreadingHTTPServer):
    allow_reuse_address = True
    studio: StudioDmx | None = None

    def service_actions(self) -> None:
        super().service_actions()
        if self.studio is not None:
            self.studio.expire()


def make_handler(
    dist_dir: str,
    serial_bridge: SerialBridge,
    msi_bridge: Msi761Bridge,
    openrgb_bridge: OpenRgbBridge,
    wled_bridge: WledUdpBridge,
    ddp_bridge: DdpBridge,
    artnet_bridge: ArtNetBridge,
    sacn_bridge: SacnBridge,
    govee_bridge: GoveeLanBridge,
    lifx_bridge: LifxLanBridge,
    ha_bridge: HomeAssistantBridge,
    telemetry: TelemetryPoller,
    state_store: BridgeStateStore,
    audio_capture: AudioSpectrumCapture,
    lan_url: str,
    port: int,
    studio: StudioDmx | None = None,
):
    outputs = [
        msi_bridge,
        openrgb_bridge,
        serial_bridge,
        wled_bridge,
        ddp_bridge,
        # Keep legacy /api/frame from overwriting an addressed desk patch.
        *([artnet_bridge, sacn_bridge] if studio is None else []),
        govee_bridge,
        lifx_bridge,
        ha_bridge,
    ]

    class AmbilightHandler(http.server.SimpleHTTPRequestHandler):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, directory=dist_dir, **kwargs)

        def log_message(self, format: str, *args: Any) -> None:
            if args and isinstance(args[0], str):
                if any(p in args[0] for p in ("/api/frame", "/api/telemetry", "/api/state", "/api/alert", "/api/audio", STUDIO_ROUTE)):
                    return
            super().log_message(format, *args)

        def _local_studio(self) -> bool:
            return is_local_studio_request(
                self.client_address[0], self.headers.get("Host", ""), self.headers.get("Origin"),
            )

        def _cors_headers(self) -> None:
            if self.path.startswith(STUDIO_ROUTE):
                self.send_header("Cache-Control", "no-store")
                if self._local_studio() and self.headers.get("Origin"):
                    self.send_header("Access-Control-Allow-Origin", self.headers["Origin"])
                    self.send_header("Vary", "Origin")
                    self.send_header("Access-Control-Allow-Methods", "POST, OPTIONS")
                    self.send_header("Access-Control-Allow-Headers", "Content-Type, X-Studio-Session")
                    self.send_header("Access-Control-Max-Age", "600")
                return
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type, X-Bytes-Per-Pixel")

        def do_OPTIONS(self) -> None:
            if self.path.startswith(STUDIO_ROUTE) and not self._local_studio():
                self.send_error(403)
                return
            self.send_response(204)
            self._cors_headers()
            self.end_headers()

        def _send_json(self, payload: dict[str, Any], status: int = 200) -> None:
            body = json.dumps(payload).encode("utf-8")
            self.send_response(status)
            self._cors_headers()
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self) -> None:
            if self.path == "/api/status":
                self._send_json(
                    {
                        "serial_connected": serial_bridge.connected,
                        "serial_port": serial_bridge.port_name,
                        "serial_protocol": serial_bridge.protocol,
                        "baudrate": serial_bridge.baudrate,
                        "msi_connected": msi_bridge.connected,
                        "msi_header": msi_bridge.header_name,
                        "msi_leds": msi_bridge.hw_leds,
                        "openrgb_connected": openrgb_bridge.connected,
                        "openrgb_target": openrgb_bridge.target_label,
                        "wled_udp_connected": wled_bridge.connected,
                        "wled_ip": wled_bridge.ip,
                        "ddp_connected": ddp_bridge.connected,
                        "ddp_ip": ddp_bridge.ip,
                        "artnet_connected": studio is None and artnet_bridge.connected,
                        "artnet_ip": artnet_bridge.ip,
                        "sacn_connected": studio is None and sacn_bridge.connected,
                        "sacn_ip": sacn_bridge.ip,
                        "govee_connected": govee_bridge.connected,
                        "govee_ip": govee_bridge.ip,
                        "lifx_connected": lifx_bridge.connected,
                        "lifx_ip": lifx_bridge.ip,
                        "ha_connected": ha_bridge.connected,
                        "ha_entity": ha_bridge.entity_id,
                    }
                )
                return
            if self.path == "/api/now-playing":
                self._send_json(detect_spotify_now_playing())
                return
            if self.path == "/api/info":
                self._send_json(
                    {
                        "lan_url": lan_url,
                        "local_url": f"http://localhost:{port}",
                        "port": port,
                    }
                )
                return
            if self.path == "/api/telemetry":
                self._send_json(telemetry.get_snapshot())
                return
            if self.path == "/api/state":
                self._send_json(state_store.get_state())
                return
            if self.path == "/api/alert":
                self._send_json(state_store.get_active_alert())
                return
            if self.path == "/api/audio":
                self._send_json(audio_capture.get_payload())
                return
            if self.path == "/api/openrgb/devices":
                self._send_json({"connected": openrgb_bridge.connected, "zones": openrgb_bridge.list_zones()})
                return
            super().do_GET()

        def _read_json_body(self, max_bytes: int = 16384, *, allow_empty: bool = True) -> dict[str, Any]:
            if self.headers.get("Transfer-Encoding"):
                raise ValueError("Transfer-Encoding is not supported")
            length = int(self.headers.get("Content-Length") or 0)
            if not 0 <= length <= max_bytes:
                raise ValueError("Invalid request body length")
            self.connection.settimeout(2)
            if length == 0:
                if allow_empty:
                    return {}
                raise ValueError("Empty request body")
            raw = self.rfile.read(length)
            if len(raw) != length:
                raise ValueError("Incomplete request body")
            data = json.loads(raw.decode("utf-8"))
            if not isinstance(data, dict):
                raise ValueError("Expected a JSON object")
            return data

        def do_POST(self) -> None:
            if self.path.startswith(STUDIO_ROUTE):
                if not self._local_studio():
                    self._send_json({"error": "Studio DMX requires a local page and bridge"}, 403)
                    return
                if studio is None:
                    self._send_json({"error": "Start with --studio-dmx and --studio-routes, --dmx-usb-pro, --artnet-ip or --sacn-ip."}, 503)
                    return
                try:
                    length = int(self.headers.get("Content-Length") or 0)
                    token = self.headers.get("X-Studio-Session")
                    if not token or self.headers.get_content_type() != "application/octet-stream":
                        raise PermissionError("Missing Studio DMX headers")
                    limit = STUDIO_MAX_BYTES + (ATMOS_HEADER if self.path == ATMOS_ROUTE + "/hold" else 0)
                    if not 0 <= length <= limit or self.headers.get("Transfer-Encoding"):
                        raise ValueError("Invalid DMX body length")
                    self.connection.settimeout(2)
                    body = self.rfile.read(length)
                    if len(body) != length:
                        raise ValueError("Incomplete DMX body")
                    result = studio.request(self.path, token, body)
                except PermissionError as exc:
                    self._send_json({"error": str(exc)}, 403)
                except ValueError as exc:
                    self._send_json({"error": str(exc)}, 400)
                except OSError as exc:
                    self._send_json({"error": str(exc)}, 502)
                else:
                    self._send_json(result)
                return
            if self.path == "/api/state":
                try:
                    data = self._read_json_body(16384, allow_empty=True)
                    updated = state_store.update_state(data)
                    self._send_json({"ok": True, "state": updated})
                except Exception as exc:
                    self._send_json({"error": str(exc)}, status=400)
                return

            if self.path == "/api/alert":
                try:
                    data = self._read_json_body(16384, allow_empty=True)
                    alert = state_store.trigger_alert(
                        color=data.get("color", "#22d3ee"),
                        duration_ms=int(data.get("duration", 2500)),
                        style=str(data.get("style", "pulse")),
                    )
                    self._send_json({"ok": True, "alert": alert})
                except Exception as exc:
                    self._send_json({"error": str(exc)}, status=400)
                return

            if self.path == "/api/openrgb/select":
                if not openrgb_bridge.connected:
                    self._send_json({"error": "OpenRGB bridge is not enabled"}, status=503)
                    return
                try:
                    data = self._read_json_body(16384, allow_empty=False)
                    openrgb_bridge.select_target(int(data.get("device_index", -1)), int(data.get("zone_index", -1)))
                    self._send_json({"ok": True, "target": openrgb_bridge.target_label})
                except Exception as exc:
                    self._send_json({"error": str(exc)}, status=400)
                return

            if self.path != "/api/frame":
                self._send_json({"error": "Not found"}, status=404)
                return

            if not any(out.connected for out in outputs):
                if studio is not None:
                    self._send_json({"error": "Art-Net and sACN are reserved for Studio DMX."}, status=503)
                    return
                self._send_json(
                    {"error": "No hardware attached (pass --msi-jargb, --openrgb, --serial-port, --wled-ip, --ddp-ip, --artnet-ip, or --sacn-ip)"},
                    status=503,
                )
                return
            try:
                length = int(self.headers.get("Content-Length") or 0)
                if length <= 0 or length > 65536 or self.headers.get("Transfer-Encoding"):
                    self._send_json({"error": "Invalid frame length"}, status=400)
                    return
                width = self.headers.get_all("X-Bytes-Per-Pixel", ["3"])
                if width not in (["3"], ["4"]):
                    raise ValueError("Expected 3 or 4 bytes per pixel.")
                bpp = int(width[0])
                self.connection.settimeout(2)
                raw = self.rfile.read(length)
                if len(raw) != length:
                    raise ValueError("Incomplete strip frame body.")
                ctype = (self.headers.get("Content-Type") or "").lower()
                if "application/json" in ctype:
                    data = json.loads(raw.decode("utf-8"))
                    pixels = data.get("pixels") or []
                    rgb = bytearray()
                    for px in pixels:
                        if not isinstance(px, list) or len(px) != bpp:
                            raise ValueError("Pixel size does not match bytes per pixel.")
                        rgb.extend(max(0, min(255, int(c))) for c in px)
                    raw_bytes = bytes(rgb)
                else:
                    raw_bytes = raw

                # Validate before any of the mirrored outputs see the frame.
                if not _complete_pixels(raw_bytes, bpp):
                    raise ValueError("Expected a non-empty frame of complete pixels.")
                if serial_bridge.connected and serial_bridge.protocol == "tpm2" and len(raw_bytes) > 65535:
                    raise ValueError("TPM2 supports at most 65535 payload bytes.")
                leds = 0
                first_exc: Exception | None = None
                for out in outputs:
                    if not out.connected:
                        continue
                    try:
                        sent = out.send_frame(raw_bytes, bpp=bpp)
                        if sent:
                            leds = sent
                    except Exception as exc:
                        if first_exc is None or (not isinstance(first_exc, OSError) and isinstance(exc, OSError)):
                            first_exc = exc
                if first_exc is not None:
                    raise first_exc
                self._send_json({"ok": True, "leds": leds})
            except OSError as exc:
                self._send_json({"error": str(exc)}, status=502)
            except Exception as exc:
                self._send_json({"error": str(exc)}, status=400)

    return AmbilightHandler


def _dmx_outputs(args: argparse.Namespace) -> tuple[ArtNetBridge, SacnBridge]:
    """Either initialize all requested senders or leave no DMX sockets open."""
    source = getattr(args, "dmx_source_ip", None)
    if source is not None and not (args.artnet_ip or args.sacn_ip):
        raise SystemExit("--dmx-source-ip requires --artnet-ip or --sacn-ip.")
    artnet = None
    try:
        artnet = ArtNetBridge(ip=args.artnet_ip, start_universe=args.artnet_universe, source_ip=source)
        sacn = SacnBridge(ip=args.sacn_ip, start_universe=args.sacn_universe, source_ip=source)
    except (OSError, ValueError) as exc:
        if artnet is not None:
            artnet.close()
        raise SystemExit(f"Cannot initialize DMX output. {exc}") from exc
    return artnet, sacn


def start_server(args: argparse.Namespace) -> None:
    manual = getattr(args, "studio_atmosphere", None)
    route_file = getattr(args, "studio_routes", None)
    usb_port = getattr(args, "dmx_usb_pro", None)
    usb_universe = getattr(args, "dmx_usb_universe", None)
    if usb_port is None and usb_universe is not None:
        raise SystemExit("--dmx-usb-universe requires --dmx-usb-pro PORT")
    if usb_port is not None:
        if not args.studio_dmx:
            raise SystemExit("--dmx-usb-pro requires --studio-dmx")
        if (any(value is not None for value in (
                route_file, manual, args.artnet_ip, args.sacn_ip,
                getattr(args, "dmx_source_ip", None), getattr(args, "serial_port", None),
        )) or args.artnet_universe != 0 or args.sacn_universe != 1):
            raise SystemExit("Use --dmx-usb-pro without network DMX, manual atmosphere or --serial-port.")
        try:
            usb = DmxUsbPro(usb_port, 1 if usb_universe is None else usb_universe)
        except (OSError, ValueError) as exc:
            raise SystemExit(f"Cannot initialize --dmx-usb-pro. {exc}") from exc
        try:
            _serve(args, ArtNetBridge(), SacnBridge(), usb=usb)
        finally:
            usb.close()
        return
    if manual is not None and not args.studio_dmx:
        raise SystemExit("--studio-atmosphere requires --studio-dmx and a dedicated universe")
    if route_file is not None:
        if not args.studio_dmx:
            raise SystemExit("--studio-routes requires --studio-dmx")
        if args.artnet_ip is not None or args.sacn_ip is not None or manual is not None:
            raise SystemExit("--studio-routes cannot be combined with --artnet-ip, --sacn-ip or --studio-atmosphere")
        if args.artnet_universe != 0 or args.sacn_universe != 1:
            raise SystemExit("Set output universes in --studio-routes instead of --artnet-universe or --sacn-universe")
        try:
            routes = StudioRoutes.from_file(route_file, getattr(args, "dmx_source_ip", None))
        except (OSError, ValueError) as exc:
            raise SystemExit(f"Cannot initialize --studio-routes. {exc}") from exc
        try:
            _serve(args, ArtNetBridge(), SacnBridge(), routes)
        finally:
            routes.close()
        return
    if args.studio_dmx:
        if not (args.artnet_ip or args.sacn_ip):
            raise SystemExit("--studio-dmx requires --studio-routes, --dmx-usb-pro or --artnet-ip and/or --sacn-ip")
        if not 0 <= args.artnet_universe < 32768 or not 1 <= args.sacn_universe <= 63999:
            raise SystemExit("Invalid universe. Use 0–32767 for Art-Net or 1–63999 for sACN.")
        # Pin CLI targets once. A resolver delay inside the per-universe send loop
        # would stall both the frame and its blackout watchdog.
        try:
            if args.artnet_ip:
                args.artnet_ip = socket.gethostbyname(args.artnet_ip)
            if args.sacn_ip:
                args.sacn_ip = socket.gethostbyname(args.sacn_ip)
        except OSError as exc:
            raise SystemExit(f"Cannot resolve Studio DMX destination: {exc}") from exc
    _serve(args, *_dmx_outputs(args))


def _serve(args: argparse.Namespace, artnet_bridge: ArtNetBridge, sacn_bridge: SacnBridge,
           routes: StudioRoutes | None = None, *, usb: DmxUsbPro | None = None) -> None:
    manual = getattr(args, "studio_atmosphere", None)
    dist_dir = os.path.join(os.path.dirname(os.path.abspath(__file__)), "dist")
    serial_bridge = SerialBridge(port=args.serial_port, baudrate=args.baud, protocol=args.serial_protocol)
    msi_bridge = Msi761Bridge(header=args.msi_jargb, hw_leds=args.msi_leds, hidapi_dll=args.hidapi_dll)
    openrgb_bridge = OpenRgbBridge(
        enabled=args.openrgb,
        host=args.openrgb_host,
        port=args.openrgb_port,
        device_idx=args.openrgb_device,
        zone_idx=args.openrgb_zone,
    )
    wled_bridge = WledUdpBridge(ip=args.wled_ip)
    ddp_bridge = DdpBridge(ip=args.ddp_ip)
    try:
        studio = StudioDmx(artnet_bridge, sacn_bridge, manual, routes=routes, usb=usb) if args.studio_dmx else None
    except ValueError as exc:
        artnet_bridge.close()
        sacn_bridge.close()
        raise SystemExit(str(exc)) from exc
    if manual is not None:
        for stream in (artnet_bridge, sacn_bridge):
            if stream.connected:
                stream._sock.settimeout(0.02)
    govee_bridge = GoveeLanBridge(ip=args.govee_ip)
    lifx_bridge = LifxLanBridge(ip=args.lifx_ip)
    ha_bridge = HomeAssistantBridge(url=args.ha_url, token=args.ha_token, entity_id=args.ha_entity)

    telemetry = TelemetryPoller(interval_sec=1.5)
    state_store = BridgeStateStore()
    audio_capture = AudioSpectrumCapture(device_idx=args.audio_device)
    local_ip = get_local_ip()
    lan_url = f"http://{local_ip}:{args.port}"
    print("=" * 68)
    print("Open Ambilight v4.0 - Universal Stage, Smart Home, Telemetry & Audio Bridge")
    print(f"Desktop URL:   http://localhost:{args.port}")
    print(f"Phone/Android: {lan_url}")
    print(f"Telemetry API: http://localhost:{args.port}/api/telemetry")
    print(f"PC Audio FFT:  http://localhost:{args.port}/api/audio")
    print(f"Now Playing:   http://localhost:{args.port}/api/now-playing")
    print(f"Webhook Alert: POST http://localhost:{args.port}/api/alert")
    if msi_bridge.connected:
        print(f"  [+] MSI ARGB HID:    {msi_bridge.header_name} ({msi_bridge.hw_leds} LEDs, 761-byte native)")
    if openrgb_bridge.connected:
        print(f"  [+] OpenRGB SDK:     {openrgb_bridge.target_label} ({len(openrgb_bridge.list_zones())} zones)")
    if serial_bridge.connected:
        print(f"  [+] Serial MCU:      {args.serial_port} @ {args.baud} baud ({args.serial_protocol.upper()})")
    if wled_bridge.connected:
        print(f"  [+] WLED UDP:        {args.wled_ip}:21324 (60 FPS DRGB/DNRGB/DRGBW)")
    if ddp_bridge.connected:
        print(f"  [+] DDP Protocol:    {args.ddp_ip}:4048 (60 FPS)")
    if getattr(args, "dmx_source_ip", None):
        print(f"  [+] DMX source IPv4: {args.dmx_source_ip}")
    if artnet_bridge.connected:
        print(f"  [+] Art-Net DMX:     {args.artnet_ip}:6454 (start universe {args.artnet_universe})")
    if sacn_bridge.connected:
        print(f"  [+] sACN / E1.31:    {args.sacn_ip}:5568 (start universe {args.sacn_universe})")
    if routes:
        print(f"  [+] Studio routes:   {len(routes.targets)} source universes, {len(routes.senders)} destinations")
        transport = routes.plan.get("transport")
        if transport:
            print(f"      Source {transport['sourceIp']} · ArtSync {routes.art_sync or 'off'}"
                  f" · sACN priority {transport['sacnPriority']} · sACN sync {transport['sacnSync'] or 'off'}")
            if ("sacn", "multicast") in routes.senders:
                print("      sACN IPv4 multicast, TTL 1, discovery 239.255.250.214:5568")
        for row in routes.plan["routes"]:
            end = row["start"] + row["last"] - row["first"]
            protocol = "Art-Net" if row["protocol"] == "artnet" else "sACN"
            print(f"      U{row['first']}-{row['last']} -> {protocol} {row['ip']} ({row['start']}-{end})")
    if usb:
        print(f"  [+] ENTTEC DMX USB Pro: {args.dmx_usb_pro} (Studio U{usb.universe} only)")
    elif studio:
        print("  [+] Art-Net/sACN reserved for Studio DMX on localhost. Disconnect before repatching.")
    if govee_bridge.connected:
        print(f"  [+] Govee LAN UDP:   {args.govee_ip}:4003")
    if lifx_bridge.connected:
        print(f"  [+] LIFX LAN UDP:    {args.lifx_ip}:56700")
    if ha_bridge.connected:
        print(f"  [+] Home Assistant:  {args.ha_url} -> {args.ha_entity} (Matter/Zigbee/Hue/HomeKit)")
    all_bridges = [msi_bridge, openrgb_bridge, serial_bridge, wled_bridge, ddp_bridge, artnet_bridge, sacn_bridge, govee_bridge, lifx_bridge, ha_bridge]
    if not routes and not usb and not any(b.connected for b in all_bridges):
        print("  [i] Running in Telemetry + Audio + Spotify + Webhook + 2-Way Sync mode (no hardware attached).")
    print("=" * 68)

    handler = make_handler(
        dist_dir,
        serial_bridge,
        msi_bridge,
        openrgb_bridge,
        wled_bridge,
        ddp_bridge,
        artnet_bridge,
        sacn_bridge,
        govee_bridge,
        lifx_bridge,
        ha_bridge,
        telemetry,
        state_store,
        audio_capture,
        lan_url,
        args.port,
        studio,
    )
    try:
        with ReusableThreadingHTTPServer(("0.0.0.0", args.port), handler) as httpd:
            httpd.studio = studio
            httpd.serve_forever(poll_interval=0.04 if manual is not None else 0.5)
    except KeyboardInterrupt:
        pass
    finally:
        if studio:
            studio.expire(closing=True)
        telemetry.stop()
        audio_capture.close()
        for b in all_bridges:
            b.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Open Ambilight v4.0 Universal Stage, Smart Home, Telemetry & Audio Bridge")
    parser.add_argument("--port", type=int, default=8080, help="HTTP server port (default: 8080)")
    parser.add_argument("--audio-device", type=int, default=None, help="Optional sounddevice audio input/loopback index for /api/audio")
    parser.add_argument("--msi-jargb", default=None, help="Native MSI Mystic Light 761-byte HID (1, 2, 3, or jaf)")
    parser.add_argument("--msi-leds", type=int, default=120, help="Initial MSI ARGB LED count (default: 120)")
    parser.add_argument("--hidapi-dll", default=None, help="Optional explicit path to hidapi DLL")
    parser.add_argument("--openrgb", action="store_true", help="Enable universal OpenRGB SDK output (ASUS/Gigabyte/ASRock/MSI/Corsair/Razer/etc.)")
    parser.add_argument("--openrgb-host", default="127.0.0.1", help="OpenRGB SDK host (default: 127.0.0.1)")
    parser.add_argument("--openrgb-port", type=int, default=6742, help="OpenRGB SDK port (default: 6742)")
    parser.add_argument("--openrgb-device", type=int, default=-1, help="OpenRGB device index (-1 = all)")
    parser.add_argument("--openrgb-zone", type=int, default=-1, help="OpenRGB zone index (-1 = whole device)")
    parser.add_argument("--serial-port", default=None, help="USB serial port (e.g. COM5 or /dev/ttyUSB0)")
    parser.add_argument("--serial-protocol", default="adalight", choices=["adalight", "tpm2"], help="Serial framing protocol (adalight or tpm2)")
    parser.add_argument("--baud", type=int, default=115200, help="Serial baud rate (default: 115200)")
    parser.add_argument("--wled-ip", default=None, help="WLED controller IP for 60 FPS Realtime UDP (port 21324)")
    parser.add_argument("--ddp-ip", default=None, help="DDP controller IP for 60 FPS UDP (port 4048)")
    parser.add_argument("--artnet-ip", default=None, help="Art-Net DMX controller IP (port 6454)")
    parser.add_argument("--dmx-source-ip", metavar="IPV4",
                        help="Bind Art-Net and sACN output to this local IPv4 address (default: OS selection)")
    parser.add_argument("--studio-dmx", action="store_true", help="Reserve DMX outputs for addressed Studio output from localhost")
    parser.add_argument("--dmx-usb-pro", metavar="PORT",
                        help="ENTTEC DMX USB Pro (70304) local serial port for --studio-dmx, output only")
    parser.add_argument("--dmx-usb-universe", metavar="N", type=int,
                        help="Only occupied Studio universe for --dmx-usb-pro (1–32768, default 1)")
    parser.add_argument("--studio-routes", metavar="FILE",
                        help="Studio routes JSON (v1 unicast, v2 ArtSync, priority, sync and multicast) for lighting only")
    parser.add_argument("--studio-atmosphere", metavar="MODE:UNIVERSE:CHANNEL",
                        help="Opt in to manual haze-2dx or fog-1600 on one exclusive Studio universe")
    parser.add_argument("--artnet-universe", type=int, default=0, help="Art-Net starting universe (default: 0)")
    parser.add_argument("--sacn-ip", default=None, help="sACN / E1.31 controller IP (port 5568)")
    parser.add_argument("--sacn-universe", type=int, default=1, help="sACN starting universe (default: 1)")
    parser.add_argument("--govee-ip", default=None, help="Govee LAN API device IP (local UDP port 4003)")
    parser.add_argument("--lifx-ip", default=None, help="LIFX LAN bulb/strip IP (local UDP port 56700)")
    parser.add_argument("--ha-url", default=None, help="Home Assistant base URL (e.g. http://homeassistant.local:8123)")
    parser.add_argument("--ha-token", default=None, help="Home Assistant Long-Lived Access Token")
    parser.add_argument("--ha-entity", default=None, help="Home Assistant light entity_id (e.g. light.living_room)")
    start_server(parser.parse_args())
