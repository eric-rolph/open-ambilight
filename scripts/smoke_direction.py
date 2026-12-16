"""Exercise the production score on an isolated build. Optional model test uses loopback only."""
import argparse
import json
import threading
from collections import Counter
from functools import partial
from http.server import ThreadingHTTPServer

from playwright.sync_api import sync_playwright, expect
from studio_assets import StudioAssets


class Server(StudioAssets):
    def log_message(self, *args):
        pass

    def copyfile(self, a, b):
        try:
            super().copyfile(a, b)
        except ConnectionError:
            pass


def exported(page, selector):
    with page.expect_download() as event:
        page.locator(selector).click()
    return json.loads(event.value.path().read_text(encoding='utf-8-sig'))


def run(p, local_model):
    errors, posts = [], []
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.on('request', lambda r: posts.append(r.url) if r.method == 'POST' else None)
    # No external connections in either mode.
    p.route('**/*', lambda r: r.continue_() if r.request.url.startswith(
        ('http://127.0.0.1:5191/', 'http://127.0.0.1:5193/api/direct')) else r.abort())
    p.set_default_timeout(15000)
    q = p.locator
    p.goto('http://127.0.0.1:5191/?show=equipment&tab=score', wait_until='domcontentloaded')
    cues = q('#eq-graph button')
    expect(cues).to_have_count(32, timeout=25000)
    cues.nth(6).click()
    # Count physical prism selectors independently of the production scorer.
    # VL3600 Flat Prism joins Rivale Prism 2 and Lucius Linear Prism.
    baseline = exported(p, '#eq-export')
    assert baseline['patch']['valid'] and len(baseline['fixtures']) == 400
    modes = Counter(tuple(f['mode']) for f in baseline['fixtures'] if f['enabled'])
    prisms = {
        ('Ayrton', 'Rivale Profile', 'Extended 65 ch · V117'): 96,
        ('Vari-Lite', 'VL3600 Profile IP', '16-bit Extended 54 ch'): 48,
        ('Elation', 'Proteus Lucius', 'Extended 68 ch'): 24,
    }
    assert sum(modes.values()) == 400 and all(modes[k] == n for k, n in prisms.items()), modes
    supported = sum(prisms.values())
    unsupported = len(baseline['fixtures']) - supported
    impact = baseline['cues'][6]['decision']
    assert impact['intent'] == 'fan' and impact['optics']['applied'] == supported, impact
    assert impact['optics']['unavailable'] == unsupported and impact['optics']['kept'] == 0, impact
    expect(q('#eq-optical-note')).to_have_text(
        f'Linear prism · {supported} programmed · {unsupported} unsupported')
    print('Linear prism check passed on 96 Rivale, 48 VL3600 and 24 Lucius units.')
    expect(q('#eq-story')).to_contain_text('Impact')
    expect(q('#eq-proposed')).to_have_attribute('aria-pressed', 'true')
    expect(q('#eq-time')).to_contain_text('00:30')
    time = q('#eq-time').inner_text()
    q('#eq-original').click()
    expect(q('#eq-original')).to_have_attribute('aria-pressed', 'true')
    q('#eq-proposed').click()
    expect(q('#eq-time')).to_have_text(time)
    q('#eq-brief').fill('Impacts glacier strike. Impacts wall facets ember 45%. Impacts optical halo.')
    q('#eq-words').click()
    expect(q('#eq-message')).to_contain_text('4 cues updated')
    expect(q('#eq-optic')).to_have_value('halo')
    expect(q('#eq-pixel-level')).to_have_value('45')
    expect(q('#eq-backing')).to_have_value('ember')
    q('#eq-undo').click()
    q('#eq-lead').click()
    expect(q('#eq-time')).to_contain_text('00:28')
    q('#eq-hit').click()
    expect(q('#eq-time')).to_contain_text('00:30')
    if local_model:
        q('#eq-settings summary').click()
        q('#eq-scope').select_option('family')
        q('#eq-brief').fill('A warm amber sunrise at each impact. Cue 7 optical halo.')
        q('#eq-model').click()
        expect(q('#eq-model')).to_be_enabled(timeout=150000)
        print(q('#eq-message').inner_text(), q('#eq-source').inner_text(), q('#eq-story').inner_text())
        expect(q('#eq-story')).to_contain_text('AI')
        expect(q('#eq-optic')).to_have_value('halo')
        report = exported(p, '#eq-export')
        targeted = [c['number'] for c in report['cues'] if c['decision'].get('origin') == 'AI']
        assert targeted == [7, 12, 23, 28], targeted
        assert posts == ['http://127.0.0.1:5193/api/direct']
        print('Local model passed across four related impacts on 400 fixtures.')
        q('#eq-undo').click()
        q('#eq-scope').select_option('song')
        q('#eq-settings summary').click()
    q('#eq-palette').select_option('jade')
    q('#eq-level').press('ArrowLeft')
    expect(q('#eq-pin')).to_be_checked()
    q('#eq-learn').click()
    expect(q('#eq-message')).to_contain_text('3 cues updated')
    cues.nth(11).click()
    expect(q('#eq-story')).to_contain_text('Learned from cue 7')
    expect(q('#eq-palette')).to_have_value('jade')
    q('#eq-settings summary').click()
    data = exported(p, '#eq-carry')
    assert data['format'] == 'open-ambilight.direction/1'
    assert 'fixtures' not in data
    q('#eq-undo').click()
    expect(q('#eq-palette')).not_to_have_value('jade')

    def load():
        q('#eq-file').set_input_files(dict(name='direction.json', mimeType='application/json',
                                           buffer=json.dumps(data).encode()))

    load()
    expect(q('#eq-message')).to_contain_text('31 cues loaded')
    expect(q('#eq-palette')).to_have_value('jade')
    data['cues'][0]['time'] = 100
    load()
    expect(q('#eq-message')).to_contain_text('Check timing')
    expect(q('#eq-palette')).to_have_value('jade')
    q('#eq-optics').uncheck()
    assert all('optics' not in c['decision'] for c in exported(p, '#eq-export')['cues'])
    if local_model:
        q('#eq-optics').check()
        q('#eq-brief').fill('Start cool, leave space before the impacts. Return with warmth on the last drop. Cue 28 optical fan.')
        q('#eq-model').click()
        expect(q('#eq-model')).to_be_enabled(timeout=260000)
        print(q('#eq-message').inner_text())
        report = exported(p, '#eq-export')
        targeted = [c['number'] for c in report['cues'] if c['decision'].get('origin') == 'AI']
        assert targeted == [n for n in range(1, 33) if n != 7], targeted
        assert report['cues'][6]['arc']['palette'] == 'jade'
        assert report['cues'][27]['decision']['intent'] == 'fan'
        assert posts == ['http://127.0.0.1:5193/api/direct'] * 3
        print('Two more local batches passed with 31 new decisions, a protected edit and a specified reprise.')
        edits = [n for n in report['notes'] if n.get('fix')]
        if edits:
            q('#eq-check').click()
            q('#eq-refine').click()
            refined = exported(p, '#eq-export')
            def count_effects(data):
                return sum(1 for cue in data['cues'] if cue['decision'].get('effect'))
            assert refined['cues'][6]['arc'] == report['cues'][6]['arc']
            assert count_effects(refined) <= 9
            print(len(edits), 'review edits. FX before and after', count_effects(report), count_effects(refined))
            q('#eq-undo').click()
            restored = exported(p, '#eq-export')
            assert restored['cues'] == report['cues'], 'Undo must restore every cue field'
            print('All 32 exported cue records restored after review undo.')
    else:
        assert not posts, posts
    assert not errors, errors
    print('A/B time, seeded edits, learned scope, undo, portable file, bad timing and optical isolation passed.')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--local-model', action='store_true',
                        help='Use the Studio default LM Studio model on this machine.')
    args = parser.parse_args()
    with ThreadingHTTPServer(('127.0.0.1', 5191), partial(Server, directory='dist')) as server:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        director = None
        if args.local_model:
            import ai_director
            director = ai_director.serve()
        try:
            with sync_playwright() as pw:
                browser = pw.chromium.launch(channel='chrome', headless=True, args=['--mute-audio'])
                run(browser.new_page(viewport={'width': 1440, 'height': 960}, service_workers='block'),
                    args.local_model)
                browser.close()
        finally:
            if director:
                director.shutdown()
                director.server_close()
            server.shutdown()
