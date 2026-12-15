"""Deterministic stage + wall review in a clean browser. No model or devices required."""

import json
import sys

from playwright.sync_api import expect, sync_playwright


def exercise(page, url, wall):
    q = page.locator
    query = 'walls.html?panel=signals&at=42' if wall else '?show=nightfall&mix=redrocks&panel=signals&at=42'
    page.goto(url.rstrip('/') + '/' + query, wait_until='domcontentloaded', timeout=60000)
    expect(q('#sig-keys')).to_be_visible(timeout=30000)

    def save():
        with page.expect_download() as pending:
            q('#sig-save').click()
        return json.loads(pending.value.path().read_bytes())

    q('#sig-keys').click()
    q('#gest-new').click()
    expect(q('#gest-editor')).to_be_visible()
    take = save()['take']
    assert len(take['tracks']) >= 2
    for track in take['tracks']:
        track['keys'] = [
            dict(time=t, value=v, mix=0.8, ease='linear')
            for t, v in [(42, 25), (42.1, 80), (42.2, 25), (44, 45)]
        ]
    q('#gest-file').set_input_files(
        dict(name='keys.json', mimeType='application/json', buffer=json.dumps(take).encode())
    )
    expect(q('#gest-status')).to_contain_text('Take loaded')
    original = save()
    assert original['take'] == take
    q('#sig-refine').click()
    q('#refine-brief').fill('Smooth this 60% and shift it 80 ms earlier')
    q('#refine-offline').click()
    expect(q('[data-adjust="strength"]')).to_have_value('100')
    expect(q('[data-adjust="smooth"]')).to_have_value('60')
    expect(q('[data-adjust="shift"]')).to_have_value('-80')
    q('#sig-monitor').click()
    q('#refine-play').click()
    expect(q('#refine-play')).to_have_text('Pause')
    q('#refine-before').click()
    q('#refine-after').click()
    q('#refine-play').click()
    assert save() == original
    q('#refine-apply').click()
    revised = save()
    assert revised['take']['tracks'][1:] == take['tracks'][1:]
    assert revised['take']['tracks'][0]['keys'][1]['time'] == 42.02
    assert revised['take']['tracks'][0]['keys'][1]['value'] < 80
    q('#gest-undo').click()
    assert save() == original
    q('#sig-refine').click()
    q('#refine-all').click()
    q('[data-tip="0"]').click()
    q('#refine-back').click()
    assert save() == original

    q('#sig-design').click()
    q('#design-mode').select_option('revise')
    q('[data-lock="0"]').check()
    q('#design-brief').fill('Route 1 slower')
    q('#design-local').click()
    expect(q('#design-message')).to_contain_text('locked')
    q('#design-brief').fill('Route 2 slower with a 1.2 second release')
    q('#design-local').click()
    expect(q('[data-field="release"]')).to_have_value('1200')
    q('#design-apply').click()
    applied = save()
    assert applied['lanes'][0] == original['lanes'][0]
    assert applied['lanes'][1]['release'] == 1200
    q('#sig-undo').click()
    assert save() == original

    q('#sig-design').click()
    q('#design-mode').select_option('replace')
    q('#design-brief').fill(
        'Audience applause via OSC controls intensity from 20 to 90%.\n'
        'Kick times audience applause shifts hue from -120 to 120 degrees.'
    )
    q('#design-local').click()
    expect(q('#design-warning')).to_contain_text('OSC')
    q('#design-audition').click()
    expect(q('#sig-state')).to_have_text('Auditioning draft')
    q('[data-sim="osc"]').check()
    q('[data-sim="kick"]').check()
    expect(q('.rehearsal-meter output').first).to_have_text('66%', timeout=7000)
    expect(q('.rehearsal-meter output').last).to_have_text('-19°', timeout=7000)
    assert save() == original
    q('#sig-rehearsal-stop').click()
    expect(q('#sig-rehearsal')).to_be_hidden()
    q('#design-audition').click()
    expect(q('[data-sim="osc"]')).not_to_be_checked()
    q('[data-field="release"]').first.fill('320')
    q('[data-field="release"]').first.press('Tab')
    expect(q('#sig-rehearsal')).to_be_hidden()
    q('#design-audition').click()
    q('#sig-bypass').click()
    expect(q('#sig-rehearsal')).to_be_hidden()
    assert save() == original
    q('#sig-bypass').click()

    q('#sig-keys').click()
    q('#sig-refine').click()
    for w in [320, 390, 900, 1040, 1280]:
        page.set_viewport_size(dict(width=w, height=805))
        assert q('.take-refiner').evaluate('e=>e.scrollWidth<=e.clientWidth+1'), w
    print(
        'Wall' if wall else 'Stage',
        '· compare, save, undo, locked route, revision, simulated OSC × kick, mobile',
    )


def publisher_check(page, base):
    # Intercept the entire bridge in Chrome. No Spout sender is opened here.
    q = page.locator
    frames = []

    def capture(route):
        req = route.request
        head = {
            'Access-Control-Allow-Origin': '*',
            'Access-Control-Allow-Headers': 'Content-Type, Authorization',
            'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        }
        if req.method == 'OPTIONS':
            route.fulfill(status=204, headers=head)
        elif req.url.endswith('/info'):
            route.fulfill(
                headers=head,
                json=dict(
                    direction='publish', system='Spout', protocol=1, fps=10, name='OA-wall-1234567890ab'
                ),
            )
        else:
            if req.url.endswith('/publish'):
                frames.append(req.post_data_buffer)
            route.fulfill(status=200, headers=head)

    page.route('http://127.0.0.1:39996/v1/**', capture)
    page.goto(
        base.rstrip('/') + '/walls.html?panel=sources&at=42', wait_until='domcontentloaded', timeout=60000
    )
    q('#gpuOutput summary').click()
    q('#gpuPublishCode').fill('39996.' + 'z' * 32)
    q('#gpuStart').click()
    expect(q('#gpuPublishState')).to_contain_text('OA-wall-')
    q('#signalsTab').click()
    q('#sig-design').click()
    q('#design-brief').fill('Audience via OSC controls intensity from 0 to 100%.')
    q('#design-local').click()

    def three():
        start = len(frames)
        for _ in range(60):
            if len(frames) >= start + 4:
                return frames[-3:]
            page.wait_for_timeout(100)
        raise AssertionError((len(frames), q('#gpuPublishState').inner_text()))

    # GPU readback can vary by an occasional least-significant pixel. Compare
    # decoded channels in that case, rather than treating JPEG hashes as pixels.
    def same(first, other):
        if first == other:
            return True
        from io import BytesIO
        from PIL import Image, ImageChops, ImageStat

        with Image.open(BytesIO(first)) as a, Image.open(BytesIO(other)) as b:
            diff = ImageChops.difference(a.convert('RGB'), b.convert('RGB'))
            return max(ImageStat.Stat(diff).mean) < 0.025 and max(hi for _, hi in diff.getextrema()) < 16

    baseline = three()
    assert all(same(baseline[0], image) for image in baseline), 'Paused wall changed'
    q('#design-audition').click()
    q('#sig-monitor').click()
    before = q('#video').screenshot()
    q('[data-sim="osc"]').check()
    q('.rehearsal-inputs input[type="range"]').press('Home')
    expect(q('.rehearsal-meter output').first).to_have_text('0%')
    assert q('#video').screenshot() != before, 'Preview remained unchanged'
    assert all(same(baseline[0], image) for image in three()), 'Simulated source reached the publisher'
    q('#sig-monitor').click()
    q('#design-apply').click()
    assert all(same(baseline[0], image) for image in three()), 'Applying saved a simulated signal'
    q('#gpuStop').click()
    print('Wall · committed publisher pixels match before, during and after simulated zero intensity')


if __name__ == '__main__':
    if not __debug__:
        raise SystemExit('Assertions required.')
    with sync_playwright() as pw:
        with pw.chromium.launch(channel='chrome', headless=True, args=['--mute-audio']) as browser:
            for wall in (False, True):
                page = browser.new_page(
                    viewport=dict(width=1440, height=960), service_workers='block', reduced_motion='reduce'
                )
                errors = []
                page.on('pageerror', lambda e: errors.append(str(e)))

                def guard(route):
                    if 'static.cloudflareinsights.com' in route.request.url:
                        return route.abort()
                    if route.request.method not in ('GET', 'HEAD'):
                        errors.append(route.request.url)
                        return route.abort()
                    route.continue_()

                page.route('**/*', guard)
                exercise(page, sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:5191/', wall)
                assert not errors, errors
                page.close()
            base = sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:5191/'
            if base.startswith('http://127.0.0.1:'):
                with browser.new_page(
                    viewport=dict(width=1440, height=960), service_workers='block', reduced_motion='reduce'
                ) as output:
                    output.on('pageerror', lambda e: errors.append(str(e)))
                    output.route('**/*', guard)
                    publisher_check(output, base)
                    assert not errors, errors
