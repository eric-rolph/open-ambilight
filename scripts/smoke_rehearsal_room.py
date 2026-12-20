"""Exercise Studio's real data channel on two isolated, offline Chrome profiles."""

import argparse
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("dist", nargs="?", type=Path, default=Path("dist"))
dist = parser.parse_args().dist.resolve(strict=True)
base = "http://127.0.0.1:5287"
errors = []


def intercept(route):
    url = urlsplit(route.request.url)
    if url.netloc != "127.0.0.1:5287" or route.request.method not in ("GET", "HEAD"):
        return route.abort()
    path = (dist / (url.path.strip("/") or "index.html")).resolve()
    if not path.is_relative_to(dist) or not path.is_file():
        return route.abort()
    route.fulfill(path=path)


def room(page, new_name=None):
    page.locator("button.project").click()
    if new_name:
        field = page.get_by_label("Project name", exact=True)
        field.fill(new_name)
        field.blur()
    page.locator('[data-act="rehearsalRoom"]').click()
    expect(page.locator("#rr-room")).to_be_visible()


def studio(browser, view):
    page = browser.new_page(
        viewport={"width": 1312, "height": 896},
        service_workers="block",
        reduced_motion="reduce",
    )
    page.route("**/*", intercept)
    page.on("pageerror", lambda e: errors.append(e.stack))
    page.set_default_timeout(10000)
    page.goto(base + "/?show=" + view, wait_until="domcontentloaded")
    room(page)
    return page


with sync_playwright() as pw:
    browser = pw.chromium.launch(channel="chrome", args=["--mute-audio"])
    host = studio(browser, "nightfall&mix=redrocks")
    editor = studio(browser, "desk")
    h, e = host.locator, editor.locator
    try:
        original = e("button.project span").inner_text()
        title = h("button.project span").inner_text()
        assert title != original
        h("#rr-invite").click()
        e("#rr-input").fill(h("#rr-code").input_value())
        e("#rr-join").click()
        h("#rr-input").fill(e("#rr-code").input_value())
        h("#rr-answer").click()
        expect(e("#rr-clock1")).to_contain_text("Cue", timeout=15000)
        h("#rr-send").click()
        e("#rr-review1").click(timeout=15000)
        expect(e("button.project span")).to_have_text(original)
        expect(e("#rr-main")).to_contain_text("400 fixtures")
        # A refused autosave must leave the peer's proposal open, without
        # sending an adoption receipt or changing the programmer's show.
        editor.evaluate("""() => {
          window.savedWrite = Storage.prototype.setItem;
          Storage.prototype.setItem = function (k, v) {
            if (k.startsWith('open-ambilight-studio-6') && v.length > 10000)
              throw new DOMException('Simulated write denial', 'SecurityError');
            return window.savedWrite.call(this, k, v);
          };
        }""")
        e("#rr-apply").click()
        expect(e("#rr-status")).to_contain_text("Allow browser storage")
        expect(e("button.project span")).to_have_text(original)
        expect(h("#rr-main")).not_to_contain_text("Adopted")
        editor.evaluate("() => { Storage.prototype.setItem = window.savedWrite }")
        e("#rr-apply").click()
        expect(e("button.project span")).to_have_text(title)
        expect(h("#rr-main")).to_contain_text("Adopted")
        e("#rr-back").click()
        room(editor, "A programmer proposal")
        e("#rr-send").click()
        h("#rr-review1").click()
        expect(h("#rr-main")).to_contain_text("A programmer proposal")
        expect(h("button.project span")).to_have_text(title)
        h("#rr-apply").click()
        expect(h("button.project span")).to_have_text("A programmer proposal")
        h("#rr-send").click()
        e("#rr-review1").click()
        expect(e("#rr-apply")).to_have_text("Confirm match")
        e("#rr-apply").click()
        e("#rr-back").click()
        room(editor, "An unpublished edit")
        h("#rr-auto").check()
        h("#rr-back").click()
        room(host, "A later host edit")
        e("#rr-review1").click()
        expect(e("#rr-main")).to_contain_text("Local edits conflict")
        expect(e("#rr-apply")).to_have_count(0)
        expect(e("button.project span")).to_have_text("An unpublished edit")
        h("#rr-leave").click()
        expect(e("#rr-join")).to_be_visible()
        h("#rr-back").click()
        host.keyboard.press("Control+z")
        expect(h("button.project span")).to_have_text("A programmer proposal")
        host.keyboard.press("Control+z")
        expect(h("button.project span")).to_have_text(title)
        assert not errors, errors
        print("PASS 400 fixtures, peer clocks, denied adoption, retry, guarded proposal, conflict, disconnect and undo")
    except Exception:
        for page in (host, editor):
            print(page.locator("#rr-status").all_text_contents())
        print(errors)
        raise
    finally:
        browser.close()
