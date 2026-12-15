"""Receive or publish one local Spout or Syphon texture for Wall Studio.

Only an authenticated request from the selected browser origin pulls a frame.
The HTTP server and all native graphics calls run on the same thread.
"""
import argparse
import contextlib
import io
import json
import re
import secrets
import socket
import sys
import time
from http.server import BaseHTTPRequestHandler, HTTPServer

HOST = '127.0.0.1'
PAGES = 'https://eric-rolph.github.io'
IDLE_SECONDS = 600
MAX_JPEG = 4 * 1024 * 1024
PUBLISH_SIZE = (1280, 640)
PUBLISH_TIMEOUT = 5


def origin(value):
    if value == PAGES:
        return value
    match = re.fullmatch(r'https?://(?:127\.0\.0\.1|localhost)(?::([1-9]\d{0,4}))?', value)
    if not match or int(match[1] or 80) > 65535:
        raise ValueError('Use the Pages origin or a localhost origin without a path.')
    return value


def sender_name(name):
    if not name.strip() or not name.isprintable() or len(name.encode('utf-8')) > 240:
        raise ValueError('Choose a nonempty sender name up to 240 UTF-8 bytes.')
    return name


def check_size(width, height):
    if min(width, height) < 1 or max(width, height) > 4096 or width * height > 4096 * 2160:
        raise ValueError('Unsupported sender size. Use 4096 × 2160 or smaller.')


def jpg(image, flip=False):
    from PIL import Image
    check_size(*image.size)
    image = image.convert('RGB')
    image.thumbnail((1920, 1080), Image.Resampling.BILINEAR)
    if flip:
        image = image.transpose(Image.Transpose.FLIP_TOP_BOTTOM)
    target = io.BytesIO()
    image.save(target, 'JPEG', quality=88, subsampling=0)
    if target.tell() > MAX_JPEG:
        raise ValueError('Frame exceeds 4 MiB. Reduce sender resolution.')
    return target.getvalue()


class SpoutSource:
    system = 'Spout'

    def __init__(self, stack, name):
        import SpoutGL
        self.name = name
        self.receiver = rx = stack.enter_context(SpoutGL.SpoutReceiver())
        # The wrapper can silently fall back to CPU transfer without a GL context.
        if not rx.createOpenGL():
            raise RuntimeError('Could not create the Spout OpenGL context.')
        self.format = SpoutGL.enums.GL_RGBA
        self.buffer = None
        self.size = None
        self.transport = 'Spout'
        if name:
            self.check_sender(starting=True)
            rx.setReceiverName(name)

    def senders(self):
        return self.receiver.getSenderList()

    missing_since = None

    def check_sender(self, *, starting=False):
        # A sender may be updating shared metadata. Never read without a
        # successful exact-name check, even if another sender is active.
        for attempt in range(3):
            info = self.receiver.getSenderInfo(self.name)
            if info is not None and self.name in self.senders():
                check_size(info.width, info.height)
                self.missing_since = None
                return True
            if attempt < 2:
                time.sleep(.008)
        # Metadata can briefly disappear while the native sender is busy. Skip
        # the frame, never switch to a different sender or read an unchecked one.
        now = time.monotonic()
        if self.missing_since is None:
            self.missing_since = now
        if not starting and now - self.missing_since < .35:
            return False
        raise RuntimeError('Selected sender is unavailable. Use --list to check its name.')

    def image(self):
        from PIL import Image
        if not self.check_sender():
            return None
        rx = self.receiver
        received = rx.receiveImage(self.buffer, self.format, False, 0)
        if rx.isUpdated():
            w, h = rx.getSenderWidth(), rx.getSenderHeight()
            check_size(w, h)
            self.size = (w, h)
            self.buffer = bytearray(w * h * 4)
            self.transport = 'GL/DX' if rx.isGLDXReady() else 'CPU fallback'
            # Spout queues a readback. Discard the first buffer after negotiation.
            self.warmup = True
            return None
        if not received or self.buffer is None or not rx.isConnected():
            return None
        if self.warmup:
            self.warmup = False
            return None
        if not rx.isFrameNew():
            return None
        return Image.frombytes('RGBA', self.size, self.buffer)


class SyphonSource:
    system = 'Syphon'
    transport = 'Metal'

    def __init__(self, stack, name):
        import syphon
        self.name = name
        self.directory = stack.enter_context(syphon.SyphonServerDirectory())
        self.directory.run_loop_interval = 0.001
        end = time.monotonic() + 2
        while time.monotonic() < end:
            self.directory.update_run_loop()
            time.sleep(.01)
        if name:
            found = [s for s in self.directory.servers if str(s.uuid) == name]
            if len(found) != 1:
                raise RuntimeError('Choose a unique Syphon server UUID from --list.')
            self.client = stack.enter_context(syphon.SyphonMetalClient(found[0]))

    def senders(self):
        return [f'{s.uuid}   {s.app_name} / {s.name}' for s in self.directory.servers]

    def image(self):
        import Metal
        from PIL import Image
        from syphon.utils.raw import copy_mtl_texture_to_bytes
        self.directory.update_run_loop()
        if not self.client.is_valid:
            raise RuntimeError('Selected Syphon server closed.')
        if not self.client.has_new_frame:
            return None
        texture = self.client.new_frame_image
        if texture is None:
            return None
        size = (texture.width(), texture.height())
        check_size(*size)
        modes = {Metal.MTLPixelFormatRGBA8Unorm: 'RGBA', Metal.MTLPixelFormatBGRA8Unorm: 'BGRA'}
        if texture.pixelFormat() not in modes:
            raise ValueError('Choose an 8-bit RGBA or BGRA Syphon source.')
        return Image.frombytes('RGBA', size, copy_mtl_texture_to_bytes(texture), 'raw', modes[texture.pixelFormat()])


def test_sender():
    """Opt-in native sender for a synthetic two-color confidence check."""
    import SpoutGL
    from PIL import Image, ImageDraw
    name = 'OA-check-' + secrets.token_hex(6)
    with SpoutGL.SpoutSender() as sender:
        if not sender.createOpenGL():
            raise RuntimeError('Could not create a GL context.')
        sender.setSenderName(name)
        frame = 0
        while True:
            image = Image.new('RGBA', (640, 360), (25, 197, 212))
            draw = ImageDraw.Draw(image)
            draw.rectangle((320, 0, 639, 359), fill=(226, 58, 119))
            x = frame * 5 % 680 - 40
            draw.rectangle((x, 140, x + 40, 220), fill='white')
            if not sender.sendImage(image.tobytes(), 640, 360, SpoutGL.enums.GL_RGBA, False, 0):
                raise RuntimeError('Could not send the synthetic frame.')
            if not frame:
                print('Test sender', name, 'GL/DX' if sender.getGLDX() else 'CPU fallback', flush=True)
            frame += 1
            time.sleep(1 / 30)


class WallOutput:
    """Register a new, distinct native sender only after a valid wall frame arrives."""
    system = 'Spout' if sys.platform == 'win32' else 'Syphon'

    def __init__(self, stack):
        self.name = 'OA-wall-' + secrets.token_hex(6)
        self.stack = stack
        self.sender = None

    def publish(self, image):
        if self.system == 'Spout':
            import SpoutGL
            if self.sender is None:
                self.sender = self.stack.enter_context(SpoutGL.SpoutSender())
                if not self.sender.createOpenGL():
                    raise RuntimeError('Could not create a GL context.')
                self.sender.setSenderName(self.name)
            if not self.sender.sendImage(image.tobytes(), *PUBLISH_SIZE, SpoutGL.enums.GL_RGBA, False, 0):
                raise RuntimeError('Spout send failed.')
            self.transport = 'GL/DX' if self.sender.getGLDX() else 'CPU fallback'
        else:
            import syphon
            from syphon.utils.raw import copy_bytes_to_mtl_texture, create_mtl_texture
            if self.sender is None:
                self.sender = self.stack.enter_context(syphon.SyphonMetalServer(self.name))
                self.directory = self.stack.enter_context(syphon.SyphonServerDirectory())
                self.directory.run_loop_interval = .001
                self.texture = create_mtl_texture(self.sender.device, *PUBLISH_SIZE)
            copy_bytes_to_mtl_texture(image.tobytes(), self.texture)
            self.sender.publish_frame_texture(self.texture)
            self.directory.update_run_loop()
            self.transport = 'Metal'


class Bridge(HTTPServer):
    allow_reuse_address = False
    request_queue_size = 4

    def __init__(self, source, allowed, port=0, fps=24, flip=False, publish=False):
        self.source = source
        self.publish = publish
        self.routes = {'/v1/info': 'GET'}
        if publish:
            self.routes.update({'/v1/publish': 'POST', '/v1/stop': 'POST'})
        else:
            self.routes['/v1/frame'] = 'GET'
        self.last_publish = None
        self.stopped = False
        self.allowed = origin(allowed)
        self.token = secrets.token_urlsafe(24)
        self.interval = 1 / fps
        self.fps = fps
        self.flip = flip
        self.last_request = time.monotonic()
        self.next_frame = 0.
        super().__init__((HOST, port), Handler)
        self.timeout = .25

    def get_request(self):
        sock, address = super().get_request()
        sock.settimeout(2)
        return sock, address

    def serve(self):
        print('Wall Studio pairing code', f'{self.server_port}.{self.token}', flush=True)
        if self.publish:
            print('Publish the wall as', self.source.name, 'to local apps. Five-second timeout after first frame.', flush=True)
        print('Stops after ten idle minutes. Ctrl+C to exit.', flush=True)
        while not self.stopped and time.monotonic() - self.last_request < IDLE_SECONDS:
            if self.last_publish is not None and time.monotonic() - self.last_publish >= PUBLISH_TIMEOUT:
                break
            self.handle_request()


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        # Never log request headers, pairing codes, sender names or image data.
        pass

    def reply(self, status, data=b'', mime='text/plain', transfer=None):
        self.send_response(status)
        self.send_header('Content-Type', mime)
        self.send_header('Content-Length', str(len(data)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Access-Control-Allow-Origin', self.server.allowed)
        self.send_header('Vary', 'Origin')
        if transfer:
            self.send_header('Access-Control-Expose-Headers', 'X-Transfer')
            self.send_header('X-Transfer', transfer)
        if self.command == 'OPTIONS':
            self.send_header('Access-Control-Allow-Headers', 'Authorization, Content-Type')
            self.send_header('Access-Control-Allow-Methods', self.server.routes[self.path])
            self.send_header('Access-Control-Allow-Private-Network', 'true')
            self.send_header('Access-Control-Max-Age', '300')
        self.end_headers()
        if data:
            self.wfile.write(data)

    def valid(self, method):
        return (bool(method) and self.server.routes.get(self.path) == method and
                self.headers.get_all('Host') == [f'{HOST}:{self.server.server_port}'] and
                self.headers.get_all('Origin') == [self.server.allowed])

    def do_OPTIONS(self):
        if not self.valid(self.headers.get('Access-Control-Request-Method')):
            return self.send_error(403)
        self.reply(204)

    def authorized(self):
        if not self.valid(self.command):
            self.send_error(403)
            return False
        auth = self.headers.get_all('Authorization', [])
        if (len(auth) != 1 or not auth[0].isascii() or
                not secrets.compare_digest(auth[0], 'Bearer ' + self.server.token)):
            self.reply(401)
            return False
        self.server.last_request = time.monotonic()
        return True

    def do_POST(self):
        if not self.authorized():
            return
        server = self.server
        if self.path == '/v1/stop':
            server.stopped = True
            return self.reply(204)
        sizes = self.headers.get_all('Content-Length', [])
        if (self.headers.get_all('Content-Type') != ['image/jpeg'] or 'Transfer-Encoding' in self.headers
                or len(sizes) != 1 or not re.fullmatch(r'[1-9][0-9]{0,6}', sizes[0])
                or int(sizes[0]) > MAX_JPEG):
            # On Windows a close with unread POST data can reset the stream
            # before the browser receives the rejection. Send the response
            # first, then allow only a small, time-bounded drain. Never trust
            # a rejected Content-Length or wait for the claimed frame size.
            self.close_connection = True
            self.reply(400)
            with contextlib.suppress(OSError):
                self.connection.shutdown(socket.SHUT_WR)
                deadline = time.monotonic() + 0.05
                for _ in range(8):
                    left = deadline - time.monotonic()
                    if left <= 0:
                        break
                    self.connection.settimeout(left)
                    if not self.rfile.read1(8192):
                        break
            return
        length = int(sizes[0])
        data = self.rfile.read(length)
        if len(data) != length:
            return self.reply(400)
        if time.monotonic() < server.next_frame:
            return self.reply(204)
        from PIL import Image
        try:
            with Image.open(io.BytesIO(data), formats=['JPEG']) as frame:
                if frame.size != PUBLISH_SIZE:
                    return self.reply(400)
                image = frame.convert('RGBA')
            if server.flip:
                image = image.transpose(Image.Transpose.FLIP_TOP_BOTTOM)
        except (OSError, ValueError, Image.DecompressionBombError):
            return self.reply(400)
        try:
            server.next_frame = time.monotonic() + server.interval
            server.source.publish(image)
        except Exception:
            server.stopped = True
            return self.reply(503)
        server.last_publish = time.monotonic()
        self.reply(200, transfer=server.source.transport)

    def do_GET(self):
        if not self.authorized():
            return
        server = self.server
        now = server.last_request
        source = server.source
        if self.path == '/v1/info':
            data = {'protocol': 1, 'system': source.system, 'fps': server.fps,
                    'direction': 'publish' if server.publish else 'receive'}
            if server.publish:
                data['name'] = source.name
            return self.reply(200, json.dumps(data).encode(), 'application/json')
        # No capture at idle. Pull at most once per period and never queue images.
        if now < server.next_frame:
            return self.reply(204)
        server.next_frame = now + server.interval
        try:
            image = source.image()
            if image is None:
                return self.reply(204)
            data = jpg(image, server.flip)
        except Exception:
            return self.reply(503)
        self.reply(200, data, 'image/jpeg', source.transport)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    action = parser.add_mutually_exclusive_group(required=True)
    action.add_argument('--list', action='store_true', help='List local senders, then exit')
    action.add_argument('--sender', type=sender_name, help='Exact Spout name or Syphon UUID')
    action.add_argument('--test-sender', action='store_true', help='Generate a moving Windows test pattern')
    action.add_argument('--publish', action='store_true', help='Publish the Wall Studio clean feed to local apps')
    parser.add_argument('--origin', type=origin, default=PAGES)
    parser.add_argument('--port', type=int, default=0)
    parser.add_argument('--fps', type=int, choices=(10, 15, 24, 30), default=24)
    parser.add_argument('--flip', action='store_true', help='Flip the image vertically')
    args = parser.parse_args()
    if args.port and not 1024 <= args.port <= 65535:
        parser.error('Choose a port from 1024 to 65535 or use 0 for automatic selection.')
    if sys.platform not in ('win32', 'darwin'):
        parser.error('Spout requires Windows. Syphon requires macOS.')
    if args.test_sender:
        if sys.platform != 'win32':
            parser.error('The native test sender requires Windows.')
        return test_sender()
    cls = SpoutSource if sys.platform == 'win32' else SyphonSource
    with contextlib.ExitStack() as stack:
        if not args.list:
            import PIL.Image  # Check dependency before starting a bridge.
        source = WallOutput(stack) if args.publish else cls(stack, args.sender)
        if args.list:
            for name in source.senders():
                print(name)
            return
        with Bridge(source, args.origin, args.port, args.fps, args.flip, args.publish) as server:
            server.serve()


if __name__ == '__main__':
    try:
        main()
    except KeyboardInterrupt:
        pass
    except ImportError:
        sys.exit('Install the platform-specific bridge dependencies in a virtual environment. See docs/gpu-sharing.md.')
    except (RuntimeError, ValueError, OSError) as exc:
        sys.exit(str(exc))
