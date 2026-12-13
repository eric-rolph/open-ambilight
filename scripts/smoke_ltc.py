"""Exercise Live LTC with a generated stereo WAV in isolated, muted Chrome.

python scripts/smoke_ltc.py [http://127.0.0.1:5191/]
No physical audio inputs, audio monitors, MIDI or lighting outputs are used.
"""

import base64
import io
import re
import struct
import sys
import wave

from playwright.sync_api import expect, sync_playwright


def stereo_clock():
    """Two independent 25 fps addresses on a stereo 48 kHz line."""

    def channel(seconds):
        sign = 1
        for n in range(100):
            # 25 fps, 80 cells per word, exactly 12 samples per half cell.
            word = [0] * 80
            for off, value in ((0, n % 25), (16, seconds + n // 25)):
                for bit in range(4):
                    word[off + bit] = (value % 10 >> bit) & 1
                    word[off + bit + 8] = (value // 10 >> bit) & 1
            word[64:] = map(int, "0011111111111101")
            word[59] = sum(word) % 2
            for bit in word:
                sign *= -1
                yield sign * 8192
                if bit:
                    sign *= -1
                yield sign * 8192

    audio = io.BytesIO()
    with wave.open(audio, "wb") as wav:
        wav.setparams((2, 2, 48000, 0, "NONE", ""))
        wav.writeframes(
            b"".join(
                struct.pack("<hh", left, right) * 12
                for left, right in zip(channel(8), channel(38), strict=True)
            )
        )
    return base64.b64encode(audio.getvalue()).decode()


# Supply a real Web Audio MediaStream instead of replacing the decoder or
# worklet. The generator never connects to the computer's audio destination.
MOCK = r"""
const mock = window.ltcTest = {
  mode: 'ok', calls: [], streams: [], allowed: false,
  stopped() { return this.streams.every(s => s.getTracks().every(t => t.readyState === 'ended')); },
  async capture(options) {
    this.calls.push(options);
    if (this.mode === 'deny') throw new DOMException('Test denial', 'NotAllowedError');
    this.allowed = true;
    const context = new AudioContext({sampleRate: 48000});
    const target = context.createMediaStreamDestination();
    const source = context.createBufferSource();
    const amp = this.amp = context.createGain();
    await context.resume();
    source.buffer = await context.decodeAudioData(
      Uint8Array.from(atob(this.wav), c => c.charCodeAt(0)).buffer);
    source.loop = true;
    source.connect(amp).connect(target);
    source.start();
    const stream = target.stream, track = this.track = stream.getAudioTracks()[0];
    this.streams.push(stream);
    const stop = track.stop.bind(track);
    track.stop = () => {
      stop();
      if (context.state !== 'closed') void context.close();
    };
    if (this.mode === 'defer') await new Promise(r => this.grant = r);
    return stream;
  }
};
Object.defineProperty(navigator, 'mediaDevices', { value: {
  enumerateDevices: async () => mock.allowed ? [
    {kind:'audioinput',deviceId:'stereo',label:'Stereo USB · mock'},
    {kind:'audioinput',deviceId:'line',label:'Line <2> · mock'},
  ] : [{kind:'audioinput',deviceId:'',label:''}],
  getUserMedia: options => mock.capture(options),
}});
"""


def exercise(p, base):
    errors = []
    p.on("pageerror", lambda e: errors.append(e.stack))
    p.set_default_timeout(12000)
    p.add_init_script(MOCK)
    p.goto(base.rstrip("/") + "/?show=desk", timeout=30000)
    p.evaluate("data => ltcTest.wav = data", stereo_clock())
    print(
        "Loaded",
        p.locator("script[type=module][src]").first.get_attribute("src"),
        flush=True,
    )

    def field(key):
        return p.locator("#ltc-" + key)

    def act(key):
        p.locator(f'[data-act="{key}"]:visible').first.click()

    def start():
        field("start").click()
        expect(field("status")).to_have_text("Locked", timeout=9000)

    def stop():
        field("stop").click()
        expect(field("status")).to_have_text("Offline")
        expect(p.locator("#mtc")).to_have_count(0)
        p.wait_for_function("ltcTest.stopped()")

    def verify_hold():
        p.evaluate("ltcTest.amp.gain.value = 0")
        expect(field("status")).to_have_text("Holding")
        expect(p.locator("#mtc")).to_contain_text("held")
        code = field("code").inner_text()
        hours, minutes, seconds, frames = map(int, code.split(":"))
        t = hours * 3600 + minutes * 60 + seconds + frames / 25
        # 2-second origin, 120 ms positive compensation.
        clock = p.locator("#time")
        stamp = field("time").inner_text()
        expect(clock).to_have_text(stamp)
        m, s = stamp.split(":")
        assert abs(float(s) + int(m) * 60 - (t - 2 + 0.12)) < 0.011, (code, stamp)
        # Wait longer than the dropout threshold and prove there is no free-run.
        p.wait_for_timeout(350)
        assert field("code").inner_text() == code and clock.inner_text() == stamp
        return t

    act("ltc")
    expect(field("status")).to_have_text("Offline")
    field("rate").select_option("29.97df")
    assert field("origin").input_value()[8] == ";"
    field("origin").fill("00:01:00;01")
    field("start").click()
    expect(field("note")).to_contain_text("Drop-frame")
    assert p.evaluate("ltcTest.calls.length") == 0
    field("rate").select_option("25")
    field("origin").fill("00:00:02:00")
    field("trim").fill("120")
    p.evaluate("ltcTest.mode = 'deny'")
    field("start").click()
    expect(field("note")).to_contain_text("Allow audio")
    expect(field("status")).to_have_text("Offline")
    p.evaluate("ltcTest.mode = 'defer'")
    field("start").click()
    p.wait_for_function("!!ltcTest.grant")
    field("close").click()
    p.evaluate("ltcTest.grant()")
    p.wait_for_function("ltcTest.stopped()")
    expect(p.locator("#mtc")).to_have_count(0)
    print(
        "No automatic permission, invalid drop label, denial and late grant OK",
        flush=True,
    )

    p.evaluate("ltcTest.mode = 'ok'; ltcTest.allowed = false")
    act("ltc")
    field("devices").click()
    expect(field("device").locator("option")).to_have_count(3)
    p.wait_for_function("ltcTest.stopped()")
    field("device").select_option("line")
    field("channel").select_option("2")
    field("rate").select_option("25")
    field("origin").fill("00:00:02:00")
    field("trim").fill("120")
    start()
    expect(field("code")).to_have_text(re.compile(r"00:00:(38|39|40|41):\d\d"))
    expect(p.locator("#mtc")).to_contain_text("LTC")
    expect(field("device")).to_be_disabled()
    capture = p.evaluate("ltcTest.calls.at(-1)")
    assert (
        capture["audio"]["deviceId"] == {"exact": "line"} and capture["video"] is False
    )
    assert all(
        capture["audio"][prop] is False
        for prop in ("echoCancellation", "noiseSuppression", "autoGainControl")
    )
    assert 38 <= verify_hold() < 42
    expect(p.locator("#liveCue")).to_have_text(re.compile(r"^04\s"))
    p.evaluate("ltcTest.amp.gain.value = 1")
    expect(field("status")).to_have_text("Locked")
    field("close").click()
    expect(p.locator("#mtc")).to_contain_text("LTC")
    assert not p.evaluate("ltcTest.stopped()")
    act("ltc")
    expect(field("status")).to_have_text("Locked")
    expect(field("device")).to_have_value("line")
    expect(field("channel")).to_have_value("2")
    p.evaluate("ltcTest.track.dispatchEvent(new Event('ended'))")
    expect(field("status")).to_have_text("Holding")
    expect(field("note")).to_contain_text("disconnected")
    assert p.evaluate("ltcTest.stopped()")
    stop()
    print(
        "Live stereo clock, offset, trim, dropout, reacquisition and disconnect OK",
        flush=True,
    )

    field("channel").select_option("1")
    start()
    assert 8 <= verify_hold() < 12
    expect(p.locator("#liveCue")).to_have_text(re.compile(r"^0[12]\s"))
    p.set_viewport_size({"width": 390, "height": 800})
    for key in ("close", "stop", "status", "code"):
        expect(field(key)).to_be_in_viewport()
    assert p.locator("#dialog").evaluate("e => e.scrollWidth <= e.clientWidth")
    stop()
    p.set_viewport_size({"width": 1440, "height": 910})
    start()
    field("close").click()
    act("design")
    p.wait_for_function("ltcTest.stopped()")
    expect(p.locator("#mtc")).to_have_count(0)
    assert not errors, errors
    print("Left channel, mobile controls, Stop and Live exit teardown OK", flush=True)


if __name__ == "__main__":
    base = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:5191/"
    with sync_playwright() as pw:
        browser = pw.chromium.launch(
            channel="chrome", headless=True, args=["--mute-audio"]
        )
        try:
            exercise(
                browser.new_page(
                    viewport={"width": 1440, "height": 910},
                    service_workers="block",
                    reduced_motion="reduce",
                ),
                base,
            )
        finally:
            browser.close()
