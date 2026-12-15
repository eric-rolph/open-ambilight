# Independent player

Run one lighting show on a local computer. Studio is the editor. The local player runs its own clock or follows incoming ArtTimeCode. It owns cue state, fixture calculations and any selected lighting output. Closing Studio or the desk leaves the player running. **Stop** ends the session. Keep the terminal open until then.

## First rehearsal

1. Open [Studio](https://eric-rolph.github.io/open-ambilight/) and choose a saved show, a [strip](https://eric-rolph.github.io/open-ambilight/?show=strip) or a [festival stage](https://eric-rolph.github.io/open-ambilight/?show=festival). Check the patch, enabled fixtures, master level and cue timing. Disconnect Studio output.
2. Click the show name, then **Live prep → Independent player**. Choose **Timeline** for a timed song or **GO stack** for a called performance. For a self-timed run, choose **Internal** on the timeline, select an analysis source under **Reactive layers**, then choose **Save player file**. Keep the original music separately.
3. [Download the player](https://eric-rolph.github.io/open-ambilight/Open-Ambilight-Player.zip) and extract the entire ZIP. Install [Node.js](https://nodejs.org/) 22 or newer on the playback computer. The extracted player can run offline with Node. On Windows double-click **Start player.cmd**. On Mac or Linux, run `node player.mjs --open` inside the extracted folder. From a development checkout, use `npm ci` once and then `npm run player -- --open`.
4. Open [the local desk](http://127.0.0.1:5194/), choose the `.oap` file and check the show, cue count and output banner. A rehearsal opens dark with **no fixture output**. If using local Studio at `http://127.0.0.1:5191/`, **Send to rehearsal** can load the default player directly. The public page uses a file. Neither method starts playback.
5. For a matched recording, choose **Link original song** in the desk. Select the exact file used for export. Adjust volume and press **GO**. The file stays in that browser tab. Closing the tab stops monitor audio. Lighting continues. Reopen the desk to inspect playback and relink the song if needed.
6. Press **Stop** and confirm. Choose **Open another package** to run a different file, or press **Ctrl+C** in the terminal to exit. A process started with a named file only runs that file. Restart it for a new session.

## Internal playback controls

| Control | Result |
| --- | --- |
| Timeline | Runs cues, fades and recorded playback actions by absolute song time. Select a cue or move the slider, then press **Seek**. The end goes dark. Seek earlier before restarting. |
| GO stack | Calls the next cue with GO. **Set standby** replaces the next call. **Back** recalls the previous cue. **Hold** cancels a pending automatic call. Follow, time, beat and audio-hit triggers use the stack clock. The stack holds its last look until the operator acts. Timeline takes stay on the timeline. |
| Pause and Resume | Hold the current lighting and clock, then continue. |
| Blackout and Restore light | Darken the rendered output and freeze time and motion. Confirm before restoring. A show playing at blackout resumes. A paused show stays paused. |
| Stop | End the session, stop the renderers and request release of the bridge if connected. Check the actual rig separately. |
| Rendered preview | Sixty samples from the calculated RGB stream in patch order. Each sample shows the brightest pixel in its interval. The count includes fixtures with a rendered channel above 2 of 255. The preview cannot measure device output, optics, network delivery or coverage. |

**Recording analysis** stores 256 spectrum bytes every 25 ms. Recording length must match the timeline. These measurements drive reactive layers even if no browser is open. The optional monitor checks the original file hash and follows the lighting clock. It supports recordings up to 30 minutes and 256 MiB in rehearsal. It relies on browser decoding, polling and local audio latency. Use an independent audio and sync system for a performance.

**Nightfall** supplies the built-in score analysis without monitor sound. **Beat grid** gives silent audio layers the saved beat grid. A stack with an audio-hit trigger after its opening cannot run from the silent clock. Live Spotify, microphone and PC audio, live MIDI and LTC inputs, video, manual playback changes and simulated stage effects stay in Studio. The player handles one show at a time.

## Follow ArtTimeCode

[Try the Nightfall clock rehearsal](https://eric-rolph.github.io/open-ambilight/?show=clock) on the 400-fixture festival rig. The [120-pixel version](https://eric-rolph.github.io/open-ambilight/?show=clock&rig=strip) uses the same musical markers. Both examples open the export settings in Studio. Playback happens on the local computer.

### First run without a console

1. Leave **Use loopback** and **Include player** in place. Choose **Save clock kit**. Extract the ZIP on a computer with Node.js 22 or newer. The kit contains `Show.oap`, `timecode.json`, a cue sheet, instructions and the optional portable player. The rehearsal launches without a lighting bridge.
2. On Windows, open **1 - Start desk.cmd**, then **2 - Start practice clock.cmd**. On Mac or Linux, run one command per terminal from the extracted directory.

```sh
node player.mjs Show.oap --timecode timecode.json --open
node clockPractice.mjs timecode.json --show Show.oap --open
```

3. Press **Play** on the [practice clock](http://127.0.0.1:5196/). Wait for **Locked** on the [desk](http://127.0.0.1:5194/), then press **GO**. Playback starts five seconds before the first cue. During pre-roll the desk stays dark until the incoming label reaches the configured start. The preview shows rendered light samples. The practice source sends timing packets to this computer only and starts paused.
4. In **Jump to a cue or marker**, select **Drop A**, then **5 s** lead-in and **Locate**. The desk holds the last look. Verify **On Resume**, then confirm **Resume** before the drop at 45 seconds. Try the piano at 75 seconds and the second drop at 105 seconds. A new jump or signal loss during confirmation cancels the prompt.
5. Pause the source. After 250 ms without advancing labels the desk holds. Restart the source. Check that the last look stays put until **Resume**. **Blackout** still works while held. Press **Stop** on the desk when finished and exit both terminals with **Ctrl+C**. Closing either browser tab leaves its process running.

For your own show, open the project name → **Live prep → Independent player → Timeline → Playback clock → External**. The origin and frame rate come from [Timecode Studio](timecode-studio.md). The kit can override them on the exported copy. Changes never retime your original show. The practice clock reads every cue and marker in the exported snapshot. It offers the first eight markers as shortcuts, falling back to cues for a show without markers. Cue and marker jumps land on the first frame at or after the event. The CSV uses the nearest frame and reports the subframe offset. Visual FX entries are timing references only.

### Use another timecode sender

Set **Local adapter IPv4** to the player computer’s show interface, **Sender IPv4** to the source and **Stream ID** to the selected stream. Studio can import the same `timecode.json` for another handoff. The included practice source requires both addresses to be `127.0.0.1`. For a real sender, start only the desk and send unicast to the chosen interface on UDP 6454. Another receiver using the same address and port can prevent startup.

The input follows [Art-Net 4 ArtTimeCode](https://art-net.org.uk/downloads/art-net.pdf#page=65) at 24, 25, 29.97 drop-frame or 30 fps. Studio’s 23.976 and 29.97 non-drop clocks require an explicit timing choice for this path. Stream 0 is the master. The file uses UTF-8 JSON with exactly these fields and integer stream IDs from 0 to 255.

```json
{
  "version": 1, "protocol": "artnet",
  "bind": "127.0.0.1", "source": "127.0.0.1",
  "stream": 0, "rate": "30", "start": "01:00:00:00"
}
```

| Condition | Player response |
| --- | --- |
| Waiting or acquiring | GO waits for three advancing labels at a consistent rate. Duplicate, malformed or unrelated packets cannot renew the lock. |
| Locked | Both renderers receive the same position. Cues, fades, recorded playback and analysis follow the last accepted label. Motor travel uses elapsed renderer time. The music monitor is unavailable. Play music at the source. |
| Discontinuity | Backward movement, a gap over three frames, a rate change, excessive timing error or a 250 ms timeout holds the last rendered look. A pre-roll hold stays dark. No automatic restart. |
| Pause or blackout | Pause freezes the look. Restore during active playback rejoins the current locked source when confirmed. Restore while paused returns to the held look. |
| End | The desk goes dark and requests bridge release. Locate earlier, check lock and use GO to replay. |

Only the timeline supports this clock. There is no local prediction between labels, reverse playback, phase locking or automatic source failover. Leave more than one second between the end and the next timecode day. The player handles midnight crossings by splitting unused labels between pre-roll and post-roll. A source address filter cannot authenticate packets. Rehearse on an isolated show network and test receiver, motion and failure behavior independently.

### Review an externally timed output

For an operator-reviewed local bridge, include the same `--timecode` option in both the inspection and playback commands. Include `--routes routes.json` in both if using multiple nodes. Inspection never starts a timecode receiver. Review the file, timing source and patch together. The `reviewSha256` binds all supplied settings. Changing the interface, sender, stream, rate, origin, ordered routes or snapshot requires a fresh review. The plain snapshot hash will be rejected.

```powershell
node player.mjs Show.oap --inspect --timecode timecode.json --routes routes.json > review.json
node player.mjs Show.oap --timecode timecode.json --routes routes.json --bridge http://127.0.0.1:8091 --review FULL_REVIEW_SHA256 --open
```

Read [Output review](#output-review) and [network setup](show-network.md) before connecting. Lock by itself never arms a bridge. A hold can leave lights illuminated and the bridge active until an operator acts. The independent bridge watchdog responds to the loss of **player frames**, which is separate from the loss of incoming timecode.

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

## Manual standby on a second computer

Use an independent operator and a second copy of the same timeline package. Compare the full package digests. The standby needs its own reviewed local bridge, synchronized sACN-only v2 routes and an ArtTimeCode feed. Check all destination mappings, priorities, source identities, timecode origin, rate and stream on both computers. Use independent interfaces. The review digest covers the standby role, so an ordinary playback review cannot enable it.

```powershell
node player.mjs Show.oap --inspect --standby --timecode clock.json --routes backup.json
```

Supply the same options with `--bridge` and `--review` as in the preceding section, removing `--inspect`. **GO** follows timecode with two renderers. It sends no lighting and requests no lease. Verify the moving cue, package, clock, renderer count and preview. Confirm the primary has been isolated independently before selecting **Take lighting output**. Cancel leaves the standby silent. The command checks the confirmed cue, clock generation, current position, fresh frame and both renderers. The desk sample expires after 750 ms. Clock labels and rendered frames must be at most 125 ms old. After the bridge responds, another pair of matching frames is required. The desk waits for the first frame acknowledgement before reporting an active bridge. This confirms local processing only. A failed connection or interrupted promotion stops this player. A successful takeover keeps the normal output controls until Stop or the end. Another GO after the end starts silent again.

Manual standby has no peer heartbeat, fencing or automatic takeover. For a shared output authority see [paired timeline takeover](automatic-standby.md). Each bridge has its own lease. Another source may still own the receiver, even after the interface reports an active bridge. Silent standby cannot black out a primary. A workstation holding a signal may keep transmitting. Keep a commissioned primary and independently tested recovery path. Rehearse recovery with all hardware isolated.

Run `python scripts/smoke_standby.py --browser` to exercise the standalone desk, loopback clock, real workers, cancellation and manual transfer through the bridge with simulated lighting sockets. Omit `--browser` for the API-only check. `python scripts/check_transport.py` tests the separate case of two concurrent sources at the simulated receiver, including 51 of 101 universes losing the primary independently.

## Verify timing and recovery

The supervisor targets 40 lighting frames per second. It sends the same timestamps and commands to two renderer threads and compares state and encoded bytes before publication. One surviving renderer can continue. A disagreement, both renderers lost, an expired frame or a failed link stops playback. Both renderers share the same machine and process. Loss of the supervisor, power or operating system still needs an independent fallback.

Check **Missed deadlines**, the renderer count and the bridge counters during a full run. **Compute p95** is the 95th percentile of the slower renderer’s compute time over the latest 200 frames. This excludes network and display latency. A late tick can skip a lighting frame while the song timeline stays on time. Avoid competing builds and CPU-intensive work on the playback computer.

Journals live in `~/.open-ambilight/player/`. Each JSON line records a state change, command, fault or periodic clock sample with a frame digest. The log aids review. It cannot resume playback after a host failure. Choose a new file with `--journal` when starting a named snapshot. Use `--port` for a second rehearsal listener or `--single` to diagnose a single renderer.

After building, use `python scripts/smoke_clock_desk.py` with Studio available on localhost port 5191. This checks both downloadable kits, then exercises pre-roll, closing the desk, loss, a jump during confirmation, rejoin, blackout, end, replay and stop. Set `STUDIO_FULL_CLOCK=1` for the complete two-minute unattended run instead. The rehearsal requires UDP 6454 free on 127.0.0.1. The separate `python scripts/smoke_clock_bridge.py` test runs the player with a 25 fps source on 127.0.0.2 and in-memory lighting output.

From the source checkout, run `npm test` and `node --test scripts/test_player_host.mjs`. With Chrome, Playwright for Python and local Studio available, run `python scripts/smoke_player.py`. Pass the Studio URL and extracted `player.mjs` path to test the downloaded build. The separate `python scripts/smoke_player_bridge.py "Show.oap"` check uses an illuminated opening and at least one moving head. UDP traffic is captured in memory. No results from these tests certify live use. See [production readiness](production-readiness.md).
