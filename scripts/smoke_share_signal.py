"""Verify the optional Studio link spectrum in muted Chrome against a real stdio server.

Run with Python mcp, Playwright, Node 22 and a local Studio dev server or preview.
    python scripts/smoke_share_signal.py http://127.0.0.1:5191/
Only a generated WAV is used. Never log a pairing code, recording or spectrum.
"""
import argparse
import asyncio
import base64
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client
from playwright.async_api import async_playwright, expect

if __package__:
    from .smoke_music import synthesize
else:
    from smoke_music import synthesize

SERVER = Path(__file__).resolve().parent / "mcp" / "server.mjs"
LAUNCHER = "http://127.0.0.1:5191/"


async def check(page, client, base, song):
    errors, uploads = [], []
    q = page.locator
    page.on("pageerror", lambda _: errors.append("Page error"))
    page.set_default_timeout(20000)

    def observe(request):
        if request.method == "POST" and urlsplit(request.url).path == "/studio/share":
            uploads.append(request.post_data_json["snapshot"])

    page.on("request", observe)

    async def tool(name, /, **args):
        result = await client.call_tool(name, args)
        assert not result.isError, name + " failed"
        text = result.model_dump_json()
        assert song.name not in text and "bins" not in text, "Private data in tool response"
        for upload in uploads:
            bins = upload.get("music", {}).get("bins")
            if bins:
                assert bins[:96] not in text, "Spectrum in tool response"
        return result.structuredContent

    async def local(route):
        request = route.request
        url = urlsplit(request.url)
        if url.hostname != "127.0.0.1":
            await route.abort()
        elif base != LAUNCHER and request.url.startswith(LAUNCHER):
            await route.fulfill(response=await route.fetch(url=base + request.url[len(LAUNCHER):]))
        else:
            await route.continue_()

    await page.route("**/*", local)
    await page.goto(LAUNCHER + "?show=strip", wait_until="domcontentloaded")
    await expect(q("#status")).to_contain_text("120 pixels", timeout=30000)
    await q('[data-act="source"]:visible').first.click()
    await q('[data-key="sensitivity"]:visible').first.fill("1.75")
    async with page.expect_file_chooser() as picker:
        await q('#dialog [data-act="loadAudio"]').click()
    await (await picker.value).set_files(song)
    await expect(q("#director-state .ready")).to_be_visible(timeout=30000)
    # Keep Director active to exercise its custom hit list separately from
    # the optional Output check spectrum. Only a digest goes in a review file.
    await page.keyboard.press("Control+k")
    await q("#sa-link").click()
    section = q("#sl-score")
    await expect(section).to_be_visible()
    await expect(section).not_to_be_checked()
    waiting = await tool("studio_link")
    await q("#sl-code").fill(waiting["code"])
    await q("#sl-share").click()
    await expect(q("#sl-status")).to_contain_text("Connected")
    assert uploads[-1]["analysis"]["scoring"] == "private"
    assert (await tool("inspect_show"))["sectionScoring"] == "needs analysis"
    await section.check()
    await q("#sl-refresh").click()
    await expect(q("#sl-score-state")).to_contain_text("Shared")
    await expect(section).not_to_be_checked()
    info = await tool("inspect_show")
    assert info["sectionScoring"] == "available"
    assert uploads[-1]["analysis"]["scoring"]["hits"] and "music" not in uploads[-1]
    lines = ["rescore sections " + str(len(uploads[-1]["show"]["cues"])) + " chrome"]
    proposal = await tool("propose_edit", revision=info["revision"], name="Chrome", lines=lines)
    await tool("send_to_studio", revision=info["revision"], ids=[proposal["id"]])
    try:
        await expect(q("#sl-keep")).to_be_visible(timeout=10000)
    except AssertionError:
        print(await q("#sl-status").inner_text(), flush=True)
        raise
    await q("#sl-keep").click()
    await expect(q("#sa-transfer-status")).to_contain_text("Imported 1")
    async with page.expect_download() as delivered:
        await q("#sa-send").click()
    packet = json.loads((await (await delivered.value).path()).read_text(encoding="utf-8-sig"))
    assert packet["score"] == uploads[-1]["analysis"]["score"]
    assert "hits" not in json.dumps(packet)
    await q("#sa-versions").click()
    if not await q("#sl-dismiss").is_visible():
        await q("#sa-link").click()
    await q("#sl-dismiss").click()
    await expect(q("#sl-inbox article")).to_have_count(0)
    await q("#sl-refresh").click()
    await expect(q("#sl-score-state")).to_contain_text("off")
    assert uploads[-1]["analysis"]["scoring"] == "private"
    await q("#sl-disconnect").click()
    await q("#sa-cancel").click()
    await expect(q("#dialog")).to_be_hidden()
    uploads.clear()
    print("Director hits withheld, shared once, scored through MCP, saved as a bound version then withheld again.")
    await q('#top [data-act="design"]').click()
    await page.get_by_role("button", name="Discard draft & continue").click()
    await expect(q("#dialog")).to_be_hidden()
    await page.keyboard.press("Control+k")
    await q("#sa-link").click()
    checkbox = q("#sl-music")
    await expect(checkbox).not_to_be_checked()
    await checkbox.check()
    await q("#sl-share").click()
    await expect(checkbox).not_to_be_checked()
    assert not uploads

    async def connect():
        async with asyncio.timeout(5):
            while (waiting := await tool("studio_link"))["state"] != "waiting":
                await asyncio.sleep(.05)
        await q("#sl-code").fill(waiting["code"])
        assert (await tool("studio_link"))["state"] == "waiting"
        await q("#sl-share").click()
        await expect(q("#sl-status")).to_contain_text("Connected")

    async def verify(shared):
        await expect(checkbox).not_to_be_checked()
        await expect(q("#sl-audio-state")).to_contain_text("Recorded spectrum" if shared else "analysis off")
        info = await tool("inspect_show")
        signal = info["rehearsal"]
        kind, gain = ("recording", 1.75) if shared else ("clock", 1)
        assert signal["audio"] == kind and signal["sensitivity"] == gain and signal["shared"] is shared
        trace = await tool("explain_output", fixture=1, cell=60, time=16, attr="level")
        assert trace["audio"] == kind and trace["sensitivity"] == gain
        assert trace["revision"] == info["revision"] and len(trace["channels"]) == 3
        assert song.name not in json.dumps(uploads[-1]), "Recording filename in snapshot"
        if not shared:
            assert "music" not in uploads[-1]
        else:
            music = uploads[-1]["music"]
            assert set(music) == {"audio", "sensitivity", "bins"}
            bins = base64.b64decode(music["bins"], validate=True)
            assert len(bins) % 256 == 0 and any(bins)
            assert abs(len(bins) / (40 * 256) - uploads[-1]["show"]["duration"]) <= .13
        return trace

    await connect()
    plain = await verify(False)
    await checkbox.check()
    await q("#sl-collapse").click()
    await q("#sa-link").click()
    await expect(checkbox).not_to_be_checked()
    await checkbox.check()
    assert len(uploads) == 1
    await q("#sl-refresh").click()
    linked = await verify(True)
    assert linked["revision"] != plain["revision"]
    assert linked["channels"] != plain["channels"], "Expected an audio-reactive output change"
    # Check that every comparison follows the same signal as the inspector,
    # including 641 frames of prior history, with no bins in tool responses.
    draft = await tool("propose_edit", revision=linked["revision"], name="Half", lines=["master 50%"])
    pair = dict(id=draft["id"])
    comparison = await tool("compare_output", **pair, times=[16])
    assert comparison["playback"] == "take" and comparison["audio"] == "recording"
    report = await tool("rehearse_output", **pair, scope="show")
    assert report["audio"] == "recording" and report["sensitivity"] == 1.75 and report["changed"]
    peak = report["rows"][0]["peak"]
    for key, view, side in (("from", dict(peer=draft["id"]), "before"), ("to", pair, "after")):
        result = await tool("explain_output", **view, **peak[side], time=peak["time"], replayFrom=peak["replayFrom"],
                            expected=dict(universe=peak["universe"], channel=peak["channel"], value=peak[key]))
        assert result["verified"] and result["audio"] == "recording"
    image = await tool("render_comparison", **pair, times=[16], replayFrom=0, camera="pixels")
    sample = image["samples"][0]
    assert sample["history"]["frames"] == 641 and sample["history"]["sensitivity"] == 1.75
    assert sample["history"]["audio"] == "recording" and sample["delta"]["changedPixels"] > 0
    await q("#sl-refresh").click()
    cleared = await verify(False)
    assert cleared["revision"] != linked["revision"] and cleared["channels"] == plain["channels"]

    await checkbox.check()
    await q("#sl-disconnect").click()
    await expect(checkbox).not_to_be_checked()
    await connect()
    await verify(False)
    await checkbox.check()
    await q("#sa-lines").fill("master 68%")
    await expect(q("#sl-state")).to_have_text("Out of date")
    await expect(checkbox).not_to_be_checked()
    await q("#sa-lines").fill("")
    await checkbox.check()
    await q("#sl-refresh").click()
    await verify(True)
    await tool("disconnect_studio")
    await expect(q("#sl-start")).to_be_visible()
    await expect(q("#sl-audio-state")).to_be_hidden()
    await expect(checkbox).not_to_be_checked()
    await connect()
    await verify(False)
    await q("#sl-disconnect").click()
    assert len(uploads) == 6

    # Reload the independent player's saved analysis with no audio attached.
    # The exact bins and gain should match the original file analysis.
    await q("#sa-cancel").click()
    await q("#top .project").click()
    await q("[data-phase=prep]").click()
    await q('[data-act="independent"]:visible').first.click()
    await expect(q("#op-audio")).to_have_value("recording")
    saved = song.with_suffix(".oap")
    async with page.expect_download() as download:
        await q("#op-save").click()
    await (await download.value).save_as(saved)
    await page.keyboard.press("Escape")
    await q("#top .project").click()
    async with page.expect_file_chooser() as picker:
        await q('.sm-file [data-act="open"]').click()
    await (await picker.value).set_files(saved)
    await expect(q("#toast")).to_contain_text("music analysis loaded")
    await page.keyboard.press("Control+k")
    await q("#sa-link").click()
    await expect(checkbox).not_to_be_checked()
    await checkbox.check()
    await connect()
    await verify(True)
    assert uploads[1]["music"] == uploads[-1]["music"]
    await q("#sl-disconnect").click()
    assert not errors and len(uploads) == 7
    print("Generated WAV, opt-in, 1.75x gain, output explanation, refresh, revocation and OAP reload passed.")


async def main(base):
    with TemporaryDirectory() as folder:
        song = Path(folder) / "private-generated-signal.wav"
        synthesize(song)
        async with async_playwright() as pw:
            browser = await pw.chromium.launch(channel="chrome", headless=True, args=["--mute-audio"])
            try:
                context = await browser.new_context(viewport={"width": 1520, "height": 965},
                                                    service_workers="block", reduced_motion="reduce")
                # Mirrored preview assets can trigger Chrome's local network prompt.
                # Model consent for this disposable loopback origin only, as in smoke_studio_link.
                await context.grant_permissions(["local-network-access"], origin=LAUNCHER.rstrip("/"))
                page = await context.new_page()
                params = StdioServerParameters(command="node", args=[str(SERVER), "--studio", "--render"])
                async with stdio_client(params) as (reader, writer), ClientSession(reader, writer) as client:
                    await client.initialize()
                    await check(page, client, base, song)
            finally:
                await browser.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("url", nargs="?", default=LAUNCHER)
    url = parser.parse_args().url.rstrip("/") + "/"
    origin = urlsplit(url)
    if origin.scheme != "http" or origin.hostname != "127.0.0.1":
        parser.error("Use http://127.0.0.1:PORT/")
    asyncio.run(main(url))
