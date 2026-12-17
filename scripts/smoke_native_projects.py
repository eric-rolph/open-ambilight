"""Exercise private native handoffs using synthetic browser files and a muted demo.

    python scripts/smoke_native_projects.py http://127.0.0.1:5297/

No native applications or show devices are required. Files stay in memory or
the isolated browser's temporary download folder. Never run generated scripts.
"""
import ast
import base64
import json
import sys
from hashlib import sha256
from io import BytesIO
from xml.etree import ElementTree
from zipfile import ZipFile

from playwright.sync_api import expect, sync_playwright


def upload(name, data):
    return {"name": name, "mimeType": "application/octet-stream", "buffer": data}


def stamp(name, data):
    return {"name": name, "size": len(data), "sha256": sha256(data).hexdigest()}


def run(page, base):
    page.set_default_timeout(15000)
    errors, posts = [], []
    page.on("pageerror", lambda e: errors.append(e.stack))
    page.on("request", lambda r: posts.append(r.url) if r.method == "POST" else None)
    page.route("https://static.cloudflareinsights.com/**", lambda route: route.abort())
    q = page.locator

    def load(button, *files):
        with page.expect_file_chooser() as picker:
            q("#" + button).click()
        picker.value.set_files(list(files))

    def save(button):
        with page.expect_download() as pending:
            q("#" + button).click()
        item = pending.value
        return item.suggested_filename, item.path().read_bytes()

    def show():
        with ZipFile(BytesIO(save("fe-zip")[1])) as files:
            return json.loads(files.read("show.json"))

    def responsive():
        for width, height in [(320, 625), (390, 844), (768, 900), (1440, 920)]:
            page.set_viewport_size({"width": width, "height": height})
            for selector in ("#dialog", "#fe", "#fe-body", ".np", ".np article", ".fe-foot"):
                sizes = q(selector).evaluate_all("nodes => nodes.map(n=>[n.scrollWidth,n.clientWidth])")
                assert sizes and all(a <= b + 1 for a, b in sizes), (width, selector, sizes)
            expect(q("#np-open")).to_be_visible()
            expect(q("#fe-native")).to_be_visible()

    page.goto(base.rstrip("/") + "/?show=nightfall&mix=redrocks&panel=exchange&at=42",
              wait_until="domcontentloaded", timeout=30000)
    expect(q(".fe-summary")).to_contain_text("400 fixtures · 101 universes · 21 set pieces · 32 cues")
    original = show()
    q("#fe-native").click()
    expect(q("#np-open")).to_be_visible()
    expect(q("#fe-native")).to_have_attribute("aria-pressed", "true")
    responsive()
    source = b"GMA3\0Synthetic browser test only\x01\x02"
    project = upload("Studio test.show", source)
    xml = (b'<GMA3 DataVersion="2.5.1.1"><Sequence Name="Rehearsal" Guid="01">'
           b'<Cue No="1" Guid="05" Name="Intro"><Part Name="Intro"/><Part Name="Side"/></Cue>'
           b'<Cue No="2" Name="Next"/><Cue No="3" Name="Last"/></Sequence></GMA3>')
    load("np-open", project, upload("Wrong.tsv", b"invalid"))
    expect(q("#np-status")).to_contain_text("accepts")
    expect(q("#np-restore")).to_have_count(0)
    expect(q("#np-save")).to_have_count(0)
    load("np-open", upload("Three cues.xml", xml), project)
    expect(q("#np-prepare")).to_be_enabled()
    q(".np details summary").first.click()
    expect(q(".np code")).to_have_text(sha256(source).hexdigest())
    responsive()
    q("#np-prepare").click()
    expect(q(".np-ready")).to_contain_text("3 differences")
    expect(q("#np-revision")).to_be_focused()
    expect(q("#np-revision .np-change").first).to_contain_text("Original")
    expect(q("#np-revision .np-change").first).to_contain_text("Revision")
    revised_name, revised = save("np-save")
    assert revised_name.endswith(".xml")
    names = [c["name"] for c in original["cues"][:3]]
    cues = ElementTree.fromstring(revised).findall("Sequence/Cue")
    assert [c.get("Name") for c in cues] == names
    assert [p.get("Name") for p in cues[0]] == [names[0], "Side"]
    archive, raw = save("np-zip")
    assert archive.endswith(".native.zip")
    with ZipFile(BytesIO(raw)) as files:
        assert set(files.namelist()) == {"handoff.json", "Read me.txt", "original.show", "studio.xml", "baseline.xml"}
        assert files.read("baseline.xml") == xml
        assert files.read("original.show") == source and files.read("studio.xml") == revised
        manifest = json.loads(files.read("handoff.json"))
        assert manifest["source"] == stamp(project["name"], source)
        assert manifest["sent"] == stamp(revised_name, revised)
        damaged = BytesIO()
        with ZipFile(damaged, "w") as out:
            for path in files.namelist():
                data = files.read(path)
                out.writestr(path, data.replace(b"Side", b"Back") if path == "studio.xml" else data)

    # Clear in-memory panel state, then reopen via the main Open file button.
    page.reload(wait_until="domcontentloaded", timeout=30000)
    load("fe-pick", upload(archive, damaged.getvalue()))
    expect(q("#np-status")).to_contain_text("SHA-256")
    expect(q("#np-returned")).to_have_count(0)
    load("np-open", upload(archive, raw))
    expect(q(".np-ready")).to_contain_text("all three SHA-256 hashes match")
    assert save("np-save") == (revised_name, revised)
    load("np-returned", upload("Same.xml", revised))
    expect(q(".np-result")).to_contain_text("Identical bytes")
    expect(q("#np-comparison")).to_be_focused()
    desk = revised.replace(b'Guid="05"', b'Guid="09"')
    assert desk != revised
    load("np-returned", upload("After insert.xml", desk))
    expect(q(".np-result")).to_contain_text("Compared fields match")
    expect(q(".np-result")).not_to_contain_text("Identical bytes")
    changed = desk.replace(b"Side", b"Back")
    load("np-returned", upload("Changed.xml", changed))
    expect(q(".np-mismatch")).to_contain_text("3 sent / 3 returned")
    expect(q(".np-issues")).to_contain_text("Cue 1")
    expect(q("#np-comparison .np-change strong")).to_have_text("Cue 1 · Part #2")
    expect(q("#np-comparison .np-change span")).to_have_text(["Sent Side", "Returned Back"])
    responsive()
    report = json.loads(save("np-report")[1])
    assert report["source"] == manifest["source"] and report["expectedFile"] == manifest["sent"]
    assert report["returnedFile"] == stamp("Changed.xml", changed)
    assert report["differences"] == len(report["issues"]) == 1 and not report["identical"]
    assert all(part in report["issues"][0] for part in ("Side", "Back"))
    expect(q(".np-history")).to_contain_text("2 of 3 revised records kept as sent")
    expect(q('.np-history [data-result="diverged"]')).to_contain_text("Cue 1")
    assert report['lineage']['counts'] == dict(diverged=1, reverted=0, external=0, retained=2)
    assert report['baselineFile'] == stamp('Three cues.xml', xml)
    assert "null" in report["issues"][0] and "null" not in q("#np-comparison .np-issues").inner_text()
    saved = upload("Saved.show", source + b"saved")
    load("np-returned", saved, upload("Changed.xml", changed))
    expect(q(".np-result")).to_contain_text("Project bytes changed")
    review_name, review = save("np-archive")
    assert review_name.endswith(".native.zip")
    with ZipFile(BytesIO(review)) as files:
        assert files.read("backup.show") == saved["buffer"]
        assert files.read("returned.xml") == changed
    load("np-open", upload(review_name, review))
    expect(q(".np-ready")).to_contain_text("Comparison rerun")
    expect(q(".np-mismatch")).to_contain_text("Cue 1")
    expected_report = json.loads(save("np-report")[1])
    assert expected_report["lineage"] == report["lineage"]
    assert expected_report["baselineFile"] == report["baselineFile"]
    assert expected_report["savedProject"] == stamp("Saved.show", saved["buffer"])
    responsive()
    # Browsing formats and returning must not drop the revision or compare it to a stale return.
    q('[data-fe-tab="3"]').click()
    expect(q(".np")).to_have_count(0)
    q("#fe-native").click()
    assert json.loads(save("np-report")[1]) == expected_report
    q("#np-back").click()
    expect(q('[data-fe-tab="3"]')).to_have_attribute("aria-pressed", "true")
    q("#fe-native").click()
    for button, payload, detail in [
        ("np-sent", upload("Not a sequence.tsv", b"not a sequence"), "compatible"),
        ("np-open", upload(archive, damaged.getvalue()), "SHA-256"),
        ("np-returned", upload("Different format.csv", b"not a sequence"), "same format"),
        ("np-attach", upload("Empty.xml", b""), "non-empty"),
    ]:
        load(button, payload)
        expect(q("#np-status")).to_contain_text(detail)
        expect(q("#np-report,#np-archive")).to_have_count(0)
        if button != "np-returned":
            expect(q("#np-save")).to_have_count(0)
        expect(q(".np-recover")).to_contain_text("Changed.xml")
        expect(q("#np-restore")).to_be_focused()
        q("#np-restore").click()
        expect(q("#np-report")).to_be_focused()
        assert json.loads(save("np-report")[1]) == expected_report
        assert save("np-save") == (revised_name, revised)
    load("np-sent", upload("Wrong.tsv", b"not a sequence"))
    expect(q("#np-restore")).to_be_enabled()
    expect(q("#np-report")).to_have_count(0)
    expect(q("#np-save")).to_have_count(0)
    load("np-sent", upload("Different revision.xml", changed))
    expect(q(".np-ready")).to_contain_text("Selected manually")
    expect(q("#np-restore,#np-archive,#np-report")).to_have_count(0)
    load("np-returned", upload("Final.xml", changed))
    expect(q(".np-result")).to_contain_text("Identical bytes")
    selected = json.loads(save("np-report")[1])
    assert selected["expectedFile"] == stamp("Different revision.xml", changed)
    assert not selected["issues"] and selected["differences"] == 0 and selected["identical"]
    print("grandMA3 XML labels, ZIP integrity, changed part and comparison report passed", flush=True)

    simple = xml.replace(b'<Part Name="Side"/>', b'')
    load("np-open", project, upload("Simple.xml", simple))
    q("#np-prepare").click()
    expect(q("#np-labels")).to_be_disabled()
    q("#np-slot").fill("1;")
    expect(q("#np-labels")).to_be_disabled()
    q("#np-slot").fill("9001")
    expect(q("#np-preview")).to_contain_text('Label Sequence 9001 Cue 1 "First light"')
    lines = save("np-labels")[1].decode().splitlines()
    project_name, packed = save("np-zip")
    load("np-open", upload(project_name, packed))
    expect(q("#np-prepare")).to_be_enabled()
    expect(q("#np-labels")).to_be_disabled()
    q("#np-slot").fill("9001")
    assert save("np-labels")[1].decode().splitlines() == lines
    assert lines == [f'Label Sequence 9001 Cue {i} "{name}"' for i, name in enumerate(names, 1)]
    responsive()

    avc = (b'<Composition numDecks="1" currentDeckIndex="0" uniqueId="12">'
           b'<versionInfo name="Resolume Arena" majorVersion="7" minorVersion="29"/>'
           b'<Deck uniqueId="13" numColumns="1" deckIndex="0" numLayers="1">'
           b'<Column uniqueId="9" columnIndex="0"/><Clip uniqueId="72" columnIndex="0" layerIndex="0">'
           b'<VideoTrack><RenderPass opacity="0.4"/></VideoTrack></Clip></Deck></Composition>')
    load("np-open", upload("Main.avc", avc))
    q("#np-prepare").click()
    expect(q(".np-ready")).to_contain_text("1 difference")
    avc_name, renamed = save("np-save")
    assert ElementTree.fromstring(renamed).find("Deck/Column/Params/Param").get("value") == names[0]
    archive, raw = save("np-zip")
    load("np-open", upload(archive, raw))
    expect(q(".np-ready")).to_contain_text("both SHA-256 hashes match")
    assert save("np-save") == (avc_name, renamed)
    load("np-returned", upload("Effect edit.avc", renamed.replace(b'opacity="0.4"', b'opacity="1"')))
    expect(q(".np-mismatch")).to_contain_text("column 1 / layer 1")
    load("np-returned", upload("Saved.avc", renamed))
    expect(q(".np-result")).to_contain_text("Compared fields match")
    q("#np-inspect").click()
    q(".vj-unit summary").first.click()
    q('[data-label="1"]').fill("Second pass")
    q('[data-label="1"]').press("Tab")
    latest = save("vj-copy")
    assert b"Second pass" in latest[1]
    save("vj-csv")
    q("#vj-back").click()
    expect(q(".np-ready")).to_contain_text("Latest saved copy")
    expect(q("#np-report")).to_have_count(0)
    expect(q("#np-archive")).to_have_count(0)
    assert save("np-save") == latest
    with ZipFile(BytesIO(save("np-zip")[1])) as final:
        assert final.read("studio.avc") == latest[1] and final.read("original.avc") == avc
    q("#np-back").click()

    message = {"id": "obj-1", "maxclass": "message", "text": "27", "numinlets": 2, "numoutlets": 1,
                   "patching_rect": [15, 35, 42, 22]}
    maxpat = json.dumps({"patcher": {"fileversion": 1, "boxes": [{"box": message}], "lines": []}}).encode()
    load("fe-pick", upload("Control.maxpat", maxpat))
    q("#fe-patch-edit").click()
    q("#np-mode").select_option("2")
    q("#np-value").fill("41")
    q("#np-prepare").click()
    expect(q(".np-ready")).to_contain_text("2 differences")
    maxname, edited = save("np-save")
    assert maxname.endswith(".maxpat")
    box = json.loads(edited)["patcher"]["boxes"][0]["box"]
    assert box == dict(message, text="41", patching_rect=[64, 64, 42, 22])
    load("np-returned", upload("Reverted.maxpat", maxpat))
    expect(q(".np-mismatch")).to_contain_text("Box obj-1")
    responsive()
    q("#np-value").fill("42")
    expect(q("#np-archive")).to_have_count(0)
    q("#np-back").click()

    node = {"name": "Test", "class": {"id": "test", "version": 1},
            "bounds": {"x": 0, "y": 90, "width": 70, "height": 60},
            "constants": {"amplitude": {"type": "float", "value": 0.5}}}
    patch = {"formatVersion": {"major": 1, "minor": 1, "patch": 0},
             "patch": {"nodes": {"5": node}, "connections": [], "ui": {"camera": {"x": 2, "y": 3}}}}
    wire = json.dumps(patch).encode()
    load("fe-pick", upload("Draft.wire", wire))
    q("#np-mode").select_option("2")
    q("#np-value").fill("1.25")
    q("#np-prepare").click()
    expect(q(".np-ready")).to_contain_text("0.5 → 1.25")
    expect(q("#np-value")).to_have_value("1.25")
    wire_name, modified = save("np-save")
    graph = json.loads(modified)
    output = graph["patch"]["nodes"]["5"]
    assert output["constants"]["amplitude"]["value"] == 1.25
    assert output["bounds"]["x"] == output["bounds"]["y"] == 64
    graph["patch"]["ui"]["camera"]["x"] = 18
    load("np-returned", upload(wire_name, json.dumps(graph).encode()))
    expect(q(".np-result")).to_contain_text("Compared fields match")
    expect(q(".np-result")).to_contain_text("camera position")
    responsive()
    q("#np-value").fill("2")
    expect(q("#np-save,#np-returned,#np-report,#np-sent-row")).to_have_count(0)
    expect(q("#np-sent")).to_contain_text("Choose sent file")
    print("Arena labels, changed effect, Max and Wire graph edits and stale revision clearing passed", flush=True)

    toe = b"Opaque TouchDesigner placeholder for a browser smoke test"
    load("np-open", upload("Scenes.toe", toe))
    expect(q("#np-inventory")).to_be_attached()
    q(".np-graph summary").first.click()
    inventory = {"schema": "open-ambilight/touch-graph/1", "inputSHA256": sha256(toe).hexdigest(),
                     "summary": {"operators": 1}, "applicationOpened": False, "runtimeVerified": False,
                     "operators": [{"path": "/project1/mask", "type": "TOP:constant", "exports": [],
                                     "editableLiterals": ["alpha"],
                                     "parameters": [{"name": "alpha", "flags": 0, "sha256": "b"*64}]}]}
    load("np-inventory", upload("Inventory.json", json.dumps(inventory).encode()))
    q("#np-decimal").fill("0.625")
    _, plan_bytes = save("np-plan")
    plan = json.loads(plan_bytes)
    assert plan == {"schema": "open-ambilight/touch-literal/1", "inputSHA256": sha256(toe).hexdigest(),
                        "operator": "/project1/mask", "parameter": "alpha", "value": "0.625", "recordSHA256": "b"*64}
    expect(q("#np-plan-instructions")).to_be_visible()
    responsive()
    q("#np-decimal").fill("-0.5")
    expect(q("#np-plan-instructions")).to_have_count(0)
    q("#np-plan").click()
    expect(q("#np-status")).to_contain_text("from 0 to 1")
    expect(q("#np-report")).to_have_count(0)
    q("#np-fresh").click()
    name, tsv = save("np-save")
    assert name.endswith(".tsv")
    lines = tsv.decode("utf-8-sig").splitlines()
    assert len(lines) == 33
    for index, line in enumerate(lines[1:]):
        cue = original["cues"][index]
        assert line.split("\t")[:3] == [cue["id"], str(index + 1), cue["name"]]
    script_name, script = save("np-bridge")
    assert script_name == "oa_bridge.py"
    tree = ast.parse(script)
    assert {"create_table", "export_table"} <= {fn.name for fn in tree.body if isinstance(fn, ast.FunctionDef)}
    payload, = [ast.literal_eval(n.value) for n in tree.body if isinstance(n, ast.Assign)
                and any(isinstance(t, ast.Name) and t.id == "_PAYLOAD" for t in n.targets)]
    assert base64.b64decode(payload, validate=True) == tsv
    with ZipFile(BytesIO(save("np-zip")[1])) as archive:
        assert archive.read("original.toe") == toe
        assert archive.read("studio.tsv") == tsv and archive.read(script_name) == script
    load("np-returned", upload("Network.tsv", tsv.replace(b"\n", b"\r\n")))
    expect(q(".np-result")).to_contain_text("Compared fields match")
    dat_name, dat = save("np-dat")
    assert dat_name == "oa_cues.table" and dat.startswith(b"1\n*")
    load("np-returned", upload(dat_name, dat))
    expect(q(".np-result")).to_contain_text("Compared fields match")
    assert not json.loads(save("np-report")[1])["identical"]
    load("np-open", upload("Scenes.toe", toe), upload(dat_name, dat))
    q("#np-prepare").click()
    expect(q(".np-ready")).to_contain_text("0 differences")
    assert save("np-save")[1] == dat and save("np-dat")[1] == tsv
    assert save("np-bridge")[1] == script
    load("np-returned", upload("Edited.tsv", tsv.replace(b"First light", b"Retimed")))
    expect(q(".np-result")).to_contain_text("Cue 1")
    responsive()
    q("#np-back").click()
    expect(q(".np")).to_have_count(0)
    assert show() == original
    page.keyboard.press("Escape")
    expect(q("#dialog")).not_to_be_visible()
    q("button.project").click()
    q("#dialog [data-act=exchange]").first.click()
    q("#fe-native").click()
    expect(q("#np-open")).to_have_text("Choose project")
    expect(q("#np-restore,#np-save,#np-report,#np-comparison")).to_have_count(0)
    assert not errors and not posts, (errors, posts)
    print("TouchDesigner plan, 32 cues, Text DAT payload, four widths and unchanged Studio show passed")


if __name__ == "__main__":
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", headless=True, args=["--mute-audio"])
        try:
            run(browser.new_page(viewport={"width": 1440, "height": 920}, service_workers="block",
                                 reduced_motion="reduce", accept_downloads=True),
                sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:5297/")
        finally:
            browser.close()
