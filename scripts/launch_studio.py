"""Serve Studio on loopback with an on-demand Spotify meter and no lighting output."""
import json
import shutil
import subprocess
import sys
import threading
import webbrowser
from contextlib import ExitStack
from functools import partial
from http.client import HTTPConnection
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from studio_assets import StudioAssets
from spotify_source import SpotifySource
from music_service import MusicServer
from ai_director import serve as serve_director, PORT as DIRECTOR_PORT

ROOT = Path(__file__).resolve().parents[1] / "dist"
HOST, PORT, METER_PORT = "127.0.0.1", 5191, 5192
ORIGIN = f"http://{HOST}:{PORT}"
URL = ORIGIN + "/"


class MeterHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    disable_nagle_algorithm = True

    def log_request(self, code="-", size="-"):
        pass

    def allowed(self):
        return (
            self.path == "/api/spotify"
            and self.headers.get("Host") == f"{HOST}:{METER_PORT}"
            and self.headers.get("Origin") == ORIGIN
            and self.headers.get("Content-Length", "0") == "0"
            and "Transfer-Encoding" not in self.headers
        )

    def do_OPTIONS(self):
        if not self.allowed():
            self.send_error(403)
            return
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", ORIGIN)
        self.send_header("Access-Control-Allow-Methods", "POST")
        self.send_header("Access-Control-Allow-Headers", "X-Studio-Input")
        self.send_header("Access-Control-Max-Age", "600")
        self.end_headers()

    def do_POST(self):
        if not self.allowed() or self.headers.get("X-Studio-Input") != "spotify":
            self.send_error(403)
            return
        data = json.dumps(self.server.spotify.read(), separators=(",", ":")).encode()
        self.send_response(200)
        self.send_header("Access-Control-Allow-Origin", ORIGIN)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)


class MeterServer(ThreadingHTTPServer):
    def __init__(self, *args):
        self.spotify = SpotifySource()
        super().__init__(*args)

    def service_actions(self):
        self.spotify.reap()

    def server_close(self):
        self.spotify.reap(force=True)
        super().server_close()


def is_running(port):
    probe = HTTPConnection(HOST, port, timeout=2)
    try:
        if port in (METER_PORT, DIRECTOR_PORT):
            path = "/api/spotify" if port == METER_PORT else "/api/track"
            probe.request("OPTIONS", path, headers={"Origin": ORIGIN})
            response = probe.getresponse()
            return response.status == 204 and response.getheader("Access-Control-Allow-Origin") == ORIGIN
        probe.request("GET", "/index.html")
        response = probe.getresponse()
        return response.status == 200 and b"Open Ambilight" in response.read(4096)
    except OSError:
        return False
    finally:
        probe.close()


def start_local_model_server():
    """The AI shortcut requests a loopback server. Respect an existing LM Studio session."""
    lms = shutil.which("lms")
    if not lms:
        print("LM Studio CLI missing. Built-in direction remains available.")
        return
    try:
        status = json.loads(subprocess.check_output([lms, "server", "status", "--json"], timeout=12))
        if status.get("running"):
            if status.get("port") != 1234:
                print("LM Studio is running on another port. AI Director uses port 1234.")
            return
        subprocess.run([lms, "server", "start", "--port", "1234", "--bind", HOST], check=True, timeout=35)
    except (OSError, ValueError, subprocess.SubprocessError) as exc:
        print(f"Could not start local inference. Built-in direction is available. {exc}")


CLASSIC_URL = "https://eric-rolph.github.io/open-ambilight-classic/"


def workspace_url(args):
    if "--classic" in args:
        return CLASSIC_URL + ("#music" if "--director" in args else "#designer")
    return URL + ("#director" if "--director" in args else "")


def main():
    if "--classic" in sys.argv:
        target = workspace_url(sys.argv)
        print("Open Ambilight Classic is now standalone at https://github.com/eric-rolph/open-ambilight-classic")
        print(f"Classic web app: {target}")
        if "--no-browser" not in sys.argv:
            webbrowser.open(target)
        return
    with ExitStack() as stack:
        def serve(server):
            stack.enter_context(server)
            threading.Thread(target=server.serve_forever, daemon=True).start()
            stack.callback(server.shutdown)

        if not is_running(PORT):
            if not (ROOT / "index.html").is_file():
                raise SystemExit("Run npm run build in the project folder first.")
            handler = partial(StudioAssets, directory=str(ROOT))
            serve(ThreadingHTTPServer((HOST, PORT), handler))
            print(f"Open Ambilight Studio at {URL}")
        if sys.platform == "win32" and not is_running(METER_PORT):
            try:
                serve(MeterServer((HOST, METER_PORT), MeterHandler))
                print("Spotify endpoint listening. Desktop capture requires psutil and scripts/build_spotify.ps1.")
            except OSError as exc:
                print(f"Spotify input unavailable. {exc}")
        if not is_running(DIRECTOR_PORT):
            try:
                director = stack.enter_context(serve_director())
                stack.callback(director.shutdown)
                print("AI Director ready. LM Studio is the default. Other providers require selection in AI connections.")
            except OSError as exc:
                print(f"AI Director unavailable. {exc}")
        try:
            serve(MusicServer())
            print("Local instrument analysis ready on 127.0.0.1:5197.")
        except OSError as exc:
            print(f"Local instrument analysis port unavailable. {exc}")
        if "--show-control" in sys.argv:
            try:
                from show_control import ShowControlServer
                serve(ShowControlServer())
                print("Show monitor ready at http://127.0.0.1:5199/ with UDP listeners off.")
            except OSError as exc:
                print(f"Show monitor port unavailable. {exc}")
        ai_workspace = "--director" in sys.argv
        if ai_workspace:
            start_local_model_server()
        if "--no-browser" not in sys.argv:
            webbrowser.open(workspace_url(sys.argv))
        if threading.active_count() > 1:
            print("Leave this window open while using Studio. Press Ctrl+C to stop.")
            try:
                while True:
                    threading.Event().wait(1)
            except KeyboardInterrupt:
                pass


if __name__ == "__main__":
    main()
