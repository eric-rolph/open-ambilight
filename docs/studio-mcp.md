# Rehearse with an MCP assistant

Start with [Nightfall Showcase](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=showcase). Ask an assistant connected to the local server to do something specific.

> Inspect the first drop and the motion keys on layer 2. Make a cool version and a warm version. Change key 3 to 35% in one and 60% in the other. Check the accent, the lead-in and the next cue. Tell me what the fixtures can actually do. Save both versions together for me to review.

In Studio, press **Ctrl+K** or **Cmd+K**, choose the **Open** folder in Show assistant, and select the returned `.versions.json`. Click the first name. Pause the preview, then use the selector under the stage to hear or see the other look at the same position. Check **Original**, **Proposed**, **Output check** and the warnings. Edit any step or adjust the motion key. **Apply changes** makes one undoable edit. **Cancel** leaves the show alone.

## See the stage before revising

Add `"--render"` to the server arguments to enable **render_comparison**. This requires an installed Google Chrome and WebGL 2 for venue views. The server starts a fresh headless browser for each request, runs the Studio renderer offline and closes the browser. Use a trusted client. The returned pictures and show details can become part of its conversation with a model provider. Omit the flag to keep visual rendering unavailable.

> Show me the first drop from the upper row. Compare the original with my cooler version before and after the accent. Keep the video wall. Check that the cool look gives the finale room to grow. Tell me which measurements support the change and leave the decision to me.

Pass `times` in seconds, up to three per call. The left image is the source or `against`. The right is the source or `id`. Omit both to check the source against itself. Images are lossless 640 × 360 PNG pairs in request order. The JSON reports the cue on each side, camera, actual wall source, analysis input, palette, coverage, mean and peak screen luma, clipping and changes. Choose `front`, `wide`, `side`, `audience`, `rear` (approximate Red Rocks row 69), or `pixels`. The last uses aligned fixture rows and samples large rigs to fit. Use `compare_output` for channel detail. The default `wall` is `show`. Use `patch` to inspect the matrix behind the graphics. Read the [operator guide](show-assistant.md#compare-frames) for limits.

## Connect a client

Use a checkout of this repository with Node 22 and run `npm ci` once. The host launches one local process per session using [MCP standard input and output](https://modelcontextprotocol.io/specification/latest/basic/transports). No HTTP listener, browser extension, hardware bridge or additional model account is required by the server. The public website can open the review file. It does not start or connect to the process.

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

| Tool | Use |
| --- | --- |
| `inspect_show` | Get the source revision, capability totals, patch, draft IDs and up to 64 representative cues. |
| `inspect_cue` | Read a numbered cue, protected edits, inherited tracking, timing and rig limits. Include a layer for motion keys and focus paths. Matching Nightfall cues include stem peaks. |
| `inspect_fixtures` | Page through fixture profiles, held and mapped slots, cells, controls, position and addresses. |
| `inspect_production` | Page through musical evidence, preflight checks, scenery, simulated effects, palettes and playbacks. Estimates are labeled. |
| `command_guide` | Look up the [Studio command language](show-assistant.md#command-reference) by topic. Use the returned topic list for patching, tracking, pixel design, choreography, simulated effects and other edits. |
| `propose_edit` | Give the returned revision and a unique name. Choose one lighting direction, a whole-song style or an array of exact steps. Use an optional starting cue, layer and fixture or continue a parent. |
| `review_changes` | See editable commands, checks, confirmation requirements and pages of changed values. Studio retains the full review. |
| `compare_output` | Sample source versus a draft, or two drafts using `against`. See rig-wide differences and selected channel details at up to eight instants. |
| `render_comparison` | With `--render`, compare paired timeline images and screen measurements. |
| `export_review` | With `--out`, export selected draft IDs as one Studio review file. |
| `discard_draft` | Free an in-memory slot. Saved files remain intact. |

Numbers start at 1. Times are seconds within both shows. There are 12 in-memory slots, 24 commands per version including the parent, and 240 characters per command. Supply `id` to inspect a draft. The next page starts at `nextStart`. Clients can also request the `rehearse_alternatives` prompt and the `ambilight://studio/commands` resource.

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

`npm run test:mcp:render` exercises the optional Chrome path using a real local MCP client. With Chrome and Python Playwright installed, run `python scripts/smoke_frame_review.py http://127.0.0.1:5264/ path/to/review.versions.json` with the two Nightfall test looks or the visual rehearsal packet.

To test a local vision model with image and JSON schema support, run `node scripts/mcp/rehearse_vision.mjs --model MODEL --port 1234 --out DIRECTORY`. The script supplies unlabeled images in both orders and as duplicates. It checks a model revision against real rendered measurements at three instants. Failed color controls or an invalid revision prevent export. A separate blind brightness ranking failure returns exit code 2 with an editable review file when the measured tests pass. Trust the screen measurements for that comparison. Model judgments can be inconsistent even with the same two pictures. The client orchestrates these calls. The model makes the creative choices within the test brief.

`npm run test:mcp` launches the actual server over stdio. It exercises a 120-pixel strip and the 400-fixture Nightfall show, named alternatives, stale files, protection, field review, reloaded versions and output comparison. To keep the two sample looks, set `OA_MCP_PROOF` to an existing private directory. Run `python scripts/smoke_studio_mcp.py http://127.0.0.1:5264/ path/to/review.versions.json` against a local preview with Chrome and Python Playwright installed.

For an optional artistic rehearsal, start a local OpenAI-compatible chat model with JSON output on loopback. Run `node scripts/mcp/rehearse_model.mjs --model MODEL --port 1234 --out DIRECTORY`. Set `OA_MODEL_KEY` only if your local server requires it. The test client sends a compact summary of three Nightfall cues and a brief. The model chooses palettes, envelopes, levels and motion. A scripted client validates the choices, runs MCP comparisons and requests up to two revisions. Only a passing draft is exported. This tests constrained direction with feedback. It does not evaluate an autonomous agent choosing its own tools.

Each comparison seeks independently using Nightfall analysis for matching recordings and neutral inputs otherwise. The RGB summary averages the maximum component of each pixel within each enabled fixture and then weights fixtures equally. It measures digital signal on a 0–255 scale. Physical brightness, motion between samples, sensor input, live executor ownership, media playback and stage-only effects require separate review. No equipment is connected through these tools. Laser and pyrotechnic effects stay in simulation.
