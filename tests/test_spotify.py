"""No hardware or Spotify needed. Exercise local spectrum lifetime and origin checks."""
import json
import sys
import threading
import unittest
from http.client import HTTPConnection
from pathlib import Path
from unittest.mock import MagicMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from launch_studio import HOST, METER_PORT, ORIGIN, MeterHandler, MeterServer
from spotify_source import SpotifySource


class MeterTests(unittest.TestCase):
    def test_idle_release_and_freshness(self):
        clock = [0]
        done = threading.Event()

        def packets():
            yield json.dumps([62] * 256)
            done.wait(timeout=2)

        proc = MagicMock()
        proc.stdout.__enter__.return_value = packets()
        proc.poll.return_value = None
        proc.terminate.side_effect = done.set
        source = SpotifySource(lambda: proc, lambda: clock[0])
        self.assertEqual(source.read()["bins"], [62] * 256)
        clock[0] = 1
        source.reap()
        proc.terminate.assert_not_called()
        clock[0] = 2.1
        source.reap()
        proc.terminate.assert_called_once()
        self.assertIsNone(source.latest)

    def test_no_device_fallback(self):
        source = SpotifySource(MagicMock(side_effect=RuntimeError("Start Spotify")))
        self.assertFalse(source.read()["active"])
        self.assertIsNone(source.proc)

    def test_only_local_studio_may_start_meter(self):
        with MeterServer((HOST, 0), MeterHandler) as server:
            threading.Thread(target=server.serve_forever, daemon=True).start()
            try:
                def send(origin, method="POST"):
                    conn = HTTPConnection(*server.server_address, timeout=2)
                    try:
                        conn.request(method, "/api/spotify", headers={
                            "Origin": origin, "Host": f"{HOST}:{METER_PORT}", "X-Studio-Input": "spotify"
                        })
                        response = conn.getresponse()
                        response.read()
                        return response.status
                    finally:
                        conn.close()

                with patch.object(server.spotify, "read", return_value={"bins": []}) as read:
                    self.assertEqual(send(ORIGIN, "OPTIONS"), 204)
                    self.assertEqual(send("https://example.com"), 403)
                    read.assert_not_called()
                    self.assertEqual(send(ORIGIN), 200)
                    read.assert_called_once()
            finally:
                server.shutdown()
