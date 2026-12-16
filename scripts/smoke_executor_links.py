"""Rehearse linked and detached playback programming in a muted browser."""
import sys
from playwright.sync_api import expect, sync_playwright

base = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:5191/"
with sync_playwright() as pw:
    browser = pw.chromium.launch(channel="chrome", headless=True, args=["--mute-audio"])
    page = browser.new_page(viewport={"width": 1440, "height": 810}, service_workers="block")
    page.set_default_timeout(9000)
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("dialog", lambda d: d.accept())
    page.goto(base + "?show=desk&at=41")
    q = page.locator

    def pad(slot, name):
        return q(f'[data-slot="{slot}"] [data-pb="{name}"]').first

    def field(name):
        return q(f'#pb-editor [data-p="{name}"]')

    def save():
        q("#pb-editor [type=submit]").click()
        expect(q("#pb-editor")).not_to_be_visible()

    expect(q("#pb-count")).to_have_text("0 on")
    pad(1, "edit").click()
    field("sequence").select_option("3")
    expect(field("c.name")).to_have_count(0)
    field("x.level").fill("25")
    field("x.exclusive").select_option("0")
    save()
    pad(3, "edit").click()
    expect(q(".pe-link")).to_contain_text("also update")
    q('#pb-editor [data-do="delete"]').click()
    expect(q("#pe-error")).to_contain_text("Detach")
    field("c.name").fill("Shared blue")
    q('#pb-editor [data-do="add"]').click()
    field("c.name").fill("Shared amber")
    save()
    pad(1, "go").click()
    pad(3, "go").click()
    expect(q("#pb-count")).to_have_text("2 on")
    pad(1, "go").click()
    expect(q('[data-slot="1"] small')).to_contain_text("2 /")
    expect(q('[data-slot="3"] small')).to_contain_text("1 /")
    expect(q('[data-slot="1"] output')).to_have_text("25%")
    page.keyboard.press("Escape")
    pad(1, "edit").click()
    expect(field("step")).to_contain_text("Shared amber")
    field("sequence").select_option("0")
    expect(field("c.name")).to_have_value("Shared blue")
    field("c.name").fill("Private blue")
    save()
    pad(3, "edit").click()
    expect(field("c.name")).to_have_value("Shared blue")
    assert not errors, errors
    print("Linked Live steps, ownership guards, independent level and GO, and detachment passed")
    browser.close()
