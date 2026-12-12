"""
Open Ambilight v2.0 - Universal Wi-Fi & Local Hardware Bridge.
Serves the built web UI (dist/) and forwards RGB frames posted to POST /api/frame
directly to either:
  1) MSI Mystic Light 761-byte Motherboard ARGB headers (JARGB_V2_1/2/3, JAF) via native HID
  2) USB-attached Adalight Serial LED strips (Arduino / CH340) via pyserial
"""

from __future__ import annotations

import argparse
import ctypes
import http.server
import json
import os
import socket
import threading
import time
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
            raise SystemExit(
                "Could not locate hidapi DLL (pass --hidapi-dll <path-to-hidapi-hotplug.dll>)."
            )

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

        # Read-enable + 0x50 configuration matching OpenRGB MSIMotherboard761Controller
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

    def send_rgb_bytes(self, rgb_bytes: bytes) -> int:
        if not self.connected or len(rgb_bytes) < 3 or len(rgb_bytes) % 3 != 0:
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


class SerialBridge:
    """Thread-safe optional pyserial Adalight output bridge."""

    def __init__(self, port: str | None = None, baudrate: int = 115200) -> None:
        self.port_name = port
        self.baudrate = baudrate
        self._lock = threading.Lock()
        self._ser: Any = None
        if port:
            try:
                import serial  # type: ignore[import-untyped]
            except ImportError as exc:
                raise SystemExit(
                    "pyserial is required when --serial-port is specified: pip install pyserial"
                ) from exc
            self._ser = serial.Serial(port, baudrate=baudrate, timeout=0.5)
            time.sleep(1.8)  # Allow Arduino/CH340 bootloader reset

    @property
    def connected(self) -> bool:
        return self._ser is not None and bool(getattr(self._ser, "is_open", False))

    def send_rgb_bytes(self, rgb_bytes: bytes) -> int:
        if not self.connected or len(rgb_bytes) < 3 or len(rgb_bytes) % 3 != 0:
            return 0
        num_leds = len(rgb_bytes) // 3
        count = num_leds - 1
        hi = (count >> 8) & 0xFF
        lo = count & 0xFF
        chk = hi ^ lo ^ 0x55
        packet = bytes([0x41, 0x64, 0x61, hi, lo, chk]) + rgb_bytes
        with self._lock:
            self._ser.write(packet)
        return num_leds

    def close(self) -> None:
        with self._lock:
            if self._ser is not None:
                try:
                    self._ser.close()
                except Exception:
                    pass
                self._ser = None


class ReusableThreadingHTTPServer(http.server.ThreadingHTTPServer):
    allow_reuse_address = True


def make_handler(dist_dir: str, serial_bridge: SerialBridge, msi_bridge: Msi761Bridge):
    class AmbilightHandler(http.server.SimpleHTTPRequestHandler):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, directory=dist_dir, **kwargs)

        def log_message(self, format: str, *args: Any) -> None:
            # Suppress noisy 11-30 FPS POST /api/frame access logs
            if args and isinstance(args[0], str) and "/api/frame" in args[0]:
                return
            super().log_message(format, *args)

        def _cors_headers(self) -> None:
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")

        def do_OPTIONS(self) -> None:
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
                        "baudrate": serial_bridge.baudrate,
                        "msi_connected": msi_bridge.connected,
                        "msi_header": msi_bridge.header_name,
                        "msi_leds": msi_bridge.hw_leds,
                    }
                )
                return
            super().do_GET()

        def do_POST(self) -> None:
            if self.path != "/api/frame":
                self._send_json({"error": "Not found"}, status=404)
                return
            if not serial_bridge.connected and not msi_bridge.connected:
                self._send_json(
                    {"error": "No hardware attached (start with --msi-jargb 1 or --serial-port COMx)"},
                    status=503,
                )
                return
            try:
                length = int(self.headers.get("Content-Length") or 0)
                if length <= 0 or length > 65536:
                    self._send_json({"error": "Invalid frame length"}, status=400)
                    return
                raw = self.rfile.read(length)
                ctype = (self.headers.get("Content-Type") or "").lower()
                if "application/json" in ctype:
                    data = json.loads(raw.decode("utf-8"))
                    pixels = data.get("pixels") or []
                    rgb = bytearray()
                    for px in pixels:
                        rgb.extend(max(0, min(255, int(c))) for c in px[:3])
                    rgb_bytes = bytes(rgb)
                else:
                    rgb_bytes = raw

                leds = 0
                if msi_bridge.connected:
                    leds = msi_bridge.send_rgb_bytes(rgb_bytes)
                if serial_bridge.connected:
                    leds = serial_bridge.send_rgb_bytes(rgb_bytes)
                self._send_json({"ok": True, "leds": leds})
            except Exception as exc:
                self._send_json({"error": str(exc)}, status=400)

    return AmbilightHandler


def start_server(
    port: int = 8080,
    serial_port: str | None = None,
    baudrate: int = 115200,
    msi_jargb: str | None = None,
    msi_leds: int = 96,
    hidapi_dll: str | None = None,
) -> None:
    dist_dir = os.path.join(os.path.dirname(os.path.abspath(__file__)), "dist")
    serial_bridge = SerialBridge(port=serial_port, baudrate=baudrate)
    msi_bridge = Msi761Bridge(header=msi_jargb, hw_leds=msi_leds, hidapi_dll=hidapi_dll)
    local_ip = get_local_ip()
    print("=" * 64)
    print("Open Ambilight v2.0 - Universal Wi-Fi & Motherboard ARGB Bridge")
    print(f"Desktop URL:   http://localhost:{port}")
    print(f"Phone/Android: http://{local_ip}:{port}")
    if msi_bridge.connected:
        print(f"MSI ARGB HID:  {msi_bridge.header_name} ({msi_bridge.hw_leds} LEDs, 761-byte native)")
    if serial_bridge.connected:
        print(f"Serial Bridge: {serial_port} @ {baudrate} baud")
    if not msi_bridge.connected and not serial_bridge.connected:
        print("Hardware:      disabled (pass --msi-jargb 1 or --serial-port COMx)")
    print("=" * 64)
    handler = make_handler(dist_dir, serial_bridge, msi_bridge)
    try:
        with ReusableThreadingHTTPServer(("0.0.0.0", port), handler) as httpd:
            httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        msi_bridge.close()
        serial_bridge.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Open Ambilight v2.0 Wi-Fi Server & Hardware Bridge")
    parser.add_argument("--port", type=int, default=8080, help="HTTP port to listen on (default: 8080)")
    parser.add_argument("--msi-jargb", default=None, help="Enable native MSI Mystic Light 761-byte HID (1, 2, 3, or jaf)")
    parser.add_argument("--msi-leds", type=int, default=96, help="Initial MSI ARGB LED count (default: 96 for 4x24 kit)")
    parser.add_argument("--hidapi-dll", default=None, help="Optional explicit path to hidapi DLL")
    parser.add_argument("--serial-port", default=None, help="Optional USB serial port (e.g. COM5 or /dev/ttyUSB0)")
    parser.add_argument("--baud", type=int, default=115200, help="Serial baud rate (default: 115200)")
    args = parser.parse_args()
    start_server(
        port=args.port,
        serial_port=args.serial_port,
        baudrate=args.baud,
        msi_jargb=args.msi_jargb,
        msi_leds=args.msi_leds,
        hidapi_dll=args.hidapi_dll,
    )
