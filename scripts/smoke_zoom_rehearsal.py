"""Rehearse a 4-cue lens change or audit a larger show in a muted Chrome tab.

Use --case with a local two-fixture show including a dark cue, fast opening and
slow return. Without --case, audit a show without modifying the imported draft.
"""
import argparse
import csv
import io
import json
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright


def run(page, base, show, folder, case):
    errors = []
    folder.mkdir(parents=True, exist_ok=True)
    project = json.loads(show.read_bytes())
    page.on("pageerror", lambda exc: errors.append(str(exc)))
    page.on("dialog", lambda dialog: dialog.accept())
    page.context.route("**/*", lambda r: r.continue_()
                       if r.request.method == "GET" and r.request.url.startswith((base, "blob:", "data:"))
                       else r.abort())
    page.context.route_web_socket("**/*", lambda ws: ws.on_message(lambda _: None))
    page.set_default_timeout(25000)
    expect.set_options(timeout=25000)
    q = page.locator

    def download(selector, name=None):
        with page.expect_download() as file:
            q(selector).first.click()
        data = file.value.path().read_bytes()
        if name:
            (folder / name).write_bytes(data)
        return data

    def snap(name):
        page.mouse.move(4, 4)
        page.evaluate("new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(0))))")
        page.screenshot(path=folder / (name + ".png"))
        for selector in ["html", "#dialog", ".tm-dock", "#mt-side"]:
            assert q(selector).evaluate("x=>x.scrollWidth<=x.clientWidth+1"), (name, selector)

    def wait(state):
        page.wait_for_function("""v=>document.querySelector('#mt-state').dataset.state===v ||
            document.querySelector('#mt-state').dataset.state==='idle'&&
            document.querySelector('#mt-notice').textContent.length""", arg=state, timeout=300000)
        print(state, q('#mt-score').text_content(), q('#mt-notice').text_content(), flush=True)
        expect(q('#mt-state')).to_have_attribute('data-state', state)

    def report(name):
        rows = list(csv.DictReader(io.StringIO(download("#mt-csv", name + ".csv").decode("utf-8-sig"))))
        print(name, len(rows), "rows,", sum(r["Review"] == "Yes" for r in rows), "to review")
        for r in rows:
            assert r['Cue ID'] == project['cues'][int(r['Cue'])-1]['id']
            assert r['Fixture ID'] == project['fixtures'][int(r['Fixture'])-1]['id']
        return rows

    def draft(name=None):
        return json.loads(download("#cm-download", name))

    page.goto(base+'?show=nightfall&mix=redrocks&paused=1', timeout=65000)
    q('button.project').click()
    with page.expect_file_chooser() as picker:
        q('[data-act=open]:visible').first.click()
    picker.value.set_files(show)
    expect(q('#dialog')).to_be_hidden()
    expect(q(".clip[data-cue]")).to_have_count(len(project["cues"]))
    expect(q(".clip[data-cue='1']").first).to_contain_text(project['cues'][1]['name'])
    expect(q('button.output')).to_have_text('Preview')
    q('button.project').click()
    q('[data-phase=all]').click()
    q('[data-act=motorAudit]:visible').first.click()
    if not case:
        expect(q(".clip[data-cue='0']").first).to_contain_text(project['cues'][0]['name'])
    q('#mt-zoom').click()
    expect(q('#mt-zoom')).to_have_attribute('aria-pressed', 'true')
    wait("ready")
    print('Source', q('#mt-clock').inner_text())
    before = draft('original.show.json')
    print('Show', len(before['fixtures']), 'fixtures,', len(before['cues']), 'cues')
    if case:
        q('[data-mt-cue="2"]').click()
    snap("draft")
    baseline = report('before')
    assert before["name"] == project["name"]
    assert len({r["Cue"] for r in baseline}) == len(project['cues'])-1
    assert len({(r['Cue'], r['Fixture']) for r in baseline}) == len(baseline)
    if not case:
        assert before == draft() and not errors, errors
        return
    expect(q('#mt-lens svg')).to_be_visible()
    print('Before:', q('#mt-lens').inner_text())
    q('#mt-inspect').click()
    expect(q('#it-bank')).to_have_value('optics')
    q('#tm-ai').click()
    q('#tm-brief').fill('Fit zoom timing for cues 3 through 4')
    snap('request')
    q('#tm-ask').click()
    wait('proposal')
    expect(q('#mt-list button')).to_have_count(2)
    assert draft() == before
    expect(q('#mt-lens')).to_contain_text("20° → 0°")
    q('#cm-before').click()
    expect(q('#mt-focus')).to_contain_text('Arrived 20°')
    snap('comparison-before')
    q('#cm-after').click()
    expect(q('#mt-focus')).to_contain_text('Arrived 40°')
    expect(q('#mt-action')).to_contain_text('Move in black')
    snap('proposal')
    q('[data-mt-cue="3"]').click()
    expect(q('#mt-action')).to_contain_text('Zoom lead')
    snap('return')
    q('[data-mt-cue="2"]').click()
    comparison = report('comparison')
    hit = [r for r in comparison if r["Cue"] == "3" and r["Fixture"] == "1"]
    assert [float(r["Simulated deg"]) for r in hit] == [20, 40]
    assert all(r["Review"] == "No" for r in comparison if r["Version"] == "Proposal")
    assert {r['Version'] for r in comparison} == {'Draft', 'Proposal'}
    q('#mt-discard').click()
    assert draft() == before
    q('#mt-one').click()
    wait('proposal')
    q('#mt-accept').click()
    expect(q('#cm-save')).to_be_enabled()
    expect(q('#cm-tally')).to_have_text('1 cue changed')
    one = draft()
    assert one['cues'][2]['marks'] and one['cues'][3] == before['cues'][3]
    q('#cm-undo').click()
    wait("ready")
    assert draft() == before
    q('#mt-fit').click()
    wait('proposal')
    assert report('manual') == comparison
    page.set_viewport_size(dict(width=390, height=844))
    snap('phone')
    page.set_viewport_size(dict(width=1600, height=960))
    q('#mt-accept').click()
    expect(q('#cm-tally')).to_have_text('2 cues changed')
    after = draft('revised.show.json')
    assert before != after
    assert {**before, "cues": after['cues']} == after
    for x, y in zip(before['cues'], after['cues'], strict=True):
        for k in ['id','name','time','fade','layers','tracking']:
            assert x.get(k) == y.get(k)
    q('#cm-undo').click()
    assert draft() == before
    q('#cm-redo').click()
    assert draft() == after
    wait('ready')
    snap('accepted')
    q('[data-mt-cue="3"]').click()
    q('#tm-parallel').click()
    expect(q('#pt-rows')).to_contain_text('Zoom lead')
    snap('parts')
    q('#pt-duration').fill("1.5")
    q('#pt-duration').press("Tab")
    expect(q('#pt-end')).to_contain_text("1.5 s")
    snap('edited')
    manual = draft('edited.show.json')
    assert manual['cues'][3]['fade'] == 2
    assert manual['cues'][3]['transition']['parts'][0]['duration'] == 1.5
    assert manual['cues'][2] == after['cues'][2]
    q('#tm-travel').click()
    wait('ready')
    q('[data-mt-cue="3"]').click()
    assert all(r["Review"] == "No" for r in report('edited'))
    snap('rechecked')
    q('#cm-undo').click()
    wait('ready')
    assert draft() == after
    q('#cm-save').click()
    expect(q('#dialog')).to_be_hidden()
    q('button.project').click()
    assert json.loads(download('[data-act=save]:visible')) == after
    assert not errors, errors
    print("PASS. Local direction, discard, repeated fit, mobile, apply and undo/redo.")


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("base")
    p.add_argument("show", type=Path)
    p.add_argument("folder", type=Path)
    p.add_argument("--case", action="store_true")
    args = p.parse_args()
    parsed = urlsplit(args.base)
    if not __debug__ or parsed.hostname not in ('localhost', '127.0.0.1', '::1'):
        p.error("Use a local preview with assertions enabled.")
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", headless=True, args=["--mute-audio"])
        page = browser.new_page(viewport=dict(width=1600, height=960), device_scale_factor=2,
                                locale="en-US", service_workers="block", reduced_motion="reduce")
        try:
            run(page, args.base.rstrip('/')+'/', args.show, args.folder, args.case)
        except Exception:
            page.screenshot(path=args.folder/'failure.png')
            raise
        finally:
            browser.close()
