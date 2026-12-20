# Rehearse with an MCP assistant

Start with [Nightfall Showcase](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=showcase). Ask an assistant connected to the local server to do something specific.

> Inspect the first drop and the motion keys on layer 2. Make a cool version and a warm version. Change key 3 to 35% in one and 60% in the other. Check the accent, the lead-in and the next cue. Tell me what the fixtures can actually do. Save both versions together for me to review.

For a [linked tab](#link-an-open-studio-tab), ask the assistant to send the versions directly. For a review file, press **Ctrl+K** or **Cmd+K**, choose the **Open** folder in Show assistant, and select the returned `.versions.json`. Click the first name. Pause the preview, then use the selector under the stage to hear or see the other look at the same position. Check **Original**, **Proposed**, **Output check** and the warnings. Edit any step or adjust the motion key. **Apply changes** makes one undoable edit. **Cancel** leaves the show alone.

## Reuse artist preferences

In Production score, adjust a cue to pin your edit. Open **Artist profiles**, enter a name, choose **New**, select the pinned examples and use **Add selected edits**. Check the examples before **Save profile**. The library stays in this browser. Export a JSON copy to transfer selected musical measurements and preferences without the profile name, recording, project labels or fixture IDs.

Select a saved profile in the Studio link panel immediately before sharing. This choice applies to one snapshot. Check `inspect_show.artist` for the count. Share again without a profile or disconnect to stop further use in this session. A client may retain results it has already received.

> Use the shared preferences on the next two impacts. Explain which examples fit, leave the opening alone and send a version for review.

For a fixed selection, see [Limit a paired proposal](#limit-a-paired-proposal). The following options apply to open proposals.

Clients that support MCP prompts can choose `reuse_artist` and enter the brief. The prompt explains the controls to the model. Confirm the chosen cues and fields before accepting the proposal. In particular, keeping the lighting unchanged requires `lighting: false`.

Call `propose_artist` with the revision, a name and `useShared: true`. Optionally specify a parent and up to 48 one-based cue numbers. Omit cues for the whole song. Check `changes`, `skipped`, `unsupported` and the omission counts. Match strength measures similarity and agreement. It is not a probability. Review the full proposal with `review_changes`. A null proposal leaves all drafts alone. To compare different treatments, branch from the same unpersonalized draft.

Only with explicit operator approval, call `capture_artist` with the revision, draft ID, chosen cues and `approved: true`. Use `against` to isolate corrections relative to an earlier draft. Pass the returned `profile` to `propose_artist` instead of `useShared`. The confirmation is a client assertion. The server does not write a library or infer consent from an accepted proposal.

Both tools use palette, envelope, level, motion and width by default. Set `lighting` to false to leave those five controls alone. Opt into `surface` (matrix or strip) and `optics` independently on each call. A profile can carry nine controls. No preference includes effect triggers or hardware commands.

## Direct pixels and optics together

Start with `inspect_show.artistTools` for available surfaces, optical capacity and previously personalized cues. Actual eligibility depends on routing, cue protections and existing playback owners. Use `propose_edit` with commands like these, or select the same controls in the Show assistant.

```text
cue 7 design matrix pattern orbit backing jade pixels 61 optic fan
cue 12-13 design optic texture | optic halo
cue 23 design strip replace backing contrast pixels 80
```

A range can repeat one design or use one per cue separated by `|`. Keep adjacent optical changes together. Move or remove cues before programming their designs. The planner rejects later steps that move a target or erase its wheel restoration. The compiler selects compatible wheels on the destination rig, respects reservations and restores previous tracking after the passage. Choose `texture`, `fan`, `halo` or `clear`. The last choice opens available wheels for that cue. Omit the optic to keep tracking.

Use `follow` for a linked backing or `contrast` for a complementary swatch resolved from the final cue palette. Pixel levels run from 1 to 100. To change a programmed surface, explicitly allow replacement with `replace` or `replacePixels: true` on `propose_artist`. Individual bank overrides stay intact. A lit shared surface needs at least one eligible receiver.

For an approved correction on cue 7, pass `surface: "matrix"` and `optics: true` to both artist tools. Capture recognizes a named optic only when the complete generated instructions and restoration match. Review `optics` for counts of applied, held and unavailable fixtures and any restore cue. Check `omittedOptics` on large results. Generated steps include the word `artist` to prevent compounding a correction on a repeated pass. Inspect or branch from the source to try a different direction.

## Link an open Studio tab

Use this when the next cue depends on the current selection, unpublished work or the Director's analysis. You choose which snapshot to share and which proposals to keep. Playback and device output stay under operator control.

### Set up once

Use Node 22, run `npm ci` in your Open Ambilight checkout, then register the following local server with your MCP client. Change the path to match the checkout. Use the [Antigravity MCP guide](https://antigravity.google/docs/mcp/) for client setup. Omit `--render` to skip Chrome-based picture tools. You can still compare proposals inside Studio.

```json
{
  "mcpServers": {
    "ambilight-studio": {
      "command": "node",
      "args": [
        "C:/projects/open-ambilight/scripts/mcp/server.mjs",
        "--studio", "--render"
      ]
    }
  }
}
```

### Share a cue

1. Open [Studio](https://eric-rolph.github.io/open-ambilight/) or the local Studio launcher at `http://127.0.0.1:5191/` on the same computer. Select the passage, then press **Ctrl+K** or **Cmd+K**. Preview any unfinished steps.
2. Ask your assistant, “Call `studio_link` and give me the one-time code. Wait for me to share.” Open **MCP** in Show assistant, paste the code and choose **Share snapshot**. If the browser prompts for local network access, check the site and the running server before allowing it. Each invitation lasts five minutes. Only use a code from a client you trust.
3. Ask for an edit. Try this with Nightfall Showcase.

   > Inspect cue 7 and the actual wheel choices on fixtures 1 through 4. Preserve my draft and cue 8. Make two named versions with a slowly turning star field and nested rings, cue 7 only. Check the inserts and simulated channel differences at 30, 31 and 39 seconds. Send both to Studio for comparison.

4. Open the steps under each proposal. Use the split view button to compare the working look with the alternative at the same instant. **Save versions** keeps the batch on this device without changing the draft. **Dismiss all** clears the inbox. **Preview** loads one option into the ordinary editor and clears the other offers from the inbox.
5. Change any step, check **Original**, **Proposed** and **Output check**, then use **Apply changes** to keep one undoable edit. Draft Undo returns to your previous preview. If you want another pass, choose **Share latest** before applying. Closing Show assistant disconnects.

**What is shared.** The browser sends the source show, current selection, previewed steps and any available Director sections and musical profile to the local server. A complete show can contain names, patch addresses, geometry, timing and recorded analysis. The Director map includes the song clock and excludes raw audio. Nightfall uses its bundled analysis.

For custom hits or separated instruments, check **Include scoring analysis this time** to share hit timing and strengths, available stem levels, beats, structure and the recording fingerprint with the local server. The Director map is limited to 1 MiB. Without that permission, Studio keeps those details private and blocks whole-show and section rescoring through the link. Other edits remain available. When an older saved rescore lacks the matching analysis fingerprint, review the original steps in Studio before saving a fresh version.

**Include Output check analysis this time** optionally adds the current signal, sensitivity and, for a local recording, a time series of frequency bins (up to 16 MiB decoded). Treat that derived data as sensitive. Both analysis checkboxes reset after sharing. Share again with the option off to replace the snapshot. The client can forward tool results or images to its provider. Disconnecting cannot retract results a client already received. Keep confidential projects on trusted local systems.

**Session limits.** One tab per server. The server listens only on IPv4 loopback in this mode. The site never launches it. The code goes in a masked field, never in a URL. A tab that stops checking in for 75 seconds loses the link. Use **Disconnect** or `disconnect_studio` to revoke it sooner. Request a new code after disconnect. Use [file exchange](#connect-a-client) if your browser blocks local connections. Do not combine `--studio` with `--show`, `--versions` or `--out`.

### Limit a paired proposal

In **Show assistant → MCP**, select a profile or the built-in **Nightfall Orchid (example)**. Before sharing, open **Choose cues & fields**. Follow the [Firebreak exercise](show-assistant.md#artist-profiles) to compare a look. Choose **Set limits**, read the summary, then **Share snapshot**. Setting limits on its own sends nothing. The snapshot still contains the full show and all examples of this one profile, including edits to fields outside your selection. The controls constrain edits, not what the client can inspect.

1. Call `inspect_show`. If `artistOrder` exists, show the selected cues, fields, pixel surface and replacement policy to the operator. Check for differences with the brief. Call `check_artist_brief` with the current `revision` and the literal English `brief`. It compares cue numbers, common control names, pixel permissions and a few numeric directions. Pause on `conflict` or `clarify`. A `review` response still needs human judgment. Clients that support prompts can request `review_artist_brief` with the same arguments for a separate model check. A model can miss conflicts. Check explicit cue numbers and restrictions yourself and ask the operator about any disagreement.
2. For a matching request, call `propose_artist` with exactly `revision`, a short `name` (1–48 characters) and `useShared: true`. The server automatically extends the shared draft. Omit the parent, profile, cues and all other overrides. Generic proposals and learning new examples are disabled on this revision.
3. Read the proposed edits, skipped cues and restoration counts. Compare simulated output and rendered frames when available. If there are no eligible edits, explain why. Otherwise use `send_to_studio` with the current revision and exactly one draft ID. Studio independently replays the original prefix and checks the selection, commands and resulting show before offering a preview. The operator can revise the proposal in Studio.
4. For another pass, select a profile and set limits again. Profile sharing and audio analysis are one-time choices. Within the same assistant session, sharing again after a restricted request requires new limits or explicitly allowing other proposals. Closing Show assistant ends the session. Starting a fresh session defaults to open proposals with preferences and extra analysis off.

### Client behavior

- Call `inspect_show` after each share. `selection` is the playhead and target at sharing time. For open proposals, if `sharedDraft` exists, use that ID to inspect the preview, as `parent` to extend it, and as `against` for comparisons. Omitting the parent starts from the source. Studio marks those alternatives as replacements. Shared step text stays hidden from the model, though resulting changes are inspectable.
- Review each draft, then call `send_to_studio` with the current `revision` and an array of new draft IDs in `ids`. One batch can be outstanding. Read `lastDelivery` through `studio_link`. A preview records no approval. Studio validates every proposal against the source before offering any of them.
- Editing locally makes incoming work stale. **Share latest** replaces the entire remote session, including pending drafts, and rotates its revision even for identical shows. Keep wanted versions first. A shared draft takes one of the twelve in-memory slots. Limits are 16 MiB per show, 1 MiB of separate section analysis and 2 MiB per transfer of steps.
- Applying a change, running a live show, releasing locks, replacing the project and operating physical effects are outside this link. For a new production, start with a Studio template or import your rig and share it.

## Explain a simulated channel

Ask the assistant to check the decision before changing the cue.

> At 31 seconds, explain fixture 1's indexed gobo. Which cue or playback supplies the value? Propose a nested triangle rotating forward at 35% for that cue only. Compare the simulated selector and drive bytes, then check that the prior look returns in cue 8.

Call `explain_output` on the source, then repeat with the proposed draft's `id`. Use `inspect_fixtures` first if the patch changed. Fixture numbers are local to each version. This works with or without a linked tab or Chrome renderer.

```json
{ "fixture": 1, "attr": "indexedGobo", "time": 31 }
```

For a strip, try `{"fixture":1,"cell":2,"attr":"color","time":2.5}`. The optional `slot` is a one-based offset inside that fixture. A requested byte marked `related: false` is extra context. Do not assume a control exists because the stage can draw it.

- Read `source.rows`, `previous` and `transition` for the programmed target and its fade. Read `claimSummary` and `contributingSlots` for tracked playback ownership before gain. Check the separate layer mix, master, mute state and final channels. More than one playback may contribute.
- Use `claims` for priority, source step, release, protection, before and after values and the reason for each result. Continue at `nextStart` for more than 25 claims. The mix uses all playbacks on every page.
- Use `propose_edit` for the specific cue or playback step and inspect the new ID. Check surrounding times and nearby emitters. Let the operator decide whether to keep the draft.

Whole-show and section scores require the same source show and music analysis, including hit timing and any instrument study. The version file stores only a digest of that analysis. Reopen the same Director analysis to accept those versions. Earlier scored drafts without this digest, including whole-show scores that checked only alignment, need manual review from their steps. Other commands retain the existing version format.

By default the player seeks directly to one instant, including recorded playback actions. A verified Nightfall show uses its measured analysis. Other projects use their beat clock unless you share the active signal. Include `replayFrom` to reconstruct earlier frames. The [Studio inspector](show-assistant.md#explain-output) can open the same kind of comparison from an Output check peak.

## Rehearse a fixture substitution

Start with `inspect_fixtures`. For Nightfall Showcase, send `inspect_modes` with `{"selection":"1-4"}`. Use the working draft's `id` when present. The catalog identifies candidates by checking the first unit that would change. Supply `key` for the full patch and programming check. Include a time in seconds for a rehearsal.

If the operator gives a slot budget or precision requirement, include the limits on **both** inspection and proposal. Omit the key at first to search all factory modes. For example, `{"selection":"1-4","maxSlots":168,"keepFine":false}` asks for a single mode that uses at most 168 slots across all four fixtures. `keepFine:true` excludes any loss of mapped fine controls. Use `keepFine:false` alone to look for the smallest eligible mode without a hard budget.

Follow `decision`. Only `substitute` calls for a proposal. A `keep` result favors the current mode. A `decline` result means no single factory mode meets all requirements for this selection. Discuss the constraints with the operator before trying different limits. The ranking favors fewer slots, then fewer changes, then fewer fine-control losses. The engine checks supplied limits again when drafting. It cannot infer missing requirements from your conversation.

To inspect one candidate, use a request like the following.

```json
{"selection":"1-4","key":"rivale-42","time":31}
```

- Review lost controls, fine resolution, wheel positions, occupied slots and recipe or calibration warnings. `review.program.coverage` counts stored wheel positions and the additional cue or step values they supply through tracking. Up to 12 examples include ranges, owners, protection and corresponding factory positions. These are stored instructions. A playback or a recorded gesture may override them. An unchanged start address can still have different channel functions. A blocked or unchanged request produces no draft.
- For more controls, pass `sample.nextStart` as `start`. Filter with `fixture` to see one changing fixture. Time snaps to the nearest 40 Hz player tick inside this cue. The sample uses the preceding enabled states in an isolated player. The actual proposal mutes changed fixtures.
- To request an editable proposal use `propose_substitution` with the same selection, key and time, plus `revision` from `inspect_show`, a new `name` and optional `parent` instead of `id`. Inspect the draft and hand it back for review. The manual factory reset command is unavailable to MCP drafts.
- With `--render`, use `render_comparison` with the returned draft ID, its exact parent under `against` if present, `times` containing `sample.time`, `replayFrom` equal to `sample.history.start` and `modePreview:true`. This shows the proposed mode at the prior on/off states. Omit `modePreview` for the actual muted draft.

## Audition a color direction

With `--render`, use `propose_color` to try several palettes on one cue and check what changes on screen. Pass the revision from `inspect_show` and a `parent` draft ID when continuing a draft. For example, to warm the first Nightfall drop while keeping its existing movement and level, try the following request.

```json
{
  "revision": "<source revision>",
  "name": "Warm canopy",
  "cue": 7,
  "intent": "warmer",
  "palettes": ["ember", "gold", "rose"],
  "cameras": ["front", "audience"],
  "wall": "show",
  "maxLumaShift": 12
}
```

Choose `warmer`, `cooler`, `richer` (more colorful) or `softer` (less colorful). Omit palettes to get suggested choices. Use 1–6 distinct palette keys and 1–3 different views. Choose `pixels` for the raw fixture rows. The screen luma limit applies at every sampled time in percentage points. The default is 12. The palette is the only setting eligible to change.

Check `status` and each candidate's `reason`. A passing proposal has an editable `draft`. Protected cues, weak evidence and goals outside the sampled range can leave you with no draft. Respect that outcome. Do not retry by overriding protections or relaxing the limit without the operator's direction. To see an exact pair use `render_comparison` with `id` set to the returned draft ID, `against` set to the parent if present, the same camera and wall, the reported `times` and `replayFrom` set to `start`. Each sample's `delta.color` describes the right side relative to the left. Use the numbered entries in `pictureGuide` to match each change to the corresponding image blocks. A positive warmth change is warmer. Colorfulness is independent. Use the reported direction and confidence, especially when the picture is dark or has several competing hues.

The player includes recorded actions and music from cue start. Up to three sampled moments per view are a spot check. Use `rehearse_output` to examine the rest of the timeline. Screen color cannot establish physical color accuracy or artistic quality.

## Rehearse the recorded take

Start with `inspect_show`. Check `rehearsal.takeEvents`, audio and sensitivity on the source and draft. A paired tab can include its current Output check analysis for one share. The default is off. The server can use that spectrum in memory. Tool results contain signal labels and simulated values. Keep the local audio file in Studio.

1. Call `rehearse_output` with the draft `id` and `at` in seconds. The default runs the proposed cue from its start. Choose `scope: "show"` to include earlier motion and fades, or `"frame"` for an isolated seek. Use `against` for a second draft.
2. Look at patch changes, changed cues and rows. Page with `nextStart` and `nextCueStart`. A fixture number belongs to the selected side. Use `attribute` to look for peaks in one family. Times are sampled every 25 ms. Full shows can take minutes. Allow at least five minutes on the client for a whole show. The worker cancels at four minutes and sends updates when the client requests progress. A new share, disconnect or discarded input invalidates the job.
3. For a row's peak, pass `time`, `replayFrom` and the relevant side's fixture, attr, slot and optional cell to `explain_output`. Select the same view with `id` (omit for the source). Pass the other view as `peer` (a draft ID or `"source"`) to reproduce the paired audio policy. Supply `expected` with the peak universe, channel and value (`from` on the left, `to` on the right). Check `verified` and `observed`. An unassigned side has no fixture to inspect. If `beforeEnded` or `afterEnded` is true, that deck has ended and cannot be sought there. Check the reported slot role before attributing a shutter or control byte to a level lane.
4. With rendering enabled, give `render_comparison` the same pair, `times: [peak.time]` and `replayFrom`. For quick checks, omit the history start. Both rendering and `compare_output` automatically include recorded events or shared music when present. Use `playback: "take"` to force the player or `"score"` to isolate cue targets. Only take playback accepts a history start.

A seek starts fresh at the requested time. A replay reconstructs player history from the given start at 40 Hz. If a draft changes the recording or duration, a shared spectrum no longer fits both decks and both use the clock. These are in-memory rehearsals. Live controls, device feedback, physical travel and venue performance require independent checks. `propose_look` fits the cue stack. Rehearse its result before accepting it.

## Inspect a wheel through a cue change

Call `inspect_optics` before choosing a gobo or prism, again while the cue is fading and once more after the following cue starts. This runs offline without `--render`. To inspect the first moving head at 31 seconds in Nightfall Showcase, use these arguments.

```json
{ "fixture": 1, "time": 31 }
```

The tool compares the source or `against` on the left with the source or `id` on the right. The fixture number refers to the left side by default. For a newly added fixture use `"fixtureSide": "after"`. The other side follows the fixture's persistent ID. A missing side is `null`.

1. Look up the snapshot's `menu` in `menus` by `number`. Match each wheel by `key`. No verified mapping means Studio cannot program that control in this mode.
2. Use the listed `slot` in a `propose_edit` command. Slot 0 opens the wheel. The chart's `byte` is the selector at rest. A drive can use a different selector for rotation. The `selector` and individual byte slots are one-based positions within the fixture. The `bytes` show actual simulated universe and channel addresses.
3. For numbered nonzero slots with a drive, append `@index0` through `@index100`, `@forward1` through `@forward100` or `@reverse1` through `@reverse100`. A stepped drive also accepts `@stepforward35` or `@stepreverse35` with speeds from 1 to 100. Speeds are percentages. Use a listed macro only on explicit request, without rotation.
4. Preserve protected instructions. `origin` traces tracking to the cue that wrote it. A null value releases tracking to the patch. A `recipe` can take precedence. Compare `requested`, `resolved` and `readback` to see the target, the sampled pose and the value decoded from simulated DMX. A matched value can be quantized. A held value uses the patch. Inspect the reason for disabled, unknown or different values.

Try two separate `propose_edit` calls with the revision from `inspect_show`. Give each call a distinct name.

```json
{
  "revision": "<source revision>",
  "name": "Preview pattern",
  "lines": ["cue 7 fixture 1 gobo dots only"]
}
```

```json
{
  "revision": "<source revision>",
  "name": "Rotating triangle",
  "lines": ["cue 7 fixture 1 indexedgobo 3@forward35 only"]
}
```

For each version, pass its returned `id` to `inspect_optics` with fixture 1 at 31 seconds. The generic dots pattern changes no wheel bytes. On the Showcase's Rivale Extended profile the rotating gobo changes universe 1 channels 32–34 to 34, 168 and 180. Check the same addresses with `compare_output` at 30, 31 and 39 seconds. The cue-only change ends when the next cue restores the previous setting. Use `track` in place of `only` for a carried instruction. Check the next source and its protection before extending a look.

`changes` counts changed bytes only at comparable addresses. Review rerouted, incompatible, added and removed mappings separately. Generic masks are preview effects. `projectedMasks` shows the matched wheel approximations with rotation in radians. A dark fixture can have active wheel settings. A software readback cannot verify the installed glass, measured speed, live playbacks or actual equipment response.

## Propose a wheel edit

Use `propose_optics` with the revision from `inspect_show`. Choose keys and positions from `inspect_optics`. For a named look, copy the exact `pattern` from the intended wheel in place of `slot`. Choose a direction from that position’s `motions`. If both name and number are supplied, they must agree. Check the returned `inserts` against the brief, especially when two wheels share a slot number. This uses the same range, tracking, recipe and ownership checks as a generated suggestion in [Fixture optics](show-assistant.md#fixture-optics).

```json
{
  "revision": "<source revision>",
  "name": "Constellation",
  "cue": 7,
  "fixture": 1,
  "through": 4,
  "scope": "only",
  "wheels": [
    { "key": "fixedGobo", "slot": "9" },
    { "key": "indexedGobo", "slot": "3", "direction": "forward", "amount": 35 }
  ]
}
```

Pass the returned `draft.id` to `inspect_optics` and `review_changes`. The two midpoint samples count the selected wheel bytes and fixtures changed relative to the source or parent. Check the earliest and latest end cue across the selected wheels before extending a carry. On the last cue only one sample exists. A matching readback on a dark fixture cannot tell you what the audience will see. Use `render_comparison` to check that separately.

Omit `through` for one fixture. The maximum is 256 consecutive fixtures of one mode. The default scope is `only`. Omit direction and amount for rest. For indexing, specify `index` and 0–100. For rotation choose a supported direction and 1–100. Slot 0 clears the wheel. This tool excludes macros. It checks the entire affected interval for holds and recipe membership before storing the draft. A human can revise it in Studio. The general `propose_edit` command parser supports different operations, including explicit macro choices. It enforces the editor's protection rules and lacks the extra automated wheel restrictions.

## See the stage before revising

Add `"--render"` to the server arguments to enable **render_comparison** and **propose_look**. This requires an installed Google Chrome and WebGL 2 for venue views. The server starts a fresh headless browser for each request, runs the Studio renderer offline and closes the browser. Use a trusted client. The returned pictures and show details can become part of its conversation with a model provider. Omit the flag to keep visual rendering unavailable.

> Show me the first drop from the upper row. Compare the original with my cooler version before and after the accent. Keep the video wall. Check that the cool look gives the finale room to grow. Tell me which measurements support the change and leave the decision to me.

Pass `times` in seconds, up to three per call. The left image is the source or `against`. The right is the source or `id`. Omit both to check the source against itself. Images are lossless 640 × 360 PNG pairs in request order. The JSON reports the cue on each side, camera, actual wall source, analysis input, palette, coverage, mean and peak screen luma, clipping and changes. Choose `front`, `wide`, `side`, `audience`, `rear` (approximate Red Rocks row 69), or `pixels`. The last uses aligned fixture rows and samples large rigs to fit. Use `compare_output` for channel detail. The default `wall` is `show`. Use `patch` to inspect the matrix behind the graphics. Read the [operator guide](show-assistant.md#compare-frames) for limits.

### Choose between two versions

Ask the model for intent before supplying images. For a warmer return, pass `intent: "warmer"` with the two IDs to `render_comparison`. Optional `maxLumaShift: 5` limits the difference between versions to five percentage points at every sampled time. The tool also accepts `cooler`, `richer`, `softer` or `keepOriginal`. The latter declines both versions. A request to leave the show unchanged needs no draft or handoff.

Pass the exact short English request as `operatorBrief` alongside `intent` for a second check. This optional vocabulary check withholds suggestions on recognized refusals, ambiguous choices and unsupported directions. It cannot interpret every phrasing or establish consent. The operator still controls the handoff and final edit.

Read `choice.version` and `choice.reason`. A null version means withhold the suggestion. The value `source` means the existing show fits the comparison. Only a returned draft ID identifies an alternative. `choiceGuide` summarizes the rendered color difference across all supplied times. Conflicting, weak or near-identical samples yield no pick on that measure. A comparison describes the supplied pictures, including any video wall. Inspect the whole cue before adopting a version.

## Balance a passage by its appearance

> Leave room for the second drop. Try a cooler first drop and a quieter breakdown. Keep my motion keys and the show wall. Measure the changes from the front and stage left. Show me any missed targets, then check the return from the back row.

Use `inspect_show` for the revision and `inspect_cue` for cue numbers, musical evidence and protected values. Replace the placeholder with that revision and call `propose_look` with these Nightfall arguments.

```json
{
  "revision": "<source revision>",
  "name": "Space for the return",
  "goals": [
    { "cue": 7, "delta": -8, "palette": "glacier" },
    { "cue": 17, "delta": -1 }
  ],
  "cameras": ["front", "side"],
  "wall": "show"
}
```

Each `delta` is a change in **mean screen luma** from −30 to +30 percentage points. A starting value of 35% with a goal of −8 targets 27%. Studio searches for the Song arc level that produces this change. Omit `palette` to keep the existing colors. Use a zero delta with a new palette to target the original luma. A level of 70% in the editable command describes the arc control, while the measured picture includes the wall, effects and scenery.

Choose one to four distinct cues and one to three distinct cameras. The product of those counts must be at most four. Defaults are `["front"]` and `"show"`. Add a draft ID as `parent` to measure against that version and append edits to a new copy. Studio works in timeline order so the previous look can influence a fade. Both visual tools share one renderer at a time per server. Reduce the number of cues or views if rendering reaches the 45-second timeout.

For each editable goal, Studio tests up to six looks at one sixth, one half and five sixths of the cue. In `solutions`, check `views` for each camera's mean change and error, then `samples` for individual times and readings. Positive error means brighter than requested. A match requires every sampled view's mean to be within 0.5 points, or half the size of a nonzero request smaller than one point.

| Status | What to review |
| --- | --- |
| `met` | The sampled means met the target. Inspect the accent and transition separately. |
| `partial` | An improved level is included. Check the remaining error in each camera. |
| `locked` | A protected cue, level or requested palette blocked the edit. |
| `unreachable` | No usable fit was found in the search. Try a smaller change or inspect the wall and view. |
| `unchanged` | No new command was needed. |

Read `warnings` before continuing. In one run of this example, cue 7 averaged −8.09 points across both views. One view missed by 1.31 points, so the result was `partial`. Cue 17 met its target. The readings can vary with the renderer.

A mixed result can include a draft for just the usable edits. If no command qualifies, there is no `draft`. For another attempt at the **same** goal, keep the same starting version and use a new name. Using the new draft as parent makes the next delta relative to its revised appearance.

Pass `draft.id` as `id` to `review_changes`, `render_comparison` and `compare_output`. For comparisons against an earlier draft, pass its ID as `against`. Check a different camera and times outside the sampled instants. Then use `export_review` to return the versions to Studio. The editable steps carry the chosen settings. Keep the tool report separately for the targets, readings and errors. These measurements describe rendered pixels only.

## Connect a client

Use a checkout of this repository with Node 22 and run `npm ci` once. The host launches one local process per session using [MCP standard input and output](https://modelcontextprotocol.io/specification/latest/basic/transports). In file mode the server opens no HTTP listener. The public website can open the review file. Only [linked mode](#link-an-open-studio-tab) adds the local tab connection.

Create an empty private review folder outside the repository. In a client that supports local JSON server definitions, replace both example paths with absolute paths on your computer. Use forward slashes in Windows JSON. For host setup see the [Antigravity MCP guide](https://antigravity.google/docs/mcp/).

```json
{
  "mcpServers": {
    "ambilight": {
      "command": "node",
      "args": [
        "C:/projects/open-ambilight/scripts/mcp/server.mjs",
        "--out", "C:/shows/reviews"
      ]
    }
  }
}
```

For [Codex CLI](https://developers.openai.com/codex/cli/reference/#codex-mcp), the equivalent from the repository root in PowerShell is

```powershell
$reviews = New-Item -ItemType Directory -Force -Path "$HOME/Documents/Ambilight reviews"
codex mcp add ambilight -- node "$PWD/scripts/mcp/server.mjs" --out "$($reviews.FullName)"
```

Run this command only if you want to register the server in that client. Use `codex mcp remove ambilight` to unregister it. Omit `--out` and its value for in-memory rehearsal with no file export. For a non-interactive connection test use `npm run test:mcp`. A server started manually waits for protocol messages on stdin.

### Use your own rig or send a revision back

1. In the main Studio editor open **Assistant → Versions → Transfer versions → Save source show**. Work on saved shows. A transient Director snapshot with a separate music analysis cannot be reconstructed from the show file alone.
2. Append `"--show", "C:/shows/Opening.show.json"` to the server arguments. Restart the client connection. Only that source is opened. Use a regular Studio show up to 16 MiB.
3. For a designer's revisions, save named versions in the same shelf, use **Export versions** and pass `--versions` with that file at startup. This restores up to 12 versions with matching show identity and analysis. Reopen the exported base in Studio if a factory example regenerated IDs.
4. Ask for another treatment using the previous draft as parent. Review the changes and export the alternatives together. Return them to the original project in Studio. After applying a change, save a new source and start a new session. Use different version names for different edits.

Use a separate folder per production. The server cannot browse for projects, follow file paths supplied in tool arguments, write the source, apply edits or arm equipment. It writes each export to a fresh filename in the configured directory. If the selected source file changes during rehearsal, further proposals and exports fail. Inspection remains a snapshot. Studio checks the source again and rebuilds every incoming edit before saving versions. A fingerprint detects mismatches, it does not establish who authored a file.

**Privacy.** Model clients may send their conversation and tool results to their provider. Results can include show and fixture names, geometry, timings, patch addresses, editing commands and musical summaries. Treat saved steps and labels as project data. Review them before sharing. Use a trusted local client for confidential shows. Review bundles contain commands, targets, names, timestamps and source fingerprints. They omit the show, music files, credentials, review approvals and model conversation.

## What the client can do

Read `ambilight://studio/capabilities` before pairing for a JSON directory of the tools enabled at launch, supported workflows, command topics, review method, limits and operator-only actions. It contains no project data. Use `command_guide` with a listed topic when your client lacks resource browsing.

| Tool | Use |
| --- | --- |
| `inspect_show` | Get the source revision, capability totals, patch, draft IDs and up to 64 representative cues. |
| `inspect_cue` | Read a numbered cue, protected edits, inherited tracking, timing and rig limits. Include a layer for motion keys and focus paths. Matching Nightfall cues include stem peaks. |
| `inspect_fixtures` | Page through fixture profiles, held and mapped slots, cells, controls, position and addresses. |
| `inspect_modes` | [Compare a fixture selection](#rehearse-a-fixture-substitution) with a factory mode and inspect programming, address conflicts, inherited wheel positions and simulated channel values. |
| `inspect_optics` | Inspect one fixture at one time. Compare [wheel slots, sources, simulated DMX and readback](#inspect-a-wheel-through-a-cue-change) by fixture identity. |
| `inspect_production` | Page through musical evidence, preflight checks, scenery, simulated effects, palettes and playbacks. Estimates are labeled. |
| `command_guide` | Look up the [Studio command language](show-assistant.md#command-reference) by topic. Use the returned topic list for patching, tracking, pixel design, choreography, simulated effects and other edits. |
| `capture_artist` | Compare approved cue edits and return an anonymous [preference profile](#reuse-artist-preferences). |
| `propose_artist` | Propose a reviewable draft from the chosen examples. Inspect matching cues, skipped changes and unsupported preferences. |
| `propose_edit` | Give the returned revision and a unique name. Choose one lighting direction, a whole-song style or an array of exact steps. Use an optional starting cue, layer and fixture or continue a parent. |
| `propose_substitution` | Rehearse an in-place mode change and return an editable muted draft if the patch and programming pass. |
| `propose_optics` | [Rehearse one or more wheel positions](#propose-a-wheel-edit) on a fixture range with tracking and simulated readback. |
| `review_changes` | See editable commands, checks, confirmation requirements and pages of changed values. Studio retains the full review. |
| `explain_output` | Trace one attribute through the programmed look, recorded playbacks, masters and simulated channels. |
| `rehearse_output` | Compare a frame, a cue or an entire recorded performance and return replayable channel evidence. |
| `compare_output` | Sample independent instants with optional recorded playbacks. Compare source versus a draft, or two drafts using `against`. See rig-wide differences and selected channel details at up to eight instants. |
| `render_comparison` | With `--render`, compare paired timeline images and screen measurements. |
| `propose_color` | With `--render`, compare palettes and draft a measured change in warmth or colorfulness. |
| `propose_look` | With `--render`, target a measured luma change per cue, optionally change the palette and review the resulting draft. |
| `export_review` | With `--out`, export selected draft IDs as one Studio review file. |
| `discard_draft` | Free an in-memory slot. Saved files remain intact. |
| `studio_link` | With `--studio`, request a one-time code or check the current link and delivery status. |
| `send_to_studio` | Queue a batch for human review on the paired tab. |
| `disconnect_studio` | Revoke the invitation or session and release the shared work. |

Cue and fixture numbers start at 1. Times are seconds within both shows. There are 12 in-memory slots, 24 commands per version including the parent, and 240 characters per command. Supply `id` to inspect a draft. The next page starts at `nextStart`. Clients can also request the `rehearse_alternatives` prompt and the `ambilight://studio/commands` resource.

For example, use `propose_edit` with the current revision from `inspect_show` and replace the placeholder below.

```json
{
  "revision": "<source revision>",
  "name": "Glacier",
  "anchor": { "cue": 7, "layer": 2 },
  "lines": ["cue 7 arc palette glacier", "cue 7 layer 2 phrase key 3 level 35%"]
}
```

The same planner enforces protected fields, tracking and patch validation. Create new projects and release locks in Studio. Use `direction` for a request like “Make the first drop glacier blue with 70% motion” or `style` for a whole-song draft. Long arrangements may require smaller edits. The client can select commands and reason about results. The server runs no autonomous background edits.

## What the tests establish

Run `python scripts/smoke_design.py URL` for the visual draft editor, desktop and phone layouts, optical restoration, a locked cue and exact undo. Run `python scripts/smoke_artist.py URL` for the browser library, anonymous interchange, cue selection, stage comparison and 400-fixture to 120-pixel transfer. Set `OA_ARTIST=1` for `python scripts/smoke_studio_link.py URL` to check a single opt-in share, a protected cue, linked proposal and refresh with preferences off.

Run `python scripts/smoke_substitution.py URL` against a Nightfall Showcase build for the manual workflow. Set `OA_SUBSTITUTION=1` for `python scripts/smoke_studio_link.py URL` to send a rotating-gobo draft through the local MCP server. The linked test compares the Studio and MCP samples, opens both stage views, checks the approval gate, applies four muted changes and verifies Undo and Redo.

Run `node scripts/mcp/qualify_color.mjs --out DIRECTORY` for paired Chrome renders in both orders, including dark, mixed and unchanged controls. It uses Node 22 and WebGL 2. For a browser rehearsal, run `python scripts/smoke_color_audition.py URL` against a Nightfall preview. Set `OA_AUDITION=1` for `python scripts/smoke_studio_link.py URL` to send a measured palette into a linked Studio tab, change it by hand and verify the saved show after Undo and Redo. The smoke tests require Python Playwright, Chrome and the Python MCP SDK for linking.

Run `npm run test:mcp` and `npm run test:mcp:render` to exercise the server with the SDK. Against a local preview, `python scripts/smoke_rehearse_take.py http://127.0.0.1:5264/` checks a protected emitter, isolation of the cue stack, action jumps and the report-to-frame workflow. `python scripts/smoke_share_signal.py http://127.0.0.1:5264/` checks the opt-in using a generated recording.

Run `python scripts/smoke_explain_output.py http://127.0.0.1:5264/` against a built preview. Chrome checks a rotating gobo on Nightfall, then two playbacks competing for one emitter on a strip spanning universes 72 and 73. The test checks protected edits, desktop and phone layouts, replay of the reported values, trace export, Apply and exact Undo.

Run `python scripts/smoke_studio_link.py http://127.0.0.1:5264/` against a built preview or pass the public site URL. Requires Chrome, Python 3.11 or later, Playwright and the Python MCP client. It exercises an ephemeral browser and real local server, unsaved work, protected edits, synchronized comparison, saved alternatives, stale proposals, Undo and switching from a touring rig to a home strip. Local previews use the launcher's browser origin. The test grants local-network access only to its isolated browser context.

`npm run test:mcp:render` exercises both visual tools with a real local MCP client and Chrome. It compares the proposed settings with fresh renders of the actual draft, checks adjacent cue fades and tests locked fields, cancellation and stale sources. With Chrome and Python Playwright installed, run `python scripts/smoke_frame_review.py http://127.0.0.1:5264/ path/to/review.versions.json` with the two Nightfall test looks or the visual rehearsal packet.

For an optional [three-cue rehearsal](../scripts/mcp/rehearse_looks.mjs), start a local OpenAI-compatible chat model with JSON schema support on loopback. Run `node scripts/mcp/rehearse_looks.mjs --model MODEL --port 1234 --out DIRECTORY` with an existing private directory. Set `OA_MODEL_KEY` if required. The model receives music analysis and measured screen readings. It chooses a palette, target, musical feature and intent for the first drop, breakdown and return. The client runs the tools and can request two corrections using measured errors.

The rehearsal checks front-view targets, contrast at another instant and channel changes inside and before each passage. A failed front-view qualification prevents export. The script also tests stage left and the upper row. If the visible contrast fails to transfer, exit code 2 flags the extra views for review even when the front-view draft was exported.

To test a local vision model with image and JSON schema support, run `node scripts/mcp/rehearse_vision.mjs --model MODEL --port 1234 --out DIRECTORY`. The script supplies unlabeled images in both orders and as duplicates. It checks a model revision against real rendered measurements at three instants. Failed color controls or an invalid revision prevent export. A separate blind brightness ranking failure returns exit code 2 with an editable review file when the measured tests pass. Trust the screen measurements for that comparison. Model judgments can be inconsistent even with the same two pictures. The client orchestrates these calls. The model makes the creative choices within the test brief.

`npm run test:mcp` launches the actual server over stdio. It exercises a 120-pixel strip and the 400-fixture Nightfall show, named alternatives, stale files, protection, field review, reloaded versions and output comparison. To keep the two sample looks, set `OA_MCP_PROOF` to an existing private directory. Run `python scripts/smoke_studio_mcp.py http://127.0.0.1:5264/ path/to/review.versions.json` against a local preview with Chrome and Python Playwright installed.

For an optional artistic rehearsal, start a local OpenAI-compatible chat model with JSON output on loopback. Run `node scripts/mcp/rehearse_model.mjs --model MODEL --port 1234 --out DIRECTORY`. Set `OA_MODEL_KEY` only if your local server requires it. The test client sends a compact summary of three Nightfall cues and a brief. The model chooses palettes, envelopes, levels and motion. A scripted client validates the choices, runs MCP comparisons and requests up to two revisions. Only a passing draft is exported. This tests constrained direction with feedback. It does not evaluate an autonomous agent choosing its own tools.

Cue-stack comparisons seek independently using Nightfall analysis for matching recordings and neutral inputs otherwise. Take comparisons use the selected player signal. Use a [rehearsal](#rehearse-the-recorded-take) to check motion over time. The RGB summary averages the maximum component of each pixel within each enabled fixture and then weights fixtures equally. It measures digital signal on a 0–255 scale. Physical brightness, motion between samples, sensor input, live executor ownership, media playback and stage-only effects require separate review. No equipment is connected through these tools. Laser and pyrotechnic effects stay in simulation.
