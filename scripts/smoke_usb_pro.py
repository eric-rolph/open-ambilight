"""Exercise direct USB in a clean Chrome profile with simulated streams.

Never requests an actual USB adapter. Reject any network DMX call.
"""
import sys
from playwright.sync_api import expect, sync_playwright

base = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:5298/"

with sync_playwright() as pw:
    browser = pw.chromium.launch(channel="chrome", headless=True, args=["--mute-audio"])
    page = browser.new_page(viewport={"width": 1450, "height": 955}, service_workers="block")
    page.set_default_timeout(11000)
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))

    def blocked(route):
        errors.append("Unexpected DMX HTTP traffic")
        route.abort()

    page.route("**/api/studio/dmx**", blocked)
    page.add_init_script("""{
      const state = window.fakeUSB = { attempts:0, opened:0, closed:0, frames:[], failures:[] };
      const verify = (ok, text) => { if(!ok) state.failures.push(text); };
      const info = { usbVendorId: 0x403, usbProductId: 0x6001 };
      const serial = { async requestPort(options){
        state.attempts++;
        verify(navigator.userActivation.isActive, 'Picker lacks user activation');
        verify(JSON.stringify(options.filters) === JSON.stringify([info]), 'Unexpected filter');
        const port = new EventTarget();
        port.getInfo = () => ({...info});
        port.open = async options => {
          state.opened++;
          verify(options.baudRate === 57600, 'Unexpected nominal rate');
          let stream;
          port.readable = new ReadableStream({start(c){stream=c;}});
          port.writable = new WritableStream({write(data){
            if (data[1] === 3) {
              verify(String(data) === '126,3,2,0,0,0,231', 'Malformed parameter query');
              stream.enqueue(Uint8Array.of(126,3,5));
              stream.enqueue(Uint8Array.of(0,44,1,17,10,40,231));
            } else if (data[1] === 10) {
              verify(String(data) === '126,10,0,0,231', 'Malformed serial query');
              stream.enqueue(Uint8Array.of(126,10,4,0,0x56,0x34,0x12,0,231));
            } else {
              verify(data.length===518 && String(data.slice(0,5))==='126,6,1,2,0' && data[517]===231, 'Invalid USB envelope');
              const slots = data.slice(5,517);
              verify(!slots.slice(360).some(Boolean), 'Nonzero unpatched channel');
              state.frames.push(slots.some(Boolean));
            }
          }});
        };
        port.close = async () => {
          verify(!port.readable.locked && !port.writable.locked, 'Port still locked');
          state.closed++;
        };
        return port;
      }};
      Object.defineProperty(navigator,'serial',{value:serial});
    }""")

    def action(name):
        page.locator(f'[data-act="{name}"]:visible').first.click()

    def review():
        action("outputs")
        action("usbReview")
        expect(page.locator("#verifiedUsb")).to_be_visible()

    def verify(serial):
        page.locator("#verifiedUsb").check()
        page.locator("#verifiedModes").check()
        page.locator("#usb-widget").fill(serial)
        action("verifiedUsb")

    page.goto(base + "?show=strip")
    assert page.evaluate("!!window.fakeUSB && Object.hasOwn(navigator,'serial')")
    review()
    action("verifiedUsb")
    expect(page.locator("#verifiedUsb")).to_be_visible()
    assert page.evaluate("fakeUSB.attempts") == 0
    verify("987654")
    page.wait_for_function("fakeUSB.closed === 1")
    assert page.evaluate("fakeUSB.frames.length") == 0
    review()
    verify("123456")
    page.wait_for_function("fakeUSB.frames.includes(true)")
    assert page.evaluate("fakeUSB.frames[0]") is False
    action("black")
    page.wait_for_function("fakeUSB.frames.slice(-3).length===3 && fakeUSB.frames.slice(-3).every(x=>!x)")
    action("black")
    page.wait_for_function("fakeUSB.frames.at(-1)")
    action("outputs")
    expect(page.locator("#dialog")).to_contain_text("#00123456")
    action("disconnect")
    page.wait_for_function("fakeUSB.closed === 2")
    result = page.evaluate("fakeUSB")
    assert result["frames"][-3:] == [False, False, False]
    assert result["opened"] == result["attempts"] == 2
    assert not result["failures"], result["failures"]
    page.goto(base + "?show=festival", timeout=35000)
    action("outputs")
    action("usbReview")
    assert page.evaluate("fakeUSB.attempts") == 0
    assert not page.locator("#verifiedUsb").is_visible()
    assert not errors, errors
    browser.close()
    print("PASS mock USB Pro, consent, serial mismatch, 120 pixels, blackout, disconnect and multi-universe rejection.")
