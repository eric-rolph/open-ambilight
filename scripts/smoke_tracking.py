"""Exercise cue tracking, draft review, undo, project export, reload and assistant safeguards offline."""
import argparse
import json
import re

from playwright.sync_api import expect, sync_playwright

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('base', nargs='?', default='http://127.0.0.1:5284/')
options = parser.parse_args()


def show_file(page):
    q = page.locator
    q('button.project').click()
    with page.expect_download() as file:
        q('#dialog [data-act=save]').click()
    data = json.loads(file.value.path().read_text(encoding='utf-8-sig'))
    page.keyboard.press('Escape')
    return data


def rehearse(page):
    errors, posts = [], []
    page.on('pageerror', lambda e: errors.append(e.stack))
    page.on('request', lambda req: posts.append(req.url) if req.method == 'POST' else None)
    page.route('https://static.cloudflareinsights.com/**', lambda r: r.abort())
    page.set_default_timeout(10000)
    q = page.locator
    page.goto(options.base.rstrip('/') + '/?show=tracking&cue=2', wait_until='domcontentloaded', timeout=30000)
    expect(q('#tk-title')).to_contain_text('Q02', timeout=20000)

    def cell(cue, attr='level'):
        return q(f'[data-t-index="{cue-1}"] [data-t-lane={attr}]')

    expect(cell(1)).to_contain_text('40%')
    expect(cell(2)).to_contain_text('70%')
    expect(cell(3)).to_contain_text('Restore')
    expect(cell(4)).to_contain_text('Q03')
    expect(cell(5)).to_contain_text('Block')
    expect(cell(8)).to_contain_text('Release')
    for width in [320, 390, 768, 1440]:
        page.set_viewport_size({'width': width, 'height': 850})
        for selector in ['#dialog', '#tk', '#tk-ops', '#tk-table', '.tk-foot']:
            assert q(selector).evaluate('e=>e.scrollWidth <= e.clientWidth+1'), (width, selector)
    cell(4).click()
    q('#tk-jump').click()
    expect(q('#tk-title')).to_contain_text('Q03')
    q('#tk-percent').fill('67')
    expect(q('#tk-impact')).to_contain_text('Q03–Q04')
    expect(q('.tk-proposed')).to_have_count(2)
    q('#tk-stage').click()
    expect(cell(4)).to_contain_text('67%')
    q('#tk-back').click()
    expect(cell(4)).to_contain_text('40%')
    q('#tk-find').fill('2')
    expect(q('#tk-fixture')).to_have_value('1')
    q('#tk-used').check()
    expect(q('.tk-empty')).to_be_visible()
    q('#tk-find').fill('')
    expect(q('#tk-fixture option')).to_have_count(1)
    q('#tk-used').uncheck()

    cell(2).click()
    q('#tk-percent').fill('120')
    expect(q('#tk-save')).to_be_disabled()
    q('#tk-percent').fill('82')
    expect(q('#tk-impact')).to_contain_text('70% → 82%')
    q('[data-t-attr=color]').click()
    expect(cell(2)).to_contain_text('82%')
    q('#tk-hex').fill('#4f8cef')
    q('[data-t-op=only]').click()
    expect(q('#tk-impact')).to_contain_text('Q03 #F8A761')
    q('#tk-fixture').select_option('1')
    expect(q('#tk-save')).to_contain_text('2 edits')
    q('#tk-save').click()
    expect(q('#dialog')).to_be_hidden()
    data = show_file(page)
    first, second = (f['id'] for f in data['fixtures'][:2])
    move = data['cues'][1]['tracking'][first]
    assert move['level']['value'] == .82 and move['level']['protected']
    assert move['color']['value'] == '#4f8cef' and move['color']['owner'] == 'operator'
    assert data['cues'][2]['tracking'][first]['color']['kind'] == 'restore'
    q('#undo').click()
    original = show_file(page)['cues'][1]['tracking'][first]
    assert original['level']['value'] == .7 and 'color' not in original
    q('#redo').click()
    page.reload(wait_until='domcontentloaded')
    expect(cell(2)).to_contain_text('82%')
    expect(cell(2, 'color')).to_contain_text('#4F8CEF')
    page.keyboard.press('Escape')
    page.keyboard.press('Control+k')
    q('#sa-lines').fill('cue 2 fixture 1 level 30% only')
    q('#sa-review').click()
    expect(q('#sa-error')).to_contain_text(re.compile('protected level', re.I))
    expect(q('#sa-apply')).to_be_disabled()
    q('#sa-lines').fill('cue 2 fixture 2 level 30% only')
    q('#sa-review').click()
    expect(q('#sa-apply')).to_be_enabled()
    q('#sa-apply').click()
    if q('#dialog').is_visible():
        q('#sa-apply').click()
    expect(q('#dialog')).to_be_hidden()
    updated = show_file(page)['cues']
    assert updated[1]['tracking'][first] == move
    authored = updated[1]['tracking'][second]['level']
    assert authored['owner'] == 'assistant' and authored['value'] == .3
    assert updated[2]['tracking'][second]['level']['value'] is None
    # Keep an independent unsaved edit open in another tab during a real save.
    other = page.context.new_page()
    other.goto(page.url, wait_until='domcontentloaded')
    expect(other.locator('#tk-percent')).to_have_value('82')
    other.locator('#tk-percent').fill('96')
    q('[data-act=cues]:visible').first.click()
    q('button.box[data-act=tracking]:visible').click()
    cell(2).click()
    q('#tk-percent').fill('54')
    q('#tk-save').click()
    other.locator('#tk-save').click()
    expect(other.locator('#tk-impact')).to_contain_text('Another tab')
    other.close()
    page.reload(wait_until='domcontentloaded')
    expect(cell(2)).to_contain_text('54%')
    page.keyboard.press('Escape')
    q('nav [data-act=conduct]').first.click()
    expect(q('#director-preview')).to_contain_text('preview only')
    assert not errors and not posts, (errors, posts)
    print(f"Tracking passed on {len(data['fixtures'])} fixtures and {len(updated)} cues. "
          "Layout, trace, draft, export, undo/redo, reload, AI guard, isolated edit and tab conflict passed.")


with sync_playwright() as pw:
    browser = pw.chromium.launch(channel='chrome', headless=True, args=['--mute-audio'])
    try:
        context = browser.new_context(viewport={'width': 1440, 'height': 920}, locale='en-US',
                                      service_workers='block', reduced_motion='reduce')
        rehearse(context.new_page())
    finally:
        browser.close()
