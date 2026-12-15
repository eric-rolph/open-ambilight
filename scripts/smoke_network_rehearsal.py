"""Review a synthetic lighting capture and failover drill without contacting devices."""
import argparse
import json
import os
import struct
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('base', nargs='?', default='http://127.0.0.1:5294/')
options = parser.parse_args()


def capture():
    """A tiny Ethernet PCAP with an ArtPollReply, an sACN frame and a sync pulse."""
    reply = bytearray(239)
    reply[:14] = b'Art-Net\0\x00\x21\xc0\x00\x02\x0b'
    reply[44:54] = b'<b>FOH</b>'
    reply[108:114] = b'#0001 '
    reply[173:175] = b'\x01\x80'
    reply[182] = 128

    def acn(size, root, framing):
        payload = bytearray(size)
        payload[:16] = b'\x00\x10\x00\x00ASC-E1.17\x00\x00\x00'
        payload[22] = 7
        for offset, vector in [(16, root), (38, framing)]:
            struct.pack_into('>HI', payload, offset, 0x7000 | (size - offset), vector)
        return payload

    levels = acn(130, 4, 2)
    levels[44:50] = b'Desk A'
    struct.pack_into('>BHBBH', levels, 108, 110, 700, 5, 32, 101)
    levels[115:] = bytes.fromhex('700f02a10000000100050089abcdef')
    sync = acn(49, 8, 1)
    struct.pack_into('>H', sync, 45, 700)
    raw = bytearray(struct.pack('<IHHIIII', 0xa1b2c3d4, 2, 4, 0, 0, 65535, 1))
    for micros, dest, port, payload in [(0, 8, 6454, reply), (1000, 31, 5568, levels), (4200, 31, 5568, sync)]:
        frame = bytearray(42) + payload
        struct.pack_into('>HBBH', frame, 12, 0x0800, 0x45, 0, len(frame) - 14)
        frame[22:24] = b'\x40\x11'
        frame[26:34] = bytes([192, 0, 2, 11 if dest == 8 else 8, 192, 0, 2, dest])
        struct.pack_into('>HHH', frame, 34, port, port, 8 + len(payload))
        raw += struct.pack('<IIII', 0, micros, len(frame), len(frame)) + frame
    return bytes(raw)


def rehearse(page):
    errors, writes = [], []
    origin = urlsplit(options.base).netloc

    def read_only(route):
        request = route.request
        if request.method not in {'GET', 'HEAD'}:
            writes.append(request.url)
            route.abort()
        elif urlsplit(request.url).netloc == origin:
            route.continue_()
        else:
            route.abort()

    page.route('**/*', read_only)
    page.on('pageerror', lambda e: errors.append(e.stack))
    page.set_default_timeout(10000)
    q = page.locator
    page.goto(options.base.rstrip('/') + '/?show=routes', wait_until='domcontentloaded', timeout=40000)
    expect(q('.ur-status')).to_contain_text('74 packets', timeout=20000)
    q('[data-router=rehearse]').click()
    expect(q('#nr-title')).to_be_visible()
    expect(q('#nr-summary')).to_contain_text('5.00 s · Standby')
    q('[data-nr-time="2000"]').click()
    expect(q('#nr-summary')).to_contain_text('Primary still selected')
    q('#nr-incident').select_option('stop')
    expect(q('#nr-summary')).to_contain_text('2.00 s · Standby')
    q('#nr-incident').select_option('both')
    q('[data-nr-time="4500"]').click()
    expect(q('#nr-summary')).to_contain_text('No source')
    q('#nr-priority-b').fill('240')
    expect(q('#nr-report')).to_be_disabled()
    q('#nr-priority-b').fill('100')
    q('[data-nr-time="6500"]').click()
    expect(q('#nr-summary')).to_contain_text('Equal priority')
    q('#nr-priority-b').fill('90')
    q('#nr-incident').select_option('loss')
    q('#nr-time').fill('5000')

    def upload(blob):
        q('#nr-file').set_input_files({'name': 'test.pcap', 'mimeType': 'application/octet-stream', 'buffer': blob})

    upload(b'truncated')
    expect(q('#nr-error')).to_be_visible()
    upload(capture())
    expect(q('#nr-error')).to_be_hidden()
    expect(q('#nr-results')).to_contain_text('<b>FOH</b>')
    expect(q('#nr-results b')).to_have_count(0)
    expect(q('#nr-results')).to_contain_text('1 sACN sync')
    expect(q('#nr-results')).to_contain_text('max wait 3.2 ms')
    expect(q('#nr-coverage')).to_contain_text('1 of 74')
    expect(q('#nr-coverage')).to_contain_text('Desk A · 110')
    for width in (320, 390, 768, 1440):
        page.set_viewport_size({'width': width, 'height': 900})
        for selector in ['#dialog', '#nr', '#nr-plot', '#nr-results', '#nr-coverage']:
            assert q(selector).evaluate('e=>e.scrollWidth <= e.clientWidth+1'), (width, selector)
        if os.getenv('STUDIO_SAMPLE_DIR'):
            directory = Path(os.environ['STUDIO_SAMPLE_DIR'])
            directory.mkdir(parents=True, exist_ok=True)
            q('#dialog').screenshot(path=directory / f'network-{width}.png')
    with page.expect_download() as result:
        q('#nr-report').click()
    report = json.loads(result.value.path().read_text(encoding='utf-8-sig'))
    assert report['mode'] == 'offline' and len(report['comparison']['targets']) == 74
    assert report['simulation']['phases'][2]['state'] == 'standby'
    stream, = report['capture']['streams']
    assert stream['syncRequests'] == 1 and stream['unresolved'] == 0
    assert abs(stream['syncMaxDelay'] - 3.2) < .001
    assert stream['slots'] == 4 and 'payload' not in stream
    q('#nr-clear').click()
    expect(q('#nr-results')).to_be_empty()
    q('#nr-back').click()
    expect(q('.ur-status')).to_contain_text('74 packets')
    expect(q('.ur-row')).to_have_count(5)
    assert not errors and not writes, (errors, writes)
    print('Network rehearsal passed. Tested failover, tie, PCAP, node feedback, sync, route review, '
          'four layouts, report export, reset and draft preservation.')


with sync_playwright() as pw:
    browser = pw.chromium.launch(channel='chrome', headless=True, args=['--mute-audio'])
    try:
        rehearse(browser.new_page(viewport={'width': 1440, 'height': 920}, locale='en-US',
                                  service_workers='block', reduced_motion='reduce'))
    finally:
        browser.close()
