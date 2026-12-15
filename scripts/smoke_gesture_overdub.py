"""Exercise bounded gesture passes against both song transports in isolated Chrome."""
import json
import sys

from playwright.sync_api import expect, sync_playwright


def exercise(page, url, surface):
    wall = surface == 'wall'
    query = 'walls.html?panel=signals&at=42' if wall else '?show=nightfall&mix=redrocks&panel=signals&at=42'
    page.goto(url.rstrip('/') + '/' + query, wait_until='domcontentloaded', timeout=60000)
    page.set_default_timeout(12000)
    q = page.locator
    q('#sig-keys').click()
    q('#gest-new').click()
    expect(q('#gest-editor')).to_be_visible()

    def saved():
        with page.expect_download() as dl:
            q('#gest-save').click()
        return json.loads(dl.value.path().read_bytes())

    original = saved()
    q('#gest-pass summary').click()
    pad = q('#sig-pad')
    pad.scroll_into_view_if_needed()
    b = pad.bounding_box()

    for mode in ('punch', 'overdub'):
        q('#gest-mode').select_option(mode)
        q('#gest-input').select_option('0')
        q('#gest-in').fill('42')
        q('#gest-out').fill('43.5')
        q('#gest-lead').select_option('1')
        q('#gest-blend').select_option('260')
        q('#gest-begin').click()
        expect(q('#gest-record')).to_have_attribute('aria-pressed', 'true')
        page.mouse.move(b['x'] + .8 * b['width'], b['y'] + .55 * b['height'])
        page.mouse.down()
        page.wait_for_timeout(680)
        page.mouse.move(b['x'] + .35 * b['width'], b['y'] + .3 * b['height'])
        page.wait_for_timeout(400)
        page.mouse.up()
        expect(q('#gest-record')).to_have_attribute('aria-pressed', 'false')
        expect(q('#gest-play')).to_have_text('Play')
        captured = saved()
        assert captured != original, q('#gest-status').inner_text()
        if mode == 'punch':
            assert captured['tracks'][1:] == original['tracks'][1:]
            keys = captured['tracks'][0]['keys']
            assert keys[-1] == original['tracks'][0]['keys'][-1]
            assert keys[0] == original['tracks'][0]['keys'][0]
            assert all(k['mix'] == 0 for k in keys if k['time'] < 42 or k['time'] >= 43.5)
        else:
            assert captured['tracks'][:-1] == original['tracks']
            keys = captured['tracks'][-1]['keys']
            assert keys[0]['time'] == 42 and keys[-1]['time'] == 43.5
        assert any(k['mix'] > .5 for k in keys)
        assert next(k for k in keys if k['time'] == 42)['mix'] == 0
        assert max(k['mix'] for k in keys if k['time'] == 43.5) == 0
        q('#gest-undo').click()
        assert saved() == original

    # Cancel in the count-in and check no partial edit is left.
    q('#gest-lead').select_option('8')
    q('#gest-begin').click()
    expect(q('#gest-record')).to_have_attribute('aria-pressed', 'true')
    q('#gest-record').click()
    expect(q('#gest-status')).to_contain_text('Original take kept')
    assert saved() == original
    if q('#gest-play').inner_text() == 'Pause':
        q('#gest-play').click()
    expect(q('#gest-play')).to_have_text('Play')

    q('#gest-mode').select_option('replace')
    q('#gest-grid').select_option('4')
    q('#gest-add').click()
    q('#gest-time').fill('43.5')
    q('#gest-time').press('Tab')
    snapped = float(q('#gest-time').input_value())
    assert 0 < abs(snapped - 43.5) < .075, snapped
    for width in (320, 390, 1080, 1440):
        page.set_viewport_size(dict(width=width, height=960))
        assert q('.gestures').evaluate('e=>e.scrollWidth<=e.clientWidth+1'), width
    print(f'Pass · {surface}, punch, overdub, undo, cancel, 43.5 s snapped to {snapped} s', flush=True)


if __name__ == '__main__':
    if not __debug__:
        raise SystemExit('Assertions required.')
    with sync_playwright() as pw:
        with pw.chromium.launch(channel='chrome', headless=True, args=['--mute-audio']) as browser:
            for surface in ('wall', 'stage'):
                page = browser.new_page(viewport=dict(width=1440, height=960), service_workers='block',
                                        reduced_motion='reduce')
                errors = []
                page.on('pageerror', lambda e: errors.append(str(e)))

                def read_only(route):
                    if route.request.method not in ('GET', 'HEAD'):
                        errors.append(route.request.url)
                        return route.abort()
                    if 'static.cloudflareinsights.com' in route.request.url:
                        return route.abort()
                    route.continue_()

                page.route('**/*', read_only)
                exercise(page, sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:5191/', surface)
                assert not errors, errors
                page.close()
