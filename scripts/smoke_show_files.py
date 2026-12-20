"""Exercise recovery and verified writes inside a disposable Chrome origin.
Only the two picker dialogs are shimmed. All file handles, writes, IndexedDB
transactions and reloads use browser APIs. No host files or devices are used.
"""
import json
import sys
from playwright.sync_api import expect, sync_playwright

base = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:5374/"
with sync_playwright() as pw:
    browser = pw.chromium.launch(channel="chrome", headless=True, args=["--mute-audio"])
    page = browser.new_page(viewport={"width": 1440, "height": 900}, service_workers="block")
    page.set_default_timeout(10000)
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("dialog", lambda d: d.accept())
    page.add_init_script("""
        window.openTestFile = async () => {
          const dir = await navigator.storage.getDirectory();
          return dir.getFileHandle('Nightfall.show.json', {create:true});
        };
        window.showSaveFilePicker = () => openTestFile();
        window.showOpenFilePicker = async () => [await openTestFile()];
        const normal = Storage.prototype.setItem;
        Storage.prototype.setItem = function(k,v) {
          if (window.noLocal && k.startsWith('open-ambilight-studio-6'))
            throw new DOMException('Test quota exceeded', 'QuotaExceededError');
          return normal.call(this,k,v);
        };
    """)
    q = page.locator

    def action(key):
        q(f'[data-act="{key}"]:visible').first.click()

    def press(key):
        q(f'[data-sf="{key}"]').click()
        expect(q('#sf-files[aria-busy]')).to_have_count(0)

    def close():
        page.keyboard.press("Escape")
        expect(q("#dialog")).not_to_be_visible()

    def panel():
        action("project")
        action("showFiles")
        expect(q("#sf-files")).to_be_visible()

    def rename(name):
        action("project")
        q('[aria-label="Project name"]').fill(name)
        q('[aria-label="Project name"]').press("Tab")
        close()
        expect(q('button.project span')).to_have_text(name)

    def saved():
        return page.evaluate("async () => JSON.parse(await (await (await openTestFile()).getFile()).text()).name")

    page.goto(base + "?show=nightfall&mix=redrocks&panel=showFiles")
    expect(q("#sf-files")).to_be_visible()
    press("checkpoint")
    expect(q("#sf-list .sf-copy")).to_have_count(1)
    expect(q("#sf-list")).to_contain_text("400 fixtures")
    press("save")
    expect(q("#sf-status")).to_contain_text("Saved and verified")
    expect(q("#sf-linked")).to_contain_text("Nightfall.show.json")
    press("save")
    expect(q("#sf-status")).to_contain_text("already linked")
    original = saved()
    close()
    rename("A new night")
    panel()
    assert saved() == original
    press("update")
    assert saved() == "A new night"
    page.evaluate("""async () => {
      const file = await openTestFile();
      const show = JSON.parse(await (await file.getFile()).text());
      show.name = 'External edit';
      const writer = await file.createWritable();
      await writer.write(JSON.stringify(show));
      await writer.close();
    }""")
    press("update")
    expect(q("#sf-status")).to_contain_text("changed on disk")
    assert saved() == "External edit"
    press("open")
    expect(q("#sf-review")).to_contain_text("External edit")
    page.evaluate("""async () => {
      const file = await openTestFile();
      const text = await (await file.getFile()).text();
      const writer = await file.createWritable();
      await writer.write(text + ' ');
      await writer.close();
    }""")
    press("apply")
    expect(q("#sf-status")).to_contain_text("changed after review")
    press("open")
    page.evaluate("window.noLocal = true")
    press("apply")
    expect(q("#sf-status")).to_contain_text("did not fit in browser storage")
    expect(q("#sf-linked")).to_contain_text("Nightfall.show.json")
    expect(q("#sf-review")).to_contain_text("External edit")
    expect(q('button.project span')).to_have_text("A new night")
    page.evaluate("window.noLocal = false")
    press("apply")
    expect(q('button.project span')).to_have_text("External edit")
    action("undo")
    panel()
    expect(q("#sf-linked")).to_have_text("No file linked")
    expect(q("#sf-list .sf-copy").first).to_contain_text("Undo")
    close()
    action("redo")
    panel()
    expect(q("#sf-list .sf-copy").first).to_contain_text("Redo")
    close()

    page.evaluate("window.noLocal = true")
    rename("Quota fallback")
    panel()
    expect(q("#sf-list .sf-copy").first).to_contain_text("Browser fallback")
    page.reload()
    expect(q(".sf-current")).to_contain_text("External edit")
    expect(q("#sf-list .sf-copy").first).to_contain_text("Quota fallback")
    q("#sf-list button").first.click()
    expect(q("#sf-review")).to_contain_text("Quota fallback")
    press("apply")
    expect(q("button.project span")).to_have_text("Quota fallback")
    action("undo")
    expect(q("button.project span")).to_have_text("External edit")

    page.goto(base + "?show=strip&panel=showFiles")
    expect(q("#sf-list")).to_contain_text("No recovery copies")
    q("#sf-all").check()
    expect(q("#sf-list")).to_contain_text("Other workspace")
    q("#sf-all").uncheck()
    for _ in range(18):
        press('checkpoint')
    expect(q("#sf-list .sf-copy")).to_have_count(16)
    page.set_viewport_size({"width":390, "height":810})
    assert q("#dialog").evaluate("(d)=>d.scrollWidth<=d.clientWidth+1")
    close()
    page.evaluate("window.showSaveFilePicker = window.showOpenFilePicker = undefined")
    panel()
    expect(q('[data-sf="save"]')).to_have_count(0)
    with page.expect_download() as saved_file:
        press("download")
    data = saved_file.value.path().read_bytes()
    assert json.loads(data)["format"] == "open-ambilight/6"
    with page.expect_file_chooser() as chooser:
        press("open")
    chooser.value.set_files({"name":"Strip.show.json", "mimeType":"application/json", "buffer":data})
    expect(q("#sf-review")).to_contain_text("matches the current show")
    press("cancel")
    close()
    page.set_viewport_size({"width": 1440, "height": 900})
    action("live")
    panel()
    with page.expect_download() as materialized:
        press("download")
    assert json.loads(materialized.value.path().read_bytes())["executors"]
    assert not errors, errors
    browser.close()
    print("PASS 400-fixture disk save, update, conflict, review, undo/redo, IndexedDB fallback, reload, workspace isolation, retention, mobile, download and import")
