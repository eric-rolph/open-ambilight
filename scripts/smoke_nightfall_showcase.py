"""Capture Nightfall in an isolated, muted Chrome profile at the actual homepage.

python scripts/smoke_nightfall_showcase.py http://127.0.0.1:5264/ ../before
python scripts/smoke_nightfall_showcase.py http://127.0.0.1:5264/ ../after --compare ../before
"""
import argparse
import base64
import hashlib
import json
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

TIMES = (0, 8, 15.3, 27, 30.10, 30.50, 45, 60.40, 90.50, 118, 120.40, 150.60, 165, 177, 182.67)
DURATION = 182.72
TRACK = Path(__file__).resolve().parents[1] / "src" / "studio" / "nightfall-extended.mp3"


def seconds(stamp):
    minutes, rest = stamp.split(":")
    return 60 * int(minutes) + float(rest)


def capture(browser, site, folder):
    page = browser.new_page(viewport={"width": 1520, "height": 940}, service_workers="block",
                            reduced_motion="reduce", accept_downloads=True, locale="en-US")
    page.set_default_timeout(25000)
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.route_web_socket("**/*", lambda ws: errors.append(ws.url))

    def restrict(route):
        req = route.request
        if req.method not in ("GET", "HEAD") or "/api/" in req.url:
            errors.append(req.method + " " + req.url)
        elif req.url.startswith(site):
            return route.continue_()
        route.abort()

    page.route("**/*", restrict)
    page.goto(site, wait_until="domcontentloaded", timeout=45000)
    q = page.locator
    stage = q("#stage-gpu")
    camera = q('[data-act="camera"]')
    expect(stage).to_be_visible()
    expect(q("#wave")).to_have_attribute("data-duration", str(DURATION))
    expect(q("#play")).to_have_attribute("title", "Play (Space)")
    expect(camera).to_contain_text("Front view")
    assert page.url == site
    with page.expect_download() as download:
        page.keyboard.press("Control+s")
    download.value.save_as(folder / "Nightfall-Showcase.show.json")
    project = json.loads((folder / "Nightfall-Showcase.show.json").read_bytes())
    cues, fixtures = project["cues"], project["fixtures"]
    assert len(cues) == 32 and len(fixtures) == 400
    assert [c["id"] for c in cues] == [f"night-q{i}" for i in range(1, 33)]
    releases = [i for i, c in enumerate(cues, 1)
                if sum(l["name"].startswith("Release · ") for l in c["layers"]) == 3]
    assert releases == [7, 12, 23, 28], "The homepage did not load the featured arrangement"
    assert abs(project["duration"] - DURATION) < 0.002
    assert project["beatSha256"] == hashlib.sha256(TRACK.read_bytes()).hexdigest()
    assert all(f.get("personality") for f in fixtures)
    summary = dict(site=site, name=project["name"], duration=project["duration"], bpm=project["bpm"],
                   venue=project["venue"], fixtures=len(fixtures), pixels=sum(f["ledCount"] for f in fixtures),
                   cues=len(cues), layers=sum(len(c["layers"]) for c in cues),
                   effects=[(e["kind"], e["start"]) for e in project.get("effects", [])],
                   recording=project["beatSha256"], status=q("#status").inner_text().splitlines()[:3])
    print("Homepage", summary["name"], summary["venue"], summary["status"], flush=True)
    # Keep the original stage dimensions and remove only the toolbar overlay.
    page.screenshot(path=folder / "homepage.png")
    highlights = q('[data-act="highlights"]')
    expect(highlights).to_be_visible()
    for width in [320, 390, 820, 1520]:
        page.set_viewport_size({"width": width, "height": 940})
        label = q("#transport .audio > span")
        assert "Showcase" in label.inner_text(), width
        assert label.evaluate("el => el.scrollWidth <= el.clientWidth"), width
        highlights.click()
        expect(q(".show-highlights > div")).to_have_count(6)
        assert q("#dialog").evaluate("el=>el.scrollWidth<=el.clientWidth+1"), width
        page.screenshot(path=folder / f"highlights-{width}.png")
        page.keyboard.press("Escape")
        expect(q("#dialog")).to_be_hidden()
        for locator in [highlights, camera, q('[data-act="fullSong"]')]:
            assert locator.evaluate("""b=>{
              const r=b.getBoundingClientRect();
              return r.x >= 0 && r.right <= innerWidth && [0.15,0.5,0.85].every(x =>
                b.contains(document.elementFromPoint(r.x+r.width*x,r.y+r.height/2)))
            }"""), (width, locator)
    for number in [1, 7, 12, 17, 23, 28]:
        highlights.click()
        q(f'[data-act="inspectMoment:{number}"]').click()
        expect(q("#dialog")).to_be_hidden()
        expect(q("#cue-now")).to_contain_text(cues[number-1]["name"])
        expect(q("#play")).to_have_attribute("title", "Play (Space)")
        expect(camera).to_contain_text("Front view")
    with page.expect_download() as download:
        page.keyboard.press("Control+s")
    assert project == json.loads(download.value.path().read_bytes())
    print("Six highlights, four widths and identical show export passed.", flush=True)
    style = page.add_style_tag(content="#stage > :not(#stage-gpu) {visibility:hidden !important}")
    lanes, ruler = q("#lanes").bounding_box(), q("#ruler").bounding_box()
    frames = []
    for i, t in enumerate(TIMES):
        page.mouse.click(lanes["x"] + lanes["width"] * t / DURATION, ruler["y"] + 6)
        page.wait_for_timeout(250)
        stamp = q("#time").inner_text()
        assert abs(seconds(stamp) - t) < 0.011, (stamp, t)
        cue = q("#cue-now").inner_text()
        assert next(c["name"] for c in reversed(cues) if c["time"] <= t) in cue, (cue, t)
        assert stage.evaluate("c=>{const gl=c.getContext('webgl2');return gl&&!gl.isContextLost()&&!gl.getError()}")
        filename = f"stage-{i:02}.jpg"
        shot = page.screenshot(path=folder / filename, clip=stage.bounding_box(), type="jpeg", quality=89)
        assert q("#time").inner_text() == stamp
        frames.append(dict(seconds=t, clock=stamp, cue=cue, file=filename, sha256=hashlib.sha256(shot).hexdigest()))
    assert len({r["sha256"] for r in frames}) >= len(TIMES) - 2, "Frozen stage"
    style.evaluate("(element) => element.remove()")
    expect(camera).to_contain_text("Front view")
    camera.click()
    q('[data-act="concertCamera"]').click()
    expect(camera).to_contain_text("Concert camera")
    camera.click()
    q('[data-act="angle:0"]').click()
    expect(camera).to_contain_text("Front view")
    assert not errors, errors
    page.close()
    (folder / "summary.json").write_text(json.dumps(dict(**summary, frames=frames), indent=2), encoding="utf-8")
    return frames


def sheet(browser, folder, frames, previous):
    """Use the browser compositor for a side-by-side sheet of matching cues."""
    if previous:
        prior = json.loads((previous / "summary.json").read_text(encoding="utf-8"))
        assert [r["seconds"] for r in prior["frames"]] == list(TIMES)
        assert all(abs(seconds(a["clock"]) - seconds(b["clock"])) < 0.011
                   for a, b in zip(prior["frames"], frames)), "Stills differ by over 10 ms"
    page = browser.new_page(viewport={"width": 1236, "height": 800}, device_scale_factor=1)
    page.set_content("""<style>
        * { box-sizing: border-box }
        body { margin: 0; padding: 12px; background: #10111a; color: #dce1fc;
               font: 14px/26px system-ui; display: grid; grid-template-columns: repeat(3,1fr); gap: 12px }
        section { display: grid; grid-auto-flow: column; grid-auto-columns: 1fr; gap: 3px }
        strong { color: #8cf6d1; font: 14px monospace }
        img { display: block; width: 100% }
        small { color: #96afd4; float: right }
    </style>""")
    sources = ([previous] if previous else []) + [folder]
    for row in frames:
        images = [base64.b64encode((p / row["file"]).read_bytes()).decode("ascii") for p in sources]
        page.evaluate("""([images,time,cue])=>{
          const card=document.createElement('div'), title=document.createElement('strong');
          title.textContent=time+' s ';
          card.append(title,cue);
          if(images.length>1){
            const caption=document.createElement('small');
            caption.textContent='Before / After';
            card.append(caption);
          }
          const pair=document.createElement('section');
          for(const bytes of images){
            const image=document.createElement('img');
            image.src='data:image/jpeg;base64,'+bytes;
            pair.append(image);
          }
          card.append(pair);
          document.body.append(card);
        }""", [images, f'{row["seconds"]:.2f}', row["cue"]])
    page.evaluate("Promise.all([...document.images].map(img=>img.decode()))")
    page.screenshot(path=folder / ("comparison.jpg" if previous else "sheet.jpg"), type="jpeg", quality=93,
                    full_page=True)
    page.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("site")
    parser.add_argument("folder", type=Path)
    parser.add_argument("--compare", type=Path)
    args = parser.parse_args()
    root = args.site.rstrip("/") + "/"
    url = urlsplit(root)
    if (not __debug__ or url.scheme not in ("http", "https") or url.query or url.fragment
            or (root != "https://eric-rolph.github.io/open-ambilight/"
                and url.hostname not in ("127.0.0.1", "localhost", "::1"))):
        parser.error("Use a loopback preview or the official homepage with assertions enabled.")
    if args.compare and args.folder.resolve() == args.compare.resolve():
        parser.error("Keep the previous capture separate.")
    args.folder.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as pw:
        chrome = pw.chromium.launch(channel="chrome", headless=True, args=["--mute-audio"])
        try:
            views = capture(chrome, root, args.folder)
            sheet(chrome, args.folder, views, None)
            if args.compare:
                sheet(chrome, args.folder, views, args.compare)
            print("PASS homepage, full duration, optional camera changes and", len(views), "paused WebGL cues.")
        finally:
            chrome.close()
