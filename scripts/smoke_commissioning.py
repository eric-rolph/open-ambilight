"""Run the bundled Studio against offline RDM drafts and IDN preview, blocking outbound traffic."""
import argparse
import json
from pathlib import Path
import subprocess
import sys
import tempfile
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect

from rig_discovery import demo

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--dist", type=Path, default=Path("dist"))
parser.add_argument("--output", type=Path)
args = parser.parse_args()
if args.output:
    args.output.mkdir(parents=True, exist_ok=True)
root = args.dist.resolve(strict=True)
scripts = Path(__file__).resolve().parent


def check(page, local):
    errors, blocked, requests = [], [], []
    stale = False
    base = "http://127.0.0.1:" + ("5191" if local else "5277")

    def route(r):
        u = urlsplit(r.request.url)
        if r.request.method not in ("GET", "HEAD"):
            blocked.append(r.request.url)
            return r.abort()
        if u.netloc == "127.0.0.1:5210":
            requests.append(u.path)
            if not local or u.path != "/api/idn-preview":
                return r.abort()
            status = dict(schema="open-ambilight/idn-preview-1", peer="127.0.0.1", port=4455, group=0,
                          channel=3, received=12, gaps=1, rejected=0, discontinuities=0, ackRequests=0,
                          ageMs=None if stale else 8, state="Stream expired" if stale else "Receiving graphic samples",
                          frame=None if stale else dict(kind="wave", service=7, samples=40, clipped=False,
                                                        timestampUs=110, durationUs=10000,
                                                        segments=[[-20000, 500, 20000, 500, 12, 255, 78]]))
            return r.fulfill(json=status, headers={"Access-Control-Allow-Origin":base})
        if u.netloc != urlsplit(base).netloc:
            return r.abort()
        path = (root / (u.path.strip("/") or "index.html")).resolve()
        if path.is_relative_to(root) and path.is_file():
            return r.fulfill(path=path)
        return r.abort()

    page.route("**/*", route)
    page.on("pageerror", lambda e: errors.append(e.stack))
    page.set_default_timeout(8500)
    page.goto(base+"/?show=nightfall&mix=redrocks&panel=coverage&tab=protocols",wait_until="domcontentloaded")
    q=page.locator
    def viewport(width):
        page.set_viewport_size({"width":width,"height":910})
        for name in ("#cv-content", "#dialog"):
            assert q(name).evaluate("e=>e.scrollWidth<=e.clientWidth+1"),(width,name)

    q("#cv-watch").click()
    q("#rw-demo").click()
    expect(q("#rw-graph")).to_contain_text("52.3 °C")
    expect(q("#rw-state")).to_contain_text("Simulation")
    with tempfile.TemporaryDirectory() as folder:
        trace = Path(folder)/"sensor.jsonl"
        subprocess.run([sys.executable,str(scripts/"rdm_watch.py"),"demo","--output",str(trace)],
                       check=True,stderr=subprocess.PIPE)
        q("#rw-file").set_input_files(str(trace))
        expect(q("#rw-graph")).to_contain_text("2 outside reported range · 2 missed")
        with page.expect_download() as item:
            q("#rw-save").click()
        assert item.value.path().read_bytes()==trace.read_bytes()
        for width in [360,768,1440]:
            viewport(width)
        if args.output:
            q("#rdm-scope").scroll_into_view_if_needed()
            q("#dialog").screenshot(path=args.output/"sensor-watch.png")
        # Replace only the picker in this isolated test browser. A real origin-private
        # file handle lets us verify repeated getFile(), loss, recovery, and replacement.
        rows=[json.loads(row) for row in trace.read_text().splitlines()]
        if q("#rw-follow").count():
            page.evaluate("""async rows=>{
              const file=await (await navigator.storage.getDirectory()).getFileHandle('test.jsonl',{create:true});
              const update=async data=>{
                const writer=await file.createWritable();
                await writer.write(data.map(x=>JSON.stringify(x)).join('\\n')+'\\n');
                await writer.close();
              };
              const header={...rows[0],simulated:false,start:Date.now()-30000};
              const records=[header,{...rows[1],at:header.start}];
              window.advance=()=>{records.push({at:Date.now(),error:'Timeout'});return update(records)};
              window.recover=()=>update([...records,{at:Date.now(),value:515}]);
              window.replace=()=>update(rows);
              window.showOpenFilePicker=async()=>[file];
              await update(records);
            }""",rows)
            q("#rw-follow").click()
            expect(q("#rw-state")).to_contain_text("Stale")
            page.evaluate("window.advance()")
            expect(q("#rw-state")).to_contain_text("Missing reading")
            expect(q("#rw-graph")).to_contain_text("No reading")
            page.evaluate("window.recover()")
            expect(q("#rw-state")).to_contain_text("Following file")
            expect(q("#rw-graph")).to_contain_text("Signal recovered")
            page.evaluate("window.replace()")
            expect(q("#rw-state")).to_contain_text("replaced")
            expect(q("#rw-save")).to_be_hidden()
    q("#cv-watch").click()
    q("#cv-infile").set_input_files({"name":"review.json","mimeType":"application/json",
                                     "buffer":json.dumps(demo()).encode()})
    q(".rdm-draft summary").click()
    expect(q("#rdm-export")).to_be_disabled()
    q("#rdm-field").select_option("startAddress")
    q("#rdm-next").fill("500")
    expect(q("#rdm-export")).to_be_disabled()
    q("#rdm-field").select_option("label")
    for index, helper in [(0,"rdm_manage.py"),(2,"rdmnet_manage.py")]:
        q("#rdm-target").select_option(index=index)
        if index:
            expect(q("#rdm-field")).to_be_enabled()
            q("#rdm-field").select_option("startAddress")
            q("#rdm-next").fill("99")
            with page.expect_download() as move:
                q("#rdm-export").click()
            readback = subprocess.check_output([sys.executable,str(scripts / helper),"review",str(move.value.path())])
            assert json.loads(readback)["draft"]["change"] == {"startAddress":99}
            q("#rdm-field").select_option("label")
        q("#rdm-next").fill("Touring rear")
        for width in [390, 768, 1440]:
            viewport(width)
        if args.output:
            q(".rdm-draft").scroll_into_view_if_needed()
            q("#dialog").screenshot(path=args.output/f"review-{index}.png")
        with page.expect_download() as item:
            q("#rdm-export").click()
        content = subprocess.check_output([sys.executable,str(scripts / helper),"review",str(item.value.path())])
        reviewed = json.loads(content)
        assert reviewed["draft"]["simulated"]
        assert reviewed["draft"]["change"] == {"label":"Touring rear"}
    q("#cv-practice").click()
    expect(q("#rdm-target")).to_be_visible()
    expect(q("#cv-results")).to_contain_text("Simulation")
    viewport(390)
    q("[data-cv=lasers]").click()
    q("#idn-example").click()
    expect(q("#idn-info")).to_contain_text("361 samples")
    for width in [360,768,1440]:
        viewport(width)
    if args.output:
        q("#idn-screen").scroll_into_view_if_needed()
        q("#dialog").screenshot(path=args.output/"monitor.png")
    with page.expect_download() as item:
        q("#idn-save").click()
    capture = item.value.path().read_bytes()
    assert json.loads(capture)["simulation"]
    q("#idn-close").click()
    with page.expect_file_chooser() as fc:
        q("#idn-open").click()
    fc.value.set_files({"name":"preview.json","mimeType":"application/json","buffer":capture})
    expect(q("#idn-info")).to_contain_text("361 samples")
    expect(q("#idn-source")).to_contain_text("Example")
    assert not requests
    if local:
        q("#idn-watch").click()
        expect(q("#idn-info")).to_contain_text("40 samples")
        ink = "e=>e.getContext('2d').getImageData(0,0,e.width,e.height).data.some(n=>n)"
        assert q("#idn-screen canvas").evaluate(ink)
        stale=True
        expect(q("#idn-link")).to_contain_text("Stream expired")
        expect(q("#idn-save")).to_be_disabled()
        assert not q("#idn-screen canvas").evaluate(ink)
        q("[data-cv=patch]").click()
        page.wait_for_timeout(200)
        count=len(requests)
        page.wait_for_timeout(300)
        assert count==len(requests)>1
    else:
        expect(q("#idn-watch")).to_have_count(0)
    assert not errors and not blocked,(errors,blocked)
    print("PASS", "local" if local else "public", "RDM sensor watch, RDM and RDMnet drafts, IDN capture and isolation")


with sync_playwright() as pw:
    browser=pw.chromium.launch(channel="chrome",args=["--mute-audio"])
    for enabled in (False,True):
        tab=browser.new_page(viewport={"width":1440,"height":910},service_workers="block",reduced_motion="reduce")
        check(tab,enabled)
        tab.close()
    browser.close()
