# Independent player

Run one lighting show on a local computer. Studio is the editor. The local player owns the clock, cue state, fixture calculations and any selected lighting output. Closing Studio or the desk leaves the player running. **Stop** ends the session. Keep the terminal open until then.

## First rehearsal

1. Open [Studio](https://eric-rolph.github.io/open-ambilight/) and choose a saved show, a [strip](https://eric-rolph.github.io/open-ambilight/?show=strip) or a [festival stage](https://eric-rolph.github.io/open-ambilight/?show=festival). Check the patch, enabled fixtures, master level and cue timing. Disconnect Studio output.
2. Click the show name, then **Live prep → Independent player**. Choose **Timeline** for a timed song or **GO stack** for a called performance. Choose the timing source and **Save player file**. Keep the original music separately.
3. [Download the player](https://eric-rolph.github.io/open-ambilight/Open-Ambilight-Player.zip) and extract the entire ZIP. Install [Node.js](https://nodejs.org/) 22 or newer on the playback computer. The extracted player can run offline with Node. On Windows double-click **Start player.cmd**. On Mac or Linux, run `node player.mjs --open` inside the extracted folder. From a development checkout, use `npm ci` once and then `npm run player -- --open`.
4. Open [the local desk](http://127.0.0.1:5194/), choose the `.oap` file and check the show, cue count and output banner. A rehearsal opens dark with **no fixture output**. If using local Studio at `http://127.0.0.1:5191/`, **Send to rehearsal** can load the default player directly. The public page uses a file. Neither method starts playback.
5. For a matched recording, choose **Link original song** in the desk. Select the exact file used for export. Adjust volume and press **GO**. The file stays in that browser tab. Closing the tab stops monitor audio. Lighting continues. Reopen the desk to inspect playback and relink the song if needed.
6. Press **Stop** and confirm. Choose **Open another package** to run a different file, or press **Ctrl+C** in the terminal to exit. A process started with a named file only runs that file. Restart it for a new session.

## What follows the clock

| Control | Result |
| --- | --- |
| Timeline | Runs cues, fades and recorded playback actions by absolute song time. Select a cue or move the slider, then press **Seek**. The end goes dark. Seek earlier before restarting. |
| GO stack | Calls the next cue with GO. **Set standby** replaces the next call. **Back** recalls the previous cue. **Hold** cancels a pending automatic call. Follow, time, beat and audio-hit triggers use the stack clock. The stack holds its last look until the operator acts. Timeline takes stay on the timeline. |
| Pause and Resume | Hold the current lighting and clock, then continue. |
| Blackout and Restore light | Darken the rendered output and freeze time and motion. Confirm before restoring. A show playing at blackout resumes. A paused show stays paused. |
| Stop | End the session, stop the renderers and request release of the bridge if connected. Check the actual rig separately. |
| Rendered preview | Sixty samples from the calculated RGB stream in patch order. Each sample shows the brightest pixel in its interval. The count includes fixtures with a rendered channel above 2 of 255. The preview cannot measure device output, optics, network delivery or coverage. |

**Recording analysis** stores 256 spectrum bytes every 25 ms. Recording length must match the timeline. These measurements drive reactive layers even if no browser is open. The optional monitor checks the original file hash and follows the lighting clock. It supports recordings up to 30 minutes and 256 MiB in rehearsal. It relies on browser decoding, polling and local audio latency. Use an independent audio and sync system for a performance.

**Nightfall** supplies the built-in score analysis without monitor sound. **Show clock** gives silent audio layers the saved beat grid. A stack with an audio-hit trigger after its opening cannot run from the silent clock. Live Spotify, microphone and PC audio, live control inputs, external timecode, video, manual playback changes and simulated stage effects stay in Studio. The player handles one show at a time.

## Edit a snapshot

Choose **Open show** in Studio and select a `.oap`. It opens paused with its editable patch, cues, layers, takes and clock. Scrub the timeline or use **Director** to score a new version. The recorded spectrum allows new estimates of song sections and bass returns using the saved grid. Relink the original file for listening and a fresh full-resolution scan. Review the proposal before **Keep cues**. Use **Undo** to return to the earlier cues.

A browser session holds the analysis in memory. Normal project JSON and browser autosave preserve show data only. Keep the `.oap` and original music together. Save a new player file after edits and compare it in rehearsal. The running snapshot never changes underneath the operator.

## Output review

The default player never opens a lighting connection. Review the exact saved file and [check the bridge configuration](show-network.md) on an isolated test setup. Confirm all fixture modes, ranges, positions, channel assignments, addressed universes and blackout behavior independently. Keep a tested desk and separate emergency controls available. Do not route special effects into a lighting patch.

From the extracted player folder, inspect a named snapshot with the following command.

```powershell
node player.mjs "Show.oap" --inspect > review.json
```

The report includes patch data and a SHA-256 digest. The digest identifies the reviewed snapshot contents and detects accidental changes. It cannot prove authorship, equipment compatibility or operator approval. After reviewing the report, a qualified operator can explicitly select an existing loopback Studio lighting bridge using the complete digest.

```powershell
node player.mjs "Show.oap" --bridge http://127.0.0.1:8091 --review FULL_DIGEST_FROM_REVIEW --open
```

This path requires all fixtures enabled, a compatible lighting-only Art-Net or sACN bridge, adequate universe capacity and the reviewed file. **Bridge armed** means that GO will request the exclusive output lease. Only the supervisor can send packets. A transfer from Studio cannot select this mode. The monitor audio is unavailable here. A failed connection or unconfirmed blackout requires operator attention. The player never reacquires a failed link automatically.

Use a trusted local workstation. The desk is loopback-only. A browser session key rotates on package changes, and commands check cue and revision. Local programs and people who can open the desk on that machine can control the show. There are no separate operator roles.

### Review a multi-node show

For [split or mirrored universes](show-network.md), put the snapshot and `routes.json` in the player directory. Inspect both together before requesting a connection.

```powershell
node player.mjs "Show.oap" --inspect --routes routes.json > review.json
```

Check `ports` for each fixture’s channel intervals and destination outputs. Check `coverage` for gaps, mirrors, occupied counts in route order and packet count per frame. A missing universe writes the report, exits with an error and omits `reviewSha256`. Repair the plan and repeat the review.

The original `sha256` identifies just the snapshot. For routed output, use the full **reviewSha256** covering both the snapshot and the ordered route plan. Start the local bridge separately with the same route file. Only after operator review, use the following form.

```powershell
node player.mjs "Show.oap" --routes routes.json --bridge http://127.0.0.1:8091 --review FULL_REVIEW_SHA256 --open
```

The player checks the bridge’s plan at GO. A mismatched or missing plan prevents lighting output. Rehearsal without a bridge needs only the snapshot. There is no network configuration inside the snapshot.

## Verify timing and recovery

The supervisor targets 40 lighting frames per second. It sends the same timestamps and commands to two renderer threads and compares state and encoded bytes before publication. One surviving renderer can continue. A disagreement, both renderers lost, an expired frame or a failed link stops playback. Both renderers share the same machine and process. Loss of the supervisor, power or operating system still needs an independent fallback.

Check **Missed deadlines**, the renderer count and the bridge counters during a full run. **Compute p95** is the 95th percentile of the slower renderer’s compute time over the latest 200 frames. This excludes network and display latency. A late tick can skip a lighting frame while the song timeline stays on time. Avoid competing builds and CPU-intensive work on the playback computer.

Journals live in `~/.open-ambilight/player/`. Each JSON line records a state change, command, fault or periodic clock sample with a frame digest. The log aids review. It cannot resume playback after a host failure. Choose a new file with `--journal` when starting a named snapshot. Use `--port` for a second rehearsal listener or `--single` to diagnose a single renderer.

From the source checkout, run `npm test` and `node --test scripts/test_player_host.mjs`. With Chrome, Playwright for Python and local Studio available, run `python scripts/smoke_player.py`. Pass the Studio URL and extracted `player.mjs` path to test the downloaded build. The separate `python scripts/smoke_player_bridge.py "Show.oap"` check uses an illuminated opening and at least one moving head. UDP traffic is captured in memory. No results from these tests certify live use. See [production readiness](production-readiness.md).
