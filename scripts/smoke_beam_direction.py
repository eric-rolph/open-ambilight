"""Rehearse a saved Nightfall transfer in isolated Chrome. Optional live inference stays on loopback."""
import argparse
import json
import threading
from contextlib import ExitStack
from functools import partial
from http.server import ThreadingHTTPServer
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

from smoke_direction import Server

BASE = 'http://127.0.0.1:5191/'
DIRECT = 'http://127.0.0.1:5193/api/direct'


def run(page, kit, live, evidence, lens=False):
    q = page.locator
    errors, inputs, replies, delayed = [], [], [], []
    page.on('pageerror', lambda e: errors.append(str(e)))

    def route(r):
        req = r.request
        if req.method in ('GET', 'HEAD') and req.url.startswith(BASE) and '/api/' not in req.url:
            return r.continue_()
        if req.url == DIRECT and req.method == 'OPTIONS':
            return r.fulfill(status=204, headers={'Access-Control-Allow-Origin': BASE[:-1],
                                                 'Access-Control-Allow-Methods': 'POST',
                                                 'Access-Control-Allow-Headers': 'content-type,x-studio-input'})
        if req.url == DIRECT and req.method == 'POST' and req.post_data_json.get('task') == 'beam_target':
            inputs.append(req.post_data_json)
            if len(inputs) == 2:
                delayed.append(r)
                return
            if live:
                return r.continue_()
            if lens:
                return r.fulfill(json=dict(x=1, depth=1, diameter=inputs[-1]['current']['diameter']+.01, model='fixture'),
                                 headers={'Access-Control-Allow-Origin': BASE[:-1]})
            return r.fulfill(json=dict(x=5.34609, depth=2.43337, diameter=3.17525, model='fixture'),
                             headers={'Access-Control-Allow-Origin': BASE[:-1]})
        if req.method == 'POST':
            errors.append('Unexpected POST')
        r.abort()

    page.context.route('**/*', route)
    page.context.route_web_socket('**/*', lambda ws: ws.on_message(lambda _: None))
    page.on('response', lambda response: replies.append(response)
            if response.url == DIRECT and response.request.method == 'POST' else None)
    page.set_default_timeout(30000)
    page.goto(BASE + '?show=nightfall&mix=redrocks&paused=1', wait_until='domcontentloaded')
    expect(q('#status')).to_contain_text('400 fixtures')

    def load(method, file):
        with page.expect_file_chooser() as choice:
            q('#dialog [data-act=' + method + ']').click()
        choice.value.set_files(kit / file)

    def report():
        with page.expect_download() as result:
            q('#mi-spare-report').click()
        return json.loads(result.value.path().read_bytes())['requests'][0]['deckTargetsM'][0]

    q('button.project').click()
    load('open', 'original.show.json')
    expect(q('#dialog')).to_be_hidden()
    q('[data-act=files]:visible').first.click()
    load('importMvr', 'return.mvr')
    expect(q('[data-mi=cad]')).to_have_attribute('aria-pressed', 'true')
    q('#mi-base').set_input_files(kit / 'original.mvr')
    expect(q('#mi-ancestor')).to_contain_text('original.mvr')
    with page.expect_file_chooser() as choice:
        q('#mi-resume-review').click()
    choice.value.set_files(kit / ('lens-review.cad.json' if lens else 'review.cad.json'))
    expect(q('#mi-review-state')).to_contain_text('Restored drawing choices')
    q('#mi-prepare').press('Enter')
    expect(q('#mi-apply')).to_be_enabled()
    q('#mi-beam-jump').click()
    q('#mi-start').click()
    expect(q('#mi-beam-distance')).to_have_text('0.00 m apart')
    before = report()
    if lens:
        q('#mi-beam-width-key').select_option('1')
        q('#mi-beam-width-locate').click()
        expect(q('#mi-seconds')).to_have_text(f"+{before['widths'][1]['secondsFromGo']:.3f} s")
        expect(q('#mi-beam-match')).to_be_enabled()
    else:
        assert 'diameter' not in before
    panel = q('#mi-beam-director')
    panel.locator('summary').click()
    brief = q('#mi-beam-brief')
    ask = q('#mi-beam-propose')
    status = q('#mi-beam-feedback')
    depth = q('#mi-beam-depth')
    size = q('#mi-beam-diameter')
    move = 'Move 0.25 metres upstage from the original center. Match its original diameter. Keep X the same.'
    if lens:
        size = q('#mi-beam-width-value')
        move = 'Widen this beam by one centimeter. Keep the position fixed.'
    brief.fill(move)
    ask.click()
    expect(ask).to_have_text('Suggest target', timeout=150000)
    assert len(inputs) == len(replies) == 1, (errors, status.inner_text())
    data = inputs[0]
    timed = 'zoomDemand' in before
    assert set(data) == {'task', 'brief', 'width', 'depth', 'canSize', 'current', 'original'} | ({'lens'} if timed else set())
    if timed:
        window = data['lens']
        assert window['secondsFromGo']==before['widths'][1]['secondsFromGo']
        assert window['limitDegPerSecond']==float(q('#mi-beam-rate').input_value())
        assert window['minDiameter']<=data['current']['diameter']<=window['maxDiameter']-.02
    assert data['brief'] == move and data['canSize']
    assert data['current']['diameter'] == (before['widths'][1]['diameter'] if lens else 0)
    assert set(data['original']) == set(data['current']) == {'x', 'depth', 'diameter'}
    original = data['original']
    result = replies[0].json()
    print('INFERENCE' if live else 'FIXTURE', data, result, flush=True)
    assert status.inner_text().startswith('Preview only'), status.inner_text()
    if lens:
        current = data['current']
        assert abs(float(size.input_value()) - current['diameter'] - .01) < .00005
        assert abs(float(q('#mi-beam-x').input_value()) - current['x']) < .00005
        assert abs(float(depth.input_value()) - current['depth']) < .00005
        assert report() == before
        if evidence:
            panel.screenshot(path=evidence/'suggestion.png')
        size.fill(str(current['diameter']+.02))
        q('#mi-beam-hold').click()
        expect(q('#mi-apply')).to_be_enabled()
        expect(q('#mi-beam-hold')).to_be_disabled()
        after = report()
        before['widths'][1]['diameter'] += .02
        if timed:
            assert after.pop('zoomDemand')['peakDegPerSecond']<=window['limitDegPerSecond']+1e-6
            before.pop('zoomDemand')
        assert after == before and not errors, errors
        print('PASS selected width, human revision, identical positions, other widths and opening diameter')
        return
    assert abs(float(depth.input_value()) - original['depth'] - .25) < .001
    assert abs(float(q('#mi-beam-x').input_value()) - original['x']) < .001
    assert abs(float(size.input_value()) - original['diameter']) < .001
    expect(q('#mi-beam-note')).to_contain_text('Gold dashes')
    assert report() == before
    for width in (320, 390, 768, 1440):
        page.set_viewport_size({'width': width, 'height': 900})
        assert q('#mi-beam').evaluate('e=>e.scrollWidth<=e.clientWidth+1'), width
    expect(q('#mi-beam-note')).to_contain_text('Gold dashes')
    expect(size).to_have_value(str(result['diameter']))
    if evidence:
        q('#mi-beam').screenshot(path=evidence / 'proposal.png')
    # A delayed, otherwise valid answer cannot overwrite a human adjustment.
    ask.click()
    for _ in range(100):
        if delayed:
            break
        page.wait_for_timeout(30)
    assert delayed
    depth.fill('2.5')
    delayed.pop().fulfill(json=dict(x=3, depth=3, diameter=3, model='late'),
                          headers={'Access-Control-Allow-Origin': BASE[:-1]})
    expect(ask).to_have_text('Suggest target')
    expect(depth).to_have_value('2.5')
    q('#mi-beam-import').click()
    reply = q('#mi-beam-reply')
    reply.fill('{"x":4,"depth":3,"diameter":0.001}')
    q('#mi-beam-read').click()
    expect(status).to_contain_text('Diameter unavailable')
    expect(depth).to_have_value('2.5')
    reply.fill('{"x":4,"depth":3,"diameter":2,"apply":true}')
    q('#mi-beam-read').click()
    expect(depth).to_have_value('2.5')
    assert report() == before
    q('#mi-beam-hold').click()
    expect(q('#mi-apply')).to_be_enabled()
    expect(q('#mi-beam-hold')).to_be_disabled()
    expect(depth).to_have_value('2.5')
    after = report()
    assert after['depth'] == 2.5 and after['diameter'] == float(result['diameter'])
    with page.expect_download() as review:
        q('#mi-save-review').click()
    doc = json.loads(review.value.path().read_bytes())
    assert doc['format'].endswith('cad-review-6') and move not in str(doc)
    assert not errors, errors
    print('PASS • editable draft, stale reply, rejected overreach, human adjustment, version 6')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('kit', type=Path, help='Tour folder from smoke_cad_aim.py --evidence')
    parser.add_argument('--local-model', action='store_true')
    parser.add_argument('--evidence', type=Path)
    parser.add_argument('--lens', action='store_true', help='Use a touring kit with lens-review.cad.json')
    args = parser.parse_args()
    if not __debug__:
        parser.error('Enable Python assertions.')
    if args.evidence:
        args.evidence.mkdir(parents=True, exist_ok=True)
    with ExitStack() as stack:
        server = stack.enter_context(ThreadingHTTPServer(('127.0.0.1', 5191), partial(Server, directory='dist')))
        threading.Thread(target=server.serve_forever, daemon=True).start()
        stack.callback(server.shutdown)
        if args.local_model:
            import ai_director
            director = stack.enter_context(ai_director.serve())
            stack.callback(director.shutdown)
        pw = stack.enter_context(sync_playwright())
        browser = pw.chromium.launch(channel='chrome', headless=True, args=['--mute-audio'])
        stack.callback(browser.close)
        page = browser.new_page(service_workers='block', reduced_motion='reduce', locale='en-US')
        run(page, args.kit, args.local_model, args.evidence, args.lens)
