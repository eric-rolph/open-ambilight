"""Cold install, checksum repair, worker rehearsal and atomic updates on a local site."""
import json
import sys
from functools import partial
from http.server import ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright
from studio_assets import StudioAssets

root = Path(sys.argv[1] if len(sys.argv) > 1 else "dist").resolve(strict=True)
manifest = json.loads((root / "studio-precache.js").read_text("utf-8").split("=", 1)[1].strip().removesuffix(";"))
files = manifest["assets"]
song = next(k for k in files if k.endswith(".mp3"))
assert any("rigLab.worker" in path for path in files)
assert len([k for k in files if k.endswith(".wasm")]) >= 2
assert all(k in files for k in ("index.html", "follow.html", "walls.html", "classic.html"))
assert all(path.name in ("favicon.svg",) or "assets/" + path.name in files
           for path in (root / "assets").iterdir() if path.is_file()), "Use a clean Vite output folder."
prefix = "/studio/"
revision = 0


class Static(StudioAssets):
    def do_GET(self):
        url = urlsplit(self.path)
        if not url.path.startswith(prefix):
            return self.send_error(404)
        name = url.path[len(prefix):] or "index.html"
        self.path = "/" + name
        if name in ("private.show.json", "api/ping"):
            return self.reply(b'{"private":true}', "application/json")
        if revision and name == "studio-precache.js":
            updated = {**manifest, "revision": str(revision) * 64}
            return self.reply(("self.studioPrecache = " + json.dumps(updated) + ";").encode(), "text/javascript")
        if revision == 1 and name == "walls.html":
            # A missing asset returned as an HTML fallback is an integrity failure even with 200 OK.
            return self.reply(b"Wrong build", "text/html")
        return super().do_GET()

    def reply(self, body, kind):
        self.send_response(200)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def end_headers(self):
        self.send_header("Vary", "Origin")
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, *_):
        pass


def update(page):
    return page.evaluate("""async () => {
        const reg = await navigator.serviceWorker.getRegistration();
        const change = new Promise(resolve => {
            reg.addEventListener('updatefound', () => {
                const worker = reg.installing;
                worker.addEventListener('statechange', () => {
                    if (['redundant','installed','activated'].includes(worker.state)) resolve(worker.state);
                });
            }, {once: true});
            setTimeout(() => resolve('timeout'), 30000);
        });
        await reg.update();
        return change;
    }""")


def verify(browser, base):
    global revision
    context = browser.new_context(service_workers="allow", viewport={"width": 1380, "height": 920})
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    q = page.locator
    page.set_default_timeout(20000)
    page.goto(base + "?show=strip")
    page.wait_for_function("!!navigator.serviceWorker.controller")
    q('[data-act="project"]:visible').first.click()
    badge = q(".offline-check summary")
    expect(badge).to_have_text("Offline ready", timeout=25000)
    badge.click()
    expect(q(".offline-check output")).to_contain_text(f"{len(files)} files")
    check = q(".offline-check button")
    check.click()
    expect(q(".offline-check output")).to_contain_text("Verified", timeout=25000)
    cache_name = page.evaluate("async () => (await caches.keys()).find(k => k.startsWith('open-ambilight:studio:'))")
    assert cache_name.endswith(manifest["revision"])
    page.evaluate("""async name => {
        const cache = await caches.open(name);
        await cache.put('./studio.svg', new Response('broken'));
        await cache.delete('./follow.html');
        await fetch('./private.show.json');
        await fetch('./api/ping');
        await fetch('./studio.svg?token=private');
        navigator.serviceWorker.controller.postMessage({type:'CACHE_ASSETS', urls:['./private.show.json']});
    }""", cache_name)
    check.click()
    expect(q(".offline-check output")).to_contain_text("Repaired 2", timeout=25000)
    page.set_viewport_size({"width": 390, "height": 810})
    assert q("#dialog").evaluate("el => el.scrollWidth <= el.clientWidth + 1")
    rect = q(".offline-check > div").bounding_box()
    assert rect and rect["x"] >= 0 and rect["x"] + rect["width"] < 390
    q("#dialog h2").first.click()
    expect(q(".offline-check > div")).not_to_be_visible()
    page.set_viewport_size({"width": 1380, "height": 920})
    cached = page.evaluate("async name => (await (await caches.open(name)).keys()).map(req=>req.url)", cache_name)
    assert sorted(cached) == sorted(base + path for path in files)
    print(f"PASS {len(files)} offline files, integrity repair, private/API exclusion", flush=True)

    context.set_offline(True)
    page.goto(base + "?show=nightfall&mix=redrocks&panel=programmer")
    expect(q("#rd-count")).to_contain_text("400 / 400", timeout=30000)
    q('[data-rd="pattern"]').click()
    expect(q("#rd-status")).to_contain_text("4 steps")
    sample = (root / song).read_bytes()
    for span, expected in (("bytes=0-17", sample[:18]), ("bytes=-10", sample[-10:]), ("bytes=510-515", sample[510:516])):
        result = page.evaluate("""async ([url,range]) => {
            const res = await fetch(url, {headers:{Range:range}});
            return [res.status, Array.from(new Uint8Array(await res.arrayBuffer())).slice(0,24)];
        }""", [song, span])
        assert result == [206, list(expected)], result
    assert page.evaluate("""async song =>
        (await fetch(song, {headers: {Range:'bytes=99999999-'}})).status""", song) == 416
    # Start a worker and run the test rather than checking for the presence of its JS file.
    page.goto(base + "?show=strip&panel=lab")
    q("#rl-rig").select_option("strip120")
    q("#rl-go").click()
    expect(q("#rl-save")).to_be_visible(timeout=45000)
    with page.expect_download() as saved:
        q("#rl-save").click()
    report = json.loads(saved.value.path().read_text("utf-8"))
    assert report["result"]["frames"] == 4800 and not report["flags"]
    page.goto(base + "?show=strip&panel=workerDesk")
    expect(q("#dialog")).to_have_attribute("data-output", "preview")
    expect(q("#wdGrid")).to_be_visible()
    q("#wdClock").select_option("44")
    page.wait_for_function("Number(document.getElementById('dialog').dataset.ticks) > 4")
    for html, title in (("walls.html", "Wall Studio"), ("follow.html", "Followspot")):
        response = page.goto(base + html + "?unknown=trial", wait_until="domcontentloaded")
        assert response.from_service_worker and page.title().startswith(title), html
    assert not errors, errors
    print("PASS offline Nightfall programmer, seeking, 4,800 lab frames, 44 Hz desk and deep links", flush=True)
    context.set_offline(False)
    page.goto(base + "?show=strip")
    revision = 1
    assert update(page) == "redundant"
    assert page.evaluate("name => caches.has(name)", cache_name), "Failed update destroyed current cache"
    revision = 2
    assert update(page) == "installed"
    q('[data-act="project"]:visible').first.click()
    expect(q(".offline-check summary")).to_have_text("Update ready")
    page.close()
    after = context.new_page()
    after.goto(base + "?show=strip")
    after.wait_for_function("async () => (await caches.keys()).filter(k=>k.startsWith('open-ambilight:studio:')).length===1")
    active = after.evaluate("async () => (await caches.keys()).find(k=>k.startsWith('open-ambilight:studio:'))")
    assert active.endswith("2"*64), active
    print("PASS corrupt revision rejected, valid update deferred, old files retired after close", flush=True)
    context.close()


if __name__ == "__main__":
    with ThreadingHTTPServer(("127.0.0.1", 0), partial(Static, directory=str(root))) as server, sync_playwright() as pw:
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            browser = pw.chromium.launch(channel="chrome", args=["--mute-audio"], headless=True)
            verify(browser, f"http://127.0.0.1:{server.server_port}" + prefix)
            browser.close()
        finally:
            server.shutdown()
            thread.join()
