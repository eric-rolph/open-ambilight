"""Check the meter, batch application and optical response using an isolated Studio build."""

import argparse
import json
from pathlib import Path
from statistics import mean
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright, expect
from smoke_gpu import picture
from smoke_tracking_depth import download


def run(page, gpu, screenshots):
    page.set_default_timeout(15000)
    page.goto("http://127.0.0.1:5287/?show=equipment", wait_until="domcontentloaded")
    q = page.locator
    q("#eq-lx > summary").click()
    q("#eq-lx-zoom").fill("20")
    expect(q("#eq-lx-result")).to_have_text("963 lx")
    q("#eq-lx-meter").fill("958")
    expect(q("#eq-lx-comparison")).to_contain_text("5 lx")
    q("#eq-lx-axis").fill("10")
    expect(q("#eq-lx-result")).to_have_text("481.5 lx")
    q("#eq-lx-axis").fill("0")
    q("#eq-lx-incidence").fill("60")
    expect(q("#eq-lx-result")).to_have_text("481.5 lx")
    q("#eq-lx-incidence").fill("0")
    q("#eq-lx-use").check()
    q("[data-lx=field]").first.fill("2")
    expect(q("#eq-save")).to_be_disabled()
    q("[data-lx=field]").first.fill("6")
    expect(q("#eq-lx-status")).to_contain_text("Update the source")
    expect(q("#eq-save")).to_be_disabled()
    q("#eq-lx-source").fill("Synthetic test")
    expect(q("#eq-save")).to_be_enabled()
    q("#eq-lx-example").click()
    q("#eq-lx-zoom").fill("20")
    expect(q("#eq-save")).to_be_enabled()
    for w in [320, 768, 1440]:
        page.set_viewport_size({"width": w, "height": 920})
        for selector in ["#eq-lx", "#eq-lx-rows", "#eq-detail"]:
            assert q(selector).evaluate("e=>e.scrollWidth<=e.clientWidth+1"), (
                w,
                selector,
            )
    if screenshots:
        screenshots.mkdir(parents=True, exist_ok=True)
        q("#eq-lx-result").scroll_into_view_if_needed()
        q("#eq-lx .lx-test").screenshot(path=screenshots / "meter.png")
    q("#eq-lx-copy").click()
    q("#eq-save").click()
    show = download(page)
    head = show["fixtures"][0]
    mode = "rivale-65"
    assert head["photometry"]["mode"] == mode
    for f in show["fixtures"]:
        assert ("photometry" in f) == (f["personality"].get("catalog") == mode)
    show.pop("effects", None)
    show["cues"] = show["cues"][:1]
    cue = show["cues"][0]
    cue.pop("arc", None)
    cue.pop("transition", None)
    cue.update(
        focus={},
        fade=0,
        tracking={},
        layers=[
            dict(
                id="white",
                name="White",
                target="truss",
                effect="solid",
                colors=["#ffffff"] * 3,
                phaser="vocal_ribbons",
                level=1,
                speed=0.2,
                spread=0.5,
                enabled=True,
                signal="off",
                amount=0,
                blend="screen",
            )
        ],
    )

    def measure(lux):
        show["name"] = f"Photometric check {lux}"
        for f in show["fixtures"]:
            f["enabled"] = f["group"] == "truss" and "photometry" in f
            if not f["enabled"]:
                continue
            f["photometry"].update(
                source="Synthetic test",
                samples=[
                    dict(zoom=4, field=5, lux=lux),
                    dict(zoom=52, field=65, lux=lux),
                ],
            )
            values = dict(pan=0, tilt=0, zoom=20, level=1, color="#ffffff")
            cue["tracking"][f["id"]] = {
                k: dict(value=v, owner="operator", kind="move")
                for k, v in values.items()
            }
        q("button.project").click()
        with page.expect_file_chooser() as picker:
            q("#dialog [data-act=open]").click()
        picker.value.set_files(
            dict(
                name="test.show.json",
                mimeType="application/json",
                buffer=json.dumps(show).encode("utf-8"),
            )
        )
        expect(q("button.project")).to_have_text(show["name"])
        page.wait_for_timeout(600)
        title = q("#fps").get_attribute("title")
        assert title.startswith("WebGL 2" if gpu else "Canvas 2D"), title
        pixels, _ = picture(
            page, f"{'gpu' if gpu else 'canvas'}-{lux}", gpu, screenshots
        )
        return round(mean(pixels), 2)

    values = [measure(lux) for lux in [120, 600, 3000]]
    print(
        "WebGL 2" if gpu else "Canvas",
        len(cue["tracking"]),
        "heads, frame means",
        values,
    )
    assert values[0] + 1 < values[1] and values[1] + 1 < values[2], values


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("site", type=Path, help="Local build directory")
    parser.add_argument("--screenshots", type=Path)
    args = parser.parse_args()
    site = args.site.resolve(strict=True)

    def serve(route):
        url = urlsplit(route.request.url)
        path = (site / (url.path.strip("/") or "index.html")).resolve()
        if (
            route.request.method != "GET"
            or url.netloc != "127.0.0.1:5287"
            or not path.is_relative_to(site)
            or not path.is_file()
        ):
            return route.abort()
        return route.fulfill(path=path)

    with sync_playwright() as pw:
        for gpu in (True, False):
            errors = []
            flags = ["--mute-audio"] + ([] if gpu else ["--disable-webgl"])
            browser = pw.chromium.launch(channel="chrome", headless=True, args=flags)
            try:
                page = browser.new_page(
                    viewport={"width": 1440, "height": 920}, service_workers="block"
                )
                page.route("**/*", serve)
                page.route_web_socket("**/*", lambda ws: ws.on_message(lambda _: None))
                page.on("pageerror", lambda exc: errors.append(exc.stack))
                run(page, gpu, args.screenshots)
                assert not errors, errors
            finally:
                browser.close()


if __name__ == "__main__":
    main()
