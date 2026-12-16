"""Exercise the standalone Patch Studio draft and worksheet in muted Chrome."""

import copy
import csv
import io
import json
import os
import sys
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

base = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:5191/"
out = Path(os.environ["STUDIO_SAMPLE_DIR"]) if os.getenv("STUDIO_SAMPLE_DIR") else None
if out:
    out.mkdir(parents=True, exist_ok=True)


def crew_sheet(rows):
    """Keep local circuit changes, replace one local focus and add one clean edit."""
    rows[0]["Circuit"] = "Crew B"
    rows[1]["Focus"] = 'Portal, "downstage"'
    rows[2]["Cable (m)"] = "17.25"
    text = io.StringIO(newline="")
    writer = csv.DictWriter(text, fieldnames=list(rows[0]))
    writer.writeheader()
    writer.writerows(reversed(rows))  # Stable IDs must survive a spreadsheet sort.
    return text.getvalue().encode("utf-8-sig")


with sync_playwright() as pw:
    browser = pw.chromium.launch(channel="chrome", headless=True, args=["--mute-audio"])
    p = browser.new_page(
        viewport={"width": 1440, "height": 910},
        service_workers="block",
        reduced_motion="reduce",
        accept_downloads=True,
    )
    p.set_default_timeout(12000)
    errors = []
    p.on("pageerror", lambda e: errors.append(e.stack))

    def field(name):
        return p.locator("#ps-" + name)

    def button(name):
        return p.locator(f'[data-ps="{name}"]').first

    def tap(name):
        button(name).click()

    def app_button(name):
        return p.locator(f'[data-act="{name}"]:visible').first

    def snap(name):
        if out:
            p.screenshot(path=out / ("Patch-" + name + ".png"))

    def download(action, name=None):
        with p.expect_download() as dl:
            action()
        if out and name:
            dl.value.save_as(out / name)
        return dl.value.path().read_text(encoding="utf-8-sig")

    def export(key, name=None):
        tap("files")
        return download(lambda: tap(key), name)

    def project():
        app_button("project").click()
        data = json.loads(download(app_button("save").click))
        if p.locator("#dialog").is_visible():
            p.keyboard.press("Escape")
        return data

    def upload(data):
        tap("files")
        with p.expect_file_chooser() as chooser:
            tap("upload")
        chooser.value.set_files(
            {"name": "Crew.csv", "mimeType": "text/csv", "buffer": data}
        )

    def cell(index, key):
        return p.locator(f'[data-ps-cell="{index}:{key}"]')

    p.goto(base + "?show=patch", timeout=30000)
    expect(field("summary")).to_contain_text("400 fixtures")
    expect(field("summary")).to_contain_text("70 universes")
    expect(field("summary")).to_contain_text("Clear patch")
    expect(field("grid").get_by_role("button")).to_have_count(512)
    expect(button("undo")).to_be_disabled()
    original = json.loads(export("json"))
    fixtures = original["fixtures"]
    assert len(fixtures) == 400
    assert sum(bool(f.get("personality")) for f in fixtures) == 192
    indices = [
        i
        for i, f in enumerate(fixtures)
        if f.get("personality", {}).get("catalog") == "rivale-42"
    ]
    a, b, c = indices[:3]
    print("Loaded", p.locator("script[type=module][src]").first.get_attribute("src"))
    snap("map")

    # Read offline encoder values and compare the same frame under blackout.
    tap("sample")
    field("cue").select_option("8")
    expect(field("sampling")).to_be_visible()
    normal = list(csv.DictReader(io.StringIO(download(lambda: tap("bytes"), "Patch-DMX.csv"))))
    snap("dmx")
    field("blackout").check()
    dark = list(csv.DictReader(io.StringIO(download(lambda: tap("bytes")))))
    assert len(normal) == len(dark) == 512
    assert normal[0]["Parameter"] == "Pan" and normal[0]["Value"] == dark[0]["Value"]
    assert int(normal[7]["Value"]) > 0 and dark[7]["Value"] == "0"
    field("blackout").uncheck()
    tap("sample")
    expect(button("undo")).to_be_disabled()

    # Filtering doesn't silently change the current selection.
    field("query").fill("Rivale")
    expect(field("count")).to_have_text("1 selected")
    tap("select")
    expect(field("count")).to_have_text(f"{len(indices)} selected")
    for index, modifiers, count in (
        (a, [], 1),
        (c, ["Shift"], 3),
        (b, ["Control"], 2),
        (b, ["Control"], 3),
    ):
        p.locator(f'tr[data-fi="{index}"] td').nth(2).click(modifiers=modifiers)
        expect(field("count")).to_have_text(f"{count} selected")
    expect(field("meta")).to_contain_text("78 parameters · 126 channels")
    sheet = list(csv.DictReader(io.StringIO(export("subset", "Patch-selection.csv"))))
    assert [r["ID"] for r in sheet] == [fixtures[i]["id"] for i in (a, b, c)]
    for row in sheet:
        assert json.loads(row["Studio baseline"])["id"] == row["ID"]

    # The third 42-channel head must roll over. Two spare channels separate
    # the first pair and the next universe starts at channel one.
    field("u").fill("99")
    field("u").blur()
    expect(field("used")).to_have_text("0 used · 512 free")
    tap("slot:416")
    expect(field("universe")).to_have_value("99")
    expect(field("channel")).to_have_value("417")
    field("gap").fill("2")
    tap("compare")
    expect(field("choices").get_by_role("button")).to_have_count(3)
    field("choices").locator('[data-ps="policy:holes"]').click()
    expect(field("policy")).to_have_value("holes")
    field("choices").locator('[data-ps="policy:pack"]').click()
    expect(button("undo")).to_be_disabled()
    tap("place")
    expect(field("choices")).to_be_hidden()
    expect(field("used")).to_have_text("84 used · 428 free")
    expect(button("slot:416")).to_have_attribute(
        "aria-label",
        f"99.417  ·  #{a + 1} {fixtures[a]['name']}  /  "
        + fixtures[a]["personality"]["channels"][0]["name"],
    )
    tap("nextU")
    expect(field("u")).to_have_value("100")
    expect(field("used")).to_have_text("42 used · 470 free")
    tap("findU")
    expect(field("u")).to_have_value("99")
    routed = copy.deepcopy(original)
    for i, universe, channel in [(a, 99, 417), (b, 99, 461), (c, 100, 1)]:
        routed["fixtures"][i].update(dmxUniverse=universe, dmxChannel=channel)
    assert json.loads(export("json")) == routed

    # A temporary personality swap uses Route settings and defaults to muted.
    tap("mode")
    extended = field("profile").locator("option").filter(has_text="Extended 65 ch")
    field("profile").select_option(extended.first.get_attribute("value"))
    expect(field("model")).to_contain_text("65 channels")
    expect(field("retain")).not_to_be_checked()
    tap("compareMode")
    expect(field("newChoices").get_by_role("button")).to_have_count(3)
    tap("swap")
    expect(field("meta")).to_have_text("78 parameters · 195 channels · 3 muted")
    swapped = json.loads(export("json"))
    for i in (a, b, c):
        f = swapped["fixtures"][i]
        assert f["personality"]["catalog"] == "rivale-65" and not f["enabled"]
        assert f["id"] == fixtures[i]["id"]
    tap("undo")
    assert json.loads(export("json")) == routed
    print(
        "400 fixtures, 192 custom modes, selection, rollover and muted mode swap OK",
        flush=True,
    )

    # Address conflicts can be staged, but must never pass review.
    tap("sheet")
    field("query").fill("Rivale")
    cell(b, "dmxChannel").fill("417")
    cell(b, "dmxChannel").blur()
    expect(field("summary")).to_contain_text("to check")
    tap("review")
    expect(button("apply")).to_be_disabled()
    tap("undo")
    expect(button("apply")).to_be_enabled()
    tap("redo")
    expect(button("apply")).to_be_disabled()
    tap("undo")

    tap("map")
    tap("details")
    field("label").fill("Cloud")
    field("circuit").fill("LX")
    field("every").fill("2")
    field("focus").fill("Apron")
    tap("write")
    labeled = copy.deepcopy(routed)
    for n, i in enumerate((a, b, c)):
        labeled["fixtures"][i].update(
            name=f"Cloud {n + 1:02}", circuit=f"LX {1 + n // 2:02}", focus="Apron"
        )
    assert json.loads(export("json")) == labeled

    data = crew_sheet(sheet)
    wrong_id = sheet[0]["ID"].encode()
    upload(data.replace(wrong_id, b"unknown-fixture"))
    expect(field("message")).to_contain_text("Unknown fixture ID")
    assert json.loads(export("json")) == labeled
    upload(data)
    expect(field("review")).to_contain_text("1 of 3 selected")
    expect(field("review")).to_contain_text("2 to check")
    expect(button("undo")).to_be_disabled()
    expect(button("files")).to_be_disabled()
    expect(button("accept:0")).to_be_checked()
    expect(button("accept:1")).not_to_be_checked()
    expect(button("accept:2")).not_to_be_checked()
    tap("none")
    expect(button("merge")).to_be_disabled()
    tap("all")
    expect(field("review")).to_contain_text("3 of 3 selected")
    tap("safe")
    tap("accept:1")
    expect(field("review")).to_contain_text("2 of 3 selected")
    expect(button("accept:1")).to_be_checked()
    expect(button("accept:2")).not_to_be_checked()
    snap("worksheet")
    tap("merge")
    expect(field("review")).to_contain_text("3 fixtures · 13 changes")
    expect(button("apply")).to_be_enabled()
    merged = copy.deepcopy(labeled)
    merged["fixtures"][b]["focus"] = sheet[1]["Focus"]
    merged["fixtures"][c]["cable"] = 17.25
    assert json.loads(export("json", "Patch-revised.show.json")) == merged
    tap("undo")
    assert json.loads(export("json")) == labeled
    tap("redo")
    assert json.loads(export("json")) == merged
    snap("changes")
    print(
        "Blocked overlap, local edits, reordered crew sheet and per-field merge OK",
        flush=True,
    )

    tap("apply")
    expect(p.locator("dialog.ps-dialog[open]")).to_have_count(0)
    expect(app_button("outputs")).to_contain_text("Preview")
    assert project() == merged, "Patch changed on apply"
    app_button("undo").click()
    assert project() == original, "One parent undo must restore the complete original"
    p.keyboard.press("u")
    expect(field("summary")).to_contain_text("Clear patch")
    expect(button("undo")).to_be_disabled()
    assert json.loads(export("json")) == original

    p.set_viewport_size({"width": 390, "height": 800})
    modal = p.locator("dialog.ps-dialog[open]")
    expect(button("review")).to_be_in_viewport()
    expect(button("close")).to_be_in_viewport()
    assert modal.evaluate("e => e.scrollWidth <= e.clientWidth")
    field("range").fill("399-400")
    field("range").press("Enter")
    expect(field("count")).to_have_text("2 selected")
    expect(p.locator('tr[data-fi="399"]')).to_have_attribute("aria-selected", "true")
    snap("phone")
    tap("details")
    field("focus").fill("Mobile rehearsal")
    tap("write")
    tap("review")
    expect(field("review")).to_contain_text("2 fixtures · 2 changes")
    expect(button("apply")).to_be_enabled()
    tap("undo")
    expect(button("apply")).to_be_disabled()
    tap("close")
    expect(p.locator("dialog.ps-dialog[open]")).to_have_count(0)
    assert not errors, errors
    browser.close()
    print("Apply, parent Undo, shortcut reopen, phone range and rollback OK")
