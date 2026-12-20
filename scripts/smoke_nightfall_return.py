"""Resume a lab:return directory in a fresh, isolated Chrome session."""
import argparse
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
from threading import Thread
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]


class Static(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def exercise(page, site, folder):
    q = page.locator
    issues = []
    page.on('pageerror', lambda e: issues.append(str(e)))

    def offline(route):
        request = route.request
        if request.method not in ('GET', 'HEAD'):
            issues.append(request.method)
        elif request.url.startswith(site) and '/api/' not in urlsplit(request.url).path:
            return route.continue_()
        return route.abort()

    page.route('**/*', offline)
    page.route_web_socket('**/*', lambda ws: ws.on_message(lambda _: issues.append('Unexpected socket write')))
    page.set_default_timeout(30000)
    expect.set_options(timeout=30000)
    page.goto(site + '?show=strip', wait_until='domcontentloaded')

    def matches(name):
        q('button.project').click()
        with page.expect_download() as saved:
            q('#dialog [data-act=save]').click()
        actual = json.loads(saved.value.path().read_bytes())
        page.keyboard.press('Escape')
        expect(q('#dialog')).to_be_hidden()
        expected = json.loads((folder / (name + '.show.json')).read_bytes())
        if actual != expected:
            diff = sorted(key for key in set(expected) | set(actual) if expected.get(key) != actual.get(key))
            errors = []
            def locate(left, right, path):
                if left == right or len(errors) >= 12:
                    return
                if isinstance(left, dict) and isinstance(right, dict):
                    for field in sorted(set(left) | set(right)):
                        locate(left.get(field), right.get(field), path + '.' + field)
                elif isinstance(left, list) and isinstance(right, list) and len(left) == len(right):
                    for i, (a, b) in enumerate(zip(left, right)):
                        locate(a, b, path + '[' + str(i) + ']')
                else:
                    errors.append((path, str(left)[:90], str(right)[:90]))
            locate(actual, expected, '')
            print(errors)
            raise AssertionError(f'{name} differs from the laboratory in {diff}')

    def open_file(menu, action, filename):
        q(menu).first.click()
        with page.expect_file_chooser() as chooser:
            q(f'#dialog [data-act={action}]').click()
        chooser.value.set_files(folder / filename)

    open_file('button.project', 'open', 'local.show.json')
    expect(q('#dialog')).to_be_hidden()
    matches('local')
    # Only fault the active autosave in this disposable browser. Observe
    # actual recovery transactions and leave assistant draft storage alone.
    page.evaluate("""() => {
      const keys = Object.keys(localStorage).filter(k => k.startsWith('open-ambilight-studio-6') &&
        localStorage.getItem(k).length > 10000);
      if (keys.length !== 1) throw Error('Expected one large show in a fresh profile');
      const key = keys[0], read = Storage.prototype.getItem, write = Storage.prototype.setItem;
      const before = read.call(localStorage, key);
      const probe = window.reviewProbe = { fault: '', blocked: 0, snapshots: 0,
        unchanged: () => read.call(localStorage, key) === before,
        conflict: on => write.call(localStorage, key, on ? before + ' ' : before) };
      for (const [action, fn] of [['getItem', read], ['setItem', write]]) {
        Storage.prototype[action] = function (k, ...args) {
          if (this === localStorage && k === key && probe.fault === action) {
            probe.blocked++;
            throw new DOMException('Simulated storage denial', 'SecurityError');
          }
          return fn.call(this, k, ...args);
        };
      }
      const add = IDBObjectStore.prototype.add;
      IDBObjectStore.prototype.add = function (row, ...args) {
        if (this.name === 'revisions' && row.project === key) probe.snapshots++;
        return add.call(this, row, ...args);
      };
    }""")

    def denied(button, warning, action):
        page.evaluate("action => {reviewProbe.fault = action; reviewProbe.blocked = 0}", action)
        q(button).click()
        expect(q(warning)).to_contain_text('Allow browser storage')
        expect(q(button)).to_be_enabled()
        assert page.evaluate("""() => {
          reviewProbe.fault = '';
          return reviewProbe.blocked > 0 && reviewProbe.unchanged() && !reviewProbe.snapshots;
        }""")

    page.keyboard.press('Control+k')
    q('#sa-lines').fill('cue 28 arc lock')
    q('#sa-review').click()
    denied('#sa-apply', '#sa-error', 'setItem')
    expect(q('#sa-lines')).to_have_value('cue 28 arc lock')
    page.evaluate("reviewProbe.conflict(true)")
    q('#sa-apply').click()
    expect(q('#sa-error')).to_contain_text('Another tab changed')
    assert page.evaluate('!reviewProbe.unchanged() && !reviewProbe.snapshots')
    page.evaluate("reviewProbe.conflict(false)")
    q('#sa-cancel').click()
    expect(q('#dialog')).to_be_hidden()
    matches('local')
    print('PASS Assistant refused a denied write and a competing autosave. Cancel restored the source.')
    open_file('[data-act=files]:visible', 'importMvr', 'incoming.mvr')
    expect(q('[data-mi=cad]')).to_have_attribute('aria-pressed', 'true')
    expect(q('#mi-apply')).to_be_disabled()
    q('#mi-base').set_input_files(folder / 'base.mvr')
    expect(q('#mi-ancestor')).to_contain_text('base.mvr')
    q('#mi-review-file').set_input_files(folder / 'production.cad.json')
    state = q('#mi-review-state')
    page.wait_for_function("""() => /Restored drawing choices|Verified\\. Choose/.test(
        document.querySelector('#mi-review-state').textContent)""")
    if q('#mi-replace-review').is_visible():
        q('#mi-replace-review').click()
    expect(state).to_contain_text('Restored drawing choices')
    expect(q('#mi-apply')).to_be_disabled()
    q('#mi-jump-review').click()
    expect(q('#mi-score')).to_have_value('velvet')
    q('#mi-prepare').click()
    expect(q('#mi-ready')).to_contain_text('31 cues rescored')
    expect(q('#mi-proof')).to_contain_text('1 original look')
    expect(q('#mi-virtual')).not_to_be_checked()
    q('#mi-ribbon button').nth(1).click()
    if not q('#mi-audition').evaluate('e => e.open'):
        q('#mi-impact').click()
    q('#mi-start').click()
    expect(q('#mi-step')).to_be_enabled()
    q('#mi-channels > summary').click()
    q('#mi-channel-filter').select_option('all')

    def follow_gobo(virtual):
        expect(q('#mi-channel-status')).to_contain_text('virtual replacements on' if virtual else 'replacements muted')
        search = q('#mi-channel-search')
        search.fill('U1.035')
        q('button.mi-channel-row').first.click()
        forward = q('#mi-channel-detail [data-follow=after][data-address="U1.024"]')
        expect(forward).to_contain_text('Byte 24' if virtual else 'Byte 0 · Muted')
        forward.click()
        expect(search).to_have_value('U1.024')
        back = q('#mi-channel-detail [data-follow=before][data-address="U1.035"]')
        expect(back).to_contain_text('Byte 24')
        back.click()
        expect(search).to_have_value('U1.035')

    follow_gobo(False)
    q('#mi-virtual').check()
    expect(q('#mi-proposed-label')).to_contain_text('virtual replacements on')
    follow_gobo(True)
    q('#mi-ribbon button').nth(11).click()
    expect(q('#mi-keep')).to_be_checked()
    print('PASS Gobo control follows U1.035 to U1.024 and back with muted and audition bytes.')
    denied('#mi-apply', '#mi-summary', 'getItem')
    denied('#mi-apply', '#mi-summary', 'setItem')
    expect(q('#mi-keep')).to_be_checked()
    expect(q('#mi-virtual')).to_be_checked()
    q('#mi-apply').click()
    expect(q('#dialog')).to_be_hidden()
    matches('approved')
    page.wait_for_function('reviewProbe.snapshots === 1')
    assert page.evaluate('!reviewProbe.unchanged()')
    for button, expected in [('#undo', 'local'), ('#redo', 'approved')]:
        q(button).click()
        matches(expected)
    page.wait_for_function('reviewProbe.snapshots === 3')
    # Reload the real workspace autosave. The original CAD return and a
    # fresh export must both be idempotent against that restored version.
    page.reload(wait_until='domcontentloaded')
    matches('approved')
    for filename in ('incoming.mvr', 'approved.mvr'):
        open_file('[data-act=files]:visible', 'importMvr', filename)
        expect(q('[data-mi=cad]')).to_have_attribute('aria-pressed', 'true')
        expect(q('#mi-summary')).to_contain_text('399 verified fixtures · 0 to update')
        expect(q('#mi-apply')).to_be_disabled()
        page.keyboard.press('Escape')
        expect(q('#dialog')).to_be_hidden()
        matches('approved')
    assert not issues, issues
    print('PASS Studio draft reload, 31 changed cues, retained cue 12, denied read and write, retry, undo, redo, reload and two unchanged drawing returns.')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('directory', type=Path)
    folder = parser.parse_args().directory.resolve(strict=True)
    if not (ROOT / 'dist/index.html').exists():
        parser.error('Run npm run build before this test.')
    with ThreadingHTTPServer(('127.0.0.1', 0), partial(Static, directory=str(ROOT / 'dist'))) as web:
        Thread(target=web.serve_forever, daemon=True).start()
        try:
            with sync_playwright() as pw:
                browser = pw.chromium.launch(channel='chrome', headless=True, args=['--mute-audio'])
                page = browser.new_page(service_workers='block', viewport={'width': 1500, 'height': 950})
                try:
                    print('Chrome', browser.version)
                    exercise(page, f'http://127.0.0.1:{web.server_port}/', folder)
                except Exception:
                    for selector in ['sa-error', 'mi-summary', 'mi-review-state', 'mi-ready', 'mi-proof', 'mi-channel-status', 'mi-channel-detail']:
                        print(selector, page.locator('#' + selector).all_text_contents()[:1])
                    raise
                finally:
                    browser.close()
        finally:
            web.shutdown()


if __name__ == '__main__':
    main()
