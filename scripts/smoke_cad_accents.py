"""Exercise the Studio inspector, mode review and virtual channel readback on loopback."""
import argparse
import csv
import io
import json
from pathlib import Path
import subprocess
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright
from smoke_mvr_reconcile import moved
from smoke_tracking_depth import download


def offline_completion(path):
    """For this rehearsal only, run the Director's exact prompt on local weights.

    Test the Studio/Director route and real inference without a model server.
    The model must produce valid JSON unassisted. No retries or fallback.
    """
    import os
    os.environ.update(HF_HUB_OFFLINE='1', TRANSFORMERS_OFFLINE='1', HF_HUB_DISABLE_TELEMETRY='1')
    import torch
    from transformers import AutoModelForCausalLM, AutoTokenizer
    from ai_director import ModelError
    from model_providers import _unique_fields
    from time import perf_counter
    path = path.resolve(strict=True)
    if path.suffix.lower() != '.gguf':
        raise ValueError('Supply a single local GGUF model.')
    options = dict(gguf_file=path.name, local_files_only=True, trust_remote_code=False)
    device = 'cuda' if torch.cuda.is_available() else 'cpu'
    tokenizer = AutoTokenizer.from_pretrained(str(path.parent), **options)
    model = AutoModelForCausalLM.from_pretrained(
        str(path.parent), **options, dtype=torch.float16 if device == 'cuda' else torch.float32,
    ).to(device).eval()
    print('In-process Transformers', model.config.model_type, path.name, device, flush=True)

    @torch.inference_mode()
    def complete(payload):
        if payload['response_format']['json_schema']['name'] != 'production_rescore':
            raise ModelError('Only single-style rescore requests are supported in this test.')
        started = perf_counter()
        inputs = tokenizer.apply_chat_template(
            payload['messages'], add_generation_prompt=True, return_tensors='pt', return_dict=True,
        ).to(device)
        ids = model.generate(**inputs, do_sample=False, max_new_tokens=payload['max_tokens'],
                             pad_token_id=tokenizer.eos_token_id)
        answer = tokenizer.decode(ids[0, inputs['input_ids'].shape[-1]:], skip_special_tokens=True)
        print(f'Local inference {perf_counter() - started:.2f} s, raw answer {answer[:256]!r}', flush=True)
        return json.loads(answer, object_pairs_hook=_unique_fields)

    return complete


def fixture_study():
    # Use the installed charts, including any future slot changes. Expected
    # addresses and output bytes below are independent of this generator.
    return subprocess.check_output(['node', '-e', """
        const j = require('jiti').createJiti(process.cwd() + '/rehearsal.js');
        const { fixture, createShow, makeLayer } = j('./src/studio/presets.ts');
        const { applyPersonality } = j('./src/studio/personalities.ts');
        const { factory } = j('./src/studio/patchCommands.ts');
        const s = createShow('blank');
        s.name = 'Shutter rehearsal';
        s.fixtures = ['color-strike-m-30', 'ayrton-cobra-39'].map((key, i) =>
            applyPersonality(fixture('moving_head', 'truss', .3 + .4*i, .2, .4, {
                id: 'head' + i, name: i ? 'Spin' : 'Flash', dmxChannel: i ? 101 : 41,
            }), factory.find(p => p.catalog === key), true));
        const white = { effect:'solid', colors:Array(3).fill('#ffffff'), level:1, signal:'off' };
        s.cues[0].layers = [
            makeLayer({ ...white, name:'Hold', mask:['head1'] }),
            makeLayer({ ...white, name:'Sweep', mask:['head1'], panSpin:.5, tiltSpin:-.5,
                strobe:{mode:'strobe',rate:12} }),
            makeLayer({ ...white, name:'Downbeat', mask:['head0'],
                strobe:{mode:'pulse',rate:13,duty:.36,tube:.72},
                program:{origin:'assistant',fields:{strobe:'operator'}} }),
        ];
        process.stdout.write(j('./src/studio/tourShow.ts').serializeTourShow(
            j('./src/studio/model.ts').validateShow(s)));
    """], cwd=Path(__file__).resolve().parents[1])


def run(page, base, evidence, local_model=False):
    q = page.locator
    errors = []
    prompts = []
    direct = 'http://127.0.0.1:5193/api/direct'

    def restrict(route):
        req = route.request
        if local_model and req.url == direct and req.method in ('OPTIONS', 'POST'):
            if req.method == 'POST':
                data = req.post_data_json
                assert data['task'] == 'plan'
                text = data['context']
                assert '"strobeHzMapped":2' in text and '"panSpin":1' in text
                assert 'Protected layer controls by count' in text
                assert not any(word in text for word in ('Downbeat', 'head1', 'Shutter rehearsal', 'dmxChannel'))
                prompts.append(text)
            return route.continue_()
        if req.method in ('GET', 'HEAD') and req.url.startswith(base) and '/api/' not in req.url:
            return route.continue_()
        return route.abort()

    page.context.route('**/*', restrict)
    page.context.route_web_socket('**/*', lambda ws: ws.on_message(lambda _: None))
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.set_default_timeout(12000)

    def capture(name):
        if evidence:
            page.screenshot(path=evidence / (name + '.png'))

    def export(selector):
        with page.expect_download() as result:
            q(selector).click()
        return result.value.path().read_bytes()

    page.goto(base + '?show=desk&paused=1', wait_until='domcontentloaded')
    q('button.project').click()
    with page.expect_file_chooser() as picker:
        q('#dialog [data-act=open]').click()
    picker.value.set_files(dict(name='Accents.show.json', mimeType='application/json', buffer=fixture_study()))
    expect(q('button.project span')).to_have_text('Shutter rehearsal')
    q('[data-act=design]:visible').first.click()
    shutter = q('[data-key="strobe.mode"]')

    def reveal():
        details = shutter.locator('xpath=ancestor::details[1]')
        if not details.evaluate('e=>e.open'):
            details.locator('summary').first.click()

    reveal()
    expect(shutter).to_have_value('inherit')
    shutter.select_option('open')
    tube = q('[data-key="strobe.tube"]')
    expect(tube).to_have_value('0')
    for axis in ('panSpin', 'tiltSpin'):
        reveal()
        q('[data-act="stopSpin:' + axis + '"]').click()
        expect(q('[data-spin="' + axis + '"] output')).to_have_text('0%')
    stopped = download(page)
    hold = stopped['cues'][0]['layers'][0]
    assert hold['strobe'] == dict(mode='open', rate=0, tube=0)
    assert hold['panSpin'] == hold['tiltSpin'] == 0
    assert all(hold['program']['fields'][key] == 'operator' for key in ('panSpin', 'tiltSpin', 'strobe'))
    reveal()
    q('[data-act="inheritSpin:panSpin"]').click()
    assert 'panSpin' not in download(page)['cues'][0]['layers'][0]
    q('#undo').click()
    assert download(page) == stopped
    reveal()
    shutter.select_option('inherit')
    assert 'strobe' not in download(page)['cues'][0]['layers'][0]
    q('#undo').click()
    assert download(page) == stopped
    print('PASS explicit shutter and motor stops, inherit and single undo')

    files = '[data-act=files]:visible'
    q(files).first.click()
    mvr = export('#dialog [data-act=exportMvr]')
    page.keyboard.press('Escape')
    q(files).first.click()
    with page.expect_file_chooser() as picker:
        q('#dialog [data-act=importMvr]').click()
    picker.value.set_files(dict(name='Return.mvr', mimeType='application/zip', buffer=moved(mvr, 250, True)))
    expect(q('[data-mi=cad]')).to_have_attribute('aria-pressed', 'true')
    q('#mi-base').set_input_files(dict(name='Base.mvr', mimeType='application/zip', buffer=moved(mvr, -50, False)))
    expect(q('#mi-ancestor')).to_contain_text('Base.mvr')
    expect(q('#mi-summary')).to_contain_text('1 conflict')
    expect(q('#mi-apply')).to_be_disabled()
    q('select[data-resolve="0/xyz"]').select_option('returned')
    if not q('#mi-production').evaluate('e => e.open'):
        q('#mi-production summary').first.click()
    q('#mi-unit').select_option(index=0)
    q('#mi-mode-review > details > summary').press('Enter')
    impact = q('#mi-mode-impact')
    for key, fit in [('jdc1-easy-11', False), ('jdc1-normal-23', True)]:
        q('#mi-mode-search').fill(key)
        row = q('#mi-mode-review [data-mode-key="' + key + '"]')
        expect(row).to_have_attribute('data-fit', str(fit).lower())
        row.locator('[data-mode-inspect]').press('Enter')
        expect(impact).to_be_visible()
        q('#mi-impact-filter').select_option('protected')
        q('#mi-impact-search').fill('Downbeat')
        rows = impact.locator('[data-impact-status]')
        expect(rows).to_have_count(3)
        expect(q('#mi-adapt')).to_have_count(0)
        report = json.loads(export('#mi-mode-report').decode('utf-8-sig'))
        assert report['fit'] == fit
        trace = [r for r in report['impact']['rows'] if r['attribute'] == 'strobe']
        assert len(trace) == 3
        assert all(r['protected'] and r['owner'] == 'operator' and (r['status'] != 'blocked') == fit for r in trace)
        for width in (390, 1440):
            page.set_viewport_size(dict(width=width, height=940))
            assert impact.evaluate('e => e.scrollWidth <= e.clientWidth + 1')
            capture(key + '-' + str(width))
        if not fit:
            expect(q('#mi-impact-stage')).to_have_count(0)
            q('#mi-impact-close').press('Enter')
    q('#mi-impact-stage').press('Enter')
    if local_model:
        q('#mi-ai summary').click()
        for brief, style in [
            ('Cold industrial techno, metallic white with hard angular cuts and mechanical movement.', 'chrome'),
            ('Light a quiet candlelit acoustic duet for a small theatre. Use warm amber.', 'velvet'),
        ]:
            q('#mi-brief').fill(brief)
            with page.expect_response(direct, timeout=90000) as answer:
                q('#mi-suggest').click()
            result = answer.value.json()
            print('Loopback model reply', result, flush=True)
            assert result == {'commands': ['rescore ' + style]}
            expect(q('#mi-score')).to_have_value(style)
            expect(q('#mi-apply')).to_be_disabled()
    else:
        q('#mi-score').select_option('velvet')
    q('#mi-prepare').click()
    expect(q('#mi-ready')).to_contain_text('1 replacement')
    print('PASS blocked missing controls, protected reports and compatible mode staging')

    if not q('#mi-audition').evaluate('e => e.open'):
        q('#mi-impact').click()
    q('#mi-cue').select_option('main/0')
    q('#mi-start').click()
    expect(q('#mi-step')).to_be_enabled()
    q('#mi-channels > summary').click()
    q('#mi-channel-filter').select_option('all')

    def channels(virtual):
        expect(q('#mi-channel-status')).to_contain_text('virtual replacements on' if virtual else 'replacements muted')
        table = export('#mi-channel-export').decode('utf-8-sig')
        if evidence:
            (evidence / ('virtual.csv' if virtual else 'muted.csv')).write_text(table, encoding='utf-8')
        entries = {int(r['Channel']): r for r in csv.DictReader(io.StringIO(table))}
        assert len(entries) == 69
        for side, slots, values in [
            ('Before', [46, 56, 53], [128, 92, 184]),
            ('After', [45, 44, 47], [132, 92, 184] if virtual else [0, 0, 0]),
            ('Before', [106, 107, 108], [0, 0, 15]),
            ('After', [106, 107, 108], [0, 0, 15]),
        ]:
            got = [int(entries[n][side + ' byte']) for n in slots]
            assert got == values, (side, slots, got, values)

    channels(False)
    q('#mi-virtual').check()
    channels(True)
    for address, texts in [('U1.045', ('Downbeat', 'Operator', 'Protected', 'Pulse 13 Hz')),
                           ('U1.106', ('Hold', 'Stop', 'Sweep', 'Overridden'))]:
        q('#mi-channel-search').fill(address)
        q('button.mi-channel-row').first.click()
        detail = q('#mi-channel-detail .mi-channel-sides > div').last
        for label in texts:
            expect(detail).to_contain_text(label)
        detail.scroll_into_view_if_needed()
        capture(address)
    q('#mi-apply').click()
    expect(q('#dialog')).to_be_hidden()
    approved = download(page)
    assert not approved['fixtures'][0]['enabled']
    assert approved['fixtures'][0]['personality']['catalog'] == 'jdc1-normal-23'
    dx = (approved['fixtures'][0]['x'] - stopped['fixtures'][0]['x']) * stopped['venue']['width']
    assert abs(dx - .25) < 1e-7, dx
    assert approved['cues'][1:] != stopped['cues'][1:]
    for old in stopped['cues'][0]['layers']:
        layer = next(l for l in approved['cues'][0]['layers'] if l['id'] == old['id'])
        for key in ('panSpin', 'tiltSpin', 'strobe'):
            if key in old:
                assert layer[key] == old[key]
                if old['name'] != 'Sweep':
                    assert layer['program']['fields'][key] == 'operator'
    q('#undo').click()
    assert download(page) == stopped
    q('#redo').click()
    assert download(page) == approved
    assert len(prompts) == (2 if local_model else 0)
    assert not errors, errors
    print('PASS three-way 250 mm move, rescore, muted and virtual DMX, ownership, apply, undo and redo')

    # Isolated software rehearsal of a deliberately ambiguous endpoint.
    # The approved production and saved baseline remain untouched.
    copy = json.loads(json.dumps(approved))
    copy['name'] = 'Shutter conflict'
    copy['fixtures'][0]['enabled'] = True
    layer = next(l for l in copy['cues'][0]['layers'] if l['name'] == 'Downbeat')
    layer['strobe']['rate'] = 25

    def rehearse(filename):
        show = json.dumps(copy).encode()
        if evidence:
            (evidence / filename).write_bytes(show)
        q('button.project').click()
        with page.expect_file_chooser() as picker:
            q('#dialog [data-act=open]').click()
        picker.value.set_files(dict(name=filename, mimeType='application/json', buffer=show))
        expect(q('button.project span')).to_have_text(copy['name'])
        q('#top .find-tools').click()
        q('.sm-search input').fill('Touring rig lab')
        q('#dialog [data-act=rigLab]:visible').first.click()
        q('#rl-kind').select_option('none')
        q('#rl-go').click()
        expect(q('#rl-save')).to_be_visible(timeout=60000)

    rehearse('conflict.show.json')
    expect(q('#rl-feedback')).to_contain_text('Discrepancy', timeout=60000)
    issue = q('#rl-main .rl-issues li').filter(has_text='250 also means Open').first
    expect(issue).to_contain_text('U1.045')
    expect(issue).to_contain_text('Check the shutter range')
    for width in (1440, 390, 320):
        page.set_viewport_size(dict(width=width, height=940))
        issue.scroll_into_view_if_needed()
        expect(issue).to_be_in_viewport()
        # The browser rounds scroll boxes to whole CSS pixels.
        assert issue.evaluate('''e => {
            const r = e.getBoundingClientRect()
            return e.scrollWidth <= e.clientWidth + 1 && r.top >= -1 && r.bottom <= innerHeight + 1
                && [e.parentElement, document.querySelector('#dialog')].every(p => {
                    const b = p.getBoundingClientRect()
                    return r.left >= b.left - 1 && r.right <= b.right + 1
                        && r.top >= b.top - 1 && r.bottom <= b.bottom + 1
                })
        }''')
        assert q('#dialog').evaluate('d => d.scrollWidth <= d.clientWidth + 1')
        capture('conflict-' + str(width))
    page.set_viewport_size(dict(width=1440, height=940))
    report = json.loads(export('#rl-save'))
    counts = report['result']['accents']
    assert counts['unverified'] > 0 and counts['byteErrors'] == counts['receiverErrors'] == 0
    error = report['result']['mismatches'][0]['accent']
    assert error['address'] == 45 and error['encoded'] == 250 and error['tick'] == 0
    assert not errors, errors
    print('PASS disputed JDC1 rate visible in Equipment and exported at U1.045')

    page.keyboard.press('Escape')
    expect(q('#dialog')).to_be_hidden()
    copy['name'] = 'Shutter restored'
    layer['strobe']['rate'] = 13
    rehearse('restored.show.json')
    expect(q('#rl-feedback')).not_to_contain_text('Discrepancy')
    q('#rl [data-tab="gear"]').click()
    expect(q('#rl-main .rl-issues')).to_have_count(0)
    restored = json.loads(export('#rl-save'))
    assert restored['flags'] == [] and restored['result']['mismatches'] == []
    clean = restored['result']['accents']
    assert clean['unverified'] == clean['byteErrors'] == clean['receiverErrors'] == 0
    assert clean['samples'] == counts['samples'] == 28800 and clean['blackouts'] == 42
    assert clean['active'] > 0 and report['cues'][0]['hash'] != restored['cues'][0]['hash']
    assert not errors, errors
    print('PASS restored rate cleared the conflict and changed the first cue fingerprint', clean)

    # Force only the tube low on the test receiver for eight frames.
    q('#rl-kind').select_option('channel')
    q('#rl-slot').fill('47')
    q('#rl-byte').fill('0')
    q('#rl-at').fill('100')
    q('#rl-length').fill('200')
    q('#rl-go').click()
    expect(q('#rl-main')).to_contain_text('Hybrid tube × 8', timeout=60000)
    expect(q('#rl-main')).to_contain_text('RGB level difference up to 0.0%')
    capture('tube-fault')
    result = json.loads(export('#rl-save'))
    assert not result['flags'] and not result['result']['mismatches']
    assert [c['hash'] for c in restored['cues']] == [c['hash'] for c in result['cues']]
    fault, = result['failures']
    assert fault['affected'] == 1 and fault['rejoinedMs'] == 300
    assert fault['accents'] == [{'control': 'Hybrid tube', 'samples': 8}]
    assert not errors, errors
    print('PASS isolated U1.047 tube fault detected without RGB changes or damage to playback')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('url', nargs='?', default='http://127.0.0.1:5266/')
    parser.add_argument('--evidence', type=Path)
    model = parser.add_mutually_exclusive_group()
    model.add_argument('--local-model', action='store_true',
                       help='Serve dist and the local Director. Requires a loopback model at 127.0.0.1:1234.')
    model.add_argument('--gguf', type=Path,
                       help='Use an installed GGUF with offline Transformers in the Director test process.')
    args = parser.parse_args()
    address = urlsplit(args.url)
    if (not __debug__ or address.scheme not in ('http', 'https') or address.username is not None
            or address.hostname not in ('localhost', '127.0.0.1', '::1') or address.query or address.fragment):
        parser.error('Use a loopback Studio preview with Python assertions enabled.')
    if args.evidence:
        args.evidence.mkdir(exist_ok=True, parents=True)
    from contextlib import ExitStack
    with ExitStack() as resources:
        if args.local_model or args.gguf:
            import threading
            from functools import partial
            from http.server import ThreadingHTTPServer
            import ai_director
            from smoke_direction import Server
            if args.gguf:
                # Keep validation and the Director HTTP boundary. Only the
                # transport to the external model is replaced in this process.
                from unittest.mock import patch
                resources.enter_context(patch.object(ai_director, '_complete', offline_completion(args.gguf)))
            args.url = 'http://127.0.0.1:5191/'
            server = resources.enter_context(ThreadingHTTPServer(('127.0.0.1', 5191), partial(Server, directory='dist')))
            threading.Thread(target=server.serve_forever, daemon=True).start()
            resources.callback(server.shutdown)
            director = resources.enter_context(ai_director.serve())
            resources.callback(director.shutdown)
        pw = resources.enter_context(sync_playwright())
        browser = pw.chromium.launch(channel='chrome', headless=True, args=['--mute-audio'])
        try:
            run(browser.new_page(viewport=dict(width=1440, height=940), locale='en-US',
                                 service_workers='block', reduced_motion='reduce'),
                args.url.rstrip('/') + '/', args.evidence, bool(args.local_model or args.gguf))
        finally:
            browser.close()
