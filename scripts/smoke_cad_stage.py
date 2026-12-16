"""Rehearse a 24-head MVR move in Nightfall with real and unavailable WebGL.

Run with Chrome, Python Playwright and Pillow against a built Studio preview.
Set OA_SHOTS to a private folder to retain the visual checks. The test generates
its drawings from the bundled demo and blocks network writes and live connections.
"""

import argparse
from io import BytesIO
import json
import os
from pathlib import Path
import re
from urllib.parse import urlsplit

from PIL import Image, ImageChops, ImageStat
from playwright.sync_api import expect, sync_playwright

from smoke_cad_pairing import revise


def lower_heads(original):
    # Lower one complete row without changing IDs, programming or DMX routing.
    # The exaggerated move makes a duplicated image on the right detectable.
    def edit(root):
        root.remove(root.find('UserData'))
        heads = root.findall('.//Fixture')[:24]
        assert len(heads) == 24
        for fixture in heads:
            assert fixture.get('name').startswith('Truss 1 ')
            matrix = fixture.find('Matrix')
            xyz, z = matrix.text.rsplit(',', 1)
            matrix.text = xyz + ',' + str(float(z.rstrip('}')) - 3000) + '}'

    return revise(original, edit)


def picture(canvas):
    # The composited frame survives presentation even without preserveDrawingBuffer.
    expect(canvas).to_be_visible()
    assert canvas.evaluate("""el => {
        const gl = el.getContext('webgl2');
        return gl && !gl.isContextLost() && gl.getError() === gl.NO_ERROR;
    }""")
    # Force the canvas clear of the dialog's sticky header/footer. A locator
    # may count as visible while another part of the dialog occludes it.
    canvas.evaluate("el => el.scrollIntoView({block:'center', behavior:'instant'})")
    rgb = Image.open(BytesIO(canvas.screenshot())).convert('RGB')
    assert rgb.width >= 100 and rgb.height >= 60, rgb.size
    crop = rgb.crop((5, 5, rgb.width - 5, rgb.height - 5))
    assert max(ImageStat.Stat(crop).stddev) > 5, 'Blank or flat stage'
    return crop.resize((160, 100), Image.Resampling.BOX)


def difference(a, b):
    return max(ImageStat.Stat(ImageChops.difference(a, b)).mean)


def run(page, base, gpu):
    q = page.locator
    errors = []
    page.set_default_timeout(30000)
    page.on('pageerror', lambda error: errors.append(str(error)))

    def restrict(route):
        req = route.request
        if req.method not in ('GET', 'HEAD'):
            errors.append(req.method)
        elif req.url.startswith(base) and '/api/' not in req.url:
            return route.continue_()
        return route.abort()

    page.context.route('**/*', restrict)
    page.context.route_web_socket('**/*', lambda ws: ws.on_message(lambda _: None))

    def download(menu, action):
        q(menu).first.click()
        with page.expect_download() as saved:
            q(f'#dialog [data-act={action}]').click()
        page.keyboard.press('Escape')
        expect(q('#dialog')).to_be_hidden()
        return saved.value.path().read_bytes()

    def save_pair(name):
        with page.expect_download() as pending:
            q('#mi-save-pair').click()
        data = pending.value.path().read_bytes()
        card = Image.open(BytesIO(data)).convert('RGB')
        assert card.size == (1360, 700)
        panels = []
        for x in (32, 688):
            image = card.crop((x, 158, x + 640, 558))
            assert max(ImageStat.Stat(image).stddev) > 5, 'Blank GPU capture'
            panels.append(image)
        assert difference(*panels) > .1
        if folder := os.environ.get('OA_SHOTS'):
            Path(folder).mkdir(parents=True, exist_ok=True)
            (Path(folder) / f'pair-{name}.png').write_bytes(data)
        return data

    def mvr(name, data):
        return dict(name=name, mimeType='application/zip', buffer=data)

    def capture(name):
        if folder := os.environ.get('OA_SHOTS'):
            Path(folder).mkdir(parents=True, exist_ok=True)
            q('#mi-stage-before').evaluate("el => el.scrollIntoView({block:'center'})")
            page.screenshot(path=Path(folder) / f'cad-stage-{name}.png')

    page.goto(base + '?show=nightfall&mix=redrocks', wait_until='domcontentloaded', timeout=60000)
    q('button.project').wait_for()
    if q('#play').get_attribute('title').startswith('Pause'):
        q('#play').click()
    before = download('button.project', 'save')
    show = json.loads(before)
    assert len(show['fixtures']) == 400 and len(show['cues']) == 32
    original = download('[data-act=files]:visible', 'exportMvr')
    page.keyboard.press('/')
    q('.sm-search input').fill('CAD revision')
    with page.expect_file_chooser() as picker:
        q('.sm-search input').press('Enter')
    picker.value.set_files(mvr('Lower heads.mvr', lower_heads(original)))
    q('#mi-base').set_input_files(mvr('Original.mvr', original))
    expect(q('#mi-ancestor')).to_contain_text('Original.mvr', timeout=25000)
    expect(q('#mi-summary')).to_contain_text('400 verified fixtures · 24 to update')
    cue, step = q('#mi-cue'), q('#mi-step')
    if gpu:
        q('#mi-jump-stage').press('Enter')
        expect(cue).to_be_focused()
        expect(q('#mi-view-stage')).to_have_attribute('aria-pressed', 'true')
        q('#mi-view-plot').press('Enter')
    else:
        q('#mi-impact').click()
    seconds = q('#mi-seconds')
    stage, plot = q('#mi-view-stage'), q('#mi-view-plot')
    camera = q('#mi-camera')
    left, right = q('#mi-stage-before'), q('#mi-stage-after')
    cue.select_option('main/6')
    q('#mi-start').click()
    expect(q('#mi-signal')).to_contain_text('Nightfall analysis', timeout=25000)
    expect(step).to_be_enabled()
    expect(seconds).to_have_text('+0.000 s')

    def stamp(i, age):
        expect(seconds).to_have_text(f'+{age:.3f} s')
        expected = show['cues'][i]['time'] + age
        page.wait_for_function("""t => ['before','after'].every(side => {
            const canvas = document.querySelector('#mi-stage-' + side);
            return canvas && Math.abs(parseFloat(canvas.dataset.seconds) - t) < 0.00051;
        })""", arg=expected)
        assert left.get_attribute('data-seconds') == right.get_attribute('data-seconds')

    def number(selector, value):
        item = q(selector)
        item.fill(str(value))
        item.press('Tab')
        expect(item).to_have_value(str(value))

    def plots():
        expect(plot).to_have_attribute('aria-pressed', 'true')
        expect(stage).to_have_attribute('aria-pressed', 'false')
        for selector in ['#mi-before', '#mi-after']:
            expect(q(selector)).to_be_visible()
        expect(left).to_be_hidden()
        expect(right).to_be_hidden()

    def fallback():
        expect(q('#mi-view-status')).to_contain_text(re.compile('WebGL|GPU|graphics', re.I), timeout=15000)
        plots()
        expect(step).to_be_enabled()
        age = float(seconds.inner_text().split()[0])
        step.click()
        expect(seconds).to_have_text(f'+{age + .025:.3f} s')

    plots()
    stage.press('Enter')
    if not gpu:
        fallback()
        print('PASS unavailable WebGL left both plots and the transport usable')
    else:
        expect(stage).to_have_attribute('aria-pressed', 'true')
        expect(plot).to_have_attribute('aria-pressed', 'false')
        expect(camera).to_have_value('front')
        stamp(6, 0)
        a, b = picture(left), picture(right)
        change = difference(a, b)
        assert change > .2, ('Proposed rig looks identical', change)
        capture('front')
        wall = q('#mi-wall')
        expect(wall).not_to_be_checked()
        wall.check()
        expect(q('#mi-wall-source')).to_contain_text(re.compile('Demo wall|Programmed matrix'))
        with_wall = picture(left), picture(right)
        assert min(difference(x,y) for x,y in zip((a,b), with_wall)) > .1
        stamp(6, 0)
        capture('wall')
        design = save_pair('wall')
        aim = q('#mi-aim')
        expect(aim).to_have_value('design')
        expect(q('#mi-aim-note')).to_contain_text('simulated audience sweeps')
        delta = q('#mi-delta').inner_text()
        aim.select_option('motor')
        expect(q('#mi-aim-note')).to_contain_text('simulated motor targets')
        stamp(6, 0)
        assert q('#mi-delta').inner_text() == delta
        motors = save_pair('dmx')
        def pixels(data):
            return Image.open(BytesIO(data)).convert('RGB').crop((32, 158, 1328, 558))
        assert difference(pixels(design), pixels(motors)) > 1
        aim.select_option('design')
        assert save_pair('design') == design
        print('PASS same tick, visible change from design to motor aim, identical channel delta and exact visual restore')
        expect(q('#mi-mount-summary')).to_have_text('24 mount offsets changed')
        mounts = q('#mi-mounts summary')
        mounts.press('Enter')
        select = q('#mi-mount-select')
        expect(select.locator('option')).to_have_count(24)
        expect(q('#mi-mount-before')).to_contain_text('Y -440')
        expect(q('#mi-mount-after')).to_contain_text('Y -3440')
        expect(q('.mi-stage-surface i:visible')).to_have_count(2)
        save_pair('mount')
        select.select_option(index=1)
        expect(q('#mi-locator')).to_contain_text('Truss 1 2 → Truss 1 2')
        stamp(6, 0)
        mounts.press('Enter')
        expect(q('.mi-stage-surface i:visible')).to_have_count(0)
        print('PASS keyboard 3D shortcut and changed mount selection, matching local offsets and paired markers')
        wall.uncheck()
        expect(q('#mi-wall-source')).to_have_text('Fixture pixels')
        assert max(difference(x,y) for x,y in zip((a,b),(picture(left),picture(right)))) < .2
        print('PASS matched wall on both rigs and return to fixture pixels at the same time')
        print('PASS cue 7, both WebGL surfaces lit. Mean change on strongest RGB channel', round(change, 2))

        # A scrub across the cue and back must recover both pictures and
        # timestamps, without baking haze history into the repeated frame.
        progress = q('#mi-age')
        progress.fill('375')
        interval = show['cues'][7]['time'] - show['cues'][6]['time']
        stamp(6, .375 * interval)
        q('#mi-jump-stage').press('Enter')
        expect(cue).to_be_focused()
        stamp(6, .375 * interval)
        assert min(difference(a, picture(left)), difference(b, picture(right))) > .2
        progress.press('Home')
        stamp(6, 0)
        capture('restored')
        repeat = max(difference(a, picture(left)), difference(b, picture(right)))
        assert repeat < .2, ('Seek did not recover the paused images', repeat)
        print('PASS paired cue seek and return reproduced the original images')
        camera.select_option('seat')
        number('#mi-row', 50)
        number('#mi-seat', 124)
        stamp(6, 0)
        seat = picture(left), picture(right)
        for front, audience in zip((a, b), seat):
            assert difference(front, audience) > 3, 'Camera did not move on both sides'
        standing = q('#mi-standing')
        standing.set_checked(not standing.is_checked())
        eye = picture(left), picture(right)
        assert min(difference(x, y) for x, y in zip(seat, eye)) > .05
        fit = q('#mi-fit')
        fit.set_checked(not fit.is_checked())
        fitted = picture(left), picture(right)
        assert min(difference(x, y) for x, y in zip(eye, fitted)) > .1
        haze = q('#mi-haze')
        haze.set_checked(not haze.is_checked())
        dry = picture(left), picture(right)
        assert min(difference(x, y) for x, y in zip(fitted, dry)) > .1
        haze.set_checked(not haze.is_checked())
        stamp(6, 0)
        capture('seat')
        save_pair('seat')
        expect(q('#mi-sightline')).to_contain_text('Row 50 · Seat 124')
        print('PASS row 50 seat 124, eye height, lens and haze changed both images without advancing time')

        # The wipe mode must overlap the two views in the same projection.
        mode, wipe = q('#mi-compare-mode'), q('#mi-wipe')
        mode.select_option('wipe')
        expect(wipe).to_be_visible()
        wipe.press('Home')
        expect(wipe).to_have_value('0')
        proposed = picture(right)
        wipe.press('End')
        expect(wipe).to_have_value('100')
        current = picture(left)
        assert difference(current, proposed) > .1, 'Wipe endpoints did not change the visible image'
        bounds = q('.mi-stage-images').bounding_box()
        x, y = bounds['x'], bounds['y'] + bounds['height'] * .5
        page.mouse.move(x + .5 * bounds['width'], y)
        page.mouse.down()
        page.mouse.move(x + .25 * bounds['width'], y)
        page.mouse.up()
        expect(wipe).to_have_value('25')
        wipe.fill('42')
        expect(wipe).to_have_value('42')
        expect(wipe).to_have_attribute('aria-valuetext', '42% Studio, 58% Proposed')
        split = picture(left)
        for edge, bounds in [(current, (0, 0, 60, 100)), (proposed, (75, 0, 160, 100))]:
            assert difference(edge.crop(bounds), split.crop(bounds)) < .1, 'Published split does not match the slider'
        for width in (320, 390, 768, 1440):
            page.set_viewport_size(dict(width=width, height=940))
            for style in ['pair', 'wipe']:
                mode.select_option(style)
                stamp(6, 0)
                for target in ['#mi-audition', '#mi-body']:
                    assert q(target).evaluate('el => el.scrollWidth <= el.clientWidth + 1'), (target, style, width)
                boxes = [canvas.bounding_box() for canvas in (left, right)]
                assert all(box and box['width'] > 100 and box['height'] > 60
                           and box['x'] >= -1 and box['x'] + box['width'] <= width + 1 for box in boxes), boxes
                for axis in ('width', 'height'):
                    assert abs(boxes[0][axis] - boxes[1][axis]) <= 1, boxes
                overlap = all(abs(boxes[0][axis] - boxes[1][axis]) < 1 for axis in ('x', 'y'))
                assert overlap == (style == 'wipe'), (width, style, boxes)
                if width in (390, 1440):
                    capture(f'{style}-{width}')
        mode.select_option('pair')
        print('PASS shared wipe and separate views fit 320, 390, 768 and 1440 px')

        # The middle of row 10 is reserved for the mix platform. Skip
        # the gap in both directions, even when using keyboard arrows.
        number('#mi-row', 10)
        number('#mi-seat', 44)
        q('#mi-seat').press('ArrowUp')
        q('#mi-seat').press('Tab')
        expect(q('#mi-seat')).to_have_value('61')
        q('#mi-seat').press('ArrowDown')
        q('#mi-seat').press('Tab')
        expect(q('#mi-seat')).to_have_value('44')
        camera.select_option('mix')
        expect(q('#mi-sightline')).to_contain_text('Mix position')
        expect(q('#mi-row')).to_be_hidden()
        camera.select_option('bowl')
        expect(q('#mi-sightline')).to_contain_text('Full bowl')
        expect(q('#mi-standing')).to_be_hidden()
        clean = picture(left)
        q('#mi-crowd').select_option('standing')
        assert difference(clean, picture(left)) > .1, 'Crowd did not appear'
        stamp(6, 0)
        capture('bowl')
        print('PASS seat controls skipped the mix platform and full bowl audience rendered')

        # Check a nonzero start and a fade using exact times from the exported show.
        camera.select_option('front')
        cue.select_option('main/7')
        stamp(7, 0)
        for tick in range(1, 5):
            step.click()
            stamp(7, .025 * tick)
            if tick == 1:
                q('#mi-loop-in').press('Enter')
        q('#mi-loop-out').press('Enter')
        expect(q('#mi-loop-enable')).to_have_attribute('aria-pressed', 'true')
        left.evaluate("""canvas => {
            window.framesSeen = [];
            window.observer = new MutationObserver(() => {
                const other = document.querySelector('#mi-stage-after');
                const pair = [canvas.dataset.seconds, other.dataset.seconds];
                if (window.framesSeen.at(-1)?.[0] !== pair[0]) window.framesSeen.push(pair);
            });
            window.observer.observe(canvas, {attributes:true, attributeFilter:['data-seconds']});
        }""")
        q('#mi-play').click()
        expect(q('#mi-save-pair')).to_be_disabled()
        page.wait_for_function('window.framesSeen.length >= 7')
        frames = page.evaluate('() => { window.observer.disconnect(); return window.framesSeen.slice(0, 7) }')
        assert all(a == b for a, b in frames), frames
        times = [round(1000 * (float(t) - show['cues'][7]['time'])) for t, _ in frames]
        assert times == [25, 50, 75, 25, 50, 75, 25], times

        q('#mi-channels > summary').click()
        expect(q('#mi-play')).to_have_text('Play cue')
        expect(q('#mi-channel-export')).to_be_enabled(timeout=25000)
        frozen = float(seconds.inner_text().split()[0])
        assert frozen in (.025, .050, .075)
        stamp(7, frozen)
        q('#mi-loop-reset').click()
        q('#mi-channel-filter').select_option('all')
        q('#mi-channel-search').fill('U1.002')
        q('button.mi-channel-row').click()
        expect(q('#mi-channel-detail')).to_contain_text('16-bit value')
        step.click()
        stamp(7, frozen + .025)
        expect(q('#mi-channel-status')).to_contain_text(f'+{frozen + .025:.3f} s')
        expect(q('button.mi-channel-row')).to_have_attribute('aria-pressed', 'true')
        expect(q('#mi-channel-detail')).to_contain_text('16-bit value')
        expect(q('#mi-locator')).to_contain_text('Truss 1 1 → Truss 1 1')
        markers = q('.mi-stage-surface i:visible')
        expect(markers).to_have_count(2)
        top = markers.evaluate_all("nodes => nodes.map(el => parseFloat(el.style.top))")
        assert top[1] > top[0] + 3, ('Proposed mount was not lower', top)
        capture('mount-trace')
        card = save_pair('channel')
        assert card == save_pair('repeat'), 'Repeated export changed a frozen view'
        detail = q('#mi-channel-detail').inner_text()
        aim.select_option('motor')
        stamp(7, frozen + .025)
        expect(q('button.mi-channel-row')).to_have_attribute('aria-pressed', 'true')
        assert q('#mi-channel-detail').inner_text() == detail
        aim.select_option('design')
        assert save_pair('after-aim') == card
        stamp(7, frozen + .025)
        print('PASS matched PNGs for both views and repeat capture on the same selected channel')
        print('PASS cue 8 paired canvas loop', times, 'ms. Selected fine pan tracked both frames.')

        # The graphics resources must be replaceable without resetting the
        # clock, the selected channel, or the Studio application's own stage.
        for _ in range(2):
            plot.click()
            plots()
            stage.click()
            stamp(7, frozen + .025)
            expect(q('button.mi-channel-row')).to_have_attribute('aria-pressed', 'true')
            picture(right)
        q('#mi-impact').click()
        expect(right).to_be_hidden()
        q('#mi-impact').click()
        expect(right).to_be_visible()
        stamp(7, frozen + .025)
        right.evaluate("el => el.getContext('webgl2').getExtension('WEBGL_lose_context').loseContext()")
        fallback()
        expect(q('#stage-gpu')).to_have_count(1)
        assert q('#stage-gpu').evaluate("el => !el.getContext('webgl2').isContextLost()")
        stage.click()
        stamp(7, frozen + .05)
        picture(left)
        picture(right)
        expect(q('#mi-view-status')).to_have_text('')
        print('PASS plot switch, reopen, context loss and recovery without losing Studio GPU')

    q('#dialog footer [data-act=close]').click()
    expect(q('#dialog')).to_be_hidden()
    assert download('button.project', 'save') == before, 'Cancel changed the original Studio file'
    assert not errors, errors
    print('PASS cancel preserved the entire show. No network writes or page errors.')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('base', nargs='?', default='http://127.0.0.1:5264/')
    base = parser.parse_args().base.rstrip('/') + '/'
    url = urlsplit(base)
    public_demo = base == 'https://eric-rolph.github.io/open-ambilight/'
    if (not __debug__ or url.scheme not in ('http', 'https') or url.query or url.fragment
            or (not public_demo and url.hostname not in ('127.0.0.1', '::1', 'localhost'))):
        parser.error('Use a loopback preview or the official demo with Python assertions enabled.')
    with sync_playwright() as pw:
        for gpu in (True, False):
            flags = ['--mute-audio'] + ([] if gpu else ['--disable-webgl'])
            browser = pw.chromium.launch(channel='chrome', headless=True, args=flags)
            try:
                run(browser.new_page(viewport={'width': 1440, 'height': 940}, service_workers='block',
                                     reduced_motion='reduce', locale='en-US'), base, gpu)
            finally:
                browser.close()
