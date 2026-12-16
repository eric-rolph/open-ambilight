"""Synthetic Studio → CAD → Studio three-way check. No hardware or remote media."""
import argparse
from copy import deepcopy
from io import BytesIO
import json
import math
from pathlib import Path
import re
from urllib.parse import urlsplit
from zipfile import ZipFile, ZIP_DEFLATED

from playwright.sync_api import expect, sync_playwright


def moved(source, dx, external):
    buf = BytesIO()
    with ZipFile(BytesIO(source)) as original, ZipFile(buf, 'w', ZIP_DEFLATED) as out:
        for name in original.namelist():
            content = original.read(name)
            if name == 'GeneralSceneDescription.xml':
                xml = content.decode()
                if external:
                    xml = re.sub(r'<UserData>.*?</UserData>', '', xml, flags=re.S)
                xml, n = re.subn(r'(<Fixture uuid="[^"]+"[^>]*>.*?<Matrix>(?:\{[^}]+\}){3}\{)([^,]+),',
                                 lambda m: m[1] + str(float(m[2]) + dx) + ',', xml, count=1, flags=re.S)
                assert n == 1
                content = xml.encode()
            out.writestr(name, content)
    return buf.getvalue()


def inspect(page, base, args):
    q = page.locator
    errors, writes = [], []
    page.on('pageerror', lambda error: errors.append(error.stack))

    def restrict(route):
        req = route.request
        if req.method not in ('GET', 'HEAD'):
            writes.append(req.method)
        if req.url.startswith(base) and req.method in ('GET', 'HEAD'):
            route.continue_()
        else:
            route.abort()

    page.route('**/*', restrict)
    page.set_default_timeout(20000)
    page.goto(base + '?show=nightfall&mix=redrocks', wait_until='domcontentloaded')

    def save():
        q('button.project').click()
        with page.expect_download() as file:
            q('#dialog [data-act=save]').click()
        data = json.loads(file.value.path().read_text(encoding='utf-8-sig'))
        page.keyboard.press('Escape')
        return data

    def mv(name, data):
        return {'name': name, 'mimeType': 'application/zip', 'buffer': data}

    def export_plot():
        q('[data-act=files]:visible').first.click()
        with page.expect_download() as source:
            q('#dialog [data-act=exportMvr]').click()
        raw = source.value.path().read_bytes()
        page.keyboard.press('Escape')
        return raw

    def review_plot(data):
        q('[data-act=files]:visible').first.click()
        with page.expect_file_chooser() as picker:
            q('#dialog [data-act=importMvr]').click()
        picker.value.set_files(mv('Returned.mvr', data))
        expect(q('[data-mi=cad]')).to_have_attribute('aria-pressed', 'true')
        expect(q('#mi-apply')).to_be_enabled()

    before = save()
    assert len(before['fixtures']) == 400
    if args.original:
        # Use the actual unedited Studio delivery and a native export pair.
        # Local test files remain in browser memory only.
        for path, count in [(args.returned, 0), (args.revised, 400)]:
            q('[data-act=files]:visible').first.click()
            with page.expect_file_chooser() as picker:
                q('#dialog [data-act=importMvr]').click()
            picker.value.set_files(path)
            expect(q('[data-mi=cad]')).to_have_attribute('aria-pressed', 'true')
            q('#mi-base').set_input_files(args.original)
            expect(q('#mi-clear-base')).to_be_visible()
            expect(q('#mi-summary')).to_contain_text(f'400 verified fixtures · {count} to update')
            if not count:
                expect(q('#mi-apply')).to_be_disabled()
                page.keyboard.press('Escape')
                continue
            q('#mi-apply').click()
            expect(q('#dialog')).not_to_be_visible()
            result = save()
            for f, saved in zip(result['fixtures'], before['fixtures'], strict=True):
                assert abs((f['x']-saved['x'])*before['venue']['width']-.025) < 1e-7
                f['x'] = saved['x']
            assert result == before
            q('#undo').click()
            assert save() == before
        print('Local MVR pair matched all 400 mounts. Revised MVR applied 400 × 25 mm, no other edits, one undo.')
    raw = export_plot()
    review_plot(moved(raw, 250, True))
    q('#mi-base').set_input_files(mv('Invalid.mvr', b'bad original'))
    expect(q('#mi-clear-base')).to_be_visible()
    expect(q('#mi-apply')).to_be_disabled()
    q('#mi-base').set_input_files(mv('Original.mvr', moved(raw, -50, False)))
    expect(q('#mi-summary')).to_contain_text('1 conflict')
    expect(q('#mi-apply')).to_be_disabled()
    choose = q('select[data-resolve="0/xyz"]')
    q('#mi-find').click()
    expect(choose).to_be_focused()
    choose.select_option('studio')
    expect(q('#mi-apply')).to_be_disabled()
    choose.select_option('returned')
    expect(q('#mi-apply')).to_be_enabled()
    q('#mi-impact').click()
    expect(q('#mi-before')).to_be_visible()
    expect(q('#mi-signal')).to_contain_text('Nightfall analysis')
    expect(q('#mi-delta')).to_contain_text('shared DMX slots')
    q('#mi-age').press('ArrowRight')
    expect(q('#mi-seconds')).to_contain_text(' s')
    expect(q('#mi-delta')).to_contain_text('shared DMX slots')
    q('[data-angle=front]').click()
    q('#mi-cue').select_option(index=1)
    expect(q('#mi-delta')).to_contain_text('shared DMX slots')
    q('#mi-start').click()
    expect(q('#mi-step')).to_be_enabled()
    expect(q('#mi-seconds')).to_have_text('+0.000 s')
    q('#mi-step').click()
    expect(q('#mi-seconds')).to_have_text('+0.025 s')
    for enable in [True, False]:
        q('#mi-reaim').set_checked(enable)
        expect(q('#mi-delta')).to_contain_text('shared DMX slots')
        expect(q('#mi-seconds')).to_have_text('+0.025 s')
    q('#mi-play').click()
    expect(q('#mi-play')).to_have_text('Pause')
    page.wait_for_function("parseFloat(document.querySelector('#mi-seconds').textContent) > 0.12")
    q('#mi-play').click()
    expect(q('#mi-play')).to_have_text('Play cue')
    # Rapid cue changes must cancel previous requests and update both plots.
    q('#mi-cue').select_option(index=0)
    q('#mi-cue').select_option(index=1)
    q('#mi-start').click()
    expect(q('#mi-delta')).to_contain_text('shared DMX slots')
    expect(q('#mi-seconds')).to_have_text('+0.000 s')
    expect(q('#mi-signal')).to_contain_text('Nightfall analysis')
    assert q('#mi-before').evaluate('c=>c.toDataURL()!==document.querySelector("#mi-after").toDataURL()')
    for w, h in [(320, 640), (768, 890), (1440, 920)]:
        page.set_viewport_size({'width': w, 'height': h})
        for key in ('#dialog', '#mi-body', '#mi-drawing', '#mi-list', '#mi-audition'):
            size = q(key).evaluate('d=>[d.scrollWidth,d.clientWidth]')
            assert size[0] <= size[1]+1, (w, key, size)
    if args.capture:
        q('#mi-audition').scroll_into_view_if_needed()
        q('#dialog').screenshot(path=args.capture)
    q('#mi-apply').click()
    expect(q('#dialog')).not_to_be_visible()
    result = save()
    f = before['fixtures'][0]
    assert abs((result['fixtures'][0]['x']-f['x'])*before['venue']['width']-.25) < 1e-7
    result['fixtures'][0]['x'] = f['x']
    assert result == before
    q('#undo').click()
    assert save() == before

    # A released operator focus may follow a mount again on the next return.
    # A pinned assistant focus on the same head must keep its original angles.
    prepared = deepcopy(before)
    prepared['name'] = 'Two focus revisions'
    head = f['id']
    for cue, author, policy in zip(prepared['cues'][:2], ('operator', 'assistant'),
                                   ('released', 'pinned'), strict=True):
        cue['focus'] = {head: {'pan': 0, 'tilt': 0}}
        cue['program'] = {'fields': {'focus': author}, policy: ['focus']}
    q('button.project').click()
    with page.expect_file_chooser() as picker:
        q('#dialog [data-act=open]').click()
    picker.value.set_files({'name': 'focus.show.json', 'mimeType': 'application/json',
                            'buffer': json.dumps(prepared).encode()})
    expect(q('button.project span')).to_have_text(prepared['name'])
    prior = save()
    assert prior['cues'][:2] == prepared['cues'][:2]
    undo = []
    for dx in (250, 125):
        raw = export_plot()
        review_plot(moved(raw, dx, False))  # Studio metadata survives the CAD revision.
        # An older copy with exactly the same patch is still the wrong baseline.
        q('#mi-base').set_input_files(mv('Stale.mvr', moved(raw, -50, False)))
        expect(q('#mi-summary')).to_contain_text('different lighting revision', timeout=25000)
        expect(q('#mi-ancestor')).to_contain_text('Original rejected')
        expect(q('#mi-ancestor')).to_contain_text('different lighting revision')
        expect(q('#mi-apply')).to_be_disabled()
        q('#mi-base').set_input_files(mv('Original.mvr', raw))
        expect(q('#mi-ancestor')).to_contain_text('Delivered lighting revision matches', timeout=25000)
        expect(q('#mi-ancestor')).not_to_have_class(re.compile('mi-alert'))
        q('#mi-reaim').check()
        expect(q('#mi-summary')).to_contain_text(re.compile(r'\b1 focus(?:es)? retargeted · 1 protected or unsupported'))
        q('#mi-apply').click()
        expect(q('#dialog')).not_to_be_visible()
        result = save()
        expected = deepcopy(prior)
        mount = result['fixtures'][0]
        venue = result['venue']
        assert abs((mount['x'] - prior['fixtures'][0]['x']) * venue['width'] * 1000 - dx) < 1e-4
        aim = result['cues'][0]['focus'][head]
        assert aim != prior['cues'][0]['focus'][head]
        # Reconstruct the deck intersection independently of the Studio solver.
        radius = (1 - mount['y']) * venue['height'] * math.tan(math.radians(aim['tilt']))
        pan = math.radians(aim['pan'])
        assert abs((mount['x'] - f['x']) * venue['width'] + radius * math.sin(pan)) < 1e-6
        assert abs((mount['depth'] - f['depth']) * venue['depth'] - radius * math.cos(pan)) < 1e-6
        expected['fixtures'][0]['x'] = mount['x']
        expected['cues'][0]['focus'][head] = aim
        assert result['cues'][0]['program'] == prior['cues'][0]['program']
        assert result['cues'][1] == prior['cues'][1]
        assert result == expected
        undo.append(prior)
        prior = result
    for previous in reversed(undo):
        q('#undo').click()
        assert save() == previous
    print('Two consecutive Studio MVR returns preserved deck hit, released ownership, pinned focus and each undo.')
    assert not errors and not writes, (errors, writes)
    print('400 fixtures, invalid original blocked, conflict resolved, linked cue previews, responsive layout, unchanged programming and undo passed.')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('base', nargs='?', default='http://127.0.0.1:5284/')
    parser.add_argument('--capture', type=Path)
    parser.add_argument('--original', type=Path, help='Local Nightfall Studio export')
    parser.add_argument('--returned', type=Path, help='Unmodified Nightfall return')
    parser.add_argument('--revised', type=Path, help='Same return with 25 mm X shift across all mounts')
    args = parser.parse_args()
    files = [args.original, args.returned, args.revised]
    if any(files) and not all(files):
        parser.error('Provide all three MVR files or none for the synthetic test.')
    base = args.base.rstrip('/') + '/'
    if urlsplit(base).hostname not in ('127.0.0.1', '::1'):
        raise SystemExit('Use a loopback preview.')
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel='chrome', headless=True, args=['--mute-audio'])
        try:
            inspect(browser.new_page(viewport={'width': 1440, 'height': 920}, service_workers='block',
                                     reduced_motion='reduce', locale='en-US'), base, args)
        finally:
            browser.close()
