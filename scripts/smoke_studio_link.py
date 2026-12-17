"""Run a real browser ↔ stdio MCP rehearsal without an exchange file or hardware.

Requires Python mcp, Playwright and Chrome, plus npm ci in this checkout.
Run python scripts/smoke_studio_link.py http://127.0.0.1:5264/ against a preview.
Pass the deployed GitHub Pages URL instead to test the public tab.
Set OA_AUDITION=1 for a measured palette round trip instead of wheel edits.
Set OA_SHOTS to save screenshots. The pairing code is never recorded.
"""
import argparse
import asyncio
import json
import os
import re
from pathlib import Path
from urllib.parse import urlsplit

from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client
from playwright.async_api import async_playwright, expect

SERVER = Path(__file__).resolve().parent / "mcp" / "server.mjs"
LAUNCHER = "http://127.0.0.1:5191/"
PAGES = "https://eric-rolph.github.io/open-ambilight/"
DESKTOP = {"width": 1520, "height": 965}


async def exercise(page, base, client):
    q = page.locator
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.set_default_timeout(15000)

    async def tool(name, /, *, reject=False, **arguments):
        result = await client.call_tool(name, arguments)
        if reject:
            assert result.isError, f"{name} unexpectedly succeeded"
            return
        if result.isError:
            raise AssertionError(f"{name} failed: {result.content[0].text[:220]}")
        return result.structuredContent

    async def await_link(state="linked", *, delivery=None, previous=None):
        # Do not log studio_link responses as waiting states contain credentials.
        async with asyncio.timeout(15):
            while True:
                info = await tool("studio_link")
                if (info["state"] == state and (previous is None or info["revision"] != previous)
                        and (delivery is None or info.get("lastDelivery", {}).get("state") == delivery)):
                    return info
                await asyncio.sleep(.1)

    async def export():
        # Downloads are only used as an independent, whole-show equality check.
        async with page.expect_download() as downloaded:
            await page.keyboard.press("Control+s")
        path = await (await downloaded.value).path()
        return json.loads(path.read_bytes())

    async def show_panel():
        if not await q("#sl-panel").is_visible():
            await q("#sa-link").click()
        await expect(q("#sl-panel")).to_be_visible()

    async def screenshot(name):
        if folder := os.environ.get("OA_SHOTS"):
            path = Path(folder)
            path.mkdir(parents=True, exist_ok=True)
            assert not await q("#sl-code").input_value()
            await page.screenshot(path=path / ("link-" + name + ".png"))

    async def preview_steps(text):
        await q("#sa-lines").fill(text)
        await q("#sa-review").click()
        await expect(q("#sa-apply")).to_be_enabled()

    async def submit(source, *ids, reject=False):
        return await tool("send_to_studio", revision=source["revision"], ids=list(ids), reject=reject)

    if base != PAGES and base != LAUNCHER:
        async def mirror(route):
            # Assets alone are mirrored. Chrome must handle all link traffic.
            await route.fulfill(response=await route.fetch(url=base + route.request.url[len(LAUNCHER):]))
        await page.route(LAUNCHER + "**", mirror)

    app = PAGES if base == PAGES else LAUNCHER
    await page.goto(app, wait_until="domcontentloaded")
    await expect(q("#status")).to_contain_text("400 fixtures", timeout=25000)
    original = await export()
    assert len(original["cues"]) == 32

    # A non-default source distinguishes a real tab snapshot from a fresh demo.
    await page.keyboard.press("Control+k")
    await preview_steps("show name Nightfall soundcheck")
    await q("#sa-apply").click()
    await expect(q("#dialog")).to_be_hidden()
    before = await export()
    assert before["name"] == "Nightfall soundcheck"

    await page.keyboard.press("Control+k")
    working = "cue 8 arc lock\ncue 7 layer 2 phrase key 3 level 68%"
    await preview_steps(working)
    await q("#sa-cue").select_option("6")
    await q("#sa-scrub").fill("0.15")
    await show_panel()
    await tool("inspect_show", reject=True)
    await screenshot("setup")
    invitation = await await_link("waiting")
    await q("#sl-code").fill(invitation["code"])
    # Typing the code alone must never send a show.
    assert (await tool("studio_link"))["state"] == "waiting"
    await q("#sl-share").click()
    await expect(q("#sl-status")).to_contain_text("Connected", timeout=20000)

    source = await tool("inspect_show")
    parent = source["sharedDraft"]
    assert source["canSend"] and source["selectionView"] == parent
    assert source["name"] == before["name"] and source["rig"]["fixtures"] == 400
    assert source["selection"]["cue"] == 7 and 30 < source["selection"]["time"] < 38
    assert (await tool("inspect_cue", id=parent, cue=8))["arc"]["locked"]
    assert (await tool("inspect_cue", id=parent, cue=7, layer=2))["selectedLayer"]["choreography"]["keys"][2]["level"] == .68
    print("Linked the edited source, selected cue and working draft.", flush=True)

    if os.environ.get("OA_AUDITION") == "1":
        # A fresh renderer tests a proposal on top of a shared working draft.
        args = dict(revision=source["revision"], parent=parent, intent="warmer",
                    palettes=["gold", "ember"], cameras=["front", "wide"])
        locked = await tool("propose_color", name="Held", cue=8, **args)
        assert locked["status"] == "locked" and "draft" not in locked
        offer = await tool("propose_color", name="Sunrise", cue=7, **args)
        assert offer["status"] == "met", offer["reason"]
        chosen = offer["palette"]
        assert offer["draft"]["lines"] == ["cue 7 arc palette " + chosen]
        assert offer["draft"]["sharedSteps"] == 2
        await submit(source, offer["draft"]["id"])
        preview = q("#sl-inbox [data-preview]").filter(has_text="Sunrise")
        await expect(preview).to_be_visible(timeout=15000)
        await expect(q("#sa-lines")).to_have_value(working)
        await preview.click()
        await await_link(delivery="previewed")
        proposal = working + "\n" + offer["line"]
        await expect(q("#sa-lines")).to_have_value(proposal)
        await q("#sa-restore").click()
        await expect(q("#sa-lines")).to_have_value(working)
        await q("#sa-redo").click()
        await expect(q("#sa-lines")).to_have_value(proposal)
        manual = "gold" if chosen == "ember" else "ember"
        await preview_steps(working + "\ncue 7 arc palette " + manual)
        await q("#sa-apply").click()
        await expect(q("#dialog")).to_be_hidden()
        await await_link("waiting")
        await tool("inspect_show", reject=True)
        saved = await export()
        assert saved["fixtures"] == before["fixtures"]
        assert [i+1 for i,c in enumerate(saved["cues"]) if c != before["cues"][i]] == [7,8]
        assert saved["cues"][6]["arc"]["palette"] == manual
        assert saved["cues"][6]["layers"][1]["choreography"]["keys"][2]["level"] == .68
        assert saved["cues"][7]["arc"]["locked"]
        await q("#undo").click()
        assert await export() == before
        await q("#redo").click()
        assert await export() == saved
        await q("#undo").click()
        await q("#undo").click()
        assert await export() == original
        assert not errors, errors
        print("MCP color proposal", chosen, "edited to", manual, "in Studio. Locks, keyframes, revocation and Undo passed.")
        return

    async def optics(origin, name, slot, speed, **options):
        data = await tool("propose_optics", revision=origin["revision"], parent=origin["sharedDraft"],
                          name=name, cue=7, fixture=1, through=4,
                          wheels=[{"key": "indexedGobo", "slot": slot, "direction": "reverse", "amount": speed}],
                          **options)
        if data:
            assert data["samples"][0]["changedFixtures"] == 4
            assert data["samples"][1]["changedBytes"] == 0
            return data["draft"]

    await optics(source, "Would cross lock", "2", 25, scope="track", reject=True)
    stars = await optics(source, "Star field", "2", 25)
    rings = await optics(source, "Nested rings", "7", 15)
    traces = [await tool("explain_output", id=which, time=31, fixture=1, attr="indexedGobo")
              for which in (parent, stars["id"], rings["id"])]
    assert all(trace["revision"] == source["revision"] and trace["cue"] == 7 for trace in traces)
    assert all([c["channel"] for c in trace["channels"]] == [32, 33, 34] for trace in traces)
    assert len({tuple(c["value"] for c in trace["channels"]) for trace in traces}) == 3
    assert traces[1]["source"]["value"] == "rivale-65:2@reverse25"
    assert traces[2]["source"]["value"] == "rivale-65:7@reverse15"
    assert stars["sharedSteps"] == 2 and stars["lines"] == ["cue 7 fixture 1-4 indexedgobo 2@reverse25 only"]
    amber = await tool("propose_edit", revision=source["revision"], parent=rings["id"], name="Amber rings",
                       lines=["cue 7 fixture 1-88 color #ff7210 only"])
    delivery = await submit(source, stars["id"], amber["id"])
    assert delivery["state"] == "queued"
    rows = q("#sl-inbox [data-preview]")
    await expect(rows).to_have_count(2, timeout=15000)
    await expect(q("#sl-status")).to_contain_text(re.compile("ready", re.IGNORECASE))
    assert (await await_link(delivery="received"))["lastDelivery"]["id"] == delivery["id"]
    await submit(source, stars["id"], reject=True)
    await expect(q("#sa-lines")).to_have_value(working)
    await rows.first.scroll_into_view_if_needed()
    await screenshot("inbox")
    await page.set_viewport_size({"width": 390, "height": 844})
    await rows.first.scroll_into_view_if_needed()
    assert await q("#sl-panel").evaluate("p => p.scrollWidth <= p.clientWidth + 1")
    assert await q(".sa-scroll").evaluate("p => p.scrollWidth <= p.clientWidth + 1")
    await screenshot("mobile")
    await page.set_viewport_size(DESKTOP)

    # Inspect both alternatives at a common timestamp without touching the editor.
    await q("#sl-inbox [data-compare]").first.click()
    await expect(q("#fr-title")).to_be_visible()
    await expect(q("#fr-go")).to_be_enabled(timeout=15000)
    frames = q("#fr-images")
    await expect(frames).to_have_attribute("aria-label", re.compile("Original versus Star field"))
    moment = await frames.get_attribute("data-time")
    await q("#fr-base").select_option(label="Amber rings")
    await expect(frames).to_have_attribute("aria-label", re.compile("Amber rings versus Star field"), timeout=15000)
    await expect(q("#fr-images canvas")).to_have_count(2)
    assert moment and await frames.get_attribute("data-time") == moment
    await q("#fr-modes [data-mode=pair]").click()
    # The 88-head amber override must visibly differ, not just relabel two canvases.
    changed = await q("#fr-change").inner_text()
    assert float(changed.split("%")[0]) > 10, changed
    print(f"Synchronized stage comparison at {moment}: {changed}.", flush=True)
    await screenshot("compare")
    await q("#fr-close").click()
    await expect(q("#sa-lines")).to_have_value(working)
    assert (await tool("studio_link"))["pending"]

    # Keeping alternatives locally is separate from previewing or applying one.
    await q("#sl-keep").click()
    await expect(q("#sa-transfer-status")).to_contain_text("Imported 2")
    shelf = q("#sa-shelf [data-load]")
    await expect(shelf).to_have_count(2)
    for name in ("Star field", "Amber rings"):
        await expect(shelf.filter(has_text=name)).to_be_enabled()
    await expect(q("#sa-lines")).to_have_value(working)
    await expect(rows).to_have_count(2)
    assert (await tool("studio_link"))["pending"]
    await screenshot("versions")
    if await q("#sa-shelf").is_visible():
        await q("#sa-versions").click()
    await show_panel()
    await q("#sl-dismiss").click()
    await await_link(delivery="dismissed")
    await expect(rows).to_have_count(0)
    await expect(q("#sa-lines")).to_have_value(working)
    await expect(shelf).to_have_count(2)
    print("Lock, review queue, mobile layout, two saved versions and dismissal passed.", flush=True)

    # An assistant must not displace a subsequent human edit, even by replaying
    # an earlier valid proposal. Only an explicit refresh republishes the tab.
    revised = working.replace("68%", "52%")
    await preview_steps(revised)
    await show_panel()
    await submit(source, stars["id"])
    await await_link(delivery="rejected")
    await expect(rows).to_have_count(0)
    await expect(q("#sa-lines")).to_have_value(revised)
    await q("#sl-refresh").click()
    await await_link(previous=source["revision"])
    updated = await tool("inspect_show")
    assert updated["sharedDraft"] != parent
    await submit(source, stars["id"], reject=True)
    await tool("review_changes", id=stars["id"], reject=True)
    second = await optics(updated, "Revised star field", "2", 25)
    assert second["sharedSteps"] == 2 and second["lines"] == stars["lines"]
    impact = await tool("compare_output", id=second["id"], against=updated["sharedDraft"],
                        times=[30, 31, 39], fixture=1)
    assert [s["changed"] for s in impact["samples"]] == [0, 12, 0]
    await submit(updated, second["id"])
    await expect(rows).to_have_count(1, timeout=15000)
    await expect(q("#sa-lines")).to_have_value(revised)
    await rows.filter(has_text="Revised star field").click()
    await await_link(delivery="previewed")
    proposal = revised + "\n" + second["lines"][0]
    await expect(q("#sa-lines")).to_have_value(proposal)
    await q("#sa-restore").click()
    await expect(q("#sa-lines")).to_have_value(revised)
    await q("#sa-redo").click()
    await expect(q("#sa-lines")).to_have_value(proposal)
    print("Rejected stale delivery and invalidated old revision. Compared 0 / 12 / 0 changed bytes.", flush=True)

    assert "2@reverse25" in proposal
    await preview_steps(proposal.replace("2@reverse25", "2@reverse18"))
    await q("#sa-apply").click()
    await expect(q("#dialog")).to_be_hidden()
    await await_link("waiting")
    await tool("inspect_show", reject=True)
    saved = await export()
    assert saved["name"] == before["name"]
    assert saved["fixtures"] == before["fixtures"] and saved.get("effects") == before.get("effects")
    assert [i + 1 for i, c in enumerate(saved["cues"]) if c != before["cues"][i]] == [7, 8]
    assert saved["cues"][7]["arc"]["locked"]
    assert saved["cues"][6]["layers"][1]["choreography"]["keys"][2]["level"] == .52
    for fixture in before["fixtures"][:4]:
        assert saved["cues"][6]["tracking"][fixture["id"]]["indexedGobo"]["value"] == "rivale-65:2@reverse18"
    await q("#undo").click()
    assert await export() == before
    await q("#redo").click()
    assert await export() == saved
    await q("#undo").click()
    await q("#undo").click()
    assert await export() == original
    print("Preview, draft Undo/Redo, human revision, Apply, revocation and exact show Undo/Redo passed.", flush=True)

    # Reuse the MCP process with a different rig and no private working draft.
    # Revoking while an option is waiting should clear the inbox without edits.
    await page.goto(app + "?show=strip", wait_until="domcontentloaded")
    await expect(q("#status")).to_contain_text("120 pixels")
    small = await export()
    await page.keyboard.press("Control+k")
    await show_panel()
    fresh = await await_link("waiting")
    assert fresh["code"] != invitation["code"]
    await q("#sl-code").fill(fresh["code"])
    await q("#sl-share").click()
    await expect(q("#sl-status")).to_contain_text("Connected")
    strip = await tool("inspect_show")
    assert strip["name"] == small["name"] and strip["rig"]["fixtures"] == 1
    assert strip["selectionView"] == "source" and not strip.get("sharedDraft")
    await tool("review_changes", id=second["id"], reject=True)
    dim = await tool("propose_edit", revision=strip["revision"], name="Home glow", lines=["master 43%"])
    await tool("explain_output", id=stars["id"], fixture=1, cell=1, attr="level", time=1, reject=True)
    final_pixel = await tool("explain_output", id=dim["id"], fixture=1, cell=120, attr="level", time=1)
    assert final_pixel["master"] == .43 and final_pixel["cell"] == 120
    assert [c["slot"] for c in final_pixel["channels"]] == [358, 359, 360]
    await submit(strip, dim["id"])
    await expect(rows).to_have_count(1, timeout=15000)
    await q("#sl-disconnect").click()
    await await_link("waiting")
    await expect(rows).to_have_count(0)
    await tool("inspect_show", reject=True)
    await q("#sa-cancel").click()
    assert await export() == small
    assert not errors, errors
    print("Re-paired a 120-pixel strip and disconnected mid-review. No changes or old drafts leaked.")


async def main(base):
    async with async_playwright() as pw:
        browser = await pw.chromium.launch(channel="chrome", headless=True, args=["--mute-audio"])
        try:
            context = await browser.new_context(viewport=DESKTOP, service_workers="block", reduced_motion="reduce")
            # Only this test context gets the browser's local-network prompt grant.
            origin = "https://eric-rolph.github.io" if base == PAGES else LAUNCHER.rstrip("/")
            await context.grant_permissions(["local-network-access"], origin=origin)
            page = await context.new_page()
            flags = ["--render"] if os.environ.get("OA_AUDITION") == "1" else []
            params = StdioServerParameters(command="node", args=[str(SERVER), "--studio", *flags])
            async with stdio_client(params) as (reader, writer), ClientSession(reader, writer) as client:
                await client.initialize()
                await exercise(page, base, client)
        finally:
            await browser.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("url", help="Loopback preview or the Open Ambilight Pages deployment")
    url = parser.parse_args().url.rstrip("/") + "/"
    origin = urlsplit(url)
    if url != PAGES and not (origin.scheme == "http" and origin.hostname == "127.0.0.1"):
        parser.error(f"Use http://127.0.0.1:PORT/ or {PAGES}")
    asyncio.run(main(url))
