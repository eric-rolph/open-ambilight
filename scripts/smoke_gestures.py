"""Record and edit Stage and Wall gestures against the song in a fresh Chrome context.

python scripts/smoke_gestures.py http://127.0.0.1:5191/
"""
import json
import sys

from playwright.sync_api import expect, sync_playwright


def exercise(page, url, surface):
    q = page.locator
    wall = surface == 'wall'
    query = 'walls.html?panel=signals&at=42' if wall else '?show=nightfall&mix=redrocks&panel=signals&at=42'
    page.goto(url.rstrip('/') + '/' + query, wait_until='domcontentloaded', timeout=60000)
    expect(q('#gest-record')).to_be_visible(timeout=30000)

    def save():
        with page.expect_download() as pending:
            q('#gest-save').click()
        return json.loads(pending.value.path().read_bytes())

    def change(id_, value):
        field = q('#gest-' + id_)
        field.fill(str(value))
        field.press('Tab')

    def open_take(data):
        q('#gest-file').set_input_files(dict(
            name='Take.json', mimeType='application/json', buffer=json.dumps(data).encode()))

    # Record actual pointer movements, not a synthetic take or MIDI device.
    q('#sig-preset').select_option('0')
    expect(q('#sig-pad')).to_be_visible()
    if not wall:
        q('#sig-zone').select_option('truss')
    q('#gest-record').click()
    expect(q('#gest-record')).to_have_attribute('aria-pressed', 'true')
    if q('#gest-play').inner_text() == 'Play':
        q('#gest-play').click()
    expect(q('#gest-play')).to_have_text('Pause')
    pad = q('#sig-pad')
    pad.scroll_into_view_if_needed()
    b = pad.bounding_box()

    def move(x, y):
        page.mouse.move(b['x'] + x * b['width'], b['y'] + y * b['height'])

    move(.1, .7)
    page.mouse.down()
    for x, y in [(.1, .7), (.8, .2), (.4, .8), (.9, .3)]:
        move(x, y)
        page.wait_for_timeout(180)
    page.mouse.up()
    page.wait_for_timeout(260)
    q('#gest-play').click()
    expect(q('#gest-play')).to_have_text('Play')
    expect(q('#gest-record')).to_have_attribute('aria-pressed', 'false')
    expect(q('#gest-replay')).to_have_attribute('aria-pressed', 'true')
    q('#sig-keys').click()
    expect(q('#gest-canvas')).to_be_visible()
    original = save()
    assert original['surface'] == surface and original['schema'] == 'open-ambilight/gestures-1'
    first = original['tracks'][0]
    assert first['lane']['zone'] == ('all' if wall else 'truss')
    keys = first['keys']
    assert len(keys) >= 4 and keys[-1]['time'] > keys[0]['time']
    assert max(k['mix'] for k in keys) > .5
    values = [k['value'] for k in keys if k['mix'] > .5]
    assert max(values) - min(values) > 50, values
    assert all(a['time'] < b['time'] for a, b in zip(keys, keys[1:]))
    q('#gest-audition').click()
    expect(q('#gest-play')).to_have_text('Pause')
    expect(q('#gest-play')).to_have_text('Play', timeout=12000)
    q('#gest-active').click()
    assert not save()['tracks'][0]['lane']['on']
    q('#gest-undo').click()
    assert save() == original
    q('#gest-start').click()
    q('#gest-next').click()
    expect(q('#gest-time')).to_have_value(str(keys[1]['time']).removesuffix('.0'))
    change('value', 71.125)
    change('mix', 65)
    q('#gest-ease').select_option('arc')
    revised = save()
    assert revised['tracks'][0]['keys'][1] == {
        'time': keys[1]['time'], 'value': 71.125, 'mix': .65, 'ease': 'arc'}
    assert revised['tracks'][1:] == original['tracks'][1:]
    q('#gest-delete').click()
    assert len(save()['tracks'][0]['keys']) == len(keys) - 1
    q('#gest-undo').click()
    assert save() == revised
    q('#gest-redo').click()
    assert len(save()['tracks'][0]['keys']) == len(keys) - 1

    # A hand-drawn take tests the empty time axis, seek, insertion, dragging and undo.
    q('#gest-new').click()
    expect(q('#gest-count')).to_have_text('Key 1 / 2')
    q('#gest-seek').press('Home')
    expect(q('#gest-clock')).to_have_text('0:00.000')
    q('#gest-seek').press('PageUp')
    expect(q('#gest-clock')).not_to_have_text('0:00.000')
    q('#gest-add').click()
    expect(q('#gest-count')).to_have_text('Key 2 / 3')
    change('time', 6)
    expect(q('#gest-time')).to_have_value('6')
    q('#gest-undo').click()
    q('#gest-undo').click()
    blank = save()
    canvas = q('#gest-canvas')
    canvas.scroll_into_view_if_needed()
    b = canvas.bounding_box()
    move(.5, .4)
    page.mouse.dblclick(b['x'] + b['width'] * .5, b['y'] + b['height'] * .4)
    expect(q('#gest-count')).to_have_text('Key 2 / 3')
    drawn = save()
    mid = drawn['tracks'][0]['keys'][1]
    assert mid['mix'] == 1
    move(.5, .4)
    page.mouse.down()
    move(.6, .65)
    page.mouse.up()
    late = save()['tracks'][0]['keys'][1]
    assert late['time'] > mid['time'] and late['value'] < mid['value']
    q('#gest-undo').click()
    assert save() == drawn
    q('#gest-undo').click()
    assert save() == blank

    open_take(revised)
    expect(q('#gest-status')).to_contain_text('Take loaded')
    assert save() == revised
    bad = {**original, 'surface': 'stage' if wall else 'wall'}
    open_take(bad)
    expect(q('#gest-status')).to_contain_text('Choose a gesture take')
    assert save() == revised
    for width in (390, 320, 1440):
        page.set_viewport_size(dict(width=width, height=960))
        assert q('.gestures').evaluate('e=>e.scrollWidth <= e.clientWidth + 1'), width
    q('#sig-hide').click()
    expect(q('#gest-canvas')).to_be_hidden()
    expect(q('#gest-replay')).to_have_attribute('aria-pressed', 'false')
    q('#gest-replay').click()
    expect(q('#gest-replay')).to_have_attribute('aria-pressed', 'true')
    q('#sig-close').click()
    expect(q('.sig')).to_have_count(0)
    q('#signalsTab' if wall else '#right [data-act=signals]').click()
    q('#sig-keys').click()
    assert save() == revised
    print(f'Pass · {surface}, {len(keys)} keys, audition, mute, edit, scrub, drag, undo, reload and remount', flush=True)


if __name__ == '__main__':
    if not __debug__:
        raise SystemExit('Assertions required.')
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel='chrome', headless=True, args=['--mute-audio'])
        for surface in ('wall', 'stage'):
            page = browser.new_page(viewport=dict(width=1440, height=960), reduced_motion='reduce',
                                    service_workers='block')
            page.set_default_timeout(12000)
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
        browser.close()
