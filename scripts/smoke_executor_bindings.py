"""Exercise playback assignments in an isolated browser with synthetic MIDI only."""

import sys
from playwright.sync_api import expect, sync_playwright

base = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:5191/"
with sync_playwright() as pw:
    browser = pw.chromium.launch(channel="chrome", headless=True, args=["--mute-audio"])
    page = browser.new_page(
        viewport={"width": 1440, "height": 810},
        service_workers="block",
        reduced_motion="reduce",
    )
    page.set_default_timeout(9000)
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("dialog", lambda d: d.accept())
    page.add_init_script("""{
      const input = {id: 'mock', name: 'Offline playback controls', state: 'connected'};
      const inputs = new Map([[input.id, input]]);
      Object.defineProperty(navigator, 'requestMIDIAccess', {value: async () => ({inputs})});
      window.sendMidi = data => input.onmidimessage({data: Uint8Array.from(data), timeStamp: performance.now()});
    }""")
    page.goto(base + "?show=desk&at=41")
    q = page.locator

    def action(name):
        q(f'[data-act="{name}"]:visible').first.click()

    def pad(slot, name):
        return q(f'[data-slot="{slot}"] [data-pb="{name}"]')

    def status(slot):
        return q(f'[data-slot="{slot}"] .pb-info span')

    def field(name):
        return q(f'#pb-editor [data-p="{name}"]')

    def midi(*messages):
        page.evaluate("packets => packets.forEach(window.sendMidi)", list(messages))

    expect(q("#pb-count")).to_have_text("0 on")
    pad(1, "edit").click()
    field("x.attack").fill("0")
    field("x.release").fill("0")
    field("x.level").fill("35")
    q("#pb-editor .pe-bindings summary").click()
    field("press.go").select_option("toggle")
    field("press.flash").select_option("swop")
    field("press.off").select_option("temp")
    field("release.off").select_option("go")
    field("bind.encoder").select_option("relative")
    field("bind.master").select_option("3")
    q("#pb-editor [type=submit]").click()
    expect(pad(1, "go")).to_have_text("Toggle")
    pad(1, "go").click()
    expect(pad(1, "go")).to_have_attribute("aria-pressed", "true")
    page.keyboard.press("1")
    expect(q("#pb-count")).to_have_text("0 on")
    pad(3, "go").click()
    page.keyboard.down("Shift")
    page.keyboard.down("1")
    expect(status(1)).to_have_text("Swop")
    expect(status(3)).to_have_text("Muted")
    page.keyboard.up("Shift")
    page.keyboard.up("1")
    expect(status(3)).not_to_have_text("Muted")
    pad(1, "off").hover()
    page.mouse.down()
    expect(status(1)).to_have_text("Temp")
    assert q('[data-slot="1"]').evaluate("e => e.style.getPropertyValue('--level')") == "0.350"
    page.mouse.up()
    expect(status(1)).to_have_text("Active")
    page.keyboard.press("Escape")
    expect(q("#pb-count")).to_have_text("0 on")
    print("Saved Toggle, keyboard Swop, Temp and release GO passed")

    action("midi")
    q('[data-key="playbackChannel"]').fill("10")
    action("playbackMidi")
    midi([0xB9, 20, 2], [0xB9, 20, 127], [0x99, 44, 127])
    expect(q('[data-slot="1"] output')).to_have_text("36%")
    expect(status(1)).to_have_text("Swop")
    midi([0x99, 44, 0])
    expect(q("#pb-count")).to_have_text("0 on")
    midi([0x99, 52, 127])
    expect(status(1)).to_have_text("Temp")
    page.evaluate("window.dispatchEvent(new Event('blur'))")
    midi([0x89, 52, 0])
    expect(q("#pb-count")).to_have_text("0 on")
    print("Relative MIDI dial, velocity-zero release and cancel passed")
    action("midi")
    action("stopMidi")
    q('[data-pb="record"]').click()
    pad(1, "flash").click()
    pad(1, "off").click()
    q('[data-pb="record"]').click()
    q('[data-pb="sheet"]').click()
    events = q('#take-rows [data-edit="action"]').evaluate_all("xs => xs.map(x => x.value)")
    assert events == ["swop", "release", "temp", "release", "go", "off"], events
    page.keyboard.press("Escape")
    pad(1, "edit").click()
    q("#pb-editor .pe-bindings summary").click()
    expect(field("bind.master")).to_have_value("3")
    q('[data-do="defaults"]').click()
    expect(field("press.go")).to_have_value("go")
    expect(field("release.off")).to_have_value("none")
    page.keyboard.press("Escape")
    expect(pad(1, "go")).to_have_text("Toggle")
    pad(1, "edit").click()
    q("#pb-editor .pe-bindings summary").click()
    field("press.go").select_option("learn")
    q("#pb-editor [type=submit]").click()
    page.keyboard.press("1")
    expect(q("#toast")).to_contain_text("Speed master 3")
    page.wait_for_timeout(500)
    page.keyboard.press("1")
    expect(q("#toast")).to_contain_text("BPM")
    assert not errors, errors
    print("Take events, cancellable defaults and speed master tap passed")
    browser.close()
