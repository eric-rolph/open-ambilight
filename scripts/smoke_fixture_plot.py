"""Validate 400 Studio → Blender → Studio mounts in a new isolated Chrome context.

python scripts/smoke_fixture_plot.py http://127.0.0.1:5191/ --bpy PATH_TO_ISOLATED_PYTHON
Or provide --returns PATH to already generated fixture_plot_blender.py outputs.
"""
import argparse
import json
import struct
import subprocess
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile
from playwright.sync_api import sync_playwright, expect


def run(page, args, folder):
    page.set_default_timeout(18000)
    q = page.locator

    def download(id_):
        with page.expect_download() as promise:
            q('#' + id_).click()
        return promise.value.path().read_bytes()

    def project(selector='fe-zip'):
        with ZipFile(BytesIO(download(selector))) as z:
            assert z.testzip() is None
            return json.loads(z.read('show.json'))

    def open_exchange():
        if q('#dialog[open]').count():
            page.keyboard.press('Escape')
        q('button.project').click()
        q('#dialog [data-act=exchange]').first.click()
        expect(q('#fe')).to_be_visible()

    def undo():
        page.keyboard.press('Escape')
        q('button[data-act=undo]').click()
        open_exchange()
        assert project() == original

    def review(name, changed=None):
        q('#fe-file').set_input_files(folder / (name + '.glb'))
        expect(q('.fe-heading')).to_contain_text(name + '.glb')
        if changed is not None:
            expect(q('#fe-diff')).to_contain_text(f'400 matched · {changed} changed')
        else:
            expect(q('#fe-diff .fe-error')).to_be_visible()
            expect(q('#fe-apply')).to_be_hidden()

    page.goto(args.url.rstrip('/') + '/?show=nightfall&mix=redrocks&panel=exchange&view=design&at=42',
              wait_until='domcontentloaded')
    expect(q('#fe-mounts')).to_be_visible(timeout=30000)
    original = project()
    raw = download('fe-mounts')
    if args.bpy:
        (folder / 'main.glb').write_bytes(raw)
        subprocess.run([args.bpy, '-I', str(Path(__file__).with_name('fixture_plot_blender.py')), str(folder)],
                       check=True, timeout=180)
    else:
        assert raw == (folder / 'main.glb').read_bytes()
    positions = json.loads((folder / 'positions.json').read_text())
    meta = json.loads(raw[20:20+struct.unpack_from('<I', raw, 12)[0]])
    mounts = {int(n['name'].split(' ')[0].strip('#')): n['extras']['oaMount']
              for n in meta['nodes'] if 'oaMount' in n.get('extras', {})}
    assert len(mounts) == 400

    def verify(show, changed):
        # Compare all three coordinates in real space. Check every other show field for exact recovery.
        venue = original['venue']
        for number in changed:
            fixture = show['fixtures'][number-1]
            expected = positions['after'][mounts[number]]
            xyz = [fixture['x'] * venue['width'], fixture['depth'] * venue['depth'],
                   (1-fixture['y']) * venue['height']]
            assert max(abs(a-b) for a, b in zip(xyz, expected)) < .00001, (number, xyz, expected)
            for k in ['x', 'depth', 'y']:
                fixture[k] = original['fixtures'][number-1][k]
        assert show == original

    review('identity', 0)
    expect(q('#fe-apply')).to_be_disabled()
    review('stripped')
    expect(q('#fe-diff')).to_contain_text('Custom Properties')
    review('one', 1)
    for text in ['+250', '+120', '+150']:
        expect(q('#pr-readout')).to_contain_text(text)
    review('all', 400)
    q('#pr-elevation').click()
    q('#fe-next').click()
    expect(q('#fe-range')).to_contain_text('51–100')
    for width in [320, 390, 768, 1440]:
        page.set_viewport_size(dict(width=width, height=960))
        assert q('#fe').evaluate('e=>e.scrollWidth<=e.clientWidth+1'), width
    q('#pr-none').click()
    expect(q('#fe-apply')).to_be_disabled()
    q('#pr-find').fill('400')
    q('#pr-all').click()
    q('#pr-find').fill('1')
    expect(q('#pr-count')).to_contain_text('1 outside filter')
    q('#pr-all').click()
    verify(project('pr-save'), [1, 400])
    assert project() == original
    q('#pr-assist').click()
    steps = q('#sa-lines').input_value().splitlines()
    assert [s.split()[:3] for s in steps] == [['fixtures', str(i), 'position'] for i in (1, 400)]
    q('#sa-review').click()
    q('#sa-apply').click()
    if q('#sa-apply').is_visible():
        q('#sa-apply').click()
    open_exchange()
    verify(project(), [1, 400])
    undo()
    review('all', 400)
    q('#fe-apply').click()
    expect(q('#dialog')).to_be_hidden()
    open_exchange()
    verify(project(), range(1, 401))
    review('one')  # the original layout is now stale
    undo()
    print(f"Pass · Blender {positions['blender']}, native save/reopen, 400 XYZ comparisons, partial draft, "
          "Assistant, exact Undo, stripped IDs and stale layout rejected")


if __name__ == '__main__':
    if not __debug__:
        raise SystemExit('Use Python with assertions enabled.')
    parser = argparse.ArgumentParser()
    parser.add_argument('url')
    native = parser.add_mutually_exclusive_group(required=True)
    native.add_argument('--bpy', type=Path, help='Python in a separate bpy environment')
    native.add_argument('--returns', type=Path)
    args = parser.parse_args()
    with sync_playwright() as pw, TemporaryDirectory() as tmp:
        browser = pw.chromium.launch(channel='chrome', headless=True, args=['--mute-audio'])
        page = browser.new_page(viewport={'width': 1440, 'height': 960}, reduced_motion='reduce',
                                service_workers='block')
        errors = []
        page.on('pageerror', lambda err: errors.append(str(err)))

        def readonly(route):
            if route.request.method not in ('GET', 'HEAD'):
                errors.append(route.request.url)
                return route.abort()
            if 'static.cloudflareinsights.com' in route.request.url:
                return route.abort()
            route.continue_()

        page.route('**/*', readonly)
        run(page, args, args.returns or Path(tmp))
        assert not errors, errors
        browser.close()
