"""Rehearse one reversible Nightfall CAD, fixture mode and music revision in Chrome.

Pass the loopback preview URL. No output endpoints or external media are used.
"""
import argparse
from copy import deepcopy
import json
import math
import re
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

from smoke_mvr_reconcile import moved


def operator_edits(source):
    show = deepcopy(source)
    show['name'] = 'Nightfall revision rehearsal'
    unit = show['fixtures'][0]['id']
    first, wall = show['cues'][:2]
    first['focus'][unit] = {'pan': 12, 'tilt': 6}
    first['tracking'][unit]['fixedGobo']['protected'] = True
    first['program'].setdefault('fields', {})['focus'] = 'operator'
    layer = first['layers'][0]
    layer['level'] = 0.37
    layer['program'].setdefault('fields', {})['level'] = 'operator'
    wall['pixels'] = dict(target='matrix-center', pattern='facets', palette='lagoon',
                          level=57, speed=-54, detail=5, response=32)
    wall['videoCall'] = dict(compositionId='34', deckId='71', columnId='91', deck='Tour',
                             column=7, label='Cobalt crossfade')
    wall['fade'] = 0.87
    wall['program'].setdefault('fields', {}).update(pixels='operator', videoCall='operator', fade='operator')
    # The second head needs a dark interval before the pulse. The scratch
    # levels can be rescored, whereas the mark itself must survive the edit.
    for part in wall['layers']:
        part['level'] = 0
    show['cues'][2]['marks'] = {
        show['fixtures'][1]['id']: dict(mode='early', delay=.1, duration=1, settle=.2, lanes=['pan', 'tilt'])
    }
    return show


def verify_revision(before, after):
    # Compare the whole show, allowing only the approved mode, move and score.
    expected = deepcopy(before)
    old, new = expected['fixtures'][0], after['fixtures'][0]
    assert old['enabled'] and old['personality']['catalog'] == 'rivale-65'
    assert not new['enabled'] and new['personality']['catalog'] == 'rivale-42'
    assert len(new['personality']['channels']) == 42
    assert math.isclose((new['x'] - old['x']) * before['venue']['width'], .250, abs_tol=1e-7)
    old.update(x=new['x'], enabled=False, personality=new['personality'])
    assert expected['fixtures'] == after['fixtures'], 'Other fixtures or mounting data changed'
    unit = old['id']
    held = before['cues'][0]['layers'][0]
    keep, = (layer for layer in after['cues'][0]['layers'] if layer['id'] == held['id'])
    assert keep['level'] == .37 and keep['program']['fields']['level'] == 'operator'
    assert keep['target'] == held['target'] and keep.get('mask') == held.get('mask')
    first = after['cues'][0]
    assert first['tracking'][unit]['fixedGobo'] == dict(kind='move', owner='operator',
                                                       value='rivale-42:2', protected=True)
    assert first['focus'][unit] == {'pan': 12, 'tilt': 6}
    assert first['program']['fields']['focus'] == 'operator'
    for key in ('pixels', 'videoCall', 'fade'):
        wall = after['cues'][1]
        assert wall[key] == before['cues'][1][key]
        assert wall['program']['fields'][key] == 'operator'
    for original, revised in zip(expected['cues'], after['cues'], strict=True):
        # Matching Rivale wheel stops keep the same detent, even across modes.
        wheel = original.get('tracking', {}).get(unit, {}).get('fixedGobo')
        if wheel and wheel['value'] is not None:
            assert wheel['value'].startswith('rivale-65:')
            wheel['value'] = wheel['value'].replace('rivale-65:', 'rivale-42:', 1)
        assert revised['layers'] != original['layers']
        assert any(layer.get('program', {}).get('origin') == 'assistant' for layer in revised['layers'])
        original['layers'] = revised['layers']
        original['program'].setdefault('fields', {})['layers'] = 'assistant'
        assert original == revised, f"Unexpected programming changes to {original['name']}"
    assert expected == after, 'One or more unapproved show fields changed'


def run(page, base, local_model=False):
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
                assert data['task'] == 'plan' and data['context'].startswith('Production rescore v1\n')
                assert 'Active fixture counts' in data['context'] and 'Music [' in data['context']
                assert 'Cobalt crossfade' not in data['context'] and 'Truss 1' not in data['context']
                prompts.append(data)
                return route.continue_()
        if req.method not in ('GET', 'HEAD'):
            writes.append(req.method)
        elif req.url.startswith(base) and '/api/' not in req.url:
            return route.continue_()
        return route.abort()

    page.route('**/*', restrict)
    page.route_web_socket('**/*', lambda ws: ws.on_message(lambda _: None))
    page.set_default_timeout(25000)
    page.goto(base + '?show=nightfall&mix=redrocks', wait_until='domcontentloaded')

    def download(menu, action):
        q(menu).first.click()
        with page.expect_download() as saved:
            q(f'#dialog [data-act={action}]').click()
        content = saved.value.path().read_bytes()
        page.keyboard.press('Escape')
        expect(q('#dialog')).to_be_hidden()
        return content

    def save():
        return json.loads(download('button.project', 'save').decode('utf-8-sig'))

    def mvr(name, data):
        return dict(name=name, mimeType='application/zip', buffer=data)

    base_show = save()
    assert len(base_show['fixtures']) == 400 and len(base_show['cues']) == 32
    delivered = download('[data-act=files]:visible', 'exportMvr')
    incoming = moved(delivered, 250, False)
    local = operator_edits(base_show)
    q('button.project').click()
    with page.expect_file_chooser() as chooser:
        q('#dialog [data-act=open]').click()
    chooser.value.set_files(dict(name='Rehearsal.show.json', mimeType='application/json',
                                 buffer=json.dumps(local).encode()))
    expect(q('button.project span')).to_have_text(local['name'])
    before = save()
    assert before == local

    def prepare(count=32):
        q('#mi-prepare').click()
        expect(q('#mi-ready')).to_contain_text('1 replacement')
        expect(q('#mi-ready')).to_contain_text(f'{count} cues rescored')
        expect(q('#mi-apply')).to_be_enabled()

    def plan():
        q('[data-act=files]:visible').first.click()
        with page.expect_file_chooser() as picker:
            q('#dialog [data-act=importMvr]').click()
        picker.value.set_files(mvr('Return.mvr', incoming))
        expect(q('[data-mi=cad]')).to_have_attribute('aria-pressed', 'true')
        q('#mi-base').set_input_files(mvr('Delivered.mvr', delivered))
        expect(q('#mi-ancestor')).to_contain_text('Delivered.mvr')
        expect(q('#mi-summary')).to_contain_text('400 verified fixtures · 1 to update')
        q('#mi-reaim').check()
        if not q('#mi-production').evaluate('e => e.open'):
            q('#mi-production summary').first.click()
        q('#mi-unit').select_option(index=0)
        compare = q('#mi-mode-review > details > summary')
        compare.click()
        q('#mi-mode-search').fill('rivale-42')
        expect(q('#mi-mode-review [data-mode-key]')).to_have_count(1)
        mode = q('[data-mode-key="rivale-42"]')
        expect(mode).to_have_attribute('data-fit', 'true')
        mode.locator('summary').click()
        expect(mode).to_contain_text('Lower precision ·')
        mode.locator('[data-mode-choice]').click()
        expect(q('#mi-mode')).to_have_value('rivale-42')
        expect(q('#mi-mode-status')).to_have_attribute('data-state', 'caution')
        expect(q('#mi-mode-status')).to_contain_text('Lower precision')
        compare.click()
        q('#mi-add-mode').click()
        expect(q('#mi-mode-status')).to_contain_text('Staged')
        q('#mi-score').select_option('prism')
        expect(q('#mi-apply')).to_be_disabled()
        prepare()

    plan()
    if local_model:
        q('#mi-ai summary').click()
        q('#mi-brief').fill('A warm candlelit acoustic duet with the audience close and almost no movement.')
        q('#mi-suggest').click()
        expect(q('#mi-apply')).to_be_disabled()
        expect(q('#mi-reply')).to_contain_text('Suggested Velvet', timeout=120000)
        expect(q('#mi-score')).to_have_value('velvet')
        expect(q('#mi-apply')).to_be_disabled()
        assert len(prompts) == 1
        prepare()
        print('PASS one local model suggestion, inspected context, edited style, explicit approval required.')
    q('#mi-sections').click()
    rows = q('#ss-parts button')
    expect(rows).to_have_count(16)
    q('#ss-fill').click()
    rows.nth(2).click()
    expect(q('#ss-end')).to_have_value('7')
    q('#ss-style').select_option('keep')
    expect(q('#ss-status')).to_contain_text('31 of 32')
    q('#ss-stage').click()
    expect(q('#mi-score')).to_have_value('sections')
    expect(q('#mi-apply')).to_be_disabled()
    prepare(31)
    q('#mi-sections').click()
    rows.nth(2).click()
    expect(q('#ss-style')).to_have_value('keep')
    q('#ss-close').click()
    expect(q('#mi-apply')).to_be_enabled()
    cues = q('#mi-ribbon button')
    expect(cues.nth(6)).to_have_attribute('title', re.compile('Unchanged score$'))
    cues.nth(6).click()
    expect(q('#mi-keep')).to_be_hidden()
    expect(cues.nth(7)).to_have_attribute('title', re.compile('Rescored$'))
    print('PASS replacement fit and optical precision, 16 sections, selected drop kept on reopen.')
    q('#mi-score').select_option('nocturne')
    expect(q('#mi-apply')).to_be_disabled()
    q('#mi-score').select_option('prism')
    expect(q('#mi-apply')).to_be_disabled()
    prepare()
    for width in (320, 390, 768, 1440):
        page.set_viewport_size(dict(width=width, height=920))
        for element in ('#mi-body', '#mi-production', '#mi-picks', '#mi-picks li', '.mi-scoring',
                        '#mi-mode-review', '#mi-mark-impact'):
            assert q(element).evaluate('e=>e.scrollWidth<=e.clientWidth+1'), (width, element)
    expect(q('[data-mark-status]')).to_contain_text('1 changed · 1 needs review')
    expect(q('.mi-mark-list')).to_contain_text('Still lit in the previous cue')
    q('[data-mark-target]').click()
    expect(cues.nth(2)).to_have_attribute('aria-current', 'true')
    q('#mi-keep').check()
    expect(q('[data-mark-status]')).to_contain_text('1 changed · 1 needs review')
    expect(q('#mi-diff-label')).to_contain_text('1 move timing')
    q('#mi-keep').uncheck()
    q('[data-mark-prev]').click()
    expect(cues.nth(1)).to_have_attribute('aria-current', 'true')
    expect(q('#mi-before')).to_be_visible()
    q('#mi-keep').check()
    expect(q('#mi-mark-impact')).to_be_hidden()
    expect(q('#mi-ready')).to_contain_text('31 cues rescored')
    expect(q('#mi-apply')).to_be_enabled()
    q('#mi-score').select_option('nocturne')
    expect(q('#mi-apply')).to_be_disabled()
    prepare(31)
    expect(q('#mi-keep')).to_be_checked()
    q('#mi-keep').uncheck()
    expect(q('[data-mark-status]')).to_contain_text('1 changed · 1 needs review')
    print('PASS keeping the destination still warns, keeping the dark source restores the move.')
    expect(q('#mi-ready')).to_contain_text('32 cues rescored')
    q('#dialog footer [data-act=close]').click()
    expect(q('#dialog')).to_be_hidden()
    assert save() == before, 'Cancelling a prepared revision changed the live show'

    plan()
    q('#mi-impact').click()
    expect(q('#mi-before')).to_be_visible()
    expect(q('#mi-after')).to_be_visible()
    expect(q('#mi-signal')).to_contain_text('Nightfall analysis')
    expect(q('#mi-delta')).to_contain_text('23 released')
    q('#mi-start').click()
    expect(q('#mi-step')).to_be_enabled()
    expect(q('#mi-seconds')).to_have_text('+0.000 s')
    q('#mi-step').click()
    expect(q('#mi-seconds')).to_have_text('+0.025 s')
    expect(q('#mi-delta')).to_contain_text('23 released')
    delta = q('#mi-delta').inner_text().replace(',', '')
    counts = re.match(r'^(\d+) of (\d+) shared DMX slots changed', delta)
    shared = sum(len(f['personality']['channels']) for f in before['fixtures']) - (65 - 42)
    assert counts and 0 < int(counts[1]) <= int(counts[2]) == shared, delta
    assert q('#mi-before').evaluate('c => c.toDataURL() !== document.querySelector("#mi-after").toDataURL()')
    q('#mi-virtual').check()
    expect(q('#mi-proposed-label')).to_contain_text('virtual replacements on')
    expect(q('#mi-delta')).to_contain_text('23 released')
    # Leave the virtual units lit. Committing must still mute the replacements.
    q('#mi-apply').click()
    expect(q('#dialog')).to_be_hidden()
    after = save()
    verify_revision(before, after)
    q('#undo').click()
    assert save() == before, 'Undo failed to restore the original local edits'
    q('#redo').click()
    assert save() == after, 'Redo failed to restore the approved revision'
    assert not errors and not writes, (errors, writes)
    print('PASS Nightfall 400 mounts, MVR +250 mm, muted Rivale 65 to 42, protected focus, '
          'wheel, level, pixels and video call, 32 rescored cues, individual keep, stale review, cancel, '
          '25 ms comparison, undo and redo.')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('base', nargs='?', default='http://127.0.0.1:5302/')
    parser.add_argument('--local-model', action='store_true',
                        help='Start Studio and the Director on loopback and test with a loaded LM Studio model.')
    args = parser.parse_args()
    base = 'http://127.0.0.1:5191/' if args.local_model else args.base.rstrip('/') + '/'
    url = urlsplit(base)
    if (not __debug__ or url.scheme not in ('http', 'https')
            or url.hostname not in ('127.0.0.1', '::1', 'localhost')):
        parser.error('Use a loopback preview with Python assertions enabled.')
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
                                 reduced_motion='reduce', locale='en-US'), base, args.local_model)
        finally:
            browser.close()
