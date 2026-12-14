"""One local inference child at a time. Never forward audio to a model route."""
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from importlib.util import find_spec

if __package__:
    from .music_study import MAX_BYTES
else:
    from music_study import MAX_BYTES

ROOT = Path(__file__).resolve().parents[1]
HOST, PORT = "127.0.0.1", 5197
ORIGIN = "http://127.0.0.1:5191"


class MusicServer(ThreadingHTTPServer):
    def __init__(self, port=PORT):
        self.music_gate = threading.Lock()
        super().__init__((HOST, port), MusicHandler)


class MusicHandler(BaseHTTPRequestHandler):
    timeout = 10

    def log_message(self, *args):
        pass

    def allowed(self):
        return (self.path == "/api/stems" and "Transfer-Encoding" not in self.headers
                and self.headers.get_all("Host") == [f"{HOST}:{self.server.server_port}"]
                and self.headers.get_all("Origin") == [ORIGIN])

    def _reply(self, status, result=None):
        body = json.dumps(result, separators=(",", ":")).encode() if result else b""
        self.send_response(status)
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        if self.allowed():
            self.send_header("Access-Control-Allow-Origin", ORIGIN)
            self.send_header("Access-Control-Allow-Methods", "POST")
            self.send_header("Access-Control-Allow-Headers", "X-Studio-Input, Content-Type")
        self.end_headers()
        if body:
            self.wfile.write(body)

    def do_OPTIONS(self):
        if not self.allowed() or self.headers.get("Access-Control-Request-Method", "POST") != "POST":
            return self._reply(403)
        self._reply(204)

    def do_POST(self):
        if not self.allowed() or self.headers.get_all("X-Studio-Input") != ["stems"]:
            return self._reply(403)
        music_request(self)


def run_study(recording: Path):
    python = ROOT / ".music-env" / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
    if not python.is_file():
        if not find_spec("allin1_infer"):
            raise RuntimeError("Install scripts/music-requirements.txt in .music-env first.")
        python = Path(sys.executable)
    target = recording.with_suffix(".json")
    job = subprocess.run(
        [str(python), str(ROOT / "scripts/music_study.py"), str(recording), "--output", str(target)],
        cwd=recording.parent, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0), timeout=1200,
        # Keep child-created separation files inside the parent-owned temporary tree on timeout.
        env={**os.environ, "TEMP": str(recording.parent), "TMP": str(recording.parent),
             "TMPDIR": str(recording.parent)},
    )
    if job.returncode or not target.is_file() or target.stat().st_size > 1024 * 1024:
        raise RuntimeError("Analysis failed. Check the local model installation and use a 5 s to 15 min stereo or mono file.")
    return json.loads(target.read_text("utf-8"))


def music_request(handler):
    lengths = handler.headers.get_all("Content-Length") or []
    if (len(lengths) != 1 or not re.fullmatch("[0-9]{1,9}", lengths[0]) or
            not 0 < int(lengths[0]) <= MAX_BYTES or
            handler.headers.get_all("Content-Type") != ["application/octet-stream"]):
        return handler._reply(413, {"error": "Choose one audio file up to 160 MiB."})
    gate = handler.server.music_gate
    if not gate.acquire(False):
        return handler._reply(409, {"error": "A local analysis is still running. Try again when it finishes."})
    try:
        with tempfile.TemporaryDirectory(prefix="oa-study-") as folder:
            file = Path(folder) / "input.audio"
            remaining = int(lengths[0])
            handler.connection.settimeout(30)
            with file.open("xb") as stream:
                while remaining:
                    data = handler.rfile.read(min(remaining, 1024 * 1024))
                    if not data:
                        return handler._reply(400, {"error": "Incomplete audio file."})
                    stream.write(data)
                    remaining -= len(data)
            result = run_study(file)
    except RuntimeError as error:
        return handler._reply(422, {"error": str(error)})
    except (OSError, ValueError, subprocess.TimeoutExpired):
        return handler._reply(503, {"error": "The local audio analysis did not finish. Try a shorter recording."})
    finally:
        gate.release()
    return handler._reply(200, result)
