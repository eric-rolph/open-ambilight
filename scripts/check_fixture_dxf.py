"""Exercise the Set editor in isolated Chrome using ezdxf 1.4.3 as peer.

Usage: python scripts/check_fixture_dxf.py <built-site-directory>
No listening port, uploaded files, device access or writes to the source drawing.
"""

from io import StringIO
from pathlib import Path
import argparse
from urllib.parse import urlsplit

import ezdxf
from playwright.sync_api import expect, sync_playwright


def exercise(page, site, background):
    def serve(route):
        url = urlsplit(route.request.url)
        if route.request.method != "GET" or url.netloc != "127.0.0.1:5287":
            return route.abort()
        path = site / (url.path.strip("/") or "index.html")
        if not path.resolve().is_relative_to(site) or not path.is_file():
            return route.abort()
        return route.fulfill(path=path)

    errors = []
    page.on("pageerror", lambda e: errors.append(e.stack))
    page.route("**/*", serve)
    page.set_default_timeout(15000)
    page.goto("http://127.0.0.1:5287/?show=positions", wait_until="domcontentloaded")
    q = page.locator
    expect(q("[data-sc=totals]")).to_have_text("144 / 400 attached")
    q("#df-panel summary").click()

    def get_drawing(button):
        with page.expect_download() as download:
            q(button).click()
        raw = download.value.path().read_bytes()
        doc = ezdxf.read(StringIO(raw.decode(), newline=None))
        audit = doc.audit()
        assert not audit.errors and not audit.fixes, (audit.errors, audit.fixes)
        return doc, raw

    original, _ = get_drawing("#df-create")
    original_inserts = list(original.modelspace().query("INSERT"))
    assert len(original_inserts) == 400
    print("ezdxf opened all 400 Studio fixture blocks without repairs")
    positions = {ref.get_attrib_text("FIXTURE_ID"): ref.dxf.insert for ref in original_inserts}
    assert len(positions) == 400 and None not in positions

    # Use the independent writer to create a second, unrelated drawing. Include
    # rotated scaled symbols, title text, a custom layer, XDATA, an arc and a
    # duplicate attribute on a sheet. Only the model-space references may move.
    if background:
        drawing = ezdxf.readfile(background)
        assert drawing.dxfversion == "AC1027" and drawing.units == ezdxf.units.M
        drawing.units = ezdxf.units.MM
    else:
        drawing = ezdxf.new("R2013", units=ezdxf.units.MM)
    drawing.layers.add("Shows", color=6)
    drawing.appids.add("CHECK")
    symbol = drawing.blocks.new(name="Tour")
    symbol.add_circle((42, 11), 120)
    symbol.add_attdef("FID", (3, 5), height=40)
    symbol.add_attdef("LABEL", (50, 30), height=40)
    model = drawing.modelspace()
    additional = len(model.query("INSERT"))
    model.add_arc((500, 150), 100, 0, 120)
    model.add_text("Concierto · 東京")
    ref = drawing.layout().add_blockref("Tour", (1, 2))
    ref.add_auto_attribs({"FID": next(iter(positions)), "LABEL": "Legend"})
    for i, (fid, xyz) in enumerate(positions.items()):
        target = xyz * 1000
        if i < 3:
            target += (125 if xyz.x < 10 else -125, 50 if xyz.y < 2 else -50, -75 if xyz.z > 2 else 75)
        ref = model.add_blockref("Tour", target, dxfattribs={"layer": "Shows", "rotation": 22, "xscale": 2})
        ref.add_auto_attribs({"FID": fid, "LABEL": "Beam " + str(i + 1)})
        ref.set_xdata("CHECK", [(1000, "unchanged"), (1070, i)])
    out = StringIO()
    drawing.write(out)
    raw = out.getvalue().encode()
    q("#df-file").set_input_files({"name": "Tour.dxf", "mimeType": "application/dxf", "buffer": raw})
    q("#df-tag").fill("FID")
    q("#df-review").click()
    expect(q("#df-status")).to_contain_text(f"3 changes · 397 unchanged · 0 skipped · {1 + additional} other")
    q("#df-plan").check()
    expect(q("#df-result")).to_be_hidden()
    q("#df-review").click()
    expect(q("#df-axes")).to_contain_text("X, Y in m")
    q("#df-plan").uncheck()
    q("#df-review").click()
    expect(q("#df-axes")).to_contain_text("X, Y, Z in m")
    q("#df-moves input").first.check()
    q("#df-apply").click()
    expect(q("#df-status")).to_contain_text("2 changes · 398 unchanged")
    q("[data-sc=undo]").click()
    expect(q("#df-result")).to_be_hidden()
    q("#df-review").click()
    expect(q("#df-status")).to_contain_text("3 changes · 397 unchanged")
    q("[data-sc=redo]").click()
    q("#df-review").click()
    q("#df-all").check()
    updated, copy = get_drawing("#df-save")
    assert copy != raw and len(copy.splitlines()) == len(raw.splitlines())
    changes = [i for i, (a, b) in enumerate(zip(copy.splitlines(), raw.splitlines())) if a != b]
    assert len(changes) >= 18 and all(
        int(copy.splitlines()[i - 1]) in {10, 20, 30, 11, 21, 31} for i in changes
    )
    refs = 'INSERT[name=="Tour"]'
    for i, (a, b) in enumerate(zip(model.query(refs), updated.modelspace().query(refs), strict=True)):
        fid = a.get_attrib_text("FID")
        expect_position = a.dxf.insert if i == 0 else positions[fid] * 1000
        assert b.dxf.insert.isclose(expect_position)
        assert a.get_xdata("CHECK") == b.get_xdata("CHECK")
        assert a.dxf.handle == b.dxf.handle and a.dxf.rotation == b.dxf.rotation
        assert a.dxf.layer == b.dxf.layer == "Shows"
        assert a.dxf.xscale == b.dxf.xscale == 2
        for src, dst in zip(a.attribs, b.attribs, strict=True):
            assert src.dxf.text == dst.dxf.text
            assert (src.dxf.insert - a.dxf.insert).isclose(dst.dxf.insert - b.dxf.insert)
            if src.dxf.hasattr("align_point"):
                assert (src.dxf.align_point - a.dxf.insert).isclose(dst.dxf.align_point - b.dxf.insert)
    assert not errors, errors
    q("#df-close").click()
    expect(q("#df-source")).to_be_hidden()
    expect(q("#df-moves input")).to_have_count(0)
    print(
        "Verified 400 R2013 placements, selection, undo, redo, layers, handles, rotation, scale, labels and XDATA"
    )
    print(f"{len(changes)} coordinate fields changed. All other drawing lines match.")
    if background:
        print(f"Retained {additional} additional reference blocks from the BricsCAD example")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("site", type=Path)
    parser.add_argument(
        "--bricscad-example", type=Path, help="Local ezdxf insert_bricscad_level_1.dxf sample"
    )
    args = parser.parse_args()
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", args=["--mute-audio"])
        page = browser.new_page(
            service_workers="block", reduced_motion="reduce", viewport={"width": 1440, "height": 920}
        )
        exercise(page, args.site.resolve(strict=True), args.bricscad_example)
        browser.close()
