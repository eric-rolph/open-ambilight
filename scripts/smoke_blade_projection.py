"""Measure native shutter projection in a muted local browser, without a bridge."""
import argparse
import json
from pathlib import Path
from statistics import mean
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright
from smoke_gpu import picture
from smoke_tracking_depth import download


def rehearse(page, base, screenshots, gpu):
    page.set_default_timeout(12000)
    page.goto(base.rstrip('/') + '/?show=equipment', wait_until='domcontentloaded')
    q = page.locator
    q('#eq-blades > summary').click()
    q('#eq-b-use').check()
    q('#eq-save').click()
    show = download(page)
    assert len(show['fixtures']) == 400
    fit = show['fixtures'][0]['bladeFit']
    assert fit['catalog'] == 'rivale-65' and 'Example' in fit['source']
    show.pop('effects', None)
    show['cues'] = show['cues'][:1]
    cue = show['cues'][0]
    cue.pop('arc', None)
    cue.pop('transition', None)
    cue.update(focus={}, fade=0, tracking={}, layers=[
        dict(id='white', name='White', target='truss', effect='solid', colors=['#ffffff'] * 3,
             phaser='vocal_ribbons', level=1, speed=0.2, spread=0.5, enabled=True, signal='off',
             amount=0, blend='screen')
    ])

    def measure(travel):
        show['name'] = f'Blade travel {travel}'
        for f in show['fixtures']:
            f['enabled'] = f['group'] == 'truss' and f['personality'].get('catalog') == fit['catalog']
            if f['enabled']:
                f['bladeFit'] = fit
                values = dict(blade1a=travel, blade1b=travel, pan=0, tilt=0, zoom=26, level=1, color='#ffffff')
                cue['tracking'][f['id']] = {
                    key: dict(value=v, owner='operator', kind='move') for key, v in values.items()
                }
        q('button.project').click()
        with page.expect_file_chooser() as picker:
            q('#dialog [data-act=open]').click()
        picker.value.set_files(dict(name='test.show.json', mimeType='application/json',
                                    buffer=json.dumps(show).encode('utf-8')))
        expect(q('button.project')).to_have_text(show['name'])
        page.wait_for_timeout(500)
        title = q('#fps').get_attribute('title')
        assert title.startswith('WebGL 2' if gpu else 'Canvas 2D'), title
        pixels, _ = picture(page, f'travel-{travel}', gpu, screenshots)
        return round(mean(pixels), 2)

    values = [measure(n) for n in [0, .5, 1]]
    print('WebGL 2' if gpu else 'Canvas', len(cue['tracking']), 'heads, frame means', values)
    assert values[0] > values[1] + 1 and values[1] > values[2] + 1, values


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('base', nargs='?', default='http://127.0.0.1:5284/')
    parser.add_argument('--screenshots', type=Path)
    parser.add_argument('--canvas', action='store_true')
    args = parser.parse_args()
    site = urlsplit(args.base)
    if site.hostname not in ('localhost', '127.0.0.1', '::1'):
        parser.error('Use a local server.')
    errors = []
    with sync_playwright() as pw:
        flags = ['--mute-audio'] + (['--disable-webgl'] if args.canvas else [])
        browser = pw.chromium.launch(channel='chrome', headless=True, args=flags)
        try:
            page = browser.new_page(viewport={'width': 1440, 'height': 920}, service_workers='block')
            page.route('**/*', lambda r: r.continue_() if r.request.method in ('GET', 'HEAD')
                       and urlsplit(r.request.url)[:2] == site[:2] else r.abort())
            page.route_web_socket('**/*', lambda ws: ws.on_message(lambda _: None))
            page.on('pageerror', lambda exc: errors.append(exc.stack))
            rehearse(page, args.base, args.screenshots, not args.canvas)
            assert not errors, errors
        finally:
            browser.close()


if __name__ == '__main__':
    main()
