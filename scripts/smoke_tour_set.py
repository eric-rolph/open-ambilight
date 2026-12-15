"""Reuse an exported Studio rig map across the Nightfall set, entirely in preview."""

import json
import os
import sys
import tempfile
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

base = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:5191/"
samples = os.getenv("STUDIO_SAMPLE_DIR")
if samples:
    Path(samples).mkdir(parents=True, exist_ok=True)


def without(obj, *keys):
    return {k: v for k, v in obj.items() if k not in keys}


def check_song(old, new, mapping):
    assert without(old, "show") == without(new, "show"), old["name"]
    if old["skip"]:
        assert new == old, "Skipped song changed"
        return
    before, after = old["show"], new["show"]
    for field in ("fixtures", "venue"):
        assert after[field] == mapping["destination"][field], field
    for field in ("duration", "bpm", "master", "levels", "take"):
        assert after.get(field) == before.get(field), field
    routes = dict(
        zip((f["id"] for f in before["fixtures"]), mapping["assignments"], strict=True)
    )

    # The spread map can assign source fixtures to a different timing bank.
    # Compute destination windows independently from the exported routes.
    groups = ("truss", "wings", "center", "floor", "rim", "ambient")
    source_groups = {f["id"]: f["group"] for f in before["fixtures"]}
    target_groups = {f["id"]: f["group"] for f in after["fixtures"]}
    donors = {group: set() for group in groups}
    origin = {}
    for source_id, destinations in routes.items():
        for destination in destinations:
            donors[target_groups[destination]].add(source_groups[source_id])
            origin[destination] = source_groups[source_id]

    def expected_transition(cue):
        plan = dict(cue.get("transition", {}))
        windows = plan.pop("groups", {})
        mapped = {}
        for dest in groups:
            candidates = donors[dest].intersection(windows)
            if candidates:
                key = dest if dest in candidates else min(candidates, key=groups.index)
                mapped[dest] = windows[key]
            elif not donors[dest] and dest not in source_groups.values() and dest in windows:
                mapped[dest] = windows[dest]
        if mapped:
            plan["groups"] = mapped
        # Merged groups keep the displaced donor's timing as per-fixture
        # windows. Check all five lanes independently using the destination
        # geometry, including donors that used the entire fade.
        overrides = {}
        for i, fixture in enumerate(after["fixtures"]):
            fid = fixture["id"]
            group = fixture["group"]
            if fid not in origin or group not in mapped:
                continue
            span = windows.get(origin[fid], {"start": 0, "end": 1})
            if all(span[k] == mapped[group][k] for k in ("start", "end")):
                continue
            x = min(1, max(0, fixture["x"]))
            index = i / (len(after["fixtures"]) - 1)
            order = plan.get("order", "together")
            rank = {"left": x, "right": 1-x, "center": abs(2*x-1), "edges": 1-abs(2*x-1),
                    "forward": index, "reverse": 1-index, "together": 0}[order]
            offset = plan.get("stagger", 0) if order != "together" else 0
            width = span["end"] - span["start"]
            first = span["start"] + width * offset * rank
            overrides[fid] = {}
            for lane in ("up", "down", "color", "position", "beam"):
                row = dict(start=0, end=1, ease="linear")
                row.update(plan.get(lane, {}))
                for key in ("start", "end"):
                    row[key] = min(1, first + width * (1-offset) * row[key])
                overrides[fid][lane] = row
        if overrides:
            plan["individual"] = overrides
        return plan

    def check_cues(source, mapped):
        for cue, result in zip(source, mapped, strict=True):
            assert without(cue, "layers", "focus", "transition") == without(
                result, "layers", "focus", "transition"
            ), cue["name"]
            assert result.get("transition", {}) == expected_transition(cue), cue["name"]
            for layer, target in zip(cue["layers"], result["layers"], strict=True):
                assert without(layer, "mask") == without(target, "mask"), layer["name"]
                ids = layer.get("mask")
                if ids is None:
                    ids = [
                        f["id"]
                        for f in before["fixtures"]
                        if layer["target"] in ("all", f["group"])
                    ]
                expected = [dst for src in ids for dst in routes[src]]
                assert sorted(target["mask"]) == sorted(expected), (
                    old["name"],
                    cue["name"],
                    layer["name"],
                )

    check_cues(before["cues"], after["cues"])
    for desk, other in zip(
        before.get("executors", []), after.get("executors", []), strict=True
    ):
        assert without(desk, "steps") == without(other, "steps")
        check_cues(desk["steps"], other["steps"])


with tempfile.TemporaryDirectory() as tmp, sync_playwright() as pw:
    browser = pw.chromium.launch(channel="chrome", headless=True, args=["--mute-audio"])
    p = browser.new_page(
        viewport={"width": 1440, "height": 910},
        service_workers="block",
        reduced_motion="reduce",
        accept_downloads=True,
    )
    p.set_default_timeout(15000)
    errors = []
    p.on("pageerror", lambda e: errors.append(e.stack))
    p.on(
        "dialog",
        lambda d: (
            d.accept()
            if d.message.startswith("Open Copper sky in Studio?")
            else d.dismiss()
        ),
    )

    def sl(key):
        return p.locator("#sl-" + key)

    def button(key):
        return p.locator('[data-sl="' + key + '"]:visible').first

    def tap(key):
        button(key).click()

    def save():
        with p.expect_download() as dl:
            tap("export")
        return json.loads(dl.value.path().read_text(encoding="utf-8"))

    def upload():
        with p.expect_file_chooser() as chooser:
            tap("transfer")
        chooser.value.set_files(map_file)

    def review():
        upload()
        expect(sl("transfer")).to_be_visible(timeout=36000)
        expect(sl("view-tag")).to_have_text("Proposed")
        for key in ("export", "studio", "run", "listen"):
            expect(button(key)).to_be_disabled()

    def compare(index, song):
        tap(f"song:{index}")
        cues = song["show"]["cues"]
        pos = min(5, len(cues) - 1)
        tap(f"cue:{pos}")
        caption = f"{pos + 1:02} · {cues[pos]['name']}"
        expect(sl("caption")).to_have_text(caption)
        centis = int(cues[pos]["time"] * 100)
        at = f"{centis // 6000:02}:{centis // 100 % 60:02}.{centis % 100:02}"
        expect(sl("now")).to_have_text(at)
        for key, label, count in (
            ("before", "Original", source_count),
            ("after", "Proposed", len(rig)),
        ):
            tap(key)
            expect(sl("view-tag")).to_have_text(label)
            expect(sl("title-song")).to_contain_text(song["name"])
            expect(sl("transfer")).to_contain_text(f"{count} fixtures in preview")
            expect(sl("caption")).to_have_text(caption)
            expect(sl("now")).to_have_text(at)

    p.goto(base + "?show=setlist&at=45.3", timeout=30000)
    expect(sl("name")).to_have_value("Copper sky")
    original = save()
    songs = original["items"]
    assert [it["name"] for it in songs] == ["Copper sky", "Interlude", "Glacial bloom"]
    source_count = len(songs[0]["show"]["fixtures"])
    assert source_count == 400

    # Open a real number from the set. Save only its map, leaving the
    # single-song transfer itself unapplied.
    tap("studio")
    expect(sl("songs")).to_be_hidden()
    p.locator('[data-act="project"]:visible').first.click()
    p.locator('[data-act="tour"]:visible').first.click()
    p.locator("#tr-text").fill("match spread\nclone 1 to 1-3")
    p.locator("#tr-try").click()
    map_file = Path(tmp) / "Tour-map.json"
    with p.expect_download() as download:
        p.locator("#tr-mapfile").click()
    download.value.save_as(map_file)
    mapping = json.loads(map_file.read_text(encoding="utf-8"))
    assert mapping["format"] == "open-ambilight/tour/1"
    assert mapping["selection"] == "fixtures"
    assert len(mapping["assignments"]) == source_count
    rig = mapping["destination"]["fixtures"]
    assert len(rig) == 88
    assert mapping["assignments"][0] == [f["id"] for f in rig[:3]]
    print(
        f"Saved single-song {source_count} to {len(rig)} map with explicit clones",
        flush=True,
    )
    p.locator("#tr-close").click()
    p.locator('[data-act="setlist"]:visible').first.click()
    expect(sl("songs")).to_be_visible()
    assert save() == original

    review()
    expect(sl("transfer")).to_contain_text("3 enabled · 0 skipped")
    for i, item in enumerate(songs):
        compare(i, item)
    if samples:
        p.wait_for_timeout(450)
        p.screenshot(path=Path(samples) / "Nightfall-set-transfer.png")
    tap("discard")
    assert save() == original
    print(
        "Original and proposed at identical cues and times across all songs; discard OK",
        flush=True,
    )

    # Keep the opening song as a spare. Re-enabling it produces a mixed
    # source plot, where the stale map should fail on the second song.
    tap("song:0")
    sl("skip").select_option("no")
    with_spare = save()
    review()
    expect(sl("transfer")).to_contain_text("2 enabled · 1 skipped")
    tap("song:0")
    expect(sl("transfer")).to_contain_text("original rig retained")
    tap("apply")
    for old, new in zip(with_spare["items"], save()["items"], strict=True):
        check_song(old, new, mapping)
    tap("song:0")
    sl("skip").select_option("yes")
    mixed = save()
    upload()
    expect(sl("note")).to_contain_text("Song 2 · Interlude")
    expect(sl("note")).to_contain_text("source plot changed")
    expect(sl("transfer")).to_be_hidden()
    assert save() == mixed, "A failed map changed the first song"
    for _ in range(3):
        tap("undo")
    assert save() == original
    print(
        "Skipped song retained; incompatible second rig rejected atomically", flush=True
    )

    review()
    tap("apply")
    transferred = save()
    for old, new in zip(songs, transferred["items"], strict=True):
        check_song(old, new, mapping)
    tap("undo")
    assert save() == original
    tap("redo")
    assert save() == transferred
    expect(sl("saved")).to_have_text("Saved locally")
    p.reload()
    expect(sl("songs")).to_be_visible()
    assert save() == transferred

    assert not errors, errors
    browser.close()
    print("Mapped layers, cue timing, apply, undo, redo and reload OK")
