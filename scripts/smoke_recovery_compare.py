"""Review manual edits and staged show files without opening either design.

Runs in a disposable Chrome context. The native file picker uses an origin-private
file handle to make the concurrent edit reproducible without host file access.
"""
import json
import sys
from playwright.sync_api import expect, sync_playwright


def exercise(page, base):
    q = page.locator
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.add_init_script("""
        window.openTestFile = async () => {
            const dir = await navigator.storage.getDirectory();
            return dir.getFileHandle("Revision.show.json", {create:true});
        };
        window.showOpenFilePicker = async () => [await openTestFile()];
        window.writeRevision = async text => {
            const writer = await (await openTestFile()).createWritable();
            await writer.write(text);
            await writer.close();
        };
    """)

    def press(name):
        q(f'[data-sf="{name}"]').click()
        expect(q('#sf-files[aria-busy]')).to_have_count(0)

    def panel():
        page.keyboard.press("/")
        q('[data-act="showFiles"]').click()
        expect(q("#sf-files")).to_be_visible()

    def export():
        with page.expect_download() as download:
            page.keyboard.press("Control+s")
        return download.value.path().read_bytes()

    def compare(at):
        press("compare")
        expect(q("#fr-images")).to_have_attribute("data-time", at, timeout=20000)
        expect(q("#fr-images canvas")).to_have_count(2)
        expect(q("#fr-go")).to_have_text("Back to review")

    page.goto(base + "?show=nightfall&mix=showcase&at=31&panel=showFiles", wait_until="domcontentloaded")
    expect(q("#sf-files")).to_be_visible(timeout=20000)
    press("checkpoint")
    page.keyboard.press("Escape")
    original = export()
    master = q('[data-key="master"]')
    master.press("Home")
    master.press("Tab")
    expect(master).to_have_value("0")
    changed = export()
    assert json.loads(changed)["master"] == 0 < json.loads(original)["master"]
    panel()
    rows = q('#sf-list .sf-copy')
    expect(rows).to_have_count(2)
    rows.last.locator('button').click()
    compare("00:31.000")
    expect(q("#fr-base")).to_have_value("Current show")
    expect(q("#fr-source")).to_contain_text("Nightfall analysis")
    expect(q("#fr-change")).not_to_have_text("0.0% changed")
    q("#fr-scrub").fill("31.5")
    expect(q("#fr-images")).to_have_attribute("data-time", "00:31.500")
    q("#fr-go").click()
    press("pin")
    expect(q("#sf-reference")).to_contain_text("#1")
    rows.first.locator("button").click()
    compare("00:31.500")
    expect(q("#fr-images")).to_have_attribute("aria-label", "#1 · Nightfall versus #2 · Nightfall at 00:31.500")
    expect(q("#fr-change")).not_to_have_text("0.0% changed")
    q("#fr-close").click()
    for width in (320, 390, 768, 1440):
        page.set_viewport_size({"width": width, "height": 810})
        assert q("#dialog").evaluate("el => el.scrollWidth <= el.clientWidth + 1"), width
        assert q("#sf-files .sf-tools button:visible").evaluate_all(
            "buttons => buttons.every(el => el.scrollWidth <= el.clientWidth + 1)"
        ), width
    press("unpin")
    press("cancel")
    page.keyboard.press("Escape")
    assert export() == changed
    page.keyboard.press("Control+z")
    assert export() == original
    print("Master edit, pinned history, shared music, exact seek, unchanged source and undo passed.")

    # Different venue sizes and recordings require a shared elapsed time and pixel rows.
    page.goto(base + "?show=strip&at=15&panel=showFiles", wait_until="domcontentloaded")
    expect(q("#sf-files")).to_be_visible(timeout=20000)
    page.keyboard.press("Escape")
    strip = export()
    panel()
    page.evaluate("text => writeRevision(text)", original.decode())
    press("open")
    compare("00:15.000")
    expect(q("#fr-camera")).to_have_value("pixels")
    expect(q("#fr-source")).to_contain_text("Neutral input")
    expect(q(".fr-guidance")).to_contain_text("stage sizes differ")
    assert float(q("#fr-scrub").get_attribute("max")) == json.loads(strip)["duration"] - .001
    q("#fr-close").click()
    press("pin")
    press("checkpoint")
    rows.first.locator("button").click()
    compare("00:15.000")
    page.evaluate("text => writeRevision(text)", changed.decode())
    q("#fr-go").click()
    press("apply")
    expect(q("#sf-status")).to_contain_text("Reference A changed")
    press("compare")
    expect(q("#sf-status")).to_contain_text("Reference A changed")
    expect(q(".frame-review")).to_have_count(0)
    press("unpin")
    press("open")
    compare("00:15.000")
    page.evaluate("text => writeRevision(text)", original.decode())
    q("#fr-close").click()
    press("compare")
    expect(q("#sf-status")).to_contain_text("file changed after review")
    press("apply")
    expect(q("#sf-status")).to_contain_text("file changed after review")
    expect(q("#sf-linked")).to_have_text("No file linked")
    page.keyboard.press("Escape")
    assert export() == strip

    # Rehearse two imported Nightfall revisions while the strip remains active.
    panel()
    press("open")
    press("pin")
    q("#sf-all").check()
    press("review-2")
    compare("00:15.000")
    expect(q("#fr-source")).to_contain_text("Nightfall analysis")
    expect(q("#fr-camera")).to_have_value("front")
    editor = page.context.new_page()
    editor.goto(base + "?show=strip", wait_until="domcontentloaded")
    editor.locator('[data-key="master"]').press("Home")
    editor.close()
    q("#fr-go").click()
    for action in ("compare", "apply"):
        press(action)
        expect(q("#sf-status")).to_contain_text("Another tab saved this show")
    expect(q(".frame-review")).to_have_count(0)
    page.keyboard.press("Escape")
    assert export() == strip
    assert not errors, errors
    print("Mixed rigs, bounded time, neutral audio, Nightfall in a strip workspace and stale A/B and workspace checks passed.")


if __name__ == "__main__":
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", headless=True, args=["--mute-audio"])
        context = browser.new_context(viewport={"width": 1440, "height": 900}, service_workers="block",
                                      reduced_motion="reduce")
        exercise(context.new_page(), sys.argv[1].rstrip("/") + "/")
        browser.close()
