"""Exercise protocol reviews in an isolated Chrome tab. Block hardware traffic."""
import argparse
import io
import json
from pathlib import Path
from urllib.parse import urlsplit
from zipfile import ZipFile

from playwright.sync_api import expect, sync_playwright

import idn_monitor
import rig_discovery

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("base", nargs="?", default="http://127.0.0.1:5284/")
parser.add_argument("--output", type=Path, help="Optional folder for review screenshots and rehearsal MIDI")
args = parser.parse_args()
base = args.base.rstrip("/") + "/"
plan = {
    "version": 2,
    "routes": [
        {"protocol": "artnet", "ip": "192.0.2.20", "first": 1, "last": 101, "start": 0},
        {"protocol": "sacn", "ip": "multicast", "first": 1, "last": 101, "start": 1},
    ],
    "transport": {"sourceIp": "192.0.2.1", "artSyncPrefix": 24, "sacnPriority": 120, "sacnSync": 63999},
}


def payload(data):
    return {"name": "test.json", "mimeType": "application/json", "buffer": json.dumps(data).encode()}


def library():
    out = io.BytesIO()
    with ZipFile(out, "w") as archive:
        archive.writestr("manufacturers.json", json.dumps({"demo": {"name": "Local demo"}}))
        archive.writestr("demo/profile.json", json.dumps({
            "name": "Test wash",
            "categories": ["Moving Head"],
            "availableChannels": {
                "Dimmer": {"capability": {"type": "Intensity"}},
                "Hue": {"capability": {"type": "Intensity"}},
                "Zoom": {"capability": {"type": "Zoom", "angleStart": "7deg", "angleEnd": "41deg"}},
            },
            "modes": [
                {"name": "Lighting", "channels": ["Dimmer", "Zoom"]},
                {"name": "Mixed", "channels": ["Dimmer", "Hue"]},
            ]
        }))
    return {"name": "test.zip", "mimeType": "application/zip", "buffer": out.getvalue()}


def inspect(p):
    q = p.locator
    errors, writes = [], []
    p.on("pageerror", lambda e: errors.append(e.stack))
    p.set_default_timeout(8500)

    def isolate(route):
        req = route.request
        if req.method not in ("GET", "HEAD"):
            writes.append(req.url)
            route.abort()
        elif urlsplit(req.url).netloc == urlsplit(base).netloc:
            route.continue_()
        else:
            route.abort()

    p.route("**/*", isolate)
    p.goto(base + "?show=nightfall&mix=redrocks&panel=coverage&tab=protocols",
           wait_until="domcontentloaded", timeout=30000)
    details = q("#cv-content details summary")
    details.click()
    q("#cv-device").fill("15")
    q("#cv-list").fill("3.2")
    q("#cv-rehearse").click()
    result = q("#cv-results")
    expect(result).to_contain_text("32 MSC GO messages decoded for device 15 · list 3.2")
    expect(result).to_contain_text("60 ArtTimeCode labels verified")
    with p.expect_download() as download:
        q("#cv-mid").click()
    midi = download.value.path().read_bytes()
    assert midi.startswith(b"MThd") and midi.count(b"\xf0\x0c\x7f\x0f\x02\x01\x01") > 0
    if args.output:
        args.output.mkdir(exist_ok=True, parents=True)
        (args.output / "Nightfall-rehearsal.mid").write_bytes(midi)
        q("#dialog").screenshot(path=args.output / "Protocols.png")
    with p.expect_download() as download:
        q("#cv-sequence").click()
    script = download.value.path().read_text(encoding="utf-8-sig")
    assert "SelectedSequence()" in script and "Cmd(" not in script
    with p.expect_file_chooser() as chooser:
        q("#cv-feedback").click()
    chooser.value.set_files(payload({"osc": {"desks": [
        {"kind": "Eos event", "address": "2/4.5", "value": "fire · First light", "ageMs": 90},
        {"kind": "Page fader", "address": "/gma3/Page2/Fader201", "value": "125 raw", "ageMs": 5000},
    ]}}))
    expect(result).to_contain_text("Studio label #1")
    expect(result).to_contain_text("Review · Page fader")
    report = rig_discovery.demo()
    with p.expect_file_chooser():
        q("#cv-inventory").click()
    q("#cv-infile").set_input_files(payload(report))
    expect(result).to_contain_text("Simulation")
    expect(result).to_contain_text("Review a route plan")
    q("#cv-filter").fill("7FF0:00000004")
    expect(q(".cv-discovered > div")).to_have_count(1)
    with p.expect_download() as download:
        q("#cv-dump").click()
    saved = json.loads(download.value.path().read_text(encoding="utf-8-sig"))
    assert saved["simulated"] and len(saved["lines"]) >= 6
    q("#cv-infile").set_input_files(payload(idn_monitor.check()))
    expect(result).to_contain_text("IDN-Hello identification only")
    expect(result).to_contain_text("Rehearsal")
    q("#cv-infile").set_input_files(payload(idn_monitor.check(services=True)))
    expect(result).to_contain_text("Service 9 · Side")
    expect(result).to_contain_text("Relay 4 · Remote")
    q("#cv-content [data-act=routes]").click()
    q(".ur-root input[type=file]").set_input_files(payload(plan))
    expect(q("#ur-enabled")).to_be_checked()
    expect(q(".ur-sync strong")).to_contain_text("192.0.2.255")
    expect(q(".ur-targets")).to_contain_text("239.255.0.1")
    sync = p.get_by_label("Sync universe", exact=True)
    sync.fill("1")
    expect(q("[data-router=save]")).to_be_disabled()
    sync.fill("63999")
    with p.expect_download() as download:
        q("[data-router=save]").click()
    assert json.loads(download.value.path().read_text(encoding="utf-8-sig")) == plan
    q("[data-router=use]").click()
    expect(q("#dialog")).to_contain_text("2 routes")
    p.keyboard.press("Escape")
    q("button.project").click()
    q("[data-phase=prep]").click()
    q("[data-act=coverage]").click()
    q("[data-cv=protocols]").click()
    q("#cv-infile").set_input_files(payload(report))
    with p.expect_download() as download:
        q("#cv-qualification").click()
    worksheet = download.value.path().read_text(encoding="utf-8-sig")
    assert len(worksheet.splitlines()) == 401 and "Art-Net 0" in worksheet and "sync 63999" in worksheet
    expect(result).to_contain_text("Footprint agrees")
    expect(result).to_contain_text("Check manufacturer")
    with p.expect_file_chooser() as upload:
        q("#cv-evidence").click()
    upload.value.set_files({"name":"worksheet.csv","mimeType":"text/csv","buffer":worksheet.encode()})
    expect(result).to_contain_text("0 of 400 matching span records")
    expect(result).to_contain_text("No physical verification")
    expect(result).to_contain_text("400 flagged overall")
    with p.expect_file_chooser() as match:
        q("#cv-match").click()
    match.value.set_files(payload(report))
    expect(result).to_contain_text("RDM comparison")
    expect(result).to_contain_text("Simulation")
    with p.expect_download() as review:
        q("#cv-dump").click()
    saved = json.loads(review.value.path().read_bytes())
    assert saved["simulated"] and len(saved["lines"]) == 400
    for width in [360, 740, 1440]:
        p.set_viewport_size({"width": width, "height": 900})
        assert q("#cv-content").evaluate("e=>e.scrollWidth<=e.clientWidth+1"), width
    details.click()
    q("#cv-content [data-act=projection]").click()
    q("[data-pj=tab-art]").click()
    with p.expect_download() as download:
        q("[data-pj=ildsave]").click()
    artwork = download.value.path().read_bytes()
    assert artwork[:8] == b"ILDA\0\0\0\5"
    q("#pj-ildfile").set_input_files({"name": "trace.ild", "mimeType": "application/octet-stream", "buffer": artwork})
    expect(q("#pj-ildpreview")).to_be_visible()
    expect(q("#pj-apply")).to_be_disabled()
    with p.expect_download() as saved:
        q("#pj-original").click()
    assert saved.value.path().read_bytes()==artwork
    with p.expect_download() as saved:
        q("#pj-cut").click()
    assert saved.value.path().read_bytes()==artwork
    q("[data-pj=ildcancel]").click()
    # Three synthetic color frames. Verify scrub and range export on the real editor.
    blocks = []
    for i in range(3):
        block = bytearray(artwork[:-32])
        block[27], block[29] = i, 3
        block[45:48] = bytes([0, 240, 100+i])
        blocks.append(block)
    sequence=b"".join(blocks)+artwork[-32:]
    q("#pj-ildfile").set_input_files({"name":"sequence.ild","mimeType":"application/octet-stream","buffer":sequence})
    expect(q("#pj-counter")).to_contain_text("1 / 3")
    q("#pj-ildframe").select_option("1")
    expect(q("#pj-counter")).to_contain_text("2 / 3")
    q("#pj-from").fill("2")
    with p.expect_download() as saved:
        q("#pj-cut").click()
    out=saved.value.path().read_bytes()
    assert out[27]==0 and out[29]==2 and out[45:48]==bytes([0,240,101])
    assert out[len(block)+47]==102
    if args.output:
        q("#dialog").screenshot(path=args.output/"ILDA-review.png")
    q("[data-pj=ilduse]").click()
    expect(q("#pj-apply")).to_be_enabled()
    q("[data-pj=undo]").click()
    p.keyboard.press("Escape")
    q("button.project").click()
    q("[data-phase=prep]").click()
    q("[data-act=coverage]").click()
    q("[data-cv=protocols]").click()
    details.click()
    q("#cv-content [data-act=profiles]").click()
    q("#ofl-file").set_input_files(library())
    q("#ofl-modes summary").click()
    expect(q("#ofl-modes")).to_contain_text("Mixed · Hue and saturation")
    q("#ofl-modes input").check()
    q("#ofl-import").click()
    expect(q("#modeBody")).to_contain_text("7→41°")
    expect(q("#profileEnable")).not_to_be_checked()
    p.keyboard.press("Escape")
    p.evaluate("""() => {
        const input = {id:'mock',name:'Preview clock',state:'connected'};
        const inputs = new Map([[input.id,input]]);
        Object.defineProperty(navigator,'requestMIDIAccess',{value:async opts=>({inputs,sysexEnabled:!!opts?.sysex})});
        window.cueCommand = (command, cue) => input.onmidimessage({
          data:Uint8Array.of(240,127,11,2,1,command,48+cue,0,50,247), timeStamp:performance.now()
        });
    }""")
    def act(key):
        q(f'[data-act="{key}"]:visible').first.click()
    act("live")
    with p.expect_popup() as win:
        act("monitor")
    monitor = win.value
    act("midi")
    q("#dialog details summary").click()
    q('[data-key="mscId"]').fill("11")
    q('[data-key="mscList"]').fill("2")
    act("msc")
    p.evaluate("cueCommand(1,2); cueCommand(2,2); cueCommand(3,3)")
    expect(monitor.locator("#cue")).to_contain_text("02")
    expect(monitor.locator("#state")).to_contain_text("MSC fade paused")
    p.evaluate("cueCommand(3,2)")
    expect(monitor.locator("#state")).to_contain_text("MSC preview")
    monitor.close()
    assert not errors and not writes, (errors, writes)
    print("PASS Nightfall clocks, MIDI, discovery, IDN identity, reviewed routes, inventory, OFL, ILDA and MSC holds. No HTTP writes.")


if __name__ == "__main__":
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", args=["--mute-audio"])
        inspect(browser.new_page(viewport={"width": 1440, "height": 970}, service_workers="block", reduced_motion="reduce"))
        browser.close()
