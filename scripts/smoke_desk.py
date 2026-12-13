"""Local browser smoke test with in-memory DMX sockets and synthetic MIDI input."""

import io, sys, threading, tempfile, time, zipfile
from pathlib import Path
from playwright.sync_api import expect, sync_playwright

root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root))
import bridge


class Sink:
    def __init__(self):
        self.packets = []

    def sendto(self, data, address):
        self.packets.append(data)


class Disabled:
    connected = False


def sample_profile():
    """Synthetic single-break fixture in a non-generic channel order."""
    doc = io.BytesIO()
    channels = "".join(
        f'<DMXChannel Offset="{slot}" Geometry="Root"><LogicalChannel Attribute="{name}">'
        f'<ChannelFunction Attribute="{name}" /></LogicalChannel></DMXChannel>'
        for slot, name in enumerate(
            ("Dimmer", "Pan", "Tilt", "Zoom", "ColorAdd_R", "ColorAdd_G", "ColorAdd_B", "Gobo1"),
            1,
        )
    )
    with zipfile.ZipFile(doc, "w") as archive:
        archive.writestr(
            "description.xml",
            '<GDTF DataVersion="1.2"><FixtureType Manufacturer="Demo" Name="Test spot">'
            '<DMXModes><DMXMode Name="Eight" Geometry="Root"><DMXChannels>'
            + channels + '</DMXChannels></DMXMode></DMXModes></FixtureType></GDTF>',
        )
    return {"name": "fixture.gdtf", "mimeType": "application/zip", "buffer": doc.getvalue()}


class RecordingDesk(bridge.StudioDmx):
    """Take complete wire snapshots under the desk lock, never mid-universe."""

    def __init__(self, art, sac):
        super().__init__(art, sac)
        self.frames = []

    def _transmit(self, data, terminate=False):
        art = self.artnet._sock.packets
        sac = self.sacn._sock.packets
        a, s = len(art), len(sac)
        super()._transmit(data, terminate)
        self.frames.append((
            tuple(p[18:] for p in art[a:]),
            tuple(p[126:] for p in sac[s:]),
            tuple(self._dark.values()),
            terminate,
        ))


art = bridge.ArtNetBridge()
sac = bridge.SacnBridge()
art.ip, sac.ip = "192.0.2.1", "192.0.2.2"
art._sock, sac._sock = Sink(), Sink()
desk = RecordingDesk(art, sac)
url = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:5191/"
from urllib.parse import urlparse

assert urlparse(url).hostname in ("127.0.0.1", "localhost") and url.endswith("/")
with tempfile.TemporaryDirectory() as folder:
    h = bridge.make_handler(
        folder,
        *(Disabled() for _ in range(5)),
        art,
        sac,
        *(Disabled() for _ in range(6)),
        "",
        0,
        desk,
    )
    with bridge.ReusableThreadingHTTPServer(("127.0.0.1", 0), h) as server:
        server.studio = desk
        th = threading.Thread(target=server.serve_forever, daemon=True)
        th.start()
        endpoint = "http://127.0.0.1:" + str(server.server_port)
        with sync_playwright() as pw:
            b = pw.chromium.launch(channel="chrome", headless=True)
            p = b.new_page(
                service_workers="block", viewport={"width": 1366, "height": 768}
            )
            p.set_default_timeout(4000)
            errors = []
            p.on("pageerror", lambda e: errors.append(str(e)))
            p.on(
                "console", lambda m: print(m.text[:190]) if m.type == "error" else None
            )

            def allow(route):
                if route.request.url.startswith(
                    (url, endpoint + "/", "data:", "blob:")
                ):
                    route.continue_()
                else:
                    route.abort()

            p.route("**/*", allow)
            p.goto(url, wait_until="networkidle")

            def el(k):
                return p.locator('[data-key="' + k + '"]:visible').first

            def act(a):
                p.locator('[data-act="' + a + '"]:visible').first.click()

            act("live")
            with p.expect_popup() as win:
                act("monitor")
            pop = win.value
            expect(pop.locator("#cue")).to_contain_text("Intro")
            el("launch").select_option("beat")
            act("go:2")
            expect(pop.locator("#cue")).to_contain_text("Build")
            print("Beat-queued cue and operator display OK")
            act("outputs")
            el("device").select_option("dmx")
            el("out.bridgeUrl").fill(endpoint)
            el("out.bridgeUrl").press("Tab")
            def check(after, active, closing=False):
                # A fine position byte can legitimately equal zero. Compare each
                # dark frame to the exact hold positions from the last live frame.
                deadline = time.monotonic() + 4
                while time.monotonic() < deadline:
                    frames = desk.frames[:]
                    if len(frames) <= after or (closing and not all(f[3] for f in frames[-3:])):
                        p.wait_for_timeout(25)
                        continue
                    art_data, sac_data, hold, term = frames[-1]
                    if active:
                        if len(frames) >= after + 3 and all(
                            sum(v != 0 for v in slots) > 100 for slots in sac_data
                        ):
                            assert not term and len(sac_data) == 8 and art_data == sac_data
                            return
                    else:
                        live = next((f for f in reversed(frames) if f[2] and f[1] != f[2]), None)
                        if live and sac_data == live[2]:
                            expected = live[2]
                            assert [any(d) for d in expected] == [True] * 4 + [False] * 4
                            if closing:
                                assert [f[3] for f in frames[-6:]] == [False]*3 + [True]*3
                                for art_data, sac_data, _, term in frames[-6:]:
                                    assert sac_data == expected
                                    assert art_data == (() if term else expected)
                            else:
                                assert not term and art_data == expected
                            return
                    p.wait_for_timeout(25)
                raise AssertionError((active, closing, len(desk.frames), p.locator("#toast").inner_text()))

            act("connect")
            check(0, True)
            print(
                "DMX in-memory packet counts",
                len(art._sock.packets),
                len(sac._sock.packets),
                p.locator("#toast").inner_text(),
            )
            assert len(art._sock.packets) > 16 and len(sac._sock.packets) > 16

            el("master").press("ArrowLeft")
            before = len(desk.frames)
            p.keyboard.press("b")
            check(before, False)
            expect(pop.locator("#black")).to_be_visible()
            before = len(desk.frames)
            p.keyboard.press("b")
            check(before, True)
            act("patch")
            assert el("patch.0.dmxChannel").is_disabled()
            act("outputs")
            before = len(desk.frames)
            act("disconnect")
            check(before, False, closing=True)
            expect(el("patch.0.dmxChannel")).to_be_enabled()
            print(
                "End-to-end simulated Art-Net and sACN, blackout, patch lock, restore and release OK"
            )
            # Deliver synthetic Web MIDI messages only, with no MIDI device permission.
            p.evaluate("""() => {
                const input = {id: 'mock', name: 'Test clock', state:'connected'};
                const inputs = new Map([[input.id, input]]);
                Object.defineProperty(navigator,'requestMIDIAccess',{value:async opts=>({inputs,sysexEnabled:!!opts?.sysex})});
                window.sendMidi = data => input.onmidimessage?.({data:Uint8Array.from(data),timeStamp:performance.now()});
                window.midiAttached = () => typeof input.onmidimessage === 'function';
                window.tc = seconds => {
                    const fields = [0,seconds,0,97]; // 30 fps, 01:00:ss:00
                    fields.forEach((v,i) => {
                        sendMidi([241,i*32+(v&15)]);
                        sendMidi([241,i*32+16+(v>>4)]);
                    });
                };
            }""")
            act("live")
            act("midi")
            el("mtcStart").fill("3600")
            act("chase")
            assert p.locator("#mtc").inner_text() == "MTC waiting"
            p.evaluate("tc(49)")
            p.wait_for_timeout(130)
            assert "Drop" in pop.locator("#cue").inner_text()
            assert p.locator("#time").inner_text() == "00:49.06"
            p.evaluate("sendMidi([144,37,127])")  # Ignore notes in timecode mode.
            p.wait_for_timeout(320)
            assert p.locator("#mtc").inner_text() == "MTC stopped"
            assert p.locator("#time").inner_text() == "00:49.06"
            assert "Drop" in pop.locator("#cue").inner_text()
            act("go:0")
            p.evaluate("tc(35)")
            p.wait_for_timeout(160)
            assert "Intro" in pop.locator("#cue").inner_text()
            act("follow")
            p.wait_for_timeout(160)
            assert "Build" in pop.locator("#cue").inner_text()
            for width in (320,390,768,1366):
                p.set_viewport_size({"width":width,"height":768})
                p.wait_for_timeout(80)
                delta=p.locator("#transport").evaluate("el=>el.scrollWidth-el.clientWidth")
                assert delta<=1,(width,delta)
            act("midi")
            p.locator("#dialog details summary").click()
            act("locate")
            p.evaluate("sendMidi([240,127,127,1,1,97,0,49,0,247])")
            expect(p.locator("#time")).to_have_text("00:49.00")
            expect(p.locator("#mtc")).to_have_text("MTC locate 30")
            expect(pop.locator("#cue")).to_contain_text("Drop")
            act("midi")
            el("mscId").fill("11")
            el("mscList").fill("2")
            act("msc")
            p.evaluate("sendMidi([240,127,11,2,1,1,49,0,49,247])")
            p.wait_for_timeout(140)
            expect(pop.locator("#cue")).to_contain_text("Drop")
            p.evaluate("sendMidi([240,127,11,2,1,1,49,0,50,247])")
            expect(pop.locator("#cue")).to_contain_text("Intro")
            print("MTC full-frame locate and directed MSC lighting GO preview OK")

            # On page one, channel 10 should address playback 2 without
            # recalling cue 2 or touching the master / adjacent playback.
            bank = p.locator("#playbacks")
            expect(bank).to_be_visible()
            slot = bank.locator('.pb-channel[data-slot="2"]')
            go = slot.locator('[data-pb="go"]')
            pad = bank.locator('.pb-channel[data-slot="2"].pb-held')
            adjacent = bank.locator('.pb-channel[data-slot="1"] output')
            initial_level = slot.locator("output").inner_text()
            adjacent_level = adjacent.inner_text()
            master = el("master").input_value()
            previous_launch = el("launch").input_value()
            el("launch").select_option("now")
            act("midi")
            el("playbackChannel").fill("10")
            act("playbackMidi")

            def midi(*messages):
                p.evaluate("messages => messages.forEach(window.sendMidi)", messages)

            midi([0x90, 37, 127], [0xB0, 21, 0], [0x90, 45, 127])
            expect(go).to_have_attribute("aria-pressed", "false")
            expect(slot.locator("output")).to_have_text(initial_level)
            expect(pad).to_have_count(0)
            midi([0xB9, 21, 0])
            expect(slot.locator("output")).to_have_text("0%")
            midi([0x99, 37, 127], [0xB9, 21, 32], [0xB9, 7, 0])
            expect(go).to_have_attribute("aria-pressed", "true")
            expect(slot.locator("output")).to_have_text("25%")
            expect(slot.locator("input")).to_have_value("0.25")
            expect(adjacent).to_have_text(adjacent_level)
            expect(el("master")).to_have_value(master)
            expect(pop.locator("#cue")).to_contain_text("Intro")
            midi([0x99, 53, 127])
            expect(go).to_have_attribute("aria-pressed", "false")
            expect(bank.locator("#pb-count")).to_have_text("0 on")

            # Note Off and velocity-zero Note On both release a held bump.
            for release in ([0x89, 45, 64], [0x99, 45, 0]):
                midi([0x99, 45, 127], [0x80, 45, 0])
                expect(pad).to_have_count(1)
                expect(slot.locator(".pb-info span")).to_have_text("Bump")
                assert slot.evaluate("el => Number(el.style.getPropertyValue('--level'))") == 1
                midi(release)
                expect(pad).to_have_count(0)
                expect(slot.locator("output")).to_have_text("25%")

            midi([0x99, 45, 127])
            expect(pad).to_have_count(1)
            act("midi")
            act("stopMidi")
            assert not p.evaluate("midiAttached()")
            expect(pad).to_have_count(0)
            midi([0x99, 37, 127], [0xB9, 21, 127], [0x99, 45, 127])
            expect(go).to_have_attribute("aria-pressed", "false")
            expect(slot.locator("output")).to_have_text("25%")
            expect(pad).to_have_count(0)
            expect(pop.locator("#cue")).to_contain_text("Intro")
            el("launch").select_option(previous_launch)
            print("Playback MIDI channel isolation, GO, fader, off, bump releases and stop OK")

            act("midi")
            act("listen")
            p.evaluate("sendMidi([144,37,127])")
            p.wait_for_timeout(160)
            assert "Verse" in pop.locator("#cue").inner_text()
            act("design")
            p.evaluate("tc(53);sendMidi([144,39,127])")
            p.wait_for_timeout(160)
            assert "Verse" in pop.locator("#cue").inner_text()
            print("MIDI timecode offset, hold, jump, manual override, channel isolation, notes and release OK")

            act("patch")
            act("profiles:0")
            with p.expect_file_chooser() as chooser:
                act("readProfile")
            chooser.value.set_files(sample_profile())
            expect(el("maker")).to_have_value("Demo")
            expect(el("slotRole.7")).to_have_value("gobo")
            el("slotData.7").fill("17")
            p.locator("#profileEnable").check()
            act("applyProfile")
            expect(p.locator('[data-act="profiles:0"]:visible')).to_contain_text("Test spot")
            act("outputs")
            expect(el("out.bridgeUrl")).to_have_value(endpoint)
            before = len(desk.frames)
            act("connect")
            expect(p.locator("#verifiedModes")).not_to_be_checked()
            act("verifiedConnect")
            expect(p.locator("#verifiedModes")).to_be_visible()
            assert len(desk.frames) == before
            p.locator("#verifiedModes").check()
            act("verifiedConnect")
            check(before, True)
            assert desk.frames[-1][1][0][7] == 17
            before = len(desk.frames)
            p.keyboard.press("b")
            check(before, False)
            held = desk.frames[-1][1][0][:8]
            assert held[0] == 0 and held[4:] == bytes([0, 0, 0, 17]), held
            act("outputs")
            before = len(desk.frames)
            act("disconnect")
            check(before, False, closing=True)
            print("Custom GDTF swap, operator review, OAD2 live output and mechanical holds OK")
            assert not errors, errors
            b.close()
        server.shutdown()
