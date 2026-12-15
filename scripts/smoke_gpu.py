"""Headless browser regression and performance check for the built stage.

Run after npm run build with Python Playwright and Chrome or Playwright WebKit.
    python scripts/smoke_gpu.py --viewport 1500x940 --seconds 4
    python scripts/smoke_gpu.py --screenshots work/stage --min-fps 50
    python scripts/smoke_gpu.py --amd-vulkan --viewport 1280x800 --dpr 2
    python scripts/smoke_gpu.py --sync --amd-vulkan --viewport 1280x800 --dpr 2
    python scripts/smoke_gpu.py --arc --amd-vulkan --viewport 1280x800 --dpr 2
    python scripts/smoke_gpu.py --timing --amd-vulkan --viewport 1500x940
    python scripts/smoke_gpu.py --browser webkit --viewport 1280x800 --dpr 2
    python scripts/smoke_gpu.py --baseline

Measure each cue separately after warmup. Render FPS counts Studio stage
render submissions, distinct from browser animation callbacks or physical monitor
scanout. Baseline mode permits earlier builds without GPU and frame telemetry.
All samples use isolated profiles, loopback-only assets and muted rehearsal music.
"""

import argparse
import json
import os
from base64 import b64encode
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from math import ceil, isfinite
from pathlib import Path
from statistics import fmean
from threading import Thread

from playwright.sync_api import sync_playwright

DIST = Path(__file__).resolve().parents[1] / "dist"
SHOWS = (("default", ""), ("festival", "?show=festival&at=39"))
DROP_PANELS = {"sync": "tc", "arc": "arc"}
DROP_CUES = ((8, "Electric dawn", 45.0), (17, "Gold release", 105.0))
TIMING_CUES = (
    {"index": 3, "name": "Crossing lines", "time": 15.0},
    {"index": 13, "name": "A second voice", "time": 82.5},
)
FADE_SECONDS = 3.75

# Retrieve the stage's own context, if present. A separate capability probe
# is only useful for benchmarking the older Canvas 2D build.
RENDERER = """() => {
  const stage = document.querySelector('#stage-gpu');
  const probe = stage || document.createElement('canvas');
  const gl = probe.getContext('webgl2', {powerPreference:'high-performance'});
  if (!gl || gl.isContextLost()) return {stage:false, renderer:'WebGL2 unavailable'};
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  const renderer = gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER);
  return {stage:!!stage, renderer, size:[gl.drawingBufferWidth, gl.drawingBufferHeight]};
}"""

# One in-page loop avoids round-trip latency and leaves screenshots, layout
# queries and readbacks outside the measurement window.
MEASURE = """({warmup, seconds, timing, drop}) => new Promise((resolve, reject) => {
  const ready = performance.now() + warmup*1000;
  const limit = setTimeout(() => reject(Error('Animation timed out')), (warmup+seconds+15)*1000);
  const raf = [], render = [], reported = [];
  let start, last, firstCount, lastCount, lastRender, nextReport, startTime, cue;
  let seek = !!timing || !!drop;
  const clock = () => document.querySelector(drop ? '#cm-time' : '#time').textContent;
  const look = () => drop ? document.querySelector('#cm-name').textContent
                         : document.querySelector('#lanes .clip.selected')?.title;
  function sample(now) {
    if (now < ready) return requestAnimationFrame(sample);
    if (seek) {
      // Warmed the same look. Rewind it, then ignore the seek and first
      // few frames before taking the counter baseline on the new clock.
      if (drop) {
        const scrub = document.querySelector('#cm-scrub');
        scrub.value = drop.time;
        scrub.dispatchEvent(new Event('input'));
        document.querySelector('#cm-play').click();
      } else document.querySelectorAll('#lanes .clip')[timing.index].click();
      seek = false;
      return requestAnimationFrame(sample);
    }
    const badge = document.querySelector('#fps');
    const count = Number(badge.dataset.frames);
    if (start === undefined) {
      startTime = clock();
      if (timing || drop) {
        const [m,s] = startTime.split(':').map(Number);
        if (60*m + s < (timing || drop).time + 0.15) return requestAnimationFrame(sample);
      }
      start = lastRender = nextReport = now;
      // The rolling badge is refreshed once a second. Skip readings that
      // could include frames submitted before the transition was sampled.
      if (timing || drop) nextReport += 2000;
      firstCount = lastCount = count;
      cue = look();
    } else {
      raf.push(now-last);
      if (count < lastCount) return reject(Error('Stage counter reset during playback'));
      if (count > lastCount) {
        render.push(now-lastRender);
        lastRender=now;
        lastCount=count;
      }
    }
    if (now >= nextReport) {
      const fps = parseFloat(badge.textContent);
      if (Number.isFinite(fps)) reported.push(fps);
      nextReport += 750;
    }
    last=now;
    if (now-start < seconds*1000) return requestAnimationFrame(sample);
    clearTimeout(limit);
    resolve({raf,render,reported,cue,startTime,endTime:clock(),
      endCue:look(),
      title:badge.title, elapsed:(now-start)/1000,
      frames:Number.isFinite(count-firstCount) ? count-firstCount : null});
  }
  requestAnimationFrame(sample);
})"""

# Decode a screenshot of the composited surface, never the drawing buffer.
# WebGL normally clears its back buffer as soon as the frame is presented.
PIXELS = """async (png) => {
  const image = new Image();
  image.src = 'data:image/png;base64,'+png;
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width=160; canvas.height=96;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(image,0,0,160,96);
  const rgba = ctx.getImageData(0,0,160,96).data;
  const rgb = [];
  for (let i=0;i<rgba.length;i+=4) rgb.push(rgba[i],rgba[i+1],rgba[i+2]);
  return rgb;
}"""


class QuietServer(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def p95(samples):
    return sorted(samples)[ceil(0.95 * len(samples)) - 1]


def verify_timing_show(page):
    # Check the actual show. A cue can stay selected well after its fade.
    with page.expect_download() as draft:
        page.locator("#cm-download").click()
    show = json.loads(draft.value.path().read_text(encoding="utf-8-sig"))
    require(len(show["fixtures"]) == 400, "Expected the 400-fixture timing study")
    for target in TIMING_CUES:
        cue = show["cues"][target["index"]]
        require(cue["name"] == target["name"] and cue["time"] == target["time"]
                and cue["fade"] == FADE_SECONDS and cue.get("transition", {}).get("stagger"),
                f"Expected an active {FADE_SECONDS}s wave on {target['name']}")


def verify_timing_window(data, target):
    def age(clock):
        minutes, seconds = clock.split(":")
        return 60 * int(minutes) + float(seconds) - target["time"]

    start, end = age(data["startTime"]), age(data["endTime"])
    require(data["cue"].startswith(target["name"]) and data["endCue"] == data["cue"],
            f"Expected {target['name']} throughout, got {data['cue']} to {data['endCue']}")
    require(0.14 <= start < end < FADE_SECONDS and abs(end - start - data["elapsed"]) < 0.1,
            f"Sample left the active fade or playback drifted: {data['startTime']}-{data['endTime']}")


def picture(page, name, gpu, directory):
    bounds = page.locator("#scene").bounding_box()
    require(bounds and bounds["width"] > 80 and bounds["height"] > 60, "Stage is hidden")
    # Keep the transparent interaction overlay, labels and FPS badge out of
    # the pixel check. Even a stalled black WebGL canvas can have lively UI.
    layer = "#stage-gpu" if gpu else "#scene"
    png = page.screenshot(clip=bounds, style=f"#stage > :not({layer}) {{ visibility:hidden !important }}")
    if directory:
        directory.mkdir(parents=True, exist_ok=True)
        (directory / f"{name}-stage.png").write_bytes(png)
        page.screenshot(path=directory / f"{name}.png")
    pixels = page.evaluate(PIXELS, b64encode(png).decode("ascii"))
    peak = [max(pixels[i:i + 3]) for i in range(0, len(pixels), 3)]
    lit = sum(value >= 45 for value in peak) / len(peak)
    spread = max(max(pixels[c::3]) - min(pixels[c::3]) for c in range(3))
    require(lit > 0.002 and spread >= 32, f"{name}: blank or flat stage")
    return pixels, lit


def run_show(browser, site, name, query, args):
    context = browser.new_context(
        viewport=args.viewport, device_scale_factor=args.dpr, reduced_motion="no-preference",
        service_workers="block",
    )
    errors = []

    def local_only(route):
        if route.request.url.startswith(site):
            route.continue_()
        elif route.request.url == "https://static.cloudflareinsights.com/beacon.min.js":
            route.fulfill(content_type="application/javascript", body="")
        else:
            errors.append("Unexpected network request outside the test server")
            route.abort()

    context.route("**/*", local_only)
    page = context.new_page()
    page.set_default_timeout(12000)
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("console", lambda msg: errors.append(msg.text) if msg.type == "error" else None)
    try:
        page.goto(site + query)
        if name == "timing":
            verify_timing_show(page)
        panel = DROP_PANELS.get(name)
        if panel:
            with page.expect_download() as draft:
                page.locator("#cm-download").click()
            show = json.loads(draft.value.path().read_text(encoding="utf-8-sig"))
            require(len(show["fixtures"]) == 400 and show["take"] and show["effects"],
                    f"Incomplete {name} study")
            for i, title, at in DROP_CUES:
                cue = show["cues"][i]
                require(cue["name"] == title and cue["time"] == at, f"Expected {title} at {at}s")
                if name == "arc":
                    require(cue.get("arc", {}).get("shape") == "strike",
                            f"Expected a scored Song arc impact on {title}")
            if name == "arc":
                page.locator("#arc-music").click()
            page.locator(f"#{panel}-replay").check()
            if name == "arc":
                page.locator("#arc-adjust").click()
                page.locator("#arc-adjust-panel").wait_for(state="visible")
            page.locator(f"#{panel}-loop").select_option("song")
            page.locator("#cm-play").click()
        if name in ("motion", "timing"):
            page.locator('#cm-close').click()
            page.locator('dialog.cm-dialog').wait_for(state="hidden")
            page.locator('[data-act="play"]:visible').first.click()
        elif name == "touring":
            page.locator('[data-ps="close"]').click()
            page.locator("dialog.ps-dialog").wait_for(state="hidden")
            # Opening Patch studio pauses the transport while the plot is edited.
            page.locator('[data-act="play"]:visible').first.click()
        page.wait_for_selector("#fps", state="attached")
        page.wait_for_function("() => /[0-9]+ fps/.test(document.querySelector('#fps').textContent)")
        info = page.evaluate(RENDERER)
        renderer = info["renderer"]
        software = any(token in renderer.lower() for token in ("swiftshader", "llvmpipe", "software", "warp"))
        kind = "software" if software else "unavailable" if not info.get("size") else "device"
        print(f"{name}: {renderer} ({kind}; "
              f"{'stage' if info['stage'] else 'capability probe only'})", flush=True)
        require(info["stage"] or args.baseline, "No WebGL2 stage. Use --baseline for a legacy build.")
        if args.amd_vulkan:
            require("amd" in renderer.lower() and "vulkan" in renderer.lower() and not software,
                    "Expected an AMD Vulkan device, cannot attribute the sample to AMD")
        if args.require_nvidia:
            require("nvidia" in renderer.lower() and not software, "Expected an NVIDIA renderer")

        if name == "festival" and not args.baseline:
            # Rebuild the rock geometry on repeated navigation in one tab.
            for path in ("", query, "", query):
                page.goto(site + path)
                page.locator("#stage-gpu").wait_for(state="visible")
                page.wait_for_function("() => +document.querySelector('#fps').dataset.frames >= 3")
            page.wait_for_function("() => /[0-9]+ fps/.test(document.querySelector('#fps').textContent)")
        first = first_cue = None
        for index, phase in enumerate(("opening", "finale")):
            target = TIMING_CUES[index] if name == "timing" else None
            drop = None
            if panel:
                cue_index, title, at = DROP_CUES[index]
                drop = {"time": at, "name": title}
                page.locator(f"#{panel}-event").select_option(str(cue_index))
                page.locator("#cm-play").click()
            elif target:
                phase = f"cue-{target['index'] + 1:02d}"
                page.locator("#lanes .clip").nth(target["index"]).click()
            elif phase == "finale":
                clips = page.locator("#lanes .clip")
                # The final touring cue lasts less than the default warmup.
                # Use the wide second drop clip to avoid a short clip's trim handle.
                # Nightfall's short final decay loops back to the first cue
                # during warmup. Sample the last sustained drop instead.
                if name == "default" and clips.count() == 32:
                    clips.nth(26).click()
                else:
                    (clips.nth(17) if name in ("touring", "motion") else clips.last).click()
            data = page.evaluate(MEASURE, {"seconds": args.seconds, "warmup": args.warmup,
                                           "timing": target, "drop": drop})
            if drop:
                require(data["cue"] == drop["name"] == data["endCue"], f"Sample left the selected {name} cue")
                require(page.locator(f"#{panel}-replay").is_checked(), "Recorded actions were disabled")
            label = f"{name}-{phase}"
            require(data["startTime"] != data["endTime"] and data["reported"], f"{label}: playback stalled")
            require(data["cue"] and data["cue"] != first_cue, f"{label}: expected a different active cue")
            if target:
                verify_timing_window(data, target)
            if name in ("touring", "motion") and args.warmup == 5.1:
                target = "Electric dawn" if phase == "opening" else "Gold release"
                require(data["cue"].startswith(target), f"Expected {target}, found {data['cue']}")
            frames, elapsed = data["frames"], data["elapsed"]
            app = fmean(data["reported"])
            counts = "render count unavailable"
            if frames is not None:
                require(frames > 1 and len(data["render"]) == frames, f"{label}: invalid render counter")
                fps = frames / elapsed
                counts = f"{frames} renders, {fps:.1f} fps, render p95 {p95(data['render']):.2f} ms"
            else:
                require(args.baseline, "Missing #fps data-frames telemetry")
                fps = app
            image, lit = picture(page, label, info["stage"], args.screenshots)
            cue = data["cue"].replace(" · ", " / ")
            title = data["title"].replace(" · ", " / ").replace("×", "x")
            print(f"  {cue} ({data['startTime']}-{data['endTime']}): {counts}; "
                  f"app {app:.1f} fps, RAF {len(data['raf'])/elapsed:.1f} Hz, "
                  f"RAF p95 {p95(data['raf']):.2f} ms, lit {lit:.1%}. {title}", flush=True)
            require(fps >= args.min_fps, f"{label}: below {args.min_fps} fps")
            if first is None:
                first, first_cue = image, data["cue"]
            else:
                change = fmean(abs(a-b) for a,b in zip(first,image))
                require(change > 0.5, f"{name}: stage looks frozen across cue changes")
        require(not errors, f"{name}: {errors[:4]}")
    finally:
        context.close()


def viewport(value):
    try:
        w, h = map(int, value.lower().split("x"))
        if w > 0 and h > 0:
            return {"width": w, "height": h}
    except ValueError:
        pass
    raise argparse.ArgumentTypeError("Use a viewport such as 1500x940")


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--browser", choices=["chrome", "webkit"], default="chrome",
                        help="Use installed Chrome or Playwright WebKit")
    parser.add_argument("--viewport", type=viewport, default="1500x940")
    parser.add_argument("--dpr", type=float, default=1, help="Device pixel ratio, e.g. 2 on a Retina display")
    parser.add_argument("--seconds", type=float, help="Seconds per cue (3.5 by default, 3.2 for --timing)")
    parser.add_argument("--warmup", type=float, default=5.1, help="Unmeasured seconds before each sample")
    parser.add_argument("--screenshots", type=Path, metavar="DIR", help="Save stage-only and full PNGs")
    scenes = parser.add_mutually_exclusive_group()
    scenes.add_argument("--motion", action="store_true", help="Benchmark the 400-fixture choreography show")
    scenes.add_argument("--timing", action="store_true", help="Measure two active 400-fixture split fades")
    scenes.add_argument("--sync", action="store_true", help="Measure two Timecode Studio drops with playbacks")
    scenes.add_argument("--arc", action="store_true", help="Measure two 400-fixture Song arc drops with playbacks")
    scenes.add_argument("--touring", action="store_true", help="Benchmark the 400-fixture touring patch only")
    parser.add_argument("--baseline", action="store_true", help="Permit a legacy 2D canvas or missing counter")
    devices = parser.add_mutually_exclusive_group()
    devices.add_argument("--require-nvidia", action="store_true")
    devices.add_argument("--amd-vulkan", action="store_true",
                         help="Use only the AMD Vulkan driver in this isolated Windows Chrome process")
    parser.add_argument("--min-fps", type=float, default=0)
    args = parser.parse_args()
    if args.seconds is None:
        args.seconds = 3.2 if args.timing else 3.5
    if (args.sync or args.arc) and not 2.1 <= args.seconds <= 6.5:
        parser.error("Use 2.1–6.5 seconds to stay within the drop.")
    if args.timing and not 2.1 <= args.seconds <= 3.2:
        parser.error("Use 2.1–3.2 seconds for an active split fade with independent badge telemetry.")
    if args.amd_vulkan and (os.name != "nt" or args.browser != "chrome"):
        parser.error("AMD Vulkan selection requires Windows Chrome.")
    if not 0 < args.dpr <= 4:
        parser.error("DPR must be positive and at most 4.")
    if not all(map(isfinite, (args.seconds, args.warmup, args.min_fps))) or (
        args.seconds < 0.5 or args.warmup < 0 or args.min_fps < 0
    ):
        parser.error("Use at least 0.5 seconds, nonnegative warmup and a nonnegative FPS floor.")
    if not (DIST / "index.html").is_file():
        parser.error("Run npm run build first.")

    handler = partial(QuietServer, directory=str(DIST))
    with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server, sync_playwright() as pw:
        Thread(target=server.serve_forever, daemon=True).start()
        try:
            if args.amd_vulkan:
                browser = pw.chromium.launch(
                    channel="chrome", headless=True,
                    args=["--mute-audio", "--enable-gpu", "--disable-software-rasterizer",
                          "--force-low-power-gpu", "--use-angle=vulkan"],
                    env={**os.environ, "VK_LOADER_DRIVERS_SELECT": "*amd-vulkan64.json"},
                )
            elif args.browser == "webkit":
                browser = pw.webkit.launch(headless=True)
            else:
                browser = pw.chromium.launch(channel="chrome", headless=True, args=["--mute-audio"])
            print(f"{args.browser} {browser.version}, viewport "
                  f"{args.viewport['width']}x{args.viewport['height']} DPR {args.dpr:g}")
            try:
                shows = (("touring", "?show=patch&at=40"),) if args.touring else SHOWS
                if args.motion:
                    shows = (("motion", "?show=motion&at=40"),)
                if args.sync or args.arc:
                    study = "arc" if args.arc else "sync"
                    shows = ((study, f"?show={study}&cue=9"),)
                if args.timing:
                    shows = (("timing", "?show=timing&cue=4"),)
                for name, query in shows:
                    run_show(browser, f"http://127.0.0.1:{server.server_port}/", name, query, args)
            finally:
                browser.close()
        finally:
            server.shutdown()


if __name__ == "__main__":
    main()
