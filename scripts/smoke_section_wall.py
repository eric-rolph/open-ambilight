"""Rehearse joint lighting and video direction, then a wall-only edit in isolated Chrome."""
import argparse
from contextlib import ExitStack
import json
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright


DIRECT = 'http://127.0.0.1:5193/api/direct'


def run(page, base, model, evidence):
    q = page.locator
    errors, writes, prompts = [], [], []
    page.on('pageerror', lambda error: errors.append(str(error)))

    def restrict(route):
        req = route.request
        if model and req.url == DIRECT:
            if req.method == 'OPTIONS':
                return route.continue_()
            if req.method == 'POST':
                data = req.post_data_json
                assert data['task'] == 'plan' and data['context'].startswith('Production sections v2\n')
                assert 'Truss 1' not in data['context']
                prompts.append(data)
                return route.continue_()
        if req.method not in ('GET', 'HEAD'):
            writes.append((req.method, req.url))
        elif req.url.startswith(base) and '/api/' not in req.url:
            return route.continue_()
        return route.abort()

    page.route('**/*', restrict)
    page.route_web_socket('**/*', lambda ws: ws.on_message(lambda _: None))
    page.set_default_timeout(16000)
    if evidence:
        evidence.mkdir(parents=True, exist_ok=True)

    def capture(name):
        if evidence:
            page.screenshot(path=evidence / (name + '.png'))

    def export(button, name=None):
        with page.expect_download() as download:
            q(button).click()
        if evidence and name:
            download.value.save_as(evidence / name)
        return json.loads(download.value.path().read_bytes().decode('utf-8-sig'))

    def save(name=None):
        q('button.project').first.click()
        data = export('#dialog [data-act=save]', name and name + '.show.json')
        page.keyboard.press('Escape')
        expect(q('#dialog')).to_be_hidden()
        return data

    def reopen(show):
        q('button.project').first.click()
        with page.expect_file_chooser() as picker:
            q('#dialog [data-act=open]').click()
        picker.value.set_files(dict(name='Rehearsal.show.json', mimeType='application/json',
                                    buffer=json.dumps(show).encode()))
        expect(q('button.project span').first).to_have_text(show['name'])
        assert save() == show

    def apply(before, name):
        if q('#sa-ack').is_visible():
            q('#sa-ack').check()
        q('#sa-apply').click()
        expect(q('#sa-apply')).to_be_hidden()
        after = save(name)
        q('#undo').click()
        assert save() == before, 'One undo did not restore the entire production'
        q('#redo').click()
        assert save() == after, 'Redo lost part of the production'
        return after

    def compare(wall_only=False):
        q('#ss-compare').click()
        expect(q('#fr-dmx')).to_be_enabled(timeout=30000)
        expect(q('#fr-source')).to_contain_text('project')
        q('#fr-modes [data-mode=pair]').click()
        images = q('#fr-images canvas')
        expect(images).to_have_count(2)
        if not wall_only:
            expect(q('#fr-images')).to_have_attribute('data-time', '00:31.025')
        # Measure the actual unscaled pair. Count pixels with a visible difference
        # in at least one channel, independently of the displayed percentage.
        changed = images.evaluate_all("""els => {
          const [a,b] = els.map(c => c.getContext('2d').getImageData(0,0,c.width,c.height).data);
          let n=0;
          for(let i=0;i<a.length;i+=4)
            if(Math.max(Math.abs(a[i]-b[i]),Math.abs(a[i+1]-b[i+1]),Math.abs(a[i+2]-b[i+2]))>=8) n++;
          return n/(a.length/4);
        }""")
        print(q('#fr-time').inner_text(), q('#fr-source').inner_text(), f'{changed:.2%} changed', flush=True)
        assert changed > .005, 'The stage did not show a meaningful visual difference'
        capture('wall-only-pair' if wall_only else 'joint-pair')
        q('#fr-dmx').click()
        expect(q('#fc-channel-status')).to_contain_text('40,440 patched addresses', timeout=30000)
        expect(q('#fc-channel-filter')).to_have_value('differences')
        if wall_only:
            expect(q('#fc-channel-count')).to_have_text('No channels in this filter')
        else:
            expect(q('#fc-channel-list .mi-channel-row').first).to_be_visible()
        print('Encoded slots', q('#fc-channel-count').inner_text(), flush=True)
        q('#fc-close').click()
        if wall_only:
            q('#fr-wall').select_option('patch')
            expect(q('#fr-dmx')).to_be_enabled(timeout=30000)
            expect(q('#fr-source')).to_contain_text('matrix program')
            assert images.evaluate_all('c => c[0].toDataURL() === c[1].toDataURL()'), 'Changed patch'
        else:
            q('#fr-passage').click()
            expect(q('#fr-range')).to_contain_text('Loop 00:30.205')
            # Compare after cue 8 has completed its fade. The original wall must
            # resume the same source frame, not restart the generator at zero.
            q('#fr-reset').click()
            q('#fr-scrub').fill('42')
            expect(q('#fr-images')).to_have_attribute('data-time', '00:42.000')
            expect(q('#fr-source')).to_contain_text('project + demo')
            assert images.evaluate_all('c => c[0].toDataURL() === c[1].toDataURL()'), 'Continuation drifted'
            capture('continuation')
        q('#fr-close').click()
        expect(q('.frame-review')).to_have_count(0)

    page.goto(base + '?show=nightfall&mix=showcase&at=31.3&paused=1', wait_until='domcontentloaded')
    expect(q('#status')).to_contain_text('400 fixtures', timeout=25000)
    original = save('before')
    assert 'wallScore' not in original and len(original['cues']) == 32
    # Read the implicit wall through its own editor before Assistant materializes it.
    q('button.wt-open').click()
    q('#wd-files summary').click()
    baseline = export('#wd-json', 'before.walls.json')['scenes']
    assert len(baseline) == 9 and baseline[2]['look'] == 13
    q('#wd-exit').click()
    expect(q('#wd-exit')).to_be_hidden()

    page.keyboard.press('Control+k')
    q('#sa-sections').click()
    panel, parts = q('#section-desk'), q('#ss-parts button')
    style, wall, pin = q('#ss-style'), q('#ss-wall'), q('#ss-pin')
    expect(parts).to_have_count(16)
    parts.nth(2).click()
    expect(q('#ss-time')).to_contain_text('Cue 7 · 00:30.20')
    expect(q('#ss-meters meter')).to_have_count(4)
    expect(q('#ss-together')).not_to_be_checked()
    style.select_option('chrome')
    expect(q('#ss-look')).to_contain_text('Vault')
    expect(q('#ss-image')).to_be_visible()
    old_image = q('#ss-image').evaluate('c => c.toDataURL()')
    wall.select_option('crown')
    expect(q('#ss-look')).to_contain_text('Crown')
    expect(q('#ss-wall-author')).to_have_text('Handpicked')
    assert q('#ss-image').evaluate('c => c.toDataURL()') != old_image
    expect(pin).to_be_checked()
    for width in (1440, 390, 320):
        page.set_viewport_size({'width': width, 'height': 920 if width > 500 else 745})
        wall.scroll_into_view_if_needed()
        expect(wall).to_be_in_viewport()
        expect(q('#ss-stage')).to_be_in_viewport()
        assert panel.evaluate("""d => [d, ...d.querySelectorAll('.ss-content, .ss-edit, #ss-parts')]
          .every(e => e.scrollWidth <= e.clientWidth + 1)"""), width
        capture('desk-' + str(width))
    page.set_viewport_size({'width': 1440, 'height': 920})
    compare()
    q('#ss-stage').click()
    step = q('[data-section-step]')
    expect(step).to_have_count(1)
    lines = q('#sa-lines').input_value()
    assert lines.startswith('rescore sections ') and len(lines.splitlines()) == 1
    expect(q('#sa-diff [data-preview-kind=cue]')).to_have_count(1)
    expect(q('#sa-diff')).to_contain_text('Crown')
    expect(q('#sa-diff')).to_contain_text('Source in')
    expect(q('#sa-diff [data-preview-kind=wall]')).to_have_count(2)
    capture('review')

    # Delete our named copy and clear the draft before reloading the exported
    # direction. A stale analysis must never load, even for the stock recording.
    q('#sa-versions').click()
    q('#sa-name').fill('First drop')
    q('#sa-keep').click()
    expect(q('#sa-storage')).to_contain_text('Saved')
    q('#sa-handoff summary').click()
    packet = export('#sa-send', 'first-drop.versions.json')
    assert packet['format'] == 'open-ambilight/rehearsal-versions/2' and len(packet['score']) == 64
    assert packet['versions'][0]['draft']['text'] == lines
    q('#sa-saved [data-remove]').click()
    q('#sa-saved [data-confirm]').click()
    expect(q('#sa-saved [data-load]')).to_have_count(0)
    q('#sa-cancel').click()
    expect(q('#dialog')).to_be_hidden()
    page.keyboard.press('Control+k')

    def receive(data):
        with page.expect_file_chooser() as chooser:
            q('#sa-open').click()
        chooser.value.set_files(dict(name='first-drop.versions.json', mimeType='application/json',
                                     buffer=json.dumps(data).encode()))

    receive({**packet, 'score': '0' * 64})
    expect(q('#sa-transfer-status')).to_contain_text('matching music analysis')
    expect(q('#sa-apply')).to_be_disabled()
    receive(packet)
    expect(q('#sa-transfer-status')).to_contain_text('Imported 1')
    q('#sa-saved [data-load]').click()
    expect(q('#sa-lines')).to_have_value(lines)
    step.click()
    parts.nth(2).click()
    expect(style).to_have_value('chrome')
    expect(wall).to_have_value('crown')
    q('#ss-together').check()
    q('#ss-fill').click()
    expect(parts.first).to_contain_text('Velvet')
    expect(parts.first).to_contain_text('Follow')
    expect(style).to_have_value('chrome')
    expect(wall).to_have_value('crown')
    # Entirely explicit scope. Leave the non-targeted grooves as-is even
    # if the model invents an accompaniment for them.
    q('#ss-reset').click()
    parts.nth(2).click()
    q('#ss-scope').select_option('pick')
    selections = q('#ss-targets button')
    expect(selections.nth(2)).to_be_disabled()
    for i in [0, 5, 10, 15]:
        selections.nth(i).click()
    q('#ss-fill').click()
    expect(parts.nth(3)).to_contain_text('Keep')
    expect(parts.first).to_contain_text('Velvet')
    expect(parts.nth(5)).to_contain_text('Contrast')
    if model:
        q('#ss-brief').fill('Open with intimate Velvet lighting and a Silk wall. Give every drop Embers '
                            'lighting and a Vault wall. Close in Velvet with Silk.')
        with page.expect_response(lambda r: r.url == DIRECT and r.request.method == 'POST',
                                  timeout=155000) as result:
            q('#ss-ask').click()
        assert result.value.ok, result.value.text()[:400]
        reply = result.value.json()
        assert set(reply) == {'styles', 'wall'} and len(reply['styles']) == len(reply['wall']) == 16
        assert 'fixed style chrome' in prompts[0]['context'] and 'fixed wall crown' in prompts[0]['context']
        print('Local model', reply, flush=True)
        expect(q('#ss-status')).to_contain_text('AI suggestions')
        expect(style).to_have_value('chrome')
        expect(wall).to_have_value('crown')
        parts.first.click()
        for i in (0, 15):
            assert (reply['styles'][i], reply['wall'][i]) == ('velvet', 'silk'), (i,reply)
        for i in (5, 10):
            assert (reply['styles'][i], reply['wall'][i]) == ('inferno', 'vault'), (i,reply)
        for i in (1,3,4,6,7,8,9,11,12,13,14):
            expect(parts.nth(i).locator('strong')).to_have_text('Keep')
        expect(style).to_have_value(reply['styles'][0])
        expect(wall).to_have_value(reply['wall'][0])
        expect(q('#ss-wall-author')).to_have_text('AI suggestion')
        capture('model')
        q('#ss-stage').click()
        model_text = q('#sa-lines').input_value()
        assert 'rescore sections' in model_text and len(model_text) <= 240
        if not q('#sa-name').is_visible():
            q('#sa-versions').click()
        q('#sa-name').fill('Director pass')
        q('#sa-keep').click()
        expect(q('#sa-saved [data-load]')).to_have_count(2)
        if not q('#sa-send').is_visible():
            q('#sa-handoff summary').click()
        director = export('#sa-send', 'director.versions.json')
        assert {v['name']:v['draft']['text'] for v in director['versions']} == {
            'First drop': lines, 'Director pass': model_text}
        q('#sa-versions').click()
        step.click()
        expect(parts.nth(3).locator('strong')).to_have_text('Keep')
        parts.nth(2).click()
        expect(wall).to_have_value('crown')
        q('#ss-close').click()
        # Commit the actual response, check the resulting show and reverse it.
        # Reopen the reviewed operator version on the restored project.
        ai_show = apply(original, 'scoped-model')
        assert ai_show['fixtures'] == original['fixtures']
        changed = [i+1 for i,(a,b) in enumerate(zip(original['cues'],ai_show['cues'])) if a!=b]
        print('Applied model and pinned cues', changed, flush=True)
        assert changed == [1, 2, 7, 12, 23, 30, 31, 32], changed
        assert ai_show['cues'][6]['scoreOrigin']['author'] == 'operator'
        assert all(ai_show['cues'][i-1]['scoreOrigin']['author'] == 'model' for i in changed if i!=7)
        shots = ai_show['wallScore']['score']['scenes']
        for cue_id, look in [(1,6),(7,15),(8,13),(12,13),(23,13),(30,6)]:
            at = ai_show['cues'][cue_id-1]['time']
            cut = next(s for s in reversed(shots) if s['time'] <= at)
            assert cut['look'] == look, (cue_id,cut)
        reopen(ai_show)
        reopen(original)
        page.keyboard.press('Control+k')
        receive(director)
        expect(q('#sa-transfer-status')).to_contain_text('All versions already match')
        expect(q('#sa-saved [data-load]')).to_have_count(2)
        q('#sa-saved [data-load]').filter(has_text='Director pass').click()
        expect(q('#sa-lines')).to_have_value(model_text)
        if not q('#sa-saved [data-load]').first.is_visible():
            q('#sa-versions').click()
        q('#sa-saved [data-load]').filter(has_text='First drop').click()
        expect(q('#sa-lines')).to_have_value(lines)
        step.click()
    q('#ss-keep').click()
    expect(q('#ss-stage')).to_be_disabled()
    parts.nth(2).click()
    expect(pin).not_to_be_checked()
    expect(style).to_have_value('keep')
    expect(wall).to_have_value('keep')
    q('#ss-reset').click()
    parts.nth(2).click()
    expect(style).to_have_value('chrome')
    expect(wall).to_have_value('crown')
    expect(pin).to_be_checked()
    q('#ss-stage').click()
    expect(step).to_have_count(1)
    expect(q('#sa-lines')).to_have_value(lines)

    after = apply(original, 'joint')
    assert {k: v for k, v in after.items() if k != 'wallScore'} == {**original, 'cues': after['cues']}
    assert len(after['cues']) == len(original['cues'])
    changed = [i + 1 for i, (a, b) in enumerate(zip(original['cues'], after['cues'])) if a != b]
    assert changed == [7], changed
    cue = after['cues'][6]
    assert cue['scoreOrigin']['style'] == 'chrome' and cue['scoreOrigin']['pinned']
    assert cue['pixels'] == original['cues'][6]['pixels'] and cue['layers'] != original['cues'][6]['layers']
    cuts = after['wallScore']['score']['scenes']
    assert len(cuts) == 10 and cuts[2]['look'] == 15
    assert cuts[2].get('pinned') and not cuts[3].get('pinned')
    assert cuts[2]['time'] == cue['time'] and cuts[3]['time'] == after['cues'][7]['time']
    assert cuts[3]['look'] == baseline[2]['look'] and cuts[3]['transition'] == 'cut'
    assert abs(cuts[3]['inPoint'] - (cuts[3]['time'] - cuts[2]['time'])) < 1e-7
    assert cuts[:2] == baseline[:2]
    for old, new in zip(baseline[3:], cuts[4:]):
        # Auto transitions depend on shot index. Inserting a cut can make them explicit.
        assert {k: v for k, v in new.items() if k != 'transition'} == old
    print('Only cue 7 and its matching wall range changed. Undo and redo passed.', flush=True)

    # Import an unrelated copy first so an ignored file load cannot pass.
    reopen({**original, 'name': 'Before direction'})
    reopen(after)
    page.keyboard.press('Control+k')
    q('#sa-sections').click()
    parts.nth(2).click()
    expect(pin).to_be_checked()
    expect(q('#ss-look')).to_contain_text('Crown')
    expect(q('#ss-wall-hint')).to_contain_text('Pinned')
    expect(wall).to_be_disabled()
    expect(q('#ss-stage')).to_be_disabled()
    parts.first.click()
    expect(style).to_have_value('keep')
    wall.select_option('crown')
    expect(q('#ss-stage')).to_be_enabled()
    compare(wall_only=True)
    q('#ss-stage').click()
    expect(q('#sa-diff [data-preview-kind=cue]')).to_have_count(0)
    expect(q('#sa-diff [data-preview-kind=wall]')).to_have_count(1)
    final = apply(after, 'wall-only')
    assert {**final, 'wallScore': after['wallScore']} == after
    revised = final['wallScore']['score']['scenes']
    assert revised[0]['look'] == 15 and revised[1:] == cuts[1:]
    assert len(prompts) == int(model) and not errors and not writes, (errors, writes, len(prompts))
    print('PASS joint review, version replay, stale analysis rejection, pins, suggestions, '
          'original wall return, native reload, isolated wall edit, channel comparison and history.')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('base', nargs='?', default='http://127.0.0.1:5264/')
    parser.add_argument('--model', action='store_true',
                        help='Serve dist on loopback and ask the local Director to use a loaded model.')
    parser.add_argument('--evidence', type=Path)
    args = parser.parse_args()
    base = 'http://127.0.0.1:5191/' if args.model else args.base.rstrip('/') + '/'
    url = urlsplit(base)
    if (not __debug__ or url.scheme not in ('http', 'https')
            or url.hostname not in ('127.0.0.1', '::1', 'localhost') and base != 'https://eric-rolph.github.io/open-ambilight/'):
        parser.error('Use the published Studio or a loopback preview with Python assertions enabled.')
    with ExitStack() as resources:
        if args.model:
            import threading
            from functools import partial
            from http.server import ThreadingHTTPServer
            import ai_director
            from smoke_direction import Server

            server = resources.enter_context(ThreadingHTTPServer(('127.0.0.1', 5191), partial(Server, directory='dist')))
            threading.Thread(target=server.serve_forever, daemon=True).start()
            resources.callback(server.shutdown)
            director = resources.enter_context(ai_director.serve())
            resources.callback(director.shutdown)
        pw = resources.enter_context(sync_playwright())
        browser = pw.chromium.launch(channel='chrome', headless=True, args=['--mute-audio'])
        try:
            run(browser.new_page(viewport={'width': 1440, 'height': 920}, service_workers='block',
                                 reduced_motion='reduce', locale='en-US'), base, args.model, args.evidence)
        finally:
            browser.close()
