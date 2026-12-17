"""Rehearse Nightfall wall export in Chrome with no connected equipment.

Run against a built preview with Python 3.10+, Playwright 1.48+ and Chrome.
Defaults to the built-in showcase. --show accepts a linked procedural edit
with the original rig, cue grid and master. --control can compare the same
show's lighting-only export from a previous build, ignoring the random UID.
"""
import argparse
import json
import math
import re
from hashlib import sha256
from io import BytesIO
from pathlib import Path
from urllib.parse import urlsplit
from zipfile import ZipFile

from playwright.sync_api import expect, sync_playwright

from check_fseq import Sequence


# Absolute frame times 29.800 through 31.475, inclusive. Frame 50 is the
# 31.025 s sample in the joint lighting and wall rehearsal.
START = 29_800
STEP = 25
COUNT = 68
CHECK = 49
WIDTH = 51_584
PUBLIC = 'https://eric-rolph.github.io/open-ambilight/'


def spans(show):
    """Independent patch. Nightfall's 128 ENTTEC segments each occupy one contiguous RGB span."""
    assert len(show['fixtures']) == 400 and len(show['cues']) == 32
    assert not show.get('wallScore', {}).get('mapping'), 'Use the original 16 by 8 Nightfall layout.'
    covered, matrices = set(), []
    for no, fixture in enumerate(show['fixtures'], 1):
        assert fixture['enabled']
        start = (fixture['dmxUniverse'] - 1) * 512 + fixture['dmxChannel'] - 1
        channels = fixture['personality']['channels']
        assert start % 512 + len(channels) <= 512 and start + len(channels) <= WIDTH
        positions = range(start, start + len(channels))
        assert covered.isdisjoint(positions)
        covered.update(positions)
        if fixture['kind'] == 'matrix':
            assert len(channels) == 192 and fixture['ledCount'] == 64
            assert all(ch['role'] == ('red', 'green', 'blue')[i % 3] and ch['cell'] == 1 + i // 3
                       for i, ch in enumerate(channels))
            assert fixture['group'] == 'center' and fixture['rotation'] == 0
            matrices.append((no, start))
    assert len(matrices) == 128 and len(covered) == 40_440
    assert len({i // 512 for i in covered}) == 101
    return matrices


def payload(seq):
    return seq.data[seq.start:]


def audit(control, rendered, cabinets):
    """Check every allocated byte AND every gap, including universe tails."""
    panel = {i for _, first in cabinets for i in range(first, first + 192)}
    count = 0
    changed = set()
    first = None
    for n, (original, wall) in enumerate(zip(control.frames(), rendered.frames(), strict=True)):
        for i, (a, b) in enumerate(zip(original, wall, strict=True)):
            if a == b:
                continue
            assert i in panel, f'Changed non-matrix slot at frame {n+1}, channel {i+1}'
            if first is None:
                first = (n + 1, i + 1)
            count += 1
            changed.add(i)
    assert changed == panel, f'{len(panel - changed)} RGB channels never changed'
    return dict(values=WIDTH * COUNT, non_matrix_and_gaps_unchanged=(WIDTH - len(panel)) * COUNT,
                changed_values=count, changed_channels=len(changed), first_difference=first,
                control_sha256=sha256(payload(control)).hexdigest(),
                wall_sha256=sha256(payload(rendered)).hexdigest())


def source_rgb(page, index):
    """Box-average the Studio generator's clean 1024x480 monitor independently of the worker."""
    q = page.locator
    q('#wd-seek').fill(str((START + index * STEP) / 1000))
    expect(q('#wd-priority')).to_contain_text('Flashes muted')
    return q('#wd-feed').evaluate("""c => {
        const canvas = document.createElement('canvas');
        const w = canvas.width = c.width, h = canvas.height = c.height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(c, 0, 0);
        const rgba = ctx.getImageData(0, 0, w, h).data;
        // Integrate pixels by point center over each physical emitter's rectangle.
        const totals = new Float64Array(80 * 104 * 3), counts = new Uint32Array(80 * 104);
        for (let y=0; y<h; y++) for (let x=0; x<w; x++) {
            const p = 80*Math.floor((y+0.5)*104/h) + Math.floor((x+0.5)*80/w);
            counts[p]++;
            for (let j=0;j<3;j++) totals[3*p+j]+=rgba[4*(w*y+x)+j];
        }
        if (counts.includes(0)) throw Error('Monitor too small');
        return Array.from(totals, (v,i)=>v/counts[Math.floor(i/3)]);
    }""")


def compare_picture(show, cabinets, reference, frame):
    # Each chain wraps after five columns. LED 64 leaves the final socket empty.
    # Use the wall's festival light level once, independent of the display's
    # aspect ratio, GPU derivatives and subpixel filter.
    gain = .85 * show['master'] * show['levels']['center']
    expected, actual = [], []
    for tile, (_, start) in enumerate(cabinets):
        for cell in range(64):
            row, col = divmod(cell, 5)
            x = 5 * (tile % 16) + (4 - col if row % 2 else col)
            y = 13 * (tile // 16) + row
            for channel in range(3):
                expected.append(gain * reference[3 * (80 * y + x) + channel])
                actual.append(frame[start + 3 * cell + channel])
    n = len(actual)
    x, y = sum(expected) / n, sum(actual) / n
    dot = sum((a - x) * (b - y) for a, b in zip(expected, actual))
    norm = math.sqrt(sum((a - x)**2 for a in expected) * sum((b - y)**2 for b in actual))
    assert norm > 0, 'Unexpected blank or uniform image'
    mae = sum(abs(a-b) for a, b in zip(expected, actual)) / n
    result = dict(channels=n, correlation=round(dot / norm, 5), mean_abs_byte_error=round(mae, 3),
                  source_mean=round(x, 3), file_mean=round(y, 3))
    # Different raster resolutions permit modest filter differences. Neither
    # a vertically inverted image nor an unrelated lighting bed should pass.
    assert dot / norm > .95 and mae < 6, result
    return result


def monitor(page, cabinets, frame):
    """Check every decoded RGB cell from the canvas and return click coordinates."""
    canvas = page.locator('#fq-wall-preview')
    if not canvas.is_visible():
        page.locator('#fq-wall-inspect').click()
    expect(canvas).to_be_visible()
    expect(page.locator('#fq-wall-inspect')).to_have_attribute('aria-pressed', 'true')
    view = canvas.evaluate("""async c=>{
        await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
        const w=c.width,h=c.height,ratio=w / c.clientWidth;
        const z=Math.min((w-30*ratio)/16, (h-66*ratio)/8);
        const x=w/2-8*z,y=h/2-4*z+8*ratio;
        const src=c.getContext('2d').getImageData(0,0,w,h).data;
        const rgb=[];
        for(let row=0;row<104;row++)for(let col=0;col<80;col++){
            const i=4*(Math.floor(y+(row+.5)*z/13)*w+Math.floor(x+(col+.5)*z/5));
            rgb.push(src[i],src[i+1],src[i+2]);
        }
        return {rgb,x:x/ratio,y:y/ratio,z:z/ratio};
    }""")
    for tile, (_, offset) in enumerate(cabinets):
        for led in range(64):
            row, col = divmod(led, 5)
            x = tile % 16 * 5 + (4 - col if row % 2 else col)
            y = tile // 16 * 13 + row
            i = 3 * (y * 80 + x)
            j = offset + 3 * led
            actual = bytes(view['rgb'][i:i+3])
            assert actual == frame[j:j+3], (tile, led, actual, frame[j:j+3])

    def click(tile, row, col):
        canvas.click(position=dict(x=view['x'] + view['z'] * (tile % 16 + (col + .5) / 5),
                                   y=view['y'] + view['z'] * (tile // 16 + (row + .5) / 13)))
    return click


def run(page, base, supplied, baseline, evidence):
    q = page.locator
    page.set_default_timeout(25000)
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))

    def local_only(route):
        req = route.request
        if req.method not in ('GET', 'HEAD'):
            errors.append((req.method, req.url))
        elif req.url.startswith(base) and '/api/' not in req.url:
            return route.continue_()
        route.abort()

    page.route('**/*', local_only)
    page.route_web_socket('**/*', lambda socket: socket.on_message(lambda _: None))
    if evidence:
        evidence.mkdir(parents=True, exist_ok=True)

    def shot(name):
        if evidence:
            page.screenshot(path=evidence / (name + '.png'))

    def download(selector, name=None):
        with page.expect_download() as item:
            q(selector).click()
        if evidence and name:
            item.value.save_as(evidence / name)
        return item.value.path()

    def open_project(data):
        q('button.project').first.click()
        with page.expect_file_chooser() as picker:
            q('#dialog [data-act=open]').click()
        picker.value.set_files(dict(name='Rehearsal.show.json', mimeType='application/json', buffer=json.dumps(data).encode()))
        expect(q('#dialog')).to_be_hidden()
        expect(q('button.project span').first).to_have_text(data['name'])

    def project():
        with ZipFile(BytesIO(download('#fe-zip').read_bytes())) as archive:
            return json.loads(archive.read('show.json'))

    def setup():
        q('button.project').first.click()
        q('#dialog [data-act=exchange]').first.click()
        expect(q('.fe-summary')).to_contain_text('400 fixtures · 101 universes')
        q('[data-fe-tab="3"]').click()
        q('#fe-frames').click()
        expect(q('#fq-start')).to_be_visible()
        return project()

    def reset():
        q('#fq-reset').click()
        expect(q('#fq-start')).to_be_visible()

    def configure(wall, level):
        expect(q('#fq-wall')).not_to_be_checked()
        q('#fq-start').fill(str(START / 1000))
        q('#fq-end').fill(str((START + STEP * COUNT) / 1000))
        q('#fq-step').select_option(str(STEP))
        if wall:
            q('#fq-wall').check()
            expect(q('#fq-wall-plan')).to_be_visible()
            expect(q('#fq-wall-level')).to_have_value('100')
            if level != 100:
                q('#fq-wall-level').fill(str(level))

    def render(wall, name, level=100):
        configure(wall, level)
        if wall:
            shot(name + '-plan')
            assert q('#fq-render').is_enabled(), q('#fq-wall-plan').inner_text()
        q('#fq-render').click()
        expect(q('#fq-busy')).to_be_hidden(timeout=90000)
        assert not q('#fq-alert').is_visible(), q('#fq-alert').inner_text()
        expect(q('#fq-save')).to_be_enabled()
        expect(q('#fq-status')).to_contain_text('400 covered · 0 incomplete · 0 disabled')
        expect(q('#fq-frame')).to_have_attribute('max', str(COUNT))
        expect(q('#fq-summary')).to_contain_text('Measured timeline')
        expect(q('#fq-compare-wall')).to_be_checked(checked=wall)
        seq = Sequence(download('#fq-save', name + '.fseq'))
        assert (seq.count, seq.width, seq.step) == (COUNT, WIDTH, STEP), seq.info
        assert not seq.codec and not seq.spans and seq.info['version'] == '2.0'
        if wall:
            expect(q('#fq-summary')).to_contain_text(re.compile('wall', re.I))
            expect(q('#fq-compare-level')).to_have_value(str(level))
            assert any(f['tag'] == 'sp' and 'wall' in f.get('producer', '').lower() for f in seq.info['fields']), seq.info
        else:
            assert seq.start == 32
        return seq

    def compare(text):
        q('#fq-compare').click()
        expect(q('#fq-busy')).to_be_hidden(timeout=90000)
        assert not q('#fq-alert').is_visible(), q('#fq-alert').inner_text()
        expect(q('#fq-result')).to_contain_text(text)
        return q('#fq-result').inner_text()

    def reopen(data, level=100, start_ms=START):
        previous = q('#fq-compare').element_handle()
        q('#fe-file').set_input_files(dict(name='Return.fseq', mimeType='application/octet-stream', buffer=data))
        previous.wait_for_element_state('hidden')
        expect(q('#fq-compare')).to_be_enabled()
        expect(q('#fq-compare-wall')).to_be_checked()
        expect(q('#fq-compare-level')).to_have_value(str(level))
        assert float(q('#fq-offset').input_value()) == start_ms / 1000

    page.goto(base + '?show=nightfall&mix=showcase&at=31.025&paused=1', wait_until='domcontentloaded')
    expect(q('#status')).to_contain_text('400 fixtures', timeout=30000)
    if supplied:
        open_project(supplied)
    q('button.wt-open').click()
    q('#wd-view').select_option('wall')
    references = {i: source_rgb(page, i) for i in (0, CHECK)}
    shot('generator')
    # Check the shortcut from a clean wall without saving a new project edit.
    q('#wd-files summary').click()
    expect(q('#wd-fseq')).to_have_text('Review LED channels…')
    q('#wd-fseq').click()
    expect(q('#fq-wall')).to_be_checked()
    expect(q('#fq-start')).to_have_value('28.525')
    expect(q('#fq-end')).to_have_value('33.525')
    expect(q('#fq-wall-plan')).to_contain_text('128 cabinets · 8,192 LEDs')
    expect(q('#fq-wall-plan')).to_contain_text('Lighting only · Cue 6')
    shortcut = project()
    shot('shortcut')
    page.keyboard.press('Escape')
    expect(q('#dialog')).to_be_hidden()
    original = setup()
    assert original == shortcut
    if supplied:
        assert original == supplied
    else:
        assert not original.get('wallScore')
    cabinets = spans(original)
    control = render(False, 'lighting')
    if baseline:
        assert payload(control) == payload(Sequence(baseline)), 'Default lighting changed from the prior build'
    compare('Exact match')
    reset()
    wall = render(True, 'wall')
    expect(q('#fq-summary')).to_contain_text('58 / 68 wall frames')
    expect(q('#fq-badge')).to_contain_text('Wall picture')
    q('#fq-frame').fill('8')
    expect(q('#fq-badge')).to_contain_text('Lighting only')
    report = audit(control, wall, cabinets)
    report.update(browser=page.context.browser.version, base=base, file=wall.info,
                  fixtures=len(original['fixtures']), cabinets=len(cabinets), universes=math.ceil(WIDTH / 512),
                  start_ms=START, pre_change_control=bool(baseline), saved_project=bool(supplied))
    frames = list(wall.frames())
    plain = list(control.frames())
    # The real lighting bed withdraws in cue 6. Check even the three
    # partially lit frames where replacing the output with zero would be wrong.
    start, stop = [c['time'] * 1000 for c in original['cues'][5:7]]
    held = [i for i in range(COUNT) if start <= START + i * STEP < stop]
    assert held == list(range(7, 17))
    assert all(plain[i] == frames[i] for i in held)
    assert all(any(plain[i][offset:offset + 192]) for _, offset in cabinets for i in held[:3])
    assert all(not any(plain[i][offset:offset + 192]) for _, offset in cabinets for i in held[3:])
    assert plain[held[0] - 1] != frames[held[0] - 1] and plain[held[-1] + 1] != frames[held[-1] + 1]
    report['dark_cue_frames'] = [i + 1 for i in held]
    report['pictures'] = {str((START + i * STEP) / 1000): compare_picture(original, cabinets, pixels, frames[i])
                          for i, pixels in references.items()}
    print('Independent picture check', report['pictures'], flush=True)

    q('#fq-frame').fill(str(CHECK + 1))
    expect(q('#fq-point')).to_have_text(f'{CHECK * STEP / 1000:.3f} s')
    pick = monitor(page, cabinets, frames[CHECK])
    # Keep canvas overlays clear of the last wired socket at bottom right.
    last, end = cabinets[-1]
    pick(127, 12, 3)
    expect(q('#fq-fixture')).to_have_value(str(last))
    expect(q('#fq-slot')).to_contain_text(f'Ch {end+190} ·')
    expect(q('#fq-bank [aria-pressed=true] b')).to_have_text(str(frames[CHECK][end+189]))
    # Physical left edge of reversed row 2 is emitter 10, not 6.
    fixture, offset = cabinets[54]
    pick(54, 1, 0)
    expect(q('#fq-fixture')).to_have_value(str(fixture))
    expect(q('#fq-slot')).to_contain_text(f'Ch {offset+28} ·')
    expect(q('#fq-bank [aria-pressed=true] b')).to_have_text(str(frames[CHECK][offset+27]))
    # Empty final physical socket on a different tile must leave selection alone.
    pick(55, 12, 4)
    expect(q('#fq-fixture')).to_have_value(str(fixture))
    report['decoded_monitor_channels'] = len(cabinets) * 192
    shot('decoded')
    compare('Exact match')
    reopen(wall.data)
    assert download('#fq-save').read_bytes() == wall.data
    report['reopened'] = compare('Exact match')
    q('#fq-compare-wall').uncheck()
    expect(q('#fq-result')).to_be_hidden()
    first, slot = report['first_difference']
    report['wrong_source'] = compare(f'First difference · frame {first} · channel {slot}')
    assert f"{report['changed_values']:,} differences across 58 frames and 24,576 channels" in report['wrong_source']
    q('#fq-compare-wall').check()
    expect(q('#fq-result')).to_be_hidden()

    # Green on the third cell of the first reversed row in cabinet 55.
    ch = offset + 3 * 7 + 1
    damaged = bytearray(wall.data)
    damaged[wall.start + CHECK * WIDTH + ch] ^= 1
    reopen(bytes(damaged))
    report['tamper'] = compare(f'First difference · frame {CHECK+1} · channel {ch+1} · '
                               f'file {frames[CHECK][ch] ^ 1}, show {frames[CHECK][ch]}. 1 difference ')
    expect(q('#fq-frame')).to_have_value(str(CHECK+1))
    expect(q('#fq-fixture')).to_have_value(str(fixture))
    expect(q('#fq-slot')).to_contain_text(f'Ch {ch+1} · U{ch//512+1}/{ch%512+1}')
    expect(q('#fq-bank [aria-pressed=true] b')).to_have_text(str(frames[CHECK][ch] ^ 1))
    shot('tamper')
    # Deselect the changed cabinet so the active-cell outline does not
    # occlude neighboring pixels. The one-byte change must be visible here.
    q('#fq-fixture').select_option('1')
    start_byte = wall.start + CHECK * WIDTH
    monitor(page, cabinets, damaged[start_byte:start_byte + WIDTH])
    assert project() == original, 'Export, import or comparison mutated the show'
    print(report['reopened'], report['tamper'], sep='\n', flush=True)

    # A matrix track in a separate copy continues through the outgoing fade.
    # Both neighboring wall passages must still respond beyond that interval.
    page.keyboard.press('Escape')
    edited = json.loads(json.dumps(original))
    edited['cues'][5]['pixels'] = dict(target='matrix', pattern='orbit', palette='rose',
                                      level=75, speed=75, detail=4, response=50)
    edited['cues'][6]['fade'] = .1
    open_project(edited)
    assert setup() == edited
    held_control = render(False, 'hold-lighting')
    plain = list(held_control.frames())
    reset()
    half = render(True, 'hold-wall', 50)
    expect(q('#fq-summary')).to_contain_text('54 / 68 wall frames')
    report['half_power'] = audit(held_control, half, cabinets)
    report['half_power']['file'] = half.info
    proposed = list(half.frames())
    held = [i for i in range(COUNT) if start <= START + i * STEP < stop + 100]
    assert held == list(range(7, 21)) and all(plain[i] == proposed[i] for i in held)
    assert any(any(proposed[16][offset:offset + 192]) for _, offset in cabinets)
    assert plain[held[0] - 1] != proposed[held[0] - 1] and plain[held[-1] + 1] != proposed[held[-1] + 1]
    report['matrix_track_and_fade_frames'] = [i + 1 for i in held]
    # The level trim must scale only the unreserved matrix frames. Compare
    # against the full-power file, allowing for integer rounding per sample.
    for i in range(COUNT):
        if i not in held:
            for _, offset in cabinets:
                for ch in range(offset, offset + 192):
                    assert proposed[i][ch] == (frames[i][ch] + 1) // 2, (i + 1, ch + 1)
    reopen(half.data, 50)
    report['half_power']['reopened'] = compare('Exact match')
    # Export just the last few frames and compare from the adjusted show time.
    q('#fq-trim').click()
    q('#fq-in').fill(str(CHECK + 1))
    q('#fq-out').fill(str(COUNT))
    clip = Sequence(download('#fq-clip', 'tail.fseq'))
    assert list(clip.frames()) == proposed[CHECK:]
    reopen(clip.data, 50, START + CHECK * STEP)
    report['tail'] = dict(file=clip.info, reopened=compare(f'Exact match · {(COUNT-CHECK)*WIDTH:,} channel values'))
    assert project() == edited
    if supplied and 'wallScore' in supplied:
        page.keyboard.press('Escape')
        detached = {**supplied, 'wallScore': {**supplied['wallScore'], 'music': '0' * 64}}
        open_project(detached)
        assert setup() == detached
        q('#fq-wall').check()
        expect(q('#fq-render')).to_be_disabled()
        expect(q('#fq-wall-plan')).to_contain_text(re.compile('recording|relink|detached', re.I))
        shot('detached')
        q('#fq-wall').uncheck()
        expect(q('#fq-render')).to_be_enabled()
        assert project() == detached
        report['detached_rejected'] = True
    assert not errors, errors
    if evidence:
        (evidence / 'report.json').write_text(json.dumps(report, indent=2, ensure_ascii=False), 'utf8')
    print('PASS', report['changed_values'], 'changed output bytes, all within matrix spans,',
          report['non_matrix_and_gaps_unchanged'], 'unchanged non-matrix slots and gaps,',
          len(held), 'held frames, show unchanged.')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('base', nargs='?', default='http://127.0.0.1:5264/')
    parser.add_argument('--show', type=Path, help='Saved Nightfall 400-fixture show with the original cabinet layout')
    parser.add_argument('--control', type=Path, help='Earlier lighting-only export of the same show at 29.8–31.5 s, 25 ms')
    parser.add_argument('--evidence', type=Path)
    args = parser.parse_args()
    base = args.base.rstrip('/') + '/'
    url = urlsplit(base)
    if (not __debug__ or url.scheme not in ('http', 'https') or url.username or url.password
            or url.query or url.fragment or url.hostname not in ('127.0.0.1', '::1', 'localhost') and base != PUBLIC):
        parser.error('Use the published Studio or a loopback preview with assertions enabled.')
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel='chrome', headless=True, args=['--mute-audio'])
        try:
            page = browser.new_page(viewport={'width': 1440, 'height': 1100}, device_scale_factor=2, reduced_motion='reduce',
                                    locale='en-US', service_workers='block')
            run(page, base, json.loads(args.show.read_bytes()) if args.show else None, args.control, args.evidence)
        finally:
            browser.close()
