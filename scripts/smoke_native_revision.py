"""Test a timing proposal, a conflicting native save and re-opened review ZIP.
Uses isolated, synthetic local files. No native programs or output devices run.
"""
from gzip import compress, decompress
from io import BytesIO
from pathlib import Path
from zipfile import ZipFile
import json
import os
import sys

from playwright.sync_api import expect, sync_playwright
from smoke_native_projects import upload

base = (sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:5264/').rstrip('/') + '/'
shots = os.getenv('OA_SHOTS')
with sync_playwright() as pw:
    browser = pw.chromium.launch(channel='chrome', headless=True, args=['--mute-audio'])
    p = browser.new_page(viewport={'width': 1440, 'height': 920}, reduced_motion='reduce',
                         accept_downloads=True, service_workers='block')
    p.set_default_timeout(18000)
    q = p.locator
    errors = []
    p.on('pageerror', lambda e: errors.append(e.stack))
    p.on('request', lambda r: errors.append('upload') if r.method == 'POST' else None)
    p.route('https://static.cloudflareinsights.com/**', lambda r: r.abort())
    p.goto(base+'?show=nightfall&mix=showcase&panel=exchange&paused=1', wait_until='domcontentloaded')
    expect(q('#fe-pick')).to_be_visible()

    def choose(selector, name, data):
        with p.expect_file_chooser() as picker:
            q('#'+selector).click()
        picker.value.set_files([upload(name, data)])

    def save(selector):
        with p.expect_download() as d:
            q('#'+selector).click()
        return d.value.path().read_bytes()

    def screenshot(name):
        if shots:
            Path(shots).mkdir(exist_ok=True, parents=True)
            p.screenshot(path=Path(shots)/(name+'.png'))

    # The saved proposal differs from both current Studio and the original file.
    source = b'<REAPER_PROJECT 0.1 "7" 0\n TEMPO 128 4 4\n MARKER 1 0 "[OA 1] Intro" 0\n MARKER 2 8 "[OA 2] Second" 0\n>\n'
    choose('fe-pick', 'Arrangement.rpp', source)
    q('[data-start="2"]').fill('8.25')
    q('[data-start="2"]').blur()
    sent = save('fe-proposed')
    assert b'MARKER 2 8.25 ' in sent
    expect(q('#fe-handoff')).to_have_text('Check saved copy')
    q('#fe-handoff').click()
    expect(q('#np-returned')).to_be_enabled()
    assert save('np-save') == sent
    returned = sent.replace(b'2 8.25 "', b'2 8 "').replace(b'TEMPO 128', b'TEMPO 124')
    choose('np-returned','Edited.rpp',returned)
    expect(q('.np-history [data-result="reverted"]')).to_contain_text('Marker 2')
    expect(q('.np-history [data-result="external"]')).to_contain_text('Tempo and meter')
    q('.np-history [data-result="reverted"] summary').click()
    q('#np-comparison').scroll_into_view_if_needed()
    screenshot('return')
    report = json.loads(save('np-report'))
    assert report['lineage']['counts'] == dict(external=1, retained=30, reverted=1, diverged=0)
    raw = save('np-archive')
    with ZipFile(BytesIO(raw)) as archive:
        assert archive.read('original.rpp') == source
        assert archive.read('returned.rpp') == returned
        assert archive.read('studio.rpp') == sent
    choose('np-open','Review.native.zip',raw)
    expect(q('#np-review-return')).to_be_visible()
    assert json.loads(save('np-report'))['lineage'] == report['lineage']
    q('#np-review-return').click()
    expect(q('[data-start="2"]')).to_have_value('8')
    q('#fe-back').click()
    expect(q('#np-comparison')).to_be_visible()
    print('Edited marker, rollback, independent tempo edit, exact copy, ZIP and return inspection passed.', flush=True)

    als = b'''<Ableton MinorVersion="12.0_12402"><LiveSet>
    <Tracks><AudioTrack Id="5"><FileRef Path="/private/secret.wav"/></AudioTrack></Tracks>
    <MainTrack><DeviceChain><Mixer><Tempo><Manual Value="128"/><AutomationTarget Id="2"/></Tempo></Mixer></DeviceChain>
    <AutomationEnvelopes><Envelopes><AutomationEnvelope><EnvelopeTarget><PointeeId Value="2"/></EnvelopeTarget>
    <Automation><Events><FloatEvent Value="128" Time="-1"/></Events></Automation></AutomationEnvelope>
    </Envelopes></AutomationEnvelopes></MainTrack><Locators><Locators/></Locators></LiveSet></Ableton>'''
    choose('np-open','Set.als',compress(als))
    q('#np-prepare').click()
    live = decompress(save('np-save'))
    assert live.count(b'<Locator Id=') == 32
    choose('np-returned','Edited.als',compress(live.replace(b'secret.wav', b'second.wav')))
    expect(q('.np-history [data-result="external"]')).to_contain_text('Track 1')
    report = save('np-report')
    assert b'private' not in report and b'secret' not in report and b'second.wav' not in report
    assert json.loads(report)['differences'] == 1

    xsq = b'''<xsequence FixedPointTiming="1"><head><sequenceTiming>25 ms</sequenceTiming>
    <sequenceDuration>210</sequenceDuration></head><DisplayElements/><ElementEffects>
    <Element type="model" name="Screen"><EffectLayer><Effect palette="50"/></EffectLayer></Element>
    </ElementEffects></xsequence>'''
    choose('np-open','Display.xsq',xsq)
    q('#np-prepare').click()
    lights = save('np-save')
    assert lights.count(b'<Effect label=') == 32
    choose('np-returned','Saved.xsq',lights.replace(b'palette="50"', b'palette="77"'))
    expect(q('.np-history [data-result="external"]')).to_contain_text('Effects / element 1')
    q('.np-history [data-result="retained"] summary').click()
    history = q('.np-history [data-result="retained"]')
    expect(history.locator('li')).to_have_count(50)
    history.get_by_role('button', name='Next page of Kept as sent').click()
    expect(history.locator('li')).to_have_count(18)
    history.locator('input').fill('mark 32')
    expect(history.locator('li')).to_have_count(2)
    history.locator('input').press('Escape')
    expect(history.locator('li')).to_have_count(50)
    for width in (320, 390, 768, 1440):
        p.set_viewport_size({'width':width,'height':860})
        for selector in ('#dialog', '#fe', '#fe-body', '.np', '.np-history'):
            assert q(selector).evaluate('node=>node.scrollWidth<=node.clientWidth+1'),(width,selector)
        if width == 390:
            q('#np-comparison').scroll_into_view_if_needed()
            screenshot('mobile')
    p.goto(base+'?show=nightfall&mix=showcase&panel=exchange&view=native&paused=1',wait_until='domcontentloaded')
    q('#np-practice').click()
    expect(q('#np-comparison')).to_contain_text('No external editor ran')
    practice = json.loads(save('np-report'))
    assert practice['lineage']['counts'] == dict(external=1, retained=1, reverted=1, diverged=0)
    expect(q('#np-comparison')).to_contain_text('Simulated return')
    expect(q('.np-example [data-edit=reverted] th')).to_contain_text('Glass strings')
    expect(q('.np-example [data-edit=retained] th')).to_contain_text('The pulse')
    expect(q('.np-example [data-edit=external] td')).to_have_text([
        'Original128.02 BPM', 'Sent128.02 BPM', 'Returned129.02 BPM', 'New change'])
    expect(q('.np-breakdown')).not_to_have_attribute('open', '')
    screenshot('practice')
    for width in (320, 390, 768, 1440):
        p.set_viewport_size({'width':width,'height':880})
        for selector in ('#dialog', '#np-comparison', '.np-example'):
            assert q(selector).evaluate('node=>node.scrollWidth<=node.clientWidth+1'),(width,selector)
        if width == 390:
            q('#np-comparison').scroll_into_view_if_needed()
            screenshot('practice-mobile')
    q('.np-breakdown summary').first.click()
    expect(q('.np-history')).to_contain_text('31 records stayed the same across all three files')
    expect(q('.np-history')).to_contain_text('counting settings separately from objects')

    # Same target on page two and filtered to a single result. The preview
    # must use the original record index and keep the full report intact.
    def markers(delta):
        lines = [f'  MARKER {i} {i+delta} "Mark {i}" 0' for i in range(1, 77)]
        return ('<REAPER_PROJECT 0.1 "7" 0\n  TEMPO 128 4 4\n'+'\n'.join(lines)+'\n>\n').encode()
    choose('np-open','Original.rpp',markers(0))
    choose('np-sent','Sent.rpp',markers(.125))
    choose('np-returned','Later.rpp',markers(.5))
    listing = q('#np-comparison > .np-records')
    listing.get_by_role('button',name='Next page of return differences').click()
    expect(listing.locator('.np-change')).to_have_count(26)
    listing.locator('input').fill('marker 72')
    expect(listing.locator('.np-change strong')).to_have_text('Marker 72 · Time')
    expect(listing.locator('.np-change span')).to_have_text(['Sent 72.125 s', 'Returned 72.5 s'])
    assert json.loads(save('np-report'))['lineage']['counts']['diverged']==76
    listing.locator('input').fill('missing')
    expect(listing.locator('[role=status]')).to_have_text('No matches')
    listing.locator('input').press('Escape')
    expect(listing.locator('.np-change')).to_have_count(50)
    print('Practice exercise, large report paging, filtering, reset and preserved data passed.')
    assert not errors,errors
    print('ALS locator handoff, private track changes, xLights effects, 32 timings and four widths passed.')
    browser.close()
