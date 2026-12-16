# Touring rig lab

[Open Nightfall in the lab](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=redrocks&panel=lab) or choose **All tools → Touring rig lab** in Studio. Stop active output and external chase first. The lab snapshots the current timeline and runs a separate worker. It never connects to a gateway, changes the show, or enables laser or pyrotechnic output. A rehearsal cannot certify equipment or clear an audience area.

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

DMX is sampled every 25 ms. The first tick on or after a cue may be nearly 25 ms late even with ample processing time. CPU timing measures the local playback render, encoder and healthy decoder. It excludes fault probes, report construction, GPU display, network transport and mechanical response. The orange dashed line marks 25 ms. CPU display clips at 100 ms and the table retains actual maxima. The graph shows peaks in up to 720 time bins. The JSON retains per-cue and per-fixture statistics. First-frame warmup or other processes can affect timings.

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

## Repeat from the command line

Use Node 22 and install dependencies with `npm ci`. Each JSON output needs a new filename. Use different output folders for repeats.

```sh
npm run lab -- --all --out reports/base
npm run lab -- --rig extended --rig compact --strict-music --baseline reports/base --out reports/repeat
npm run lab -- --show design.json --markers music.json --strict-music --out reports/song
npm run lab -- --show design.json --capture desk.pcapng --protocol sacn --first 1 --offset 30225 --meter readings.csv --out reports/bench
```

Without options the CLI runs the strip and theatre. The CLI uses a clock for arbitrary project files unless the show matches the packaged recording. Keep the signal source and patch identical when comparing runs. A changed cue time or addressed DMX fingerprint fails the baseline check. These 32-bit FNV-style regression fingerprints include network addresses and exclude the local hold directory. Collisions are possible. They are unsuitable for authenticating files or proving stream identity.

Receiver discrepancies, missing cues, blackout differences, failed vectors, reference model drift, failed rejoin and evidence discrepancies fail the CLI. `--strict-music` requires markers and enforces the musical checks. `--strict-timing` fails on even a single cycle over 25 ms. Other observations such as unused slots and unexercised faults remain visible for review.

The Pages build repeats the small rigs on each push or pull request. The **Touring rig laboratory** workflow runs the five presets, a full simulated dual-protocol replay and the TLS paired-player drill on relevant main-branch pushes, weekly and on demand. It retains reports for 14 days. Hosted CPU times are useful for finding regressions, with separate timing runs needed on intended playback machines.

The paired job uses the built player archive on all stations. After `npm run build`, use `python scripts/smoke_player_pair.py --tls --touring --packaged --report pair.json` to repeat locally with Python cryptography installed. Each passing scenario records the tested archive digest. The simulation uses a generated timing signal on the Nightfall patch. The separate music and transport tests use measured Nightfall features.

The simulated receiver now observes at least 20 complete primary sync pulses before backup GO and 10 more after standby qualification. This separates startup load for the two desks on shared runners. Every interval, including pre-roll, counts toward the measured sync gap. No deadline, transfer threshold or renderer count is relaxed. A fault ends the run. In the report, `pendingReadiness` identifies the last stage and sampled desk health on failure. Compare renderer count and drop notices with `pendingClock` before blaming the timing source. Completed cases retain the same evidence under `readiness` and `clockSource`. The drill deliberately tests a staged startup. Simultaneous startup and independent host timing require separate qualification.
