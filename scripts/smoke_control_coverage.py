"""Exercise the control report and laser editor in isolated Chrome with all audio muted."""
import argparse
import json
from playwright.sync_api import expect, sync_playwright

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('base', nargs='?', default='http://127.0.0.1:5284/')
base = parser.parse_args().base.rstrip('/') + '/'


def inspect(page):
    page.route('https://static.cloudflareinsights.com/**', lambda route: route.abort())
    errors, writes = [], []
    page.on('pageerror', lambda error: errors.append(error.stack))
    page.on('request', lambda request: writes.append(request.url) if request.method == 'POST' else None)
    page.set_default_timeout(12000)
    q = page.locator
    page.goto(base+'?show=nightfall&mix=redrocks&panel=coverage', wait_until='domcontentloaded', timeout=30000)
    expect(q('.cv-cue')).to_have_count(8)
    expect(q('.cv-heading b')).to_have_text('10')
    expect(q('.cv-cue').first).to_contain_text('Cue off')
    expect(q('.cv-cue').last).to_contain_text('10 sources')
    with page.expect_download() as showcase:
        q('#cv-save').click()
    report = showcase.value.path().read_text(encoding='utf-8')
    assert 'Peak virtual sources 10' in report and 'Cue off' in report and '10 virtual sources' in report
    q('.cv-cue').first.click()
    expect(q('#fx-live')).to_contain_text('Lasers held dark')
    q('#fx-cancel').click()
    # The equipment study retains the original touring patch and the 5-source
    # peak. Keep qualification of that setup alongside the newer Showcase.
    page.goto(base+'?show=equipment&panel=coverage', wait_until='domcontentloaded', timeout=30000)
    expect(q('.cv-cue')).to_have_count(8)
    expect(q('.cv-heading b')).to_have_text('5')
    with page.expect_download() as file:
        q('#cv-save').click()
    text = file.value.path().read_text(encoding='utf-8')
    for part in ('Laser clips are visual only', 'First fan', '40440 allocated', '0 generic', 'RDMnet',
                 'ILDA / IDN', 'No stream output, projector control, pyro output'):
        assert part in text, part
    q('[data-cv=specialists]').click()
    expect(q('.sp-entry')).to_have_count(12)
    expect(q('#sp-file')).to_be_hidden()
    q('[data-sp="1"]').click()
    expect(q('.sp-entry')).to_have_count(8)
    q('[data-edit=status]').first.select_option("Discussed")
    q('#sp-notes').click()
    expect(q('#sp-result')).to_contain_text("owner")
    q('[data-edit=owner]').first.fill('Review team')
    q('[data-edit=note]').first.fill('Review <opening>')
    with page.expect_download() as notes:
        q('#sp-notes').click()
    note_data = json.loads(notes.value.path().read_text(encoding='utf-8-sig'))
    assert len(note_data["entries"]) == 1 and "duration" not in str(note_data)
    q('[data-edit=note]').first.fill('Changed')
    page.once('dialog', lambda box: box.accept())
    q('#sp-file').set_input_files(notes.value.path())
    expect(q('[data-edit=note]').first).to_have_value("Review <opening>")
    with page.expect_download() as brief:
        q('#sp-brief').click()
    assert 'Review <opening>' in brief.value.path().read_text(encoding='utf-8-sig')
    stale = dict(note_data, revision="0"*64)
    q('#sp-file').set_input_files({'name':'wrong.json','mimeType':'application/json','buffer':json.dumps(stale).encode()})
    expect(q('#sp-result')).to_contain_text("Different production revision")
    q('[data-sp="0"]').click()
    q('[data-edit=note]').last.fill('Independent note')
    q('[data-sp="1"]').click()
    with page.expect_download() as laser_notes:
        q('#sp-team-save').click()
    packet = json.loads(laser_notes.value.path().read_text(encoding='utf-8-sig'))
    assert packet['entries'][0] == note_data['entries'][0]
    packet['entries'][0][1]['note'] = 'Incoming <b>revision</b>'
    q('#sp-incoming').set_input_files({'name':'team.json','mimeType':'application/json',
                                      'buffer':json.dumps(packet).encode()})
    expect(q('#sp-apply')).to_be_disabled()
    expect(q('#sp-comparison')).to_contain_text('Incoming <b>revision</b>')
    expect(q('#sp-comparison b')).to_have_count(0)
    for w in (320, 390, 768, 1440):
        page.set_viewport_size({'width':w,'height':900})
        for selector in ('#sp-review-merge','#sp-comparison','#cv-content'):
            assert q(selector).evaluate('e=>e.scrollWidth<=e.clientWidth+1'),(w,selector)
    q('#sp-cancel').click()
    expect(q('[data-edit=note]').first).to_have_value('Review <opening>')
    q('#sp-incoming').set_input_files({'name':'team.json','mimeType':'application/json',
                                      'buffer':json.dumps(packet).encode()})
    q('#sp-comparison [value=incoming]').first.check()
    q('#sp-apply').click()
    expect(q('[data-edit=note]').first).to_have_value('Incoming <b>revision</b>')
    q('[data-sp="0"]').click()
    expect(q('[data-edit=note]').last).to_have_value('Independent note')
    print('Team merge, conflicting note comparison, cancel, external text and choice passed.')
    for tab, part in [('specialists','Simulation only'), ('patch', '96 fixtures'), ('protocols', 'RDMnet'), ('lasers', 'First fan')]:
        q(f'[data-cv="{tab}"]').click()
        expect(q('#cv-content')).to_contain_text(part)
        for w,h in [(320,640),(390,844),(768,890),(1440,920)]:
            page.set_viewport_size({'width':w,'height':h})
            for key in ['#dialog','#dialog nav','#cv-content']:
                assert q(key).evaluate('e=>e.scrollWidth<=e.clientWidth+1'),(tab,key,w)
    def coverage():
        q('button.project').click()
        q('[data-phase=prep]').click()
        q('[data-act=coverage]').click()
        expect(q('#cv-content')).to_be_visible()
    names=q('.cv-cue strong').evaluate_all('els=>els.map(el=>el.firstChild.textContent)')
    for i, name in enumerate(names):
        if i:
            coverage()
        q('.cv-cue').nth(i).click()
        expect(q('[data-f=name]')).to_have_value(name)
        q('#fx-cancel').click()
    print('All eight laser cues opened in FX. Export and all sections passed at four viewport sizes.')

    # Make an overloaded rehearsal in memory. No connection or hardware commands.
    q('button.project').click()
    with page.expect_download() as file:
        q('#dialog [data-act=save]').click()
    data = json.loads(file.value.path().read_text(encoding='utf-8-sig'))
    page.keyboard.press('Escape')
    laser = next(c for c in data['effects'] if c['kind']=='laser')
    data['effects'] = [dict(laser, count=32, id=str(i), name='<em>Test</em>') for i in range(2)]
    data['name']='Offline stress test'
    q('button.project').click()
    with page.expect_file_chooser() as chooser:
        q('#dialog [data-act=open]').click()
    chooser.value.set_files({'name':'stress.show.json','mimeType':'application/json','buffer':json.dumps(data).encode()})
    expect(q('button.project span')).to_have_text(data['name'])
    coverage()
    expect(q('.cv-heading b')).to_have_text('64')
    expect(q('.cv-limit')).to_be_visible()
    expect(q('.cv-cue em')).to_have_count(0)
    q('.cv-cue').last.click()
    expect(q('#fx-live')).to_contain_text('48 of 64')
    q('#fx-enabled').click()
    expect(q('#fx-live')).not_to_contain_text('48 of 64')
    q('#fx-apply').click()
    coverage()
    expect(q('.cv-heading b')).to_have_text('32')
    expect(q('.cv-limit')).to_have_count(0)
    assert not errors and not writes, (errors,writes)
    print('Overlapping banks, WebGL limit, mute, report refresh, escaped labels and no POSTs passed.')


with sync_playwright() as pw:
    browser = pw.chromium.launch(channel='chrome', headless=True, args=['--mute-audio'])
    try:
        inspect(browser.new_page(viewport={'width':1440,'height':920},service_workers='block',
                                 reduced_motion='reduce', locale='en-US'))
    finally:
        browser.close()
