"""Loopback static files with seekable songs for the Studio transport."""
import os
import re
from http.server import SimpleHTTPRequestHandler
from pathlib import Path


class StudioAssets(SimpleHTTPRequestHandler):
    """Honor a single media byte range. Delegate normal static file handling."""
    remaining = None

    def send_head(self):
        self.remaining = None
        header = self.headers.get("Range", "")
        path = Path(self.translate_path(self.path))
        media = path.suffix.lower() in (".mp3", ".m4a", ".wav", ".ogg", ".mp4", ".webm")
        self._media = media
        match = re.fullmatch(r"bytes=(\d{0,18})-(\d{0,18})", header.strip())
        if not media or not match or not any(match.groups()) or self.headers.get("If-Range"):
            return super().send_head()
        if not path.is_file():
            return super().send_head()
        try:
            source = path.open("rb")
        except OSError:
            self.send_error(404, "File not found")
            return None
        try:
            meta = os.fstat(source.fileno())
            size = meta.st_size
            a, b = match.groups()
            start = int(a) if a else max(0, size - int(b))
            end = min(size - 1, int(b)) if a and b else size - 1
            if start > end:
                source.close()
                self.send_response(416)
                self.send_header("Content-Range", f"bytes */{size}")
                self.send_header("Content-Length", "0")
                self.end_headers()
                return None
            source.seek(start)
            self.remaining = end - start + 1
            self.send_response(206)
            self.send_header("Content-Type", self.guess_type(str(path)))
            self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
            self.send_header("Content-Length", str(self.remaining))
            self.send_header("Last-Modified", self.date_time_string(meta.st_mtime))
            self.end_headers()
            return source
        except Exception:
            source.close()
            raise

    def end_headers(self):
        if getattr(self, "_media", False):
            self.send_header("Accept-Ranges", "bytes")
        super().end_headers()

    def copyfile(self, source, outputfile):
        try:
            if self.remaining is None:
                return super().copyfile(source, outputfile)
            while self.remaining:
                block = source.read(min(65536, self.remaining))
                if not block:
                    break
                outputfile.write(block)
                self.remaining -= len(block)
        except ConnectionError:
            # Scrubbing cancels the prior media stream.
            return
