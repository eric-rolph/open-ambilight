"""Exercise opt-in artist preferences across isolated Studio projects in Chrome."""
import json
import os
import sys
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


DESKTOP = dict(width=1500, height=940)


def run(page, base):
    q = page.locator
    errors, writes = [], []
    page.set_default_timeout(35000)
    page.on('pageerror', lambda e: errors.append(str(e)))

    def restrict(route):
        req = route.request
        if req.method not in ('GET', 'HEAD'):
            writes.append(req.method)
        elif req.url.startswith(base) and '/api/' not in req.url:
            return route.continue_()
        return route.abort()

    page.route('**/*', restrict)
    page.route_web_socket('**/*', lambda ws: ws.on_message(lambda _: None))

    def shot(label):
        if folder := os.getenv('OA_SHOTS'):
            page.screenshot(path=Path(folder) / ('artist-' + label + '.png'))

    def download(selector=None):
        with page.expect_download() as event:
            if selector:
                q(selector).click()
            else:
                page.keyboard.press('Control+s')
        return json.loads(event.value.path().read_bytes())

    def review():
        return download('#eq-export')

    def project(show, count, fixtures):
        page.goto(base + '?show=' + show + '&panel=equipment&tab=score', wait_until='domcontentloaded')
        expect(q('#eq-graph button')).to_have_count(count, timeout=60000)
        report = review()
        assert len(report['fixtures']) == fixtures, report['project']
        return report

    def cue(index):
        q('#eq-graph button').nth(index).click()
        expect(q('#eq-use')).to_be_checked()

    def desk(name=None):
        q('#eq-artists').click()
        expect(q('dialog.artist-desk')).to_be_visible()
        expect(q('#ar-profile')).to_have_value('')
        expect(q('#ar-examples [data-ar-sample]')).to_have_count(0)
        if name:
            q('#ar-profile').select_option(label=name)
            expect(q('#ar-examples [data-ar-sample]')).to_have_count(1)

    def close():
        q('#ar-close').click()
        expect(q('dialog.artist-desk')).to_be_hidden()

    def profile(color):
        data = download('#ar-export')
        assert set(data) == {'format', 'samples'} and data['format'] == 'open-ambilight/artist/1'
        sample, = data['samples']
        assert set(sample) <= {'role', 'energy', 'bass', 'attacks', 'tone', 'air', 'rise',
                               'target', 'contrast', 'live', 'surface', 'edits'}, sample
        assert sample['role'] == 'impact' and sample['edits']['palette'] == color, sample
        return data

    def capture(name, color):
        q('#eq-palette').select_option(color)
        expect(q('#eq-pin')).to_be_checked()
        desk()
        q('#ar-name').fill(name)
        q('#ar-create').click()
        q('#ar-add').click()
        expect(q('#ar-examples [data-ar-sample]')).to_have_count(1)
        q('#ar-save').click()
        data = profile(color)
        close()
        return data

    def compare():
        q('#ar-compare').click()
        expect(q('#ar-use')).to_be_enabled()
        text = q('#ar-changes').inner_text().strip()
        assert text
        return text

    def apply_draft(baseline, index, color):
        q('#ar-use').click()
        expect(q('dialog.artist-desk')).to_be_hidden()
        if page.viewport_size != DESKTOP:
            page.set_viewport_size(DESKTOP)
        expect(q('#eq-save')).to_be_visible()
        current = review()
        assert current['fixtures'] == baseline['fixtures']
        assert current.get('virtualEffects') == baseline.get('virtualEffects')
        assert current['duration'] == baseline['duration']
        before, after = baseline['cues'], current['cues']
        assert [c['time'] for c in before] == [c['time'] for c in after]
        changed = [i for i, pair in enumerate(zip(before, after)) if pair[0] != pair[1]]
        assert changed == [index], changed
        arc = after[index]['arc']
        assert arc['reason'].startswith('Artist direction') and after[index]['decision']['origin'] == 'Learned'
        assert arc == dict(before[index]['arc'], palette=color, reason=arc['reason']), arc
        return after

    def undo_draft(baseline):
        q('#eq-undo').click()
        assert review()['cues'] == baseline['cues']

    # Two artists can make contrary choices from a single pinned impact.
    source = project('equipment', 32, 400)
    cue(6)
    assert source['story'][6]['role'] == 'impact'
    choices = [c for c in ('jade', 'ember', 'orchid', 'glacier') if c != q('#eq-palette').input_value()]
    a, b, corrected = choices[:3]
    first = capture('Aurora', a)
    second = capture('Copper', b)
    assert first != second
    desk('Aurora')
    assert profile(a) == first
    close()

    # Move to a later impact in a new production. The learned preference must
    # work with a different timestamp, without changing the original cue here.
    target = project('nightfall&mix=showcase', 32, 400)
    later = 11
    cue(later)
    assert target['cues'][later]['time'] > source['cues'][6]['time']
    assert target['cues'][later]['arc']['palette'] not in (a, b, corrected)
    q('#eq-scope').select_option('cue')
    desk('Aurora')
    proposed = compare()
    shot('preview')
    selection = q('#ar-changes input[data-cue="12"]')
    selection.uncheck()
    expect(q('#ar-use')).to_be_disabled()
    expect(q('#ar-frames')).to_be_disabled()
    selection.check()
    q('#ar-frames').click()
    expect(q('#fr-go')).to_be_enabled(timeout=60000)
    expect(q('#fr-images canvas')).to_have_count(2)
    q('#fr-close').click()
    close()
    assert review()['cues'] == target['cues'], 'Preview changed the score'
    desk('Aurora')
    assert compare() == proposed
    apply_draft(target, later, a)
    undo_draft(target)
    desk('Copper')
    assert profile(b) == second
    compare()
    apply_draft(target, later, b)
    undo_draft(target)

    # An unsaved correction invalidates a comparison, yet closing it leaves
    # both the project and library intact.
    desk('Aurora')
    compare()
    q('#ar-palette').select_option(corrected)
    expect(q('#ar-use')).to_be_disabled()
    expect(q('#ar-save')).to_be_disabled()
    q('#ar-update').click()
    close()
    assert review()['cues'] == target['cues']
    desk('Aurora')
    assert profile(a) == first
    q('#ar-examples [data-ar-sample]').first.click()
    q('#ar-palette').select_option(corrected)
    q('#ar-update').click()
    q('#ar-save').click()
    changed = profile(corrected)
    close()
    desk('Aurora')
    assert profile(corrected) == changed
    compare()
    revised = apply_draft(target, later, corrected)
    undo_draft(target)
    print('Nightfall 400: independent artists, frame comparison, correction and exact draft undo passed.')

    # Delete only the selected artist and restore a portable, anonymous copy.
    desk('Aurora')
    q('#ar-delete').click()
    q('#ar-confirm').click()
    close()
    desk('Copper')
    assert 'Aurora' not in q('#ar-profile').inner_text()
    assert profile(b) == second
    close()
    desk()

    def load(data):
        q('#ar-file').set_input_files(dict(name='preferences.json', mimeType='application/json',
                                           buffer=json.dumps(data).encode()))

    load(dict(changed, fixtures=target['fixtures'][:1]))
    expect(q('#ar-status')).to_contain_text('Unsupported artist profile')
    expect(q('#ar-examples [data-ar-sample]')).to_have_count(0)
    load(changed)
    expect(q('#ar-examples [data-ar-sample]')).to_have_count(1)
    q('#ar-name').fill('Copper')
    q('#ar-save').click()
    expect(q('#ar-status')).to_contain_text('name is in use')
    q('#ar-name').fill('Restored')
    q('#ar-save').click()
    close()
    desk('Restored')
    assert profile(corrected) == changed
    compare()
    assert apply_draft(target, later, corrected) == revised
    undo_draft(target)
    print('Delete, malformed import rejection, anonymous restore and identical replay passed.')

    # Same musical material on a different rig. No moving-head data should reach the strip.
    tour = project('festival', 11, 400)
    hit = next(i for i, row in enumerate(tour['story']) if row['role'] == 'impact')
    cue(hit)
    color = 'jade' if q('#eq-palette').input_value() != 'jade' else 'orchid'
    q('#eq-motion').press('ArrowLeft' if int(q('#eq-motion').input_value()) else 'ArrowRight')
    portable = capture('Tour', color)
    assert abs(portable['samples'][0]['edits']['motion']) == 1
    strip = project('strip', 11, 1)
    cue(hit)
    expect(q('#eq-motion')).to_be_disabled()
    q('#eq-scope').select_option('cue')
    desk('Tour')
    assert profile(color) == portable
    page.set_viewport_size(dict(width=390, height=844))
    compare()
    q('#ar-use').scroll_into_view_if_needed()
    assert q('dialog.artist-desk').evaluate('d => d.scrollWidth <= d.clientWidth + 1')
    shot('mobile')
    apply_draft(strip, hit, color)
    q('#eq-save').click()
    expect(q('#eq-save')).to_be_hidden()
    saved = download()
    assert saved['fixtures'][0]['ledCount'] == 120
    assert saved['cues'][hit]['arc']['palette'] == color
    q('#undo').click()
    before = download()
    assert before != saved and before['fixtures'] == saved['fixtures']
    q('#redo').click()
    assert download() == saved
    q('#undo').click()
    assert download() == before
    assert not errors and not writes, (errors, writes)
    print('Tour to 120-pixel strip: mobile comparison, capability filtering, Apply and exact undo/redo passed.')


if __name__ == '__main__':
    site = (sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:4173/').rstrip('/') + '/'
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel='chrome', headless=True, args=['--mute-audio'])
        page = browser.new_page(viewport=DESKTOP, service_workers='block', reduced_motion='reduce')
        try:
            run(page, site)
        except Exception:
            for selector in ('#ar-status', '#ar-changes', '#eq-message'):
                if page.locator(selector).count():
                    print(selector, page.locator(selector).first.text_content()[:500])
            if folder := os.getenv('OA_SHOTS'):
                page.screenshot(path=Path(folder) / 'artist-failed.png')
            raise
        finally:
            browser.close()
