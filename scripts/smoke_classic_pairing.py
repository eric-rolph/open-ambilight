"""Check Classic phone pairing against a synthetic, intercepted bridge. No device traffic."""

from playwright.sync_api import sync_playwright, expect
import sys

with sync_playwright() as pw:
    b = pw.chromium.launch(channel="chrome", headless=True, args=["--mute-audio"])
    for url in sys.argv[1:] or ["http://127.0.0.1:5191/classic.html"]:
        p = b.new_page(viewport={"width": 1280, "height": 810}, service_workers="block")
        p.set_default_timeout(4900)
        urls = []
        errs = []
        p.on("pageerror", lambda e: errs.append(e.stack[:180]))

        def bridge(r):
            urls.append(r.request.url)
            r.fulfill(
                status=200,
                content_type="application/json",
                json={
                    "lan_url": ["http://localhost:8080", "http://192.0.2.17:8080"][
                        len(urls) - 1
                    ]
                },
                headers={
                    "Access-Control-Allow-Origin": "*",
                    "Access-Control-Allow-Private-Network": "true",
                },
            )

        p.route("**/api/info", bridge)
        p.goto(url, timeout=25000)
        p.wait_for_timeout(1300)
        print(
            url,
            p.title(),
            p.locator("[type=module][src]").first.get_attribute("src"),
            urls,
            errs,
            flush=True,
        )
        assert not urls and not errs
        p.locator("[data-open=hardware]").click()
        btn = p.locator("#refreshQrBtn")
        label = p.locator("#phoneQrUrlText")
        expect(label).to_have_text("Waiting for LAN address")
        expect(p.locator("#phoneQrContainer")).to_be_hidden()
        btn.click()
        expect(label).to_contain_text("No phone address")
        expect(p.locator("#phoneQrContainer svg")).to_have_count(0)
        btn.click()
        expect(p.locator("#phoneQrContainer svg")).to_be_visible()
        expect(label).to_have_text("http://192.0.2.17:8080")
        p.locator("#bridgeUrlInput").evaluate(
            "el=>{el.value='http://localhost:8123';el.dispatchEvent(new Event('change',{bubbles:true}))}"
        )
        expect(label).to_have_text("Waiting for LAN address")
        expect(p.locator("#phoneQrContainer svg")).to_have_count(0)
        print(
            "Manual lookup, loopback rejection, QR and stale link invalidation OK",
            urls,
            errs,
            flush=True,
        )
        assert len(urls) == 2 and not errs
        p.close()
    b.close()
