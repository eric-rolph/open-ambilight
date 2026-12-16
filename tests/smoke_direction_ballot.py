"""Optional Chrome check of synthetic strip ballots. Run python tests/smoke_direction_ballot.py."""

from pathlib import Path
import json
import hashlib
import wave
from tempfile import TemporaryDirectory
from test_direction_ballot import moving_strip, ballot
from playwright.sync_api import sync_playwright, expect


def music(root, browser, errors):
    # A local, inert WAV verifies transport with no speaker output. Chrome also
    # runs with --mute-audio while the project's bundled MP3 is tested.
    wav = root / "private-audio.wav"
    with wave.open(str(wav), "wb") as stream:
        stream.setparams((1, 2, 8000, 0, "NONE", "not compressed"))
        stream.writeframes(bytes(12 * 8000 * 2))
    mp3 = Path(__file__).resolve().parents[1] / "src/studio/nightfall-extended.mp3"
    data = moving_strip()
    case = data["cases"][0]
    for name, file in [("WAV", wav), ("MP3", mp3), ("wrong length", wav)]:
        digest = hashlib.sha256(file.read_bytes()).hexdigest()
        case["wavSha256"] = digest
        case["duration"] = {"WAV": 12, "MP3": 182.72, "wrong length": 22}[name]
        # Three comparisons of this track and an unrelated silent pair.
        case["candidates"] = case["candidates"][:2] + [dict(case["candidates"][0], id="variant-three")]
        silent = moving_strip()["cases"][0]
        silent["id"] = "unscored"
        silent["brief"] = "Silent study"
        data["cases"] = [case, silent]
        src = root / "audio.json"
        folder = root / name
        src.write_text(json.dumps(data), encoding="utf8")
        ballot.build(src, folder)
        page = browser.new_page(viewport={"width": 320, "height": 850}, service_workers="block")
        page.set_default_timeout(5000)
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.on("request", lambda r: errors.append(r.url) if r.url.startswith("http") else None)
        page.goto((folder / "ballot.html").as_uri())
        q = page.locator
        choices = []
        for i in range(4):
            q("#pair").select_option(str(i))
            if q("#brief").inner_text() == "Silent study":
                expect(q("#music")).to_be_hidden()
            else:
                expect(q("#music")).to_be_visible()
                choices.append(i)
        q("#pair").select_option(str(choices[0]))
        expect(q("#song")).to_have_js_property("paused", True)
        if name == "WAV":
            # Wait for a pending local read to return after switching studies.
            page.evaluate("""() => {
                const read=File.prototype.arrayBuffer;
                File.prototype.arrayBuffer=async function(){
                    File.prototype.arrayBuffer=read;
                    await new Promise(resolve=>window.releaseRead=resolve);
                    const data=await read.call(this);
                    window.readComplete=true;
                    return data;
                };
            }""")
            q("#wav").set_input_files(str(wav))
            expect(q("#play")).to_be_disabled()
            q("#pair").select_option(str(choices[1]))
            page.evaluate("releaseRead()")
            page.wait_for_function("window.readComplete")
            expect(q("#play")).to_be_enabled()
            expect(q("#clearAudio")).to_be_hidden()
            assert not q("#song").get_attribute("src")
            q("#pair").select_option(str(choices[0]))
        q("#wav").set_input_files(str(mp3 if file == wav else wav))
        expect(q("#audioStatus")).to_contain_text("Recording mismatch")
        assert not q("#song").get_attribute("src")
        q("#wav").set_input_files(str(file))
        if name == "wrong length":
            expect(q("#audioStatus")).to_contain_text("duration differs")
            expect(q("#play")).to_be_enabled()
            assert not q("#song").get_attribute("src")
            page.close()
            continue
        expect(q("#audioStatus")).to_contain_text("Verified locally")
        expect(q("#song")).to_have_js_property("paused", True)
        expect(q("#song")).to_have_js_property("volume", 0.2)
        assert page.evaluate("document.body.scrollWidth<=innerWidth")
        q("#mute").click()
        expect(q("#song")).to_have_js_property("muted", True)
        q("#moment").select_option(index=2)
        expect(q("#song")).to_have_js_property("currentTime", 6)
        q("#speed").select_option(".5")
        q("#play").click()
        expect(q("#song")).to_have_js_property("paused", False)
        expect(q("#song")).to_have_js_property("playbackRate", 0.5)
        # Deliberate media-clock discontinuity must drive the common playhead.
        q("#song").evaluate("e=>{e.currentTime=8.25}")
        expect(q("#clock")).to_contain_text("00:08.")
        q("#pair").select_option(str(choices[1]))
        expect(q("#song")).to_have_js_property("paused", True)
        assert not q("#song").get_attribute("src")
        q("#wav").set_input_files(str(file))
        expect(q("#audioStatus")).to_contain_text("Verified locally")
        expect(q("#song")).to_have_js_property("paused", True)
        q("#play").click()
        q("#clearAudio").click()
        expect(q("#song")).to_have_js_property("paused", True)
        assert not q("#song").get_attribute("src")
        with page.expect_download() as pending:
            q("#save").click()
        reply = pending.value.path().read_text("utf8")
        assert digest not in reply and file.name not in reply
        page.close()
    print(
        "PASS muted Chrome local WAV and MP3 verification, mismatch and duration rejection, "
        "seek, speed, media clock, mute, clear, pair switch and ballot privacy."
    )


def run(root):
    folder = root / "strip-qualification"
    src = root / "strip-test.json"
    src.write_text(json.dumps(moving_strip()), encoding="utf8")
    ballot.build(src, folder)
    with sync_playwright() as pw:
        b = pw.chromium.launch(channel="chrome", headless=True, args=["--mute-audio"])
        p = b.new_page(
            viewport={"width": 1440, "height": 930}, service_workers="block", reduced_motion="reduce"
        )
        p.set_default_timeout(4000)
        errors = []
        p.on("pageerror", lambda e: errors.append(str(e)))
        p.on("request", lambda r: errors.append(r.url) if r.url.startswith("http") else None)
        p.goto((folder / "ballot.html").as_uri())
        q = p.locator
        expect(q("#scope")).to_contain_text("120 pixels")
        expect(q("#clock")).to_contain_text("00:00.00")
        q("#sample").click()

        def leds(side):
            return q("#" + side).evaluate("""c => {
       const g=c.getContext('2d'), w=c.width,h=c.height;
       const edge=Math.min(14,Math.max(2,Math.floor((w-120)/2))),width=w-2*edge;
       const y=26+Math.round(h*.14*.5);
       return Array.from({length:120},(_,i)=>Array.from(g.getImageData(edge+Math.round(i*width/120),y,1,1).data).slice(0,3));
      }""")

        for width in [320, 390, 768, 1440]:
            p.set_viewport_size({"width": width, "height": 930})
            assert p.evaluate("document.body.scrollWidth<=innerWidth"), width
            expect(q("#A")).to_have_attribute("width", str(q("#A").evaluate("c=>c.clientWidth")))
            expect(q("#levelA")).to_have_text("00:00.00")
            a = leds("A")
            opposite = leds("B")
            assert len(a) == 120 and a != opposite and a == opposite[::-1], (width, a, opposite)
            assert a.count([255, 120, 60]) == 20 and a.count([0, 0, 0]) == 100, width

        # The two time histories must show the opposite travel directions too.
        def corners(side):
            return q("#" + side).evaluate("""c => {
                const ctx=c.getContext('2d'), w=c.width, h=c.height;
                const top=50+Math.round(h*.14), height=h-22-top;
                const peak=(fx,fy)=>ctx.getImageData(14+Math.round((w-28)*fx),top+Math.round(height*fy),1,1).data[0];
                return [peak(.03,.1),peak(.97,.1),peak(.03,.9),peak(.97,.9)];
            }""")

        front = [255, 0, 0, 255]
        back = [0, 255, 255, 0]
        assert corners("A") == (front if a[0][0] else back)
        assert corners("B") == (back if a[0][0] else front)
        q("#nextFrame").click()
        expect(q("#time")).to_have_value("0.2")
        assert leds("A") != a
        q("#time").press("ArrowLeft")
        expect(q("#time")).to_have_value("0")
        assert leds("A") == a
        q("#moment").select_option(index=2)
        expect(q("#clock")).to_contain_text("00:06.00")
        assert leds("A") == leds("B")
        q("#time").press("End")
        expect(q("#clock")).to_contain_text("00:12.00")
        assert leds("A") == opposite and leds("B") == a
        expect(q("#nextFrame")).to_be_disabled()
        q("#time").press("Home")
        q("#play").click()
        expect(q("#clock")).not_to_contain_text("00:00.00")
        expect(q("#levelA")).not_to_have_text("00:00.00")
        q("#play").click()
        assert leds("A") != a
        assert not errors, errors
        print(
            "PASS opposite, identical-mean RGB chases. All 120 RGB triples read back in simulated order at four widths. Matched at midpoint, swapped at end. Smoothed playback and exact frame stepping passed."
        )
        music(root, b, errors)
        assert not errors, errors
        b.close()


if __name__ == "__main__":
    if not __debug__:
        raise SystemExit("Run with Python assertions enabled.")
    with TemporaryDirectory() as temp:
        run(Path(temp))
