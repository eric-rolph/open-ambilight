"""Exercise loopback boundaries with synthetic payloads and no installed native SDK."""
import contextlib
import http.client
import io
import json
import time
import threading
import unittest
from unittest.mock import Mock, patch

from scripts.shared_gpu import Bridge, SpoutSource, HOST, PAGES, MAX_JPEG, PUBLISH_SIZE, check_size, origin, sender_name

try:
    from PIL import Image
except ImportError:
    Image = None


class Fake:
    system = 'Spout'
    transport = 'GL/DX'
    name = 'OA-wall-000011112222'

    def __init__(self):
        self.pulls = self.frames = 0

    def image(self):
        self.pulls += 1

    def publish(self, image):
        self.frames += 1
        self.color = image.getpixel((1, 1))


@contextlib.contextmanager
def bridge(output=False):
    with Bridge(Fake(), PAGES, publish=output) as server:
        thread = threading.Thread(target=server.serve_forever, args=(.02,), daemon=True)
        thread.start()
        try:
            yield server
        finally:
            server.shutdown()
            thread.join(timeout=2)


def call(server, path='info', method='GET', data=None, **headers):
    client = http.client.HTTPConnection(HOST, server.server_port, timeout=3)
    try:
        fields = {'Authorization': 'Bearer ' + server.token, 'Origin': PAGES, 'Content-Type': 'image/jpeg'}
        fields.update(headers)
        client.request(method, '/v1/' + path, body=data, headers=fields)
        result = client.getresponse()
        return result.status, result.headers, result.read()
    finally:
        client.close()


class TestLoopback(unittest.TestCase):
    def test_arguments(self):
        for bad in ['http://localhost:65536', 'http://localhost:8080/', 'https://example.org', 'null',
                    'https://localhost.example.com', 'http://127.0.0.2', PAGES + '/']:
            with self.assertRaises(ValueError):
                origin(bad)
        self.assertEqual(origin('http://localhost:5173'), 'http://localhost:5173')
        for bad in [' ', 'test\nname', 'x' * 241]:
            with self.assertRaises(ValueError):
                sender_name(bad)
        for dims in [(0, 2), (-1, 1024), (8192, 8), (4096, 2161)]:
            with self.assertRaises(ValueError):
                check_size(*dims)

    @patch("scripts.shared_gpu.time.sleep")
    def test_busy_source_is_skipped_without_following_another_sender(self, _sleep):
        source = SpoutSource.__new__(SpoutSource)
        source.receiver = Mock()
        source.name = "chosen"
        source.receiver.getSenderInfo.return_value = Mock(width=1280, height=640)
        source.receiver.getSenderList.return_value = ["another"]
        with self.assertRaises(RuntimeError):
            source.check_sender(starting=True)
        self.assertFalse(source.check_sender())
        source.receiver.receiveImage.assert_not_called()
        source.receiver.getSenderList.return_value = ["chosen"]
        self.assertTrue(source.check_sender())
        self.assertIsNone(source.missing_since)
        source.receiver.getSenderInfo.return_value = None
        self.assertFalse(source.check_sender())
        source.missing_since -= 1
        with self.assertRaises(RuntimeError):
            source.check_sender()
        source.receiver.receiveImage.assert_not_called()

    def test_no_ambient_access(self):
        with bridge() as server:
            self.assertEqual(call(server, 'frame', Host='attacker.invalid')[0], 403)
            self.assertEqual(call(server, 'frame', Origin='http://localhost')[0], 403)
            self.assertEqual(call(server, 'frame', Authorization='Bearer x')[0], 401)
            self.assertEqual(call(server, 'frame?' + server.token)[0], 403)
            self.assertEqual(call(server, 'publish', 'POST')[0], 403)
            self.assertEqual(call(server, 'stop', 'POST')[0], 403)
            status, headers, data = call(server)
            self.assertEqual(status, 200)
            self.assertEqual(headers['Access-Control-Allow-Origin'], PAGES)
            self.assertEqual(headers['Cache-Control'], 'no-store')
            self.assertEqual(json.loads(data)['direction'], 'receive')
            self.assertNotIn(server.token.encode(), data)
            self.assertNotIn(server.source.name.encode(), data)
            self.assertEqual(server.source.pulls, 0)
            server.interval = 60
            self.assertEqual(call(server, 'frame')[0], 204)
            self.assertEqual(call(server, 'frame')[0], 204)
            self.assertEqual(server.source.pulls, 1)

    def test_direction_and_lengths(self):
        with bridge(True) as server:
            self.assertEqual(call(server, 'frame')[0], 403)
            preflight = {'Access-Control-Request-Method': 'POST'}
            status, headers, _ = call(server, 'publish', 'OPTIONS', **preflight)
            self.assertEqual(status, 204)
            self.assertIn('Content-Type', headers['Access-Control-Allow-Headers'])
            self.assertEqual(call(server, 'info', 'OPTIONS', **preflight)[0], 403)
            self.assertEqual(call(server, 'publish', 'POST', b'x', **{'Content-Length': str(MAX_JPEG+1)})[0], 400)
            self.assertEqual(call(server, 'publish', 'POST', b'x', **{'Content-Type': 'image/png'})[0], 400)
            # The client writes headers and body separately. Each response
            # must be readable even if the server rejects before the body arrives.
            for size in (1, 4096, 16384):
                self.assertEqual(call(server, 'publish', 'POST', b'x' * size, **{'Content-Type': 'image/png'})[0], 400)
            self.assertEqual(call(server, 'publish', 'POST', b'')[0], 400)
            self.assertEqual(call(server, 'stop', 'POST', Authorization='Bearer x')[0], 401)
            self.assertFalse(server.stopped)
            self.assertEqual(server.source.frames, 0)
            self.assertEqual(call(server, 'stop', 'POST')[0], 204)
            self.assertTrue(server.stopped)

    @unittest.skipUnless(Image, 'Preview tests require Pillow.')
    def test_accept_only_wall_jpeg(self):
        def jpeg(size):
            buffer = io.BytesIO()
            Image.new('RGB', size, 'white').save(buffer, 'JPEG')
            return buffer.getvalue()
        with bridge(True) as server:
            server.interval = 60
            for blob in (b'unknown', jpeg((16, 9))):
                self.assertEqual(call(server, 'publish', 'POST', blob)[0], 400)
            self.assertEqual(server.source.frames, 0)
            data = jpeg(PUBLISH_SIZE)
            status, headers, _ = call(server, 'publish', 'POST', data)
            self.assertEqual(status, 200)
            self.assertEqual(headers['X-Transfer'], 'GL/DX')
            self.assertEqual(server.source.color, (255, 255, 255, 255))
            self.assertEqual(call(server, 'publish', 'POST', data)[0], 204)
            self.assertEqual(server.source.frames, 1)

    def test_publish_expires_on_silence(self):
        with Bridge(Fake(), PAGES, publish=True) as server:
            server.last_publish = time.monotonic() - 60
            with patch('builtins.print'), patch.object(server, 'handle_request') as handle:
                server.serve()
                handle.assert_not_called()
