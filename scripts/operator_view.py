"""Open the built Studio locally. This viewer starts no equipment or commissioning services."""
import argparse
from functools import partial
from http.server import ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit
import webbrowser

from studio_assets import StudioAssets

BASE = Path(__file__).resolve().parents[1] / "dist"
URL = "http://127.0.0.1:5191/?show=nightfall&mix=redrocks&panel=coverage&tab=protocols"


class Viewer(StudioAssets):
    def send_head(self):
        if self.headers.get_all("Host") != [f"127.0.0.1:{self.server.server_port}"]:
            return self.send_error(403)
        try:
            root = Path(self.directory).resolve(strict=True)
            path = Path(self.translate_path(self.path))
            if urlsplit(self.path).path == "/":
                self.path = "/index.html"
                path = root / "index.html"
            target = path.resolve(strict=True)
            if (target != path or not target.is_relative_to(root) or not target.is_file()
                    or ":" in target.name or target.name.startswith(".")):
                return self.send_error(404)
        except (ValueError, RuntimeError, OSError):
            return self.send_error(404)
        return super().send_head()

    def list_directory(self, path):
        self.send_error(404)
        return None

    def log_message(self, *args):
        pass


def serve(port=5191, folder=BASE):
    root = folder.resolve(strict=True)
    if not (root / "index.html").is_file():
        raise FileNotFoundError("Extract the entire operator kit or run npm run build first.")
    return ThreadingHTTPServer(("127.0.0.1", port), partial(Viewer, directory=str(root)))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--no-browser", action="store_true")
    args = parser.parse_args()
    with serve() as server:
        print("Local Studio viewer. Ctrl+C to close.\n" + URL, flush=True)
        if not args.no_browser:
            webbrowser.open(URL)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
