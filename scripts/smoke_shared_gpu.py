"""Rehearse Wall Studio with a generated two-color Windows Spout sender."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import contextlib
import io
import re
from pathlib import Path
import subprocess
import sys
import time
from urllib.parse import urlsplit
from urllib.request import Request, ProxyHandler, build_opener

from PIL import Image
from playwright.sync_api import expect, sync_playwright


@contextlib.contextmanager
def process(python, *args):
    script = Path(__file__).with_name('shared_gpu.py')
    child = subprocess.Popen([python, '-I', str(script), *args], stdout=subprocess.PIPE, text=True)
    try:
        yield child
    finally:
        if child.poll() is None:
            child.terminate()
        child.wait(timeout=8)
        child.stdout.close()


def check_output(page, python, origin, receive_code):
    q = page.locator
    q('#gpuOutput summary').click()
    q('#gpuPublishCode').fill(receive_code)
    q('#gpuStart').click()
    expect(q('#gpuPublishState')).to_contain_text('code for publishing')
    expect(q('#gpuStop')).to_be_hidden()
    with process(python, '--publish', '--origin', origin) as publisher:
        code = publisher.stdout.readline().strip().split()[-1]
        assert code != receive_code
        q('#gpuPublishCode').fill(code)
        q('#gpuStart').click()
        expect(q('#gpuPublishCode')).to_have_value('')
        expect(q('#gpuPublishState')).to_contain_text('OA-wall-', timeout=16000)
        name = re.search(r'OA-wall-[0-9a-f]{12}', q('#gpuPublishState').inner_text()).group()
        assert code not in page.content()
        with process(python, '--sender', name, '--origin', origin) as probe:
            # Continue servicing Playwright's network interception while GL initializes.
            with ThreadPoolExecutor(max_workers=1) as executor:
                first = executor.submit(probe.stdout.readline)
                deadline = time.monotonic() + 12
                while not first.done() and time.monotonic() < deadline:
                    page.wait_for_timeout(50)
                if not first.done():
                    probe.terminate()
                    raise AssertionError('Native receiver did not start.')
                port, token = first.result().strip().split()[-1].split('.')
            http = build_opener(ProxyHandler({}))
            req = Request(f'http://127.0.0.1:{int(port)}/v1/frame',
                          headers={'Origin': origin, 'Authorization': 'Bearer ' + token})

            def check(black):
                end = time.monotonic() + 20
                result = None
                while time.monotonic() < end:
                    page.wait_for_timeout(100)
                    assert publisher.poll() is None, q('#gpuPublishState').inner_text()
                    with http.open(req, timeout=3) as response:
                        if response.status == 204:
                            continue
                        with Image.open(io.BytesIO(response.read())) as frame:
                            assert frame.size == (1280, 640)
                            result = max(high for low, high in frame.getextrema())
                            if (black and result <= 4) or (not black and result > 80):
                                return
                raise AssertionError(('Native wall output', 'black' if black else 'lit', result))

            check(False)
            q('#black').click()
            check(True)  # Includes the corner occupied by the red Stop button in the browser.
            q('#black').click()
            check(False)
            q('#gpuStop').click()
            expect(q('#gpuStop')).to_be_hidden()
            page.wait_for_timeout(500)
            assert publisher.wait(timeout=8) == 0
    print('Pass · Spout · 1280 × 640 · clean wall, cut, restore, native shutdown')


def run(url, python):
    source = urlsplit(url)
    if source.scheme != 'http' or source.hostname not in ('localhost', '127.0.0.1'):
        raise ValueError('Use an HTTP localhost Wall Studio build for this test.')
    with process(python, '--test-sender') as sender:
        info = sender.stdout.readline().strip().split()
        assert info[:2] == ['Test', 'sender']
        name = info[2]
        assert name.startswith('OA-check-')
        with process(python, '--sender', name, '--origin', source.scheme + '://' + source.netloc) as receiver:
            code = receiver.stdout.readline().strip().split()[-1]
            port = int(code.split('.')[0])
            base = f'http://127.0.0.1:{port}/v1/'
            with sync_playwright() as pw:
                br = pw.chromium.launch(channel='chrome', headless=True, args=['--mute-audio'])
                page = br.new_page(service_workers='block')
                page.set_default_timeout(16000)
                errors, pulls = [], []
                page.on('pageerror', lambda e: errors.append(str(e)))

                def track(req):
                    if req.method not in ('GET', 'HEAD', 'OPTIONS') and not (
                        req.method == 'POST' and urlsplit(req.url).path in ('/v1/publish', '/v1/stop')
                    ):
                        errors.append('Unexpected request method')
                    if req.url == base + 'frame':
                        pulls.append(time.monotonic())
                page.on('request', track)
                page.route(re.compile(r'^https?://(?!(?:127\.0\.0\.1|localhost)(?::\d+)?/)'), lambda route: route.abort())
                q = page.locator
                page.goto(url.rstrip('/') + '/walls.html?panel=sources', wait_until='domcontentloaded', timeout=45000)
                q('#gpuInput summary').click()
                q('#gpuOutput summary').click()
                assert not pulls
                for width in (390, 1320):
                    page.set_viewport_size(dict(width=width, height=900))
                    assert q('#sharedGpu').evaluate('e => e.scrollWidth <= e.clientWidth + 1')

                q('#gpuOutput summary').click()

                def preview():
                    q('#gpuCode').fill(code)
                    q('#gpuPreview').click()
                    expect(q('#gpuCode')).to_have_value('')
                    expect(q('#gpuState')).to_contain_text('640 × 360')
                    expect(q('#take')).to_be_enabled()
                    page.wait_for_function("document.querySelector('#monitor video')?.currentTime > .25")
                    assert code not in page.content()

                preview()
                expect(q('#onair')).to_have_text('Generator on wall')
                colors = q('#monitor video').evaluate("""v => {
                  const ctx = document.createElement('canvas').getContext('2d');
                  ctx.drawImage(v,0,0,100,50);
                  return [10,90].map(x=>Array.from(ctx.getImageData(x,10,1,1).data));
                }""")
                for actual, expected in zip(colors, [(25, 197, 212), (226, 58, 119)]):
                    assert max(abs(a-b) for a,b in zip(actual, expected)) < 10, colors
                q('#take').click()
                expect(q('#onair')).to_contain_text('Spout')
                transfer = q('#gpuState').inner_text()
                page.evaluate("window.sharedTrack = document.querySelector('#monitor video').srcObject.getVideoTracks()[0]")
                q('#clear').click()
                expect(q('#gpuState')).to_have_text('Disconnected')
                assert page.evaluate("sharedTrack.readyState") == 'ended'
                page.wait_for_timeout(200)
                idle = len(pulls)
                page.wait_for_timeout(400)
                assert len(pulls) == idle and idle >= 5
                preview()
                sender.terminate()
                sender.wait(timeout=8)
                expect(q('#clips button')).to_have_count(0)
                expect(q('#gpuState')).to_have_text('Disconnected')
                check_output(page, python, source.scheme + '://' + source.netloc, code)
                assert not errors, errors
                br.close()
                print('Pass ·', transfer, '· RGB preview, Take, release, sender loss, mobile fit')


if __name__ == '__main__':
    if not __debug__:
        raise SystemExit('Tests require assertions.')
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('url')
    parser.add_argument('--python', default=sys.executable, help='Path to the isolated bridge interpreter.')
    args = parser.parse_args()
    run(args.url, args.python)
