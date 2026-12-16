"""Disconnected browser regression for decimal calls, standby, GO and draft validation."""

import sys
from playwright.sync_api import expect, sync_playwright

base = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:5191/"
with sync_playwright() as pw:
    browser = pw.chromium.launch(channel="chrome", headless=True, args=["--mute-audio"])
    page = browser.new_page(viewport={"width": 1440, "height": 910}, service_workers="block")
    page.set_default_timeout(9000)
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    q = page.locator
    page.goto(base + "?show=stack")
    q('[data-act="stackEdit"]:visible').first.click()
    q("#ce-lock-calls").click()
    q('#ce-list [data-edit="1"]').click()
    q("#ce-call").fill("3")
    expect(q("#ce-run")).to_be_disabled()
    expect(q("#ce-feedback")).to_contain_text("already in use")
    q("#ce-call").fill("1.5")
    expect(q("#ce-number")).to_have_text("1.5")
    q("#ce-lines").fill("cue @1.5 fade 0.3")
    q("#ce-review").click()
    expect(q("#ce-fade")).to_have_value("0.3")
    q('#ce-list [data-edit="0"]').click()
    q("#ce-run").click()
    expect(q("#cs-now")).to_contain_text("Prismatic overture")
    q("#cs-jump").fill("1.5")
    q("#cs-jump").press("Enter")
    expect(q("#cs-next")).to_contain_text("1.5")
    q("#cs-jump").fill("2")
    q("#cs-jump").press("Enter")
    expect(q("#toast")).to_contain_text("not in this stack")
    expect(q("#cs-next")).to_contain_text("1.5")
    q("#cs-go").click()
    expect(q("#cs-now")).to_contain_text("1.5")
    expect(q("#cs-now")).to_contain_text("One voice")
    q('[data-act="cues"]:visible').first.click()
    expect(q('.cues [data-act="cue:1"]')).to_contain_text("1.5")
    assert not errors, errors
    print("Decimal cue, duplicate prevention, batch command, standby, GO and sheet passed")
    browser.close()
