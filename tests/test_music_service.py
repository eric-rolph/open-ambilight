import threading
import unittest
from http.client import HTTPConnection
from unittest.mock import patch
from pathlib import Path

from scripts import music_service as music


class MusicServiceTests(unittest.TestCase):
    def test_local_file_gate_and_cleanup(self):
        server = music.MusicServer(0)
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        headers = {"Origin": music.ORIGIN, "Content-Type": "application/octet-stream", "X-Studio-Input": "stems"}

        def request(overrides=None, method="POST"):
            conn = HTTPConnection(music.HOST, server.server_port, timeout=5)
            try:
                conn.request(method, "/api/stems", b"test" if method == "POST" else b"", headers | (overrides or {}))
                res = conn.getresponse()
                res.read()
                return res.status
            finally:
                conn.close()

        with patch.object(music, "run_study", return_value={"version": 1}) as run:
            self.assertEqual(request(method="OPTIONS"), 204)
            self.assertEqual(request({"Origin": "https://eric-rolph.github.io"}), 403)
            self.assertEqual(request({"X-Studio-Input": "director"}), 403)
            self.assertEqual(request({"Content-Type": "text/plain"}), 413)
            self.assertEqual(request({"Content-Length": str(music.MAX_BYTES + 1)}), 413)
            with server.music_gate:
                self.assertEqual(request(), 409)
            run.assert_not_called()
            self.assertEqual(request(), 200)
            self.assertFalse(Path(run.call_args.args[0]).exists())
            run.side_effect = RuntimeError("Inference failed")
            self.assertEqual(request(), 422)
            self.assertFalse(server.music_gate.locked())
            self.assertFalse(Path(run.call_args.args[0]).exists())
