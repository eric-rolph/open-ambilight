"""Reopen the merged trial shows in a fresh, muted Studio profile and collect Nightfall stills."""

import argparse
import hashlib
import json
from pathlib import Path
from playwright.sync_api import expect, sync_playwright

TIMES = (8, 27, 30.12, 31, 44, 95, 117, 121, 156, 177)


def verify(condition, reason):
    if not condition:
        raise ValueError(reason)


def capture(browser, args):
    out = args.output
    raw = args.report.read_bytes()
    report = json.loads(raw)
    verify(len(args.sources) == len(report["sources"]), "Use trial folders in comparison order.")
    out.mkdir(parents=True, exist_ok=False)
    page = browser.new_page(viewport=dict(width=1500, height=945), service_workers="block")
    page.set_default_timeout(15000)
    errors, records, returns = [], [], []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("dialog", lambda dialog: dialog.accept())
    site = f"http://127.0.0.1:{args.port}/"
    page.route("**/*", lambda r: r.continue_() if r.request.url.startswith(site) else r.abort())
    page.goto(site + "?show=nightfall&mix=redrocks", timeout=45000)

    def go(action):
        page.locator(f'[data-act="{action}"]:visible').first.click()

    def clock():
        return page.locator("#time").inner_text()

    def close_dialog():
        if page.locator("#dialog").is_visible():
            page.keyboard.press("Escape")

    expect(page.locator("#stage-gpu")).to_be_visible()
    page.wait_for_timeout(850)
    start = clock()
    page.wait_for_timeout(300)
    if clock() != start:
        go("play")
    for case in report["cases"]:
        for trial in case["candidates"]:
            if "error" in trial:
                continue
            name = trial["showName"]
            verify(
                name in (case["id"] + "-baseline.show.json", case["id"] + "-model.show.json")
                and Path(name).name == name
                and not Path(name).drive,
                "Unexpected show file name.",
            )
            src = args.sources[trial["source"]] / name
            original = json.loads(src.read_bytes())
            verify(
                original["name"] == trial["concept"]["title"]
                and original["beatSha256"] == case["wavSha256"]
                and [c["time"] for c in original["cues"]] == [m["time"] for m in case["moments"]],
                "The draft does not belong to this trial.",
            )
            if "showSha256" in trial:
                verify(hashlib.sha256(src.read_bytes()).hexdigest() == trial["showSha256"], "Draft changed.")
            go("project")
            with page.expect_file_chooser() as files:
                go("open")
            files.value.set_files(str(src.resolve()))
            page.wait_for_timeout(800)
            close_dialog()
            go("project")
            with page.expect_download() as download:
                go("save")
            saved = json.loads(download.value.path().read_bytes())
            close_dialog()
            verify(original == saved, f"Studio changed a field in {name}.")
            identity = dict(case=case["id"], model=trial["id"])
            returns.append(dict(**identity, cues=len(original["cues"]), units=len(original["fixtures"])))
            print(case["id"], trial["id"], "verified", flush=True)
            if case["id"] not in ("nightfall", "mix"):
                continue
            canvas = page.locator("#stage-gpu")
            expect(canvas).to_be_visible()
            lanes = page.locator("#lanes").bounding_box()
            ruler = page.locator("#ruler").bounding_box()
            for t in TIMES:
                page.mouse.click(lanes["x"] + lanes["width"] * t / case["duration"], ruler["y"] + 8)
                page.wait_for_timeout(250)
                stamp = clock()
                minutes, seconds = stamp.split(":")
                verify(
                    abs(int(minutes) * 60 + float(seconds) - t) < 0.16, "Seek missed the requested instant."
                )
                verify(canvas.evaluate("c=>c.getContext('webgl2').getError()") == 0, "WebGL error.")
                filename = f"view-{len(records):04d}.jpg"
                image = page.screenshot(
                    path=out / filename,
                    clip=page.locator("#scene").bounding_box(),
                    type="jpeg",
                    quality=86,
                    style="#stage > :not(#stage-gpu) { visibility:hidden !important }",
                )
                verify(clock() == stamp, "Clock advanced during capture.")
                records.append(
                    dict(
                        **identity,
                        stamp=stamp,
                        requested=t,
                        file=filename,
                        sha256=hashlib.sha256(image).hexdigest(),
                    )
                )
    page.close()
    verify(not errors, "Browser errors during rehearsal.")
    for t in TIMES:
        verify(len({r["stamp"] for r in records if r["requested"] == t}) == 1, "Unmatched still times.")
    result = dict(
        browser=browser.version,
        errors=errors,
        records=records,
        returns=returns,
        reportSha256=hashlib.sha256(raw).hexdigest(),
    )
    (out / "captures.json").write_text(json.dumps(result, indent=2), encoding="utf8")
    print(len(returns), "returns and", len(records), "stage stills verified.")


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("report", type=Path)
    cli.add_argument("output", type=Path)
    cli.add_argument("sources", type=Path, nargs="+")
    cli.add_argument("--port", type=int, default=5297)
    args = cli.parse_args()
    with sync_playwright() as pw:
        with pw.chromium.launch(channel="chrome", args=["--mute-audio"]) as browser:
            capture(browser, args)
