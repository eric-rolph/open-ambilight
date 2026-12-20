# Touring rig lab

[Open Nightfall in the lab](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=redrocks&panel=lab) or choose **All tools → Touring rig lab** in Studio. Stop active output and external chase first. The lab snapshots the current timeline and runs a separate worker. It never connects to a gateway, changes the show, or enables laser or pyrotechnic output. A rehearsal cannot certify equipment or clear an audience area.

Current show, Playback monitor and export traces share one recording check. A linked score needs its matching recording or saved spectrum and a compatible duration. A renamed file can match by digest. If the linked track is unavailable, **Beat grid** means the lab is using timing alone. Reattach the recording before judging audio response. Nightfall’s bundled analysis is available with the original duration. Unlinked shows can still use a local track of the right length or the demo score.

## A first run

1. Start with **Current show** or choose a test rig. **Run test** with the standard suite. Leave the panel open until the cue trace appears. Cancel or close to release the worker.
2. Select a cue in the color strip, trace or table. Review the first 100 ms, mean light, maximum lit count, first sampled frame, peak and slowest cycle. The top strip uses a palette preview before the run and a sampled color at peak output afterward.
3. Open **Music** to compare the light before and after each recording marker. **Faults** shows which receivers diverged, the change in musical impact and the first healthy frame checked after recovery.
4. In **Equipment**, expand a manufacturer row to inspect each inactive slot. Check fixture activity, factory vectors, blackout tests and changing channels by universe. The bank counts use the same classification as [control coverage](control-coverage.md). Active calibration count is separate from the manufacturer reference calculation.
5. Save JSON. Change the design, reopen the lab and use **Compare a previous run** to find changed cues. The lab compares the healthy stream even when the two runs inject different faults.

| Preset | Patch | Workload |
| --- | --- | --- |
| Nightfall · Red Rocks | 400 fixtures, 101 universes | Full measured recording, extended patch |
| Nightfall · Compact tour | 400 fixtures, 93 universes | Same recording, smaller modes |
| School theatre | 36 fixtures, one universe | Two minutes, fixed specials |
| 120-pixel strip | 360 channels | Two minutes, addressable pixels |
| 200,000-pixel wall | 600,000 channels, 1,177 universes | Eight seconds with a transition at four seconds |

These are representative Studio designs. They make no claim to reproduce a venue's installed inventory. The small examples and wall use the generated demo signal. The Nightfall presets use the measured recording features. A current Studio recording can use the attached audio analysis. A clock-only run has no independent audio measurement.

## Read the trace

DMX is sampled every 25 ms. A cue that starts between ticks can wait almost 25 ms for its first sample even if the player has time to spare. **Drift** in Cue trace measures that offset. **Slowest cycle** measures elapsed processing time. The orange dashed line marks 25 ms. The graph shows peaks in up to 720 time bins and clips the cycle display at 100 ms. The table and saved report retain actual maxima.

## Investigate a slow frame

1. Run the current show or an example. Choose **Timing** for the slowest full cycle, or select a cue in **Cue trace** and choose **Inspect timing**. The two buttons at the top select the slowest complete cycle and the slowest frame preparation. These can occur in different cues. Each breakdown uses one actual frame.
2. **Render** includes playback, signal evaluation and motor checks. **Encode** completes the DMX bytes. **Ready** measures both steps together. **Decode** reads the packet directory and reconstructs fixture values. **Verify** compares those values with the intended targets. The original strict test still counts any full cycle over 25 ms, including the first. Scheduling pauses count. Fault injection, additional blackout probes, report processing, display, network delivery and mechanical response are separate.
3. Review the stage and **Inspect fixture channels**. Choose a unit and address range. Change cues to compare the same fixture. The stage decodes a copy of the actual rehearsal bytes before any fault was injected. It uses simulated optics and excludes production effects and media. Off, fixed and held slots follow the same classification as **Equipment**. **Review channels** on the results banner explains which profile functions are unavailable.
4. **Save JSON** before leaving. The report includes timings and cue fingerprints. The worker retains up to 16 MiB of frame copies for this session, giving both overall peaks priority. If a per-cue image is unavailable, timing data remains. The report excludes these raw copies.
5. For an idle, seekable current show, **Open this time in Design** pauses the timeline at the selected instant. Design shows the full production. At a cue boundary it may show the target look while the captured frame is still fading. Motor history, preview-only moves, video and effects can make it look different. Choose **Rehearse at 40 Hz** to carry the selected time and universe into the [Playback monitor](playback-monitor.md#find-a-missed-beat). It opens in Preview only and stays dark until GO. Pause to locate an interruption in Timing history. Both actions close the lab report, so save its JSON first.

**Prepare before GO** samples up to four ticks from each of the first six cues on a disposable timeline. It sends nothing to a transport. The lab and Playback monitor then start fresh players. Setup time and preparation frame count are recorded separately. **Cold start** in the lab skips the disposable player. Both measure every tick from zero and use the same limit. Compare runs on the same machine with the same startup choice. Repeat cold measurements with a fresh process or worker.

In JSON, `result.timing.byCue` holds each cue’s slowest sample or null for an unsampled cue. `tick` is zero-based, `atMs` is show time, and `cue` is a one-based array position. The call number appears in `cues[cue - 1].call`. `longestOver` counts consecutive full cycles over budget across cue changes. The old `result.p99Ms` and `result.overBudget` fields retain their full-cycle meaning. Comparisons show the change in overruns when both compatible reports have valid counts.

Light is the mean across enabled fixtures, each with equal weight. Within each fixture the lab averages the strongest RGB component of each cell. This normalized signal measures programmed contrast. Use [photometry](photometry.md) for predictions in lux. Stage video, atmosphere, spectator position and the perceived color of a physical lens require other tests.

Nightfall has eight recording-relative markers independent of cue placement. Import a JSON array to replace the marker list for any track. Up to 512 entries are accepted in ascending seconds inside the timeline. The optional file is limited to 1 MiB.

```json
[
  {"time": 12.25, "scene": "suspense", "reason": "Drums cut out"},
  {"time": 13.5, "scene": "drop", "reason": "Bass returns"}
]
```

The check compares seven frames before each marker with eight starting at the first sampled frame on or after it. A cue more than 50 ms away is flagged. Drop, finale and accent expect a lift of at least 1.5 percentage points. Suspense expects no increase. A breakdown that brightens more than 1.5 points is flagged. These are review criteria. Intentional darkness, hue shifts or a slow crossfade may be the right choice. A successful check cannot establish artistic quality.

## Faults and recovery

- The suite selects an enabled motorized unit when possible. It holds or drops its universe, cuts one fixture's simulated power and delays one universe by four frames. A separate freeze starts on the selected head's first decoded travel. A stationary unit is explicitly unexercised.
- To choose another target, select a single fault. Set a fixture number or universe, start time and duration. A stuck slot also needs the address and byte. A delayed universe uses zero until there is enough history. Select a cue to set the start to its next sampled frame. Leave at least one healthy frame before and after the fault.
- Each scenario uses a separate receiver. A missing universe can affect just part of a segmented strip. Power loss sets the virtual emitter to zero. A frozen head holds its previous decoded pan and tilt. Unknown or unsupported values are flagged. Recovery checks the next clean sample. Power cycling, homing, motor slew, mechanical backlash, persistent packet loss and thermal behavior require separate qualification.
- The musical impact table recomputes the mean light change with each fault in place. A position or hue failure can have a zero intensity change. Up to 20 affected fixture examples are included per fault. Use a single-target run to inspect another unit.

## Compare field evidence

**Compare a capture** accepts a PCAP or PCAPNG up to 16 MiB. Select a single Art-Net or sACN route, enter the network address corresponding to Studio universe 1 and specify the show time in ms of the first matching data packet. The lab rounds relative packet times to the nearest 40 Hz frame and compares up to 512 slots per record. It flags ambiguity, incomplete universes or frames in the observed interval, synchronization problems and differences. Up to 24 slot discrepancies identify the time, fixture and address. A matching sample covers only the received interval. Trimming a capture can remove context. A gateway may also have independent merge, timeout or refresh behavior.

**Compare meter readings** accepts an open-white [meter CSV](bench-meter.md) up to 1 MiB. Use independently measured conditions and a fixture with an active fit. An estimated field angle or an interpolated dimmer curve can affect the comparison. Meter readings, packet captures, audio and baseline files are processed locally. Exported reports can include fixture IDs, names, cue titles, readings and mismatch bytes. Review before sharing.

Keep [physical equipment qualification](equipment-qualification.md) separate. Changing fit, accessory or measured rate settings changes the qualification assignment. The [paired player drill](automatic-standby.md) measures real process transitions on loopback. It shares one authority and bridge. A second computer, network path and actual receivers are still required to qualify a venue.

## Check a shutter, tube or continuous rotation

Choose **Current show** and **Healthy receiver**. Use a cue that runs a mapped shutter or spins an axis, then a lit cue with **Open** or **Stop**. In **Equipment**, check the fixture, address and show time of the first discrepancy for each unit. The JSON saves those details under `result.mismatches[].accent`. One sample is one mapped channel on one frame. Active samples have a nonzero decoded target. The separate blackout count covers one test per mapped channel at each cue entry.

If the report says a rate byte also means Open, verify the shutter chart for that exact mode. A byte can match the encoded target while the chart assigns two meanings to it. The lab reports this as a range issue. It continues checking raw bytes but skips further receiver comparisons for those controls on that fixture and frame if the shutter cannot be verified. A fixture without mapped channels contributes no samples. Software flashes and measured pulse shape require separate tests.

In **Receiver fault**, choose **Stuck DMX slot**. Select the universe and slot, then enter a different value and a time when that control is active. In **Faults**, compare the changed controls, sample counts and rejoin time. A tube or spin error can leave RGB and absolute aim unchanged. A missing or undecodable receiver has no reliable control readback.

## Return a Nightfall drawing and keep an operator edit

Run these commands from the repository using Node 22. Use a new empty directory outside the repository. The browser check needs Python Playwright and Chrome. It opens a temporary copy of the local build and blocks network output.

```sh
npm run build
mkdir ../nightfall-review
npm run lab:return -- --out ../nightfall-review
python scripts/smoke_nightfall_return.py ../nightfall-review
```

The first rehearsal uses fixed Chrome and Velvet style commands. For a quick check without files, run `npm run lab:return`. Add `--full` after the npm separator to compare every 40 Hz frame of the song. The short check runs through 16 seconds, including a cue-only override and its restore. Both runs compare CAD, the playback worker's rendering code and the portable player after a pack and reload. They share the same engine. An independent reader or receiver is still needed to catch common errors.

To use actual local inference instead, point the following command at a trusted llama.cpp server executable and a local GGUF file. Supply a **new** output path. This version creates the directory itself. Use Python 3.11 or later with pymvr 1.0.7 and pygdtf 1.4.5. The server must support offline mode, the OpenAI-compatible JSON schema interface and the flags in the script.

```sh
python scripts/check_nightfall_return.py --server "/path/to/llama-server" --gguf "/path/to/model.gguf" --full --out ../nightfall-model
python scripts/smoke_nightfall_return.py ../nightfall-model
```

The model receives two fixed briefs and Studio's equipment and musical summaries on loopback. It must choose Chrome for the metallic brief and Velvet for the intimate one. Studio composes the keys. An unexpected response fails the test. The script shuts down its own server and writes `verified.json` only after checking the approved file's SHA-256, the saved rehearsal report and the independent readers. It never contacts a hosted provider.

To review the generated material yourself, use a disconnected workspace.

1. Open `local.show.json` and import `incoming.mvr` as a CAD revision. Choose `base.mvr` as the original drawing and resume `production.cad.json`.
2. Inspect the focus conflict, new support, Rivale mode and retired apron unit. Prepare the revision. Cue 12 should keep its original lighting. The other 31 looks change. Switch the virtual replacement on to inspect the new wheel address. The protected pan and tilt stay fixed even though the mount moved. Check where the beam lands.
3. Apply once and compare a saved show with `approved.show.json`. Undo should restore the local file. Redo should restore the approved show. The replacement stays muted. The package does not authorize output.

For a channel check, choose cue 2, start the comparison and expand **DMX channels**. Choose all channels and search for `U1.035`. The original Rivale selects the gobo with byte 24. Follow the control to `U1.024` on the replacement. Its byte is 0 while muted and 24 during virtual audition. Follow it back to check the original programming. This link requires one matching fixture ID and an unambiguous mapped control on both sides. The physical address comparison still shows any other control that took its place.

In from-start comparison, a mark between frames sets the phase of the 25 ms steps after the cue begins. Reopening that position reconstructs the same motion and channel history. The automated check steps from 3.5% through cue 2 and reopens the resulting mark at 7.9952728 seconds. The browser check also denies access to the workspace, restores access and retries the same draft. See [what stays saved](show-files.md#when-apply-cannot-save).

The drawings are synthetic. Studio writes the approved truss and clamp to the public MVR hierarchy. The rehearsal strips Studio metadata, checks the public IDs and verifies that a deliberately misplaced head requires an explicit support correction. Test the receiving editor before relying on that association. The rehearsal checks wall animation parameters, never the rendered picture or a physical LED processor.

## Compare two playback processes and the packaged player

Use either Nightfall drawing rehearsal folder above. Build the player from the revision under test. Keep the reference directory unchanged for a comparison across builds.

```sh
npm run build
npm run lab:pair -- ../nightfall-model
node scripts/profile_playback.mjs ../nightfall-model
node scripts/profile_playback.mjs ../nightfall-model --alloc --frames 1500
node scripts/profile_playback.mjs ../nightfall-model --cpu
node --test --test-concurrency=1 scripts/test_nightfall_processes.mjs scripts/test_player_pair.mjs
```

The pair test starts a Studio playback core and a second Node process that packs and reopens the portable show. Each loads the same approved file and computes its own motion history. The test compares all 101 universes, including the disconnect masks, against each other and checks the combined digest against `rehearsal.json`. The full run checks 7,309 ticks. A 641-tick reference checks only the first 16 seconds. Both use the bundled Nightfall measurements. Neither needs a copy of the audio.

The fault passes terminate the primary just before cue 2. They test both watchdogs on continuous positions and on in-memory 25 fps ArtTimeCode sampled every 25 ms. The authority renders only the positions it accepts. The backup keeps rendering through the gap. A new primary rebuilds its history before a simulated operator hands the show back. The test rejects duplicate transfers, clock discontinuities, stale labels, wrong cues and loss without a standby. A separate byte comparison catches a deliberately wrong master level. In paired operation the desks report time and cue, while the authority owns the show data.

Read `missingTicks` for skipped publications, `authority.differingFrames` for differences on the frames actually rendered and `maxDecodedDegrees` for the largest differences in commanded pan, tilt and zoom against uninterrupted playback. A second renderer must reproduce the same gapped sequence exactly. Differences from uninterrupted motion remain visible for review. Any other changed channel, a nonzero replacement slot or a mismatch on the last tick of this passage fails this case.

This test runs entirely on one computer. It advances synthetic time after each batch and pauses that clock during replacement startup. It assumes acknowledged delivery and models the arbiter directly. It measures neither recovery latency nor physical travel. No network packets leave the test. The bridge must refuse the muted fixture. Use the [independent-host procedure](automatic-standby.md) for gateway testing with a separately reviewed rig.

The profiler loads the renderer from the local build in `dist/Open-Ambilight-Player.zip`. It warms a disposable player first. A shorter `--frames` run reports a prefix hash and sets `referenceMatched` to `null`. Inspector sampling changes performance. Use the strict touring runs below to check the complete render, encode and receive path.

## Measure recovery while the show advances

Generate a fresh full rehearsal above. The recovery check needs `approvedSha256` in `rehearsal.json` because it measures only part of the performance. It rejects an older report or an edited approved file. Use a quiet computer and keep each run, including failed attempts.

```sh
node --test --test-concurrency=1 scripts/test_nightfall_recovery.mjs scripts/test_nightfall_processes.mjs scripts/test_player_pair.mjs
node scripts/nightfall_recovery.mjs ../nightfall-model --strict-timing
node scripts/nightfall_recovery.mjs ../nightfall-model --cue 7 --watchdog-ms 250 --strict-timing
```

The full test stops a primary process before the rescored drop at cue 7 and the protected look at cue 12. It runs each fault with 125 ms and 250 ms watchdogs. History before the stop is accelerated. The clock then advances in real time through loss, replacement startup, replay, simulated operator approval, handback and standby requalification. Each new process checks its rebuilt packets against the growing history. No replayed label can vote. Once caught up, the two processes run in lockstep in the harness. A stalled process can therefore delay the test coordinator.

- `firstVoteMs` measures the first accepted standby vote after the loss. `firstOutputMs` includes the authority's render. `returnAfterMs` ends on the first resumed primary render. These are local measurements with in-memory clock messages. There is no network, gateway or device acknowledgement.
- `coverage.missing` includes every skipped publication. `gaps.watchdog` and `gaps.handback` identify the wait for the watchdog and the drain until the next advancing clock label. Additional skips appear in `gaps.other`. `coverage.late` counts published frames that finished over 25 ms after their scheduled tick. Strict mode fails on any missed or late frame, including the deliberate pauses in the current handover policy.
- The authority replays accepted timestamps after measurement and compares every byte. `maxDecodedDegrees` describes differences from an uninterrupted reference in commanded angles. A stopped case reports partial progress and an error. Keep that result separate from completed measurements.

## Repeat from the command line

Use Node 22 and install dependencies with `npm ci`. Each JSON output needs a new filename. Use different output folders for repeats.

```sh
npm run lab -- --all --out reports/base
npm run lab:transfer -- --strict-timing --out reports/transfer.json
npm run lab -- --rig extended --rig compact --strict-music --baseline reports/base --out reports/repeat
npm run lab -- --show design.json --markers music.json --strict-music --out reports/song
npm run lab -- --show design.json --capture desk.pcapng --protocol sacn --first 1 --offset 30225 --meter readings.csv --out reports/bench
```

`lab:transfer` builds a separate 400-fixture Nightfall simulation with a Color STRIKE M and Cobra in two floor positions. It attempts an incompatible mode, then tries JDC1 Normal, rescoring with Velvet. It checks protected controls at the first drop and after the next fade, undoes and reapplies the change, and checks that the reopened replacement stays muted. Only the virtual copy runs the full song with all 400 fixtures. The test requires responses at eight music markers and recovery from eight faults, including the independent shutter, tube and spin failures. Use an existing output directory and a new JSON filename. Real fixtures may drive different emitters with the same duration byte.

To compare cold and prepared runs in separate Node processes, use empty output directories.

```sh
npm run lab -- --rig extended --strict-music --strict-timing --out cold
npm run lab -- --rig extended --prepare --strict-music --strict-timing --baseline cold --out prepared
```

Even a failed timing run writes its evidence. The CLI defaults to cold startup. Without options the CLI runs the strip and theatre. The CLI uses a clock for arbitrary project files unless the show matches the packaged recording. Keep the signal source and patch identical when comparing runs. A changed cue time or addressed DMX fingerprint fails the baseline check. These 32-bit FNV-style regression fingerprints include network addresses and exclude the local hold directory. Collisions are possible. They are unsuitable for authenticating files or proving stream identity.

Receiver discrepancies, missing cues, blackout differences, failed vectors, reference model drift, failed rejoin and evidence discrepancies fail the CLI. `--strict-music` requires markers and enforces the musical checks. `--strict-timing` fails on even a single cycle over 25 ms. Other observations such as unused slots and unexercised faults remain visible for review.

Add `--telemetry` to `npm run lab --` or `npm run lab:transfer --` with the same options to investigate a missed deadline. The report records all counts, the first 128 late frames and both peak frames. Compare phase timings with garbage collection intervals, memory, thread CPU time where available and process CPU time. CPU counters can be coarse. An overlapping collection can include waiting and does not establish the cause of a delay. These probes can perturb timing. Repeat without them and keep the strict gate enabled.

The Pages build repeats the small rigs on each push or pull request. The **Touring rig laboratory** workflow runs the five presets, compares prepared Nightfall with the cold run, and includes a full simulated dual-protocol replay and the TLS paired-player drill on relevant main-branch pushes, weekly and on demand. It retains reports for 14 days. Hosted CPU times are useful for finding regressions, with separate timing runs needed on intended playback machines.

The paired job uses the built player archive on all stations. After `npm run build`, use `python scripts/smoke_player_pair.py --tls --touring --packaged --report pair.json` to repeat locally with Python cryptography installed. Each passing scenario records the tested archive digest. The simulation uses a generated timing signal on the Nightfall patch. The separate music and transport tests use measured Nightfall features.

The simulated receiver now observes at least 20 complete primary sync pulses before backup GO and 10 more after standby qualification. This separates startup load for the two desks on shared runners. Every interval, including pre-roll, counts toward the measured sync gap. No deadline, transfer threshold or renderer count is relaxed. A fault ends the run. In the report, `pendingReadiness` identifies the last stage and sampled desk health on failure. Compare renderer count and drop notices with `pendingClock` before blaming the timing source. Completed cases retain the same evidence under `readiness` and `clockSource`. The drill deliberately tests a staged startup. Simultaneous startup and independent host timing require separate qualification.
