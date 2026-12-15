from functools import partial
from http.client import HTTPConnection
from http.server import ThreadingHTTPServer
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
from unittest import TestCase

from scripts.studio_assets import StudioAssets


class Quiet(StudioAssets):
    def log_message(self, *args):
        pass


class Playback(TestCase):
    def test_seek_and_end_of_track(self):
        with TemporaryDirectory() as folder:
            Path(folder, "t.mp3").write_bytes(b"0123456789")
            Path(folder, "index.html").write_bytes(b"Studio")
            with ThreadingHTTPServer(("127.0.0.1", 0), partial(Quiet, directory=folder)) as server:
                Thread(target=server.serve_forever, daemon=True).start()
                try:
                    cases = [
                        ("/t.mp3", "bytes=4-7", 206, b"4567", "bytes 4-7/10"),
                        ("/t.mp3?song=1", "bytes=7-", 206, b"789", "bytes 7-9/10"),
                        ("/t.mp3", "bytes=-2", 206, b"89", "bytes 8-9/10"),
                        ("/t.mp3", "bytes=9-99", 206, b"9", "bytes 9-9/10"),
                        ("/t.mp3", "bytes=10-", 416, b"", "bytes */10"),
                        ("/t.mp3", "bytes=8-6", 416, b"", "bytes */10"),
                        ("/t.mp3", "", 200, b"0123456789", None),
                        ("/index.html", "bytes=0-", 200, b"Studio", None),
                    ]
                    for url, request, status, expected, content_range in cases:
                        with self.subTest(url=url, request=request):
                            client = HTTPConnection(*server.server_address, timeout=2)
                            client.request("GET", url, headers={"Range": request})
                            reply = client.getresponse()
                            self.assertEqual(reply.status, status)
                            self.assertEqual(reply.getheader("Content-Range"), content_range)
                            self.assertEqual(reply.read(), expected)
                            client.close()
                finally:
                    server.shutdown()
