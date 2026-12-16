"""Verify the equipment inspector and an editable production score without devices or a model."""
import argparse
import json
from playwright.sync_api import sync_playwright, expect

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('base', nargs='?', default='http://127.0.0.1:5284/')
options = parser.parse_args()


def downloaded(page, selector):
    with page.expect_download() as file:
        page.locator(selector).click()
    return json.loads(file.value.path().read_text(encoding='utf-8-sig'))


def saved(page):
    page.locator('button.project').click()
    data = downloaded(page, '#dialog [data-act=save]')
    page.keyboard.press('Escape')
    return data


def run(page):
    errors, posts = [], []
    page.on('pageerror', lambda e: errors.append(e.stack))
    page.on('request', lambda r: posts.append(r.url) if r.method == 'POST' else None)
    page.route('https://static.cloudflareinsights.com/**', lambda route: route.abort())
    page.set_default_timeout(12000)
    q = page.locator
    page.goto(options.base.rstrip('/') + '/?show=equipment', wait_until='domcontentloaded', timeout=30000)
    expect(q('#eq-top')).to_contain_text('400 / 400', timeout=20000)
    expect(q('#eq-detail')).to_contain_text('Rivale Profile')
    expect(q('#eq-detail')).to_contain_text('4–52° beam')
    expect(q('#eq-top')).to_contain_text('101 universes')
    expect(q('#eq-save')).to_be_disabled()

    def layout(keys):
        for w, h in [(320, 625), (390, 844), (768, 900), (1440, 920)]:
            page.set_viewport_size({'width': w, 'height': h})
            for selector in ['#dialog', '#eq', '#eq-top', '.eq-foot'] + keys:
                assert q(selector).evaluate('e=>e.scrollWidth <= e.clientWidth+1'), (w, selector)
            assert q('#eq-top nav').evaluate('e=>e.offsetHeight<58')

    layout(['#eq-detail', '#eq-list'])
    q('#eq-next').click()
    expect(q('#eq-found')).to_contain_text('101–200')
    q('#eq-find').fill('123456')
    expect(q('#eq-list')).to_contain_text('No matching')
    q('#eq-find').fill('VL3600')
    q('[data-eq-unit]').first.click()
    expect(q('#eq-channels')).to_contain_text('GDTF planning functions')
    q('#eq-filter').fill('Gobo2Pos')
    expect(q('#eq-channels')).to_contain_text('Master 20 · DMX 41–120')
    sample = q('#eq-sample')
    for value, label in [('20=40 21=128 22=0', 'Index'), ('20=41 21=128 22=0', 'Stop'),
                         ('20=41 21=128 22=13', 'Forward')]:
        sample.fill(value)
        expect(q('#eq-channels .eq-function strong')).to_have_text(label)
    layout(['#eq-detail', '#eq-channels'])
    sample.fill('20=41 21=128')
    expect(q('#eq-channels')).to_contain_text('Missing slots 22')
    sample.fill('20=41 21=256')
    expect(q('#eq-channels')).to_contain_text('Use each slot once')
    expect(q('#eq-save')).to_be_disabled()
    q('#eq-find').fill('Truss 1 1')
    q('[data-eq-unit="0"]').click()
    expect(q('#eq-sample')).to_have_value('')
    q('#eq-accessory').fill('Breakup diffuser')
    q('#eq-angle').fill('26')
    q('#eq-gain').fill('73')
    expect(q('#eq-lens-view')).to_contain_text('4.62 m')
    q('.eq-prisms summary').click()
    q('#eq-rpm').fill('1200')
    expect(q('#eq-save')).to_be_disabled()
    q('#eq-estimate').click()
    expect(q('#eq-rpm')).to_have_value('60')
    q('#eq-rpm').fill('135')
    q('#eq-linear').fill('7.5')
    layout(['#eq-detail', '.eq-prisms'])
    q('#eq-blades > summary').click()
    q('#eq-b-test').select_option('0')
    q('#eq-b-travel').press('End')
    expect(q('#eq-b-projection')).to_have_text('0% open')
    q('#eq-b-travel').press('Home')
    expect(q('#eq-b-projection')).to_have_text('100% open')
    q('#eq-b-use').check()
    q('#eq-b-source').fill('Reference A')
    q('#eq-b-0edge').select_option('1')
    expect(q('#eq-b-status')).to_contain_text('exactly one blade')
    expect(q('#eq-save')).to_be_disabled()
    q('#eq-b-1edge').select_option('0')
    q('#eq-b-0swap').check()
    q('#eq-b-0a').fill('500')
    q('#eq-b-0b').fill('500')
    q('#eq-b-travel').press('End')
    expect(q('#eq-b-projection')).to_have_text('50% open')
    q('#eq-blades details summary').click()
    q('#eq-b-0ah').fill('510')
    expect(q('#eq-save')).to_be_disabled()
    q('#eq-b-0ah').fill('185')
    q('#eq-b-test').select_option('cue')
    expect(q('#eq-b-turn')).to_be_disabled()
    expect(q('#eq-b-projection')).to_have_text('100% open')
    layout(['#eq-detail', '#eq-blades', '.eq-b-table', '.eq-b-scope'])
    q('#eq-filter').fill('prism')
    expect(q('#eq-channels')).to_contain_text('index / spin')
    q('#eq-filter').fill('pan')
    expect(q('#eq-channels')).not_to_contain_text('Tilt')
    q('#eq-match').check()
    q('#eq-score-tab').click()
    expect(q('#eq-graph button')).to_have_count(32)
    expect(q('#eq-graph button').first).to_be_visible()
    layout(['#eq-score', '#eq-editor', '#eq-cues'])
    expect(q('#eq-width')).to_be_enabled()
    q('#eq-none').click()
    expect(q('#eq-total')).to_have_text('0 light · 0 pixel · 0 FX')
    q('#eq-all').click()
    q('#eq-graph button').nth(6).click()
    expect(q('#eq-editor')).to_contain_text('Open water')
    q('#eq-palette').select_option('jade')
    q('#eq-pattern').select_option('facets')
    q('#eq-level').press('Home')
    q('#eq-level').press('ArrowRight')
    expect(q('#eq-pin')).to_be_checked()
    q('#eq-style').select_option('noir')
    q('#eq-draft').click()
    expect(q('#eq-palette')).to_have_value('jade')
    expect(q('#eq-pattern')).to_have_value('facets')
    expect(q('#eq-level')).to_have_value('1')
    q('#eq-undo').click()
    expect(q('#eq-level')).to_have_value('1')
    q('#eq-cues button').nth(2).click()
    q('#eq-use').uncheck()
    q('#eq-settings summary').click()
    q('#eq-replace').check()
    report = downloaded(page, '#eq-export')
    assert report['cues'][2]['decision']['note'] == 'Skipped'
    assert report['cues'][6]['arc']['level'] == 1
    assert report['cues'][6]['pixels'][0]['pattern'] == 'facets'
    assert report['patch']['valid'] and len(report['fixtures']) == 400
    fit = report['fixtures'][0]['bladeFit']
    assert fit['catalog'] == 'rivale-65' and fit['source'] == 'Reference A'
    assert fit['blades'][0] == {'edge':1, 'swap':True, 'a':{'half':185,'full':500}, 'b':{'full':500}}
    assert all('bladeFit' not in f for f in report['fixtures'][1:])
    q('#eq-save').click()
    expect(q('#dialog')).to_be_hidden()
    result = saved(page)
    assert result['fixtures'][0]['accessory'] == {'name': 'Breakup diffuser', 'angle': 26, 'transmission': .73}
    assert result['fixtures'][0]['prismFit'] == {'catalog':'rivale-65','circular':6,'linear':7.5,'rpm':135,'travel':360}
    assert result['equipmentPreview']
    assert result['fixtures'][0]['bladeFit'] == fit
    assert result['cues'][6]['arc']['palette'] == 'jade'
    q('#undo').click()
    before = saved(page)
    assert before['cues'][2] == result['cues'][2]
    assert 'accessory' not in before['fixtures'][0] and 'prismFit' not in before['fixtures'][0]
    assert 'bladeFit' not in before['fixtures'][0]
    assert all(e in result['effects'] for e in before['effects'])
    q('#redo').click()
    assert saved(page) == result
    page.reload(wait_until='domcontentloaded')
    expect(q('#eq-accessory')).to_have_value('Breakup diffuser')
    expect(q('#eq-rpm')).to_have_value('135')
    expect(q('#eq-b-use')).to_be_checked()
    expect(q('#eq-b-0ah')).to_have_value('185')
    page.keyboard.press('Escape')
    q('button.project').click()
    q('[data-phase=program]').click()
    q('#dialog [data-act=equipment]').click()
    expect(q('#eq-top')).to_be_visible()
    assert not errors and not posts, (errors, posts)
    print('Equipment passed on 400 fixtures. Lens, mobile, musical decisions, pin, omit, handoff, '
          'save, undo, redo, reload and project menu passed.')


with sync_playwright() as pw:
    browser = pw.chromium.launch(channel='chrome', headless=True, args=['--mute-audio'])
    try:
        run(browser.new_page(viewport={'width': 1440, 'height': 920}, locale='en-US',
                             service_workers='block', reduced_motion='reduce'))
    finally:
        browser.close()
