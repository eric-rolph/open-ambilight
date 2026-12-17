"""Exercise a section score and verify saved cue isolation in a fresh offline Chrome session."""
import argparse
import json
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import expect, sync_playwright


def run(page, base, local_model, evidence):
    q = page.locator
    errors, writes, prompts = [], [], []
    page.on('pageerror', lambda error: errors.append(str(error)))

    def restrict(route):
        req = route.request
        if local_model and req.url == 'http://127.0.0.1:5193/api/direct':
            if req.method == 'OPTIONS':
                return route.continue_()
            if req.method == 'POST':
                data = req.post_data_json
                assert data['task'] == 'plan' and data['context'].startswith('Production sections v1\n')
                assert 'Truss 1' not in data['context']
                prompts.append(data)
                return route.continue_()
        if req.method not in ('GET', 'HEAD'):
            writes.append(req.method)
        elif req.url.startswith(base) and '/api/' not in req.url:
            return route.continue_()
        return route.abort()

    def save():
        q('button.project').first.click()
        with page.expect_download() as saved:
            q('#dialog [data-act=save]').click()
        data = json.loads(saved.value.path().read_bytes().decode('utf-8-sig'))
        page.keyboard.press('Escape')
        expect(q('#dialog')).to_be_hidden()
        return data

    def capture(name):
        if evidence:
            evidence.mkdir(parents=True, exist_ok=True)
            page.screenshot(path=evidence / (name + '.png'))

    page.route('**/*', restrict)
    page.route_web_socket('**/*', lambda ws: ws.on_message(lambda _: None))
    page.set_default_timeout(16000)
    page.goto(base + '?show=nightfall&mix=showcase&at=31.3&paused=1', wait_until='domcontentloaded')
    expect(q('#status')).to_contain_text('400 fixtures', timeout=25000)
    original = save()
    page.keyboard.press('Control+k')
    q('#sa-sections').click()
    panel, parts, style = q('#section-desk'), q('#ss-parts button'), q('#ss-style')
    expect(panel).to_be_visible()
    expect(parts).to_have_count(16)
    expect(panel).to_contain_text('4 stems')
    parts.nth(2).click()
    expect(q('#ss-time')).to_contain_text('Cue 7 · 00:30.20')
    expect(q('#ss-meters meter')).to_have_count(4)
    if local_model:
        q('#ss-brief').fill('Open with an intimate candlelit acoustic duet. Give the builds cinematic suspense. '
                            'Make every drop industrial metallic techno. Keep the breakdown untouched. '
                            'Use a playful rainbow for the finale and close in warm candlelight.')
        with page.expect_response('http://127.0.0.1:5193/api/direct', timeout=135000) as reply:
            q('#ss-ask').click()
        print(reply.value.status, reply.value.text()[:420], flush=True)
        assert len(prompts) == 1
        expect(q('#ss-status')).to_contain_text('AI suggestions')
        choices = reply.value.json()['styles']
        for expected, indices in (('velvet', (0, 15)), ('nocturne', (1, 4, 7, 9, 12)),
                                  ('chrome', (2, 5, 10)), ('keep', (8,)), ('candy', (13,))):
            for i in indices:
                assert choices[i] == expected, (i, choices)
        expect(parts.nth(8)).to_contain_text('Keep')
        expect(parts.nth(13)).to_contain_text('Kaleidoscope')
    else:
        expect(q('#ss-ask')).to_have_count(0)
        q('#ss-fill').click()
    for width in (1440, 390, 320):
        page.set_viewport_size({'width': width, 'height': 920 if width > 500 else 745})
        capture(('model-' if local_model else 'desk-') + str(width))
        assert 16 <= q('#ss-strip').bounding_box()['height'] <= 40
        if width > 500:
            expect(style).to_be_in_viewport()
        assert panel.evaluate("d=>d.scrollWidth<=d.clientWidth+1"), width
    page.set_viewport_size({'width': 1440, 'height': 920})
    parts.nth(0).press('Enter')
    q('#ss-merge').click()
    expect(parts).to_have_count(15)
    q('#ss-split').click()
    expect(parts).to_have_count(16)
    q('#ss-end').select_option('1')
    q('#ss-reset').click()
    q('#ss-keep').click()
    expect(q('#ss-stage')).to_be_disabled()
    parts.nth(2).click()
    style.select_option('inferno')
    q('#ss-compare').click()
    expect(q('#fr-passage')).to_have_text('Loop section')
    expect(q('#fr-dmx')).to_be_enabled(timeout=30000)
    expect(q('#fr-images')).to_have_attribute('data-time', '00:31.025')
    capture('comparison')
    q('#fr-passage').click()
    expect(q('#fr-range')).to_contain_text('Loop 00:30.205')
    q('#fr-close').click()
    parts.nth(0).click()
    q('#ss-stage').click()
    step = q('[data-section-step]')
    expect(step).to_have_count(1)
    step.click()
    parts.nth(2).click()
    expect(style).to_have_value('inferno')
    style.select_option('chrome')
    q('#ss-stage').click()
    expect(step).to_have_count(1)
    assert 'chrome' in q('#sa-lines').input_value()
    if q('#sa-ack').is_visible():
        q('#sa-ack').check()
    q('#sa-apply').click()
    if q('#sa-cancel').is_visible():
        q('#sa-cancel').click()
    after = save()
    changed = [i + 1 for i, (a, b) in enumerate(zip(original['cues'], after['cues'])) if a != b]
    assert changed == [7], changed
    assert original['fixtures'] == after['fixtures'] and len(after['cues']) == 32
    q('#undo').click()
    assert save() == original
    q('#redo').click()
    assert save() == after
    assert not errors and not writes, (errors, writes)
    print('PASS 16 sections, 4 stems, responsive layouts, comparison, cue 7 only, undo and redo.')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('base', nargs='?', default='http://127.0.0.1:5264/')
    parser.add_argument('--local-model', action='store_true',
                        help='Start Studio and the Director on loopback and test with a loaded LM Studio model.')
    parser.add_argument('--evidence', type=Path)
    args = parser.parse_args()
    base = 'http://127.0.0.1:5191/' if args.local_model else args.base.rstrip('/') + '/'
    url = urlsplit(base)
    if (not __debug__ or url.scheme not in ('http', 'https')
            or url.hostname not in ('127.0.0.1', '::1', 'localhost') and base != 'https://eric-rolph.github.io/open-ambilight/'):
        parser.error('Use the published Studio or a loopback preview with Python assertions enabled.')
    from contextlib import ExitStack
    with ExitStack() as resources:
        if args.local_model:
            import threading
            from functools import partial
            from http.server import ThreadingHTTPServer
            from smoke_direction import Server
            import ai_director
            server = resources.enter_context(ThreadingHTTPServer(('127.0.0.1', 5191), partial(Server, directory='dist')))
            threading.Thread(target=server.serve_forever, daemon=True).start()
            resources.callback(server.shutdown)
            director = resources.enter_context(ai_director.serve())
            resources.callback(director.shutdown)
        pw = resources.enter_context(sync_playwright())
        browser = pw.chromium.launch(channel='chrome', headless=True, args=['--mute-audio'])
        try:
            run(browser.new_page(viewport={'width': 1440, 'height': 920}, service_workers='block',
                                 reduced_motion='reduce', locale='en-US'), base, args.local_model, args.evidence)
        finally:
            browser.close()
