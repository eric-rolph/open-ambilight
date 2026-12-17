"""Run a real browser ↔ stdio MCP rehearsal without an exchange file or hardware.

Requires Python mcp, Playwright and Chrome, plus npm ci in this checkout.
Run python scripts/smoke_studio_link.py http://127.0.0.1:5264/ against a preview.
Pass the deployed GitHub Pages URL instead to test the public tab.
Set OA_AUDITION=1 for a measured palette round trip instead of wheel edits.
Set OA_SUBSTITUTION=1 for a muted factory-mode proposal and isolated stage review.
Set OA_ARTIST=1 for a single-share artist preference and anonymous MCP replay.
Set OA_SCOPE=1 for a Studio-selected cue and fields, restricted MCP and human revision.
Set OA_SHOTS to save screenshots. The pairing code is never recorded.
"""
import argparse
import asyncio
import json
import os
import re
from collections import Counter
from copy import deepcopy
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
    ordered = os.environ.get("OA_SCOPE") == "1"
    artist = not ordered and os.environ.get("OA_ARTIST") == "1"
    if artist:
        # Capture through the real editor in a separate project. No fixture IDs,
        # artist names, credentials or source copies are written to the test log.
        await page.goto(app + "?show=equipment&tab=score", wait_until="domcontentloaded")
        await expect(q("#eq-graph button")).to_have_count(32, timeout=60000)
        await q("#eq-graph button").nth(6).click()
        await q("#eq-palette").select_option("jade")
        await expect(q("#eq-pin")).to_be_checked()
        await q("#eq-artists").click()
        private_name = "Example profile 4526"
        await q("#ar-name").fill(private_name)
        await q("#ar-create").click()
        await q("#ar-add").click()
        await q("#ar-save").click()
        async with page.expect_download() as downloaded:
            await q("#ar-export").click()
        expected = json.loads((await (await downloaded.value).path()).read_bytes())
        assert set(expected) == {"format", "samples"} and expected["format"] == "open-ambilight/artist/1"
        assert len(expected["samples"]) == 1 and expected["samples"][0]["edits"] == {"palette": "jade"}
        await q("#ar-close").click()
        shares = []

        def observe(request):
            if request.method == "POST" and urlsplit(request.url).path == "/studio/share":
                snapshot = request.post_data_json["snapshot"]
                shares.append((snapshot.get("artist", "absent"), private_name in json.dumps(snapshot)))

        page.on("request", observe)
    await page.goto(app, wait_until="domcontentloaded")
    await expect(q("#status")).to_contain_text("400 fixtures", timeout=25000)
    if ordered:
        # Synthetic Firebreak-compatible example with all nine fields. This
        # browser context is disposable. Never copy the operator's library.
        private_name = "Private rehearsal"
        sample = dict(air=31, attacks=90, bass=54, contrast=77, energy=64, live=False,
                      rise=29, role="impact", surface="matrix", target=87, tone=26,
                      edits=dict(backing="jade", level=-13, motion=-20, optic="fan", palette="orchid",
                                 pattern="orbit", pixelLevel=-14, shape="echo", width=-20))
        expected = dict(format="open-ambilight/artist/1", samples=[sample])
        order = dict(cues=[23], fields=["pattern", "optic"], surface="matrix", replacePixels=False)
        shares = []
        leaked = []

        def inspect_request(request):
            if request.method != "POST":
                return
            if private_name in (request.post_data or ""):
                leaked.append(True)
            if urlsplit(request.url).path == "/studio/share":
                snapshot = request.post_data_json["snapshot"]
                shares.append((snapshot.get("artist"), snapshot.get("artistOrder")))

        page.on("request", inspect_request)
        await page.evaluate(
            "rows => localStorage.setItem('open-ambilight-artist-library-v1', JSON.stringify(rows))",
            [dict(name=private_name, samples=[sample])],
        )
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
    substitution = not ordered and os.environ.get("OA_SUBSTITUTION") == "1"
    if substitution:
        working += "\ncue 7 fixture 1-4 indexedgobo 2@reverse25 only"
    await preview_steps(working)
    await q("#sa-cue").select_option("6")
    await q("#sa-scrub").fill("0.15")
    await show_panel()
    await tool("inspect_show", reject=True)
    await screenshot("setup")
    if artist:
        choice = q("#sl-artist")
        await expect(choice).to_have_value("")
        await choice.select_option(label=private_name)
        await q("#sl-collapse").click()
        await show_panel()
        await expect(choice).to_have_value("")
        # A failed attempt also consumes the opt-in.
        await choice.select_option(label=private_name)
        await q("#sl-share").click()
        await expect(choice).to_have_value("")
        assert not shares
        await choice.select_option(label=private_name)
    if ordered:
        choice = q("#sl-artist")
        await expect(choice).to_have_value("")
        await expect(choice.locator('option[value="example"]')).to_have_text("Nightfall Orchid (example)")
        await choice.select_option(label=private_name)
        await q("#sl-scope").click()
        dialog = q("#artist-request")
        accept = q("#aq-accept")
        await expect(dialog).to_be_visible()
        await q("#aq-clear-cues").click()
        await expect(accept).to_be_disabled()
        await q("[data-aq-cue='23']").check()
        await q("#aq-clear-fields").click()
        await expect(accept).to_be_disabled()
        await q("[data-aq-field='pattern']").check()
        await q("[data-aq-field='optic']").check()
        await expect(accept).to_be_enabled()
        for text in ["168", "24", "Orbit"]:
            await expect(q("#aq-review")).to_contain_text(text)
        for size, label in [(DESKTOP, "desktop"), ({"width": 390, "height": 844}, "phone")]:
            await page.set_viewport_size(size)
            await q("#aq-review").scroll_into_view_if_needed()
            assert await dialog.evaluate('''el => {
              const box = el.getBoundingClientRect();
              return box.left >= -1 && box.right <= innerWidth + 1 &&
                box.top >= -1 && box.bottom <= innerHeight + 1 && el.scrollWidth <= el.clientWidth + 1;
            }'''), size
            await screenshot("order-" + label)
        await page.set_viewport_size(DESKTOP)
        await accept.click()
        await expect(dialog).to_be_hidden()
        await expect(q("#sl-scope-summary")).to_contain_text("23")
        await q("#sl-code").fill("bad")
        await q("#sl-share").click()
        await expect(q("#sl-open")).to_be_visible()
        await expect(q("#sl-share")).to_be_disabled()
        await q("#sl-code").press("Enter")
        await expect(q("#sl-status")).to_contain_text("explicitly allow")
        await q("#sl-open").check()
        await expect(q("#sl-share")).to_be_enabled()
        await choice.select_option("1")
        await expect(q("#sl-open")).not_to_be_checked()
        await q("#sl-scope").click()
        await q("#aq-clear-cues").click()
        await q('[data-aq-cue="23"]').check()
        await q("#aq-clear-fields").click()
        for field in ("pattern", "optic"):
            await q('[data-aq-field="' + field + '"]').check()
        await accept.click()
        await expect(q("#sl-open")).to_be_hidden()
        assert not shares and not leaked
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

    if ordered:
        await expect(choice).to_have_value("")
        assert shares == [(expected, order)] and not leaked
        assert source["artistOrder"] == order and source["artist"] == {"shared": True, "examples": 1}
        assert private_name not in json.dumps(source)
        args = dict(revision=source["revision"], name="Firebreak focus", useShared=True)
        await tool("propose_artist", **args, cues=[7, 23], lighting=True, replacePixels=True, reject=True)
        await tool("propose_edit", revision=source["revision"], name="Other",
                   parent=parent, lines=["cue 7 arc jade"], reject=True)
        await tool("capture_artist", revision=source["revision"], id=parent, approved=True,
                   cues=[7], reject=True)
        assert len((await tool("inspect_show"))["drafts"]) == 1
        result = await tool("propose_artist", **args)
        assert result["artistOrder"] == order
        assert [(c["cue"], c["field"], c["after"]) for c in result["changes"]] == [
            (23, "pattern", "orbit"), (23, "optic", "fan")
        ]
        assert [(o["applied"], o["restore"]) for o in result["optics"]] == [(168, 24)]
        offer = result["proposal"]
        line = "cue 23 design artist matrix pattern orbit optic fan"
        assert offer["lines"] == [line] and offer["sharedSteps"] == 2
        assert private_name not in json.dumps(result)
        await submit(source, offer["id"])
        received = q("#sl-inbox [data-preview]")
        await expect(received).to_have_count(1, timeout=15000)
        await expect(q("#sa-lines")).to_have_value(working)
        await screenshot("order-inbox")
        await received.click()
        await await_link(delivery="previewed")
        draft = working + "\n" + line
        await expect(q("#sa-lines")).to_have_value(draft)
        await q('[data-design-step="2"]').click()
        await expect(q("#dd-cue")).to_have_value("22")
        await expect(q("#dd-optic")).to_have_value("fan")
        await q("#dd-optic").select_option("texture")
        await expect(q("#dd-stage")).to_be_enabled()
        await screenshot("order-revised")
        await q("#dd-stage").click()
        revised = draft.replace("optic fan", "optic texture")
        await expect(q("#sa-lines")).to_have_value(revised)
        await q("#sa-restore").click()
        await expect(q("#sa-lines")).to_have_value(draft)
        await q("#sa-redo").click()
        await expect(q("#sa-lines")).to_have_value(revised)
        await q("#sa-apply").click()
        await expect(q("#dialog")).to_be_hidden()
        fresh = await await_link("waiting")
        await tool("inspect_show", reject=True)
        saved = await export()
        assert saved["fixtures"] == before["fixtures"]
        assert saved.get("effects") == before.get("effects")
        assert [i+1 for i, c in enumerate(saved["cues"]) if c != before["cues"][i]] == [7, 8, 23, 24]
        assert saved["cues"][7]["arc"]["locked"]
        assert saved["cues"][6]["layers"][1]["choreography"]["keys"][2]["level"] == .68
        cue, old = saved["cues"][22], before["cues"][22]
        assert cue["pixels"] == dict(target="matrix", pattern="orbit", palette="source", level=75,
                                     speed=75, detail=4, response=50)
        assert cue["pixelTracks"] == [old["pixels"]]
        assert cue["arc"] == {**old["arc"], "reason": cue["arc"]["reason"]}
        assert cue["arc"]["reason"].startswith("Artist direction")
        assert len(cue["tracking"]) == 168
        assert Counter(k for row in cue["tracking"].values() for k in row) == {
            "indexedGobo": 96, "fixedGobo": 48, "secondGobo": 24
        }
        restored = deepcopy(before["cues"][23])
        for fixture, row in cue["tracking"].items():
            for lane, move in row.items():
                assert move["kind"] == "move" and move["owner"] == "assistant"
                prior = restored["tracking"].setdefault(fixture, {})
                assert lane not in prior
                prior[lane] = dict(kind="restore", owner="assistant", value=None)
        assert saved["cues"][23] == restored
        await q("#undo").click()
        assert await export() == before
        await q("#redo").click()
        assert await export() == saved
        await q("#undo").click()
        assert await export() == before

        # Reopening must not silently share either the artist or the order.
        await page.keyboard.press("Control+k")
        await show_panel()
        await expect(choice).to_have_value("")
        await q("#sl-code").fill(fresh["code"])
        await q("#sl-share").click()
        await expect(q("#sl-status")).to_contain_text("Connected", timeout=20000)
        refreshed = await tool("inspect_show")
        assert shares == [(expected, order), (None, None)] and not leaked
        assert "artistOrder" not in refreshed and refreshed["artist"] == {"shared": False, "examples": 0}
        await tool("propose_artist", **args, reject=True)
        await q("#sl-disconnect").click()
        await await_link("waiting")
        await q("#sa-cancel").click()
        await expect(q("#dialog")).to_be_hidden()
        assert await export() == before and not errors, errors
        print("Studio request passed on desktop and phone. Restricted proposal, 168 gobo restores, exact undo and reset.")
        return

    if artist:
        await expect(choice).to_have_value("")
        await expect(q("#sl-artist-state")).to_contain_text("1 artist example")
        assert shares == [(expected, False)]
        assert source["artist"] == {"shared": True, "examples": 1}
        args = dict(name="Later impact", cues=[8, 12], useShared=True)
        offer = await tool("propose_artist", revision=source["revision"], parent=parent, **args)
        assert [(c["cue"], c["field"], c["after"]) for c in offer["changes"]] == [(12, "palette", "jade")]
        assert offer["skipped"][0]["cue"] == 8
        proposed = offer["proposal"]["id"]
        assert (await tool("inspect_cue", id=proposed, cue=12))["arc"]["palette"] == "jade"
        assert (await tool("inspect_cue", id=proposed, cue=8))["arc"]["locked"]
        await choice.select_option(label=private_name)
        await submit(source, proposed)
        await expect(q("#sl-inbox [data-preview]")).to_be_visible()
        await expect(choice).to_be_hidden()
        await expect(choice).to_have_value("")
        await q("#sl-dismiss").click()
        await await_link(delivery="dismissed")
        await expect(q("#sa-lines")).to_have_value(working)
        await q("#sl-refresh").click()
        await await_link(previous=source["revision"])
        refreshed = await tool("inspect_show")
        assert shares == [(expected, False), ("absent", False)]
        assert refreshed["artist"] == {"shared": False, "examples": 0}
        await expect(q("#sl-artist-state")).to_contain_text("preferences off")
        await tool("propose_artist", revision=refreshed["revision"], reject=True, **args)
        await choice.select_option(label=private_name)
        await q("#sl-disconnect").click()
        await expect(choice).to_have_value("")
        await await_link("waiting")
        await tool("inspect_show", reject=True)
        await q("#sa-cancel").click()
        await expect(q("#dialog")).to_be_hidden()
        assert await export() == before
        assert not errors, errors
        print("Anonymous artist share, cue 12 proposal, lock, inbox, refresh off and exact source preservation passed.")
        return

    if substitution:
        # The shared parent has an operator-authored wheel move. The proposal
        # must translate that exact detent rather than score a fresh demo.
        request = dict(revision=source["revision"], parent=parent, selection="1-4", time=31.005045)
        blocked = await tool("propose_substitution", name="Wrong product", key="jdc1-easy-11", **request)
        assert blocked["review"]["status"] == "blocked" and "draft" not in blocked and "sample" not in blocked
        offer = await tool("propose_substitution", name="Rivale compact", key="rivale-42", **request)
        review, sample, draft = offer["review"], offer["sample"], offer["draft"]
        assert review["status"] == "ready" and review["changed"] == 4
        assert (review["beforeChannels"], review["afterChannels"]) == (260, 168)
        assert sample["cue"] == 7 and sample["history"]["frames"] == 33 and sample["active"] == 4
        assert sample["reduced"] and not sample["missingDrives"]
        wheels = [r for r in sample["rows"] if r["control"] == "indexedGobo"]
        assert [r["fixture"] for r in wheels] == [1, 2, 3, 4]
        for row in wheels:
            old, new = row["before"], row["after"]
            assert old["detent"]["token"] == "rivale-65:2@reverse25"
            assert new["detent"]["token"] == "rivale-42:2@reverse25"
            assert old["detent"]["identity"] == new["detent"]["identity"]
            assert [b["value"] for b in old["bytes"]] == [b["value"] for b in new["bytes"]]
            assert [b["slot"] for b in new["bytes"]] == [21, 22, 23]
        assert draft["confirmation"] and draft["sharedSteps"] == 3
        assert draft["lines"] == ["fixtures 1-4 substitute rivale-42"]
        delivery = await submit(source, draft["id"])
        assert delivery["state"] == "queued"
        preview = q("#sl-inbox [data-preview]").filter(has_text="Rivale compact")
        await expect(preview).to_be_visible()
        assert (await await_link(delivery="received"))["lastDelivery"]["id"] == delivery["id"]
        await expect(q("#sa-lines")).to_have_value(working)
        await preview.click()
        assert (await await_link(delivery="previewed"))["lastDelivery"]["id"] == delivery["id"]
        proposal = working + "\n" + draft["lines"][0]
        await expect(q("#sa-lines")).to_have_value(proposal)
        await expect(q("#sa-review-area")).to_contain_text("replacements muted")
        await expect(q("#sa-ack")).not_to_be_checked()
        await expect(q("#sa-apply")).to_be_disabled()
        await q("#sa-restore").click()
        await expect(q("#sa-lines")).to_have_value(working)
        await q("#sa-redo").click()
        await expect(q("#sa-lines")).to_have_value(proposal)

        # Rehearsing a privately enabled copy must never grant Apply consent.
        await q("#sa-mode-review").click()
        await expect(q("#md-selection")).to_have_value("1-4")
        await expect(q("[data-mode-key=rivale-42]")).to_have_attribute("aria-pressed", "true")
        # Reproduce the requested MCP tick from the desk instead of relying on
        # the tab's prior scrub position or the default time of an imported draft.
        await q("#md-cue").select_option("7")
        await expect(q("#md-frames")).to_be_enabled(timeout=30000)
        await expect(q("#md-stage")).to_be_enabled()
        await q("#md-channels").click()
        await expect(q("#md-sheet")).to_contain_text("33 frames at 40 Hz")
        await expect(q("#md-sheet")).to_contain_text("rivale-65:2@reverse25")
        await expect(q("#md-sheet")).to_contain_text("rivale-42:2@reverse25")
        await screenshot("mode-review")
        await q("#md-frames").click()
        await expect(q("#fr-go")).to_be_enabled(timeout=30000)
        await expect(q("#fr-go")).to_contain_text("Back to modes")
        await expect(q("#fr-images")).to_have_attribute("aria-label", re.compile("versus Simulated"))
        await expect(q("#fr-images canvas")).to_have_count(2)
        await expect(q("#fr-history")).to_contain_text("33 frames at 40 Hz")
        await screenshot("mode-stage")
        await q("#fr-close").click()
        await q("#md-close").click()
        await expect(q("#sa-lines")).to_have_value(proposal)
        await expect(q("#sa-apply")).to_be_disabled()
        await expect(q("#sa-ack")).not_to_be_checked()
        await q("#sa-ack").check()
        await expect(q("#sa-apply")).to_be_enabled()
        await q("#sa-apply").click()
        await expect(q("#dialog")).to_be_hidden()
        await await_link("waiting")
        await tool("inspect_show", reject=True)
        saved = await export()
        assert saved["fixtures"][4:] == before["fixtures"][4:]
        for old, new in zip(before["fixtures"][:4], saved["fixtures"][:4], strict=True):
            assert old["enabled"] and not new["enabled"]
            assert old["personality"]["catalog"] == "rivale-65"
            assert new["personality"]["catalog"] == "rivale-42"
            assert new == {**old, "enabled": False, "personality": new["personality"]}
            fid = old["id"]
            assert saved["cues"][6]["tracking"][fid]["indexedGobo"]["value"] == "rivale-42:2@reverse25"
            assert saved["cues"][7]["tracking"][fid]["indexedGobo"]["kind"] == "restore"
            for prior, current in zip(before["cues"], saved["cues"], strict=True):
                for attr, move in prior.get("tracking", {}).get(fid, {}).items():
                    token = move.get("value")
                    if isinstance(token, str) and token.startswith("rivale-65:"):
                        assert current["tracking"][fid][attr] == {**move, "value": token.replace("rivale-65:", "rivale-42:")}
        assert saved["cues"][7]["arc"]["locked"]
        assert saved["cues"][6]["layers"][1]["choreography"]["keys"][2]["level"] == .68
        await q("#undo").click()
        assert await export() == before
        await q("#redo").click()
        assert await export() == saved
        await q("#undo").click()
        await q("#undo").click()
        assert await export() == original
        assert not errors, errors
        print("MCP substitution received and reviewed. Four muted heads, translated wheels, consent, revocation and Undo passed.")
        return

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
