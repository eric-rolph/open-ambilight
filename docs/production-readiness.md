# Production readiness

Open [Control coverage](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=redrocks&panel=coverage&tab=patch) to see what the fixture modes actually encode. [Check the protocol audit and laser safety boundaries](control-coverage.md) before planning a venue handoff.

**Recommended role today** — use Studio for lighting design, music studies, cue programming, rig transfer and rehearsal. On a smaller installation with verified equipment it can also be a playback desk. Treat it as a secondary tool on a Broadway production or a touring headline show. Keep a commissioned desk and proven recovery path in charge of the performance.

The project format accepts 8,192 fixtures, 250,000 pixels, 512 cues and 24 layers per cue. The addressed path caps occupied universes at 4,096 within protocol ranges. These are validation ceilings. They do not predict frame rate, network throughput, timecode stability or compatibility with any specific rig.

Run [virtual rig rehearsal](music-and-rehearsal.md) to compare the player with a DMX receiver, exercise the bridge in memory and identify fixture modes that need more work.

The [Nightfall touring rehearsal](nightfall-touring.md#repeat-the-software-checks) exercises the newer 101-universe patch. It includes a separate local UDP check for both lighting protocols. The 58-universe studies below use different configurations.

## Nightfall qualification update · 15 December 2026

The extended rig assigns 40,440 slots. Of those, 35,736 respond to mapped controls, 1,440 hold settings, 240 are fixed or gated and 3,024 send zero. A zero byte can have a physical function. Review each mode and patch before use. Earlier projects keep their saved assignments. Reselect the current factory mode to opt into [native blade and wheel travel](touring-fixtures.md), then verify the resulting patch and custom settings.

| Evidence | Limit |
| --- | --- |
| 7,309 frames, 32 cues, 400 fixtures, 101 universes, 40 Hz. The Windows offline computation took 7.23 ms at the 99th percentile, with no frames over 25 ms. The fault test deliberately dropped 93 frames. | This measures computation on one PC. Wire latency, frame presentation, physical movement and optical alignment remain unmeasured. |
| Full simulated transport compared 755,926,016 slot bytes with no differences. A separate UDP loopback test sampled one frame per cue. The [independent sACN receiver](reference-network.md) decoded every sampled slot in both network modes. | In the receiver loss simulation, the backup appeared after about 2.5 seconds without the primary. [Operator takeover](independent-player.md#manual-standby-on-a-second-computer) requires independent primary isolation. Automatic cross-host failover is unavailable. |
| [RDMnet discovery](rig-discovery.md#verification-boundary) and device feedback worked with ETC's example broker and device. | The device reported no downstream endpoints or sensors. Physical gateway routing and sensor values need hardware tests. |
| [MVR revision](gdtf-breaks.md) agreed with independent readers on fixture UUIDs, breaks, starts and widths for 164 fixtures and 9,353 slots across six local plots after an edit per plot. | No guarantee of rendering equivalence, general dependency support or native desk import. [Sequence comparison and OSC](show-control.md) are review tools. Native MA-Net3 and Eos sessions remain unavailable. |
| Six real local Qwen 2.5 3B requests produced eleven constrained commands in the [synthetic rig test](ai-tracking-check.md). | This exercises editing and validation. It does not establish artistic quality or real-time performance. |

Use **Control coverage → Protocols → Equipment check** to save a worksheet after route review. Leave results unfilled until observations exist. **Specialist FX** saves review notes and a simulation brief. The rehearsal and handoff provide no laser or pyrotechnic device control, exposure assessment, permission or clearance.

## LED wall rehearsal

On 14 December 2026, the [Counterpoint](show-assistant.md#pixel-design) mix ran through the offline player model at 40 Hz for 182.72 seconds. The run exercised 400 fixtures, 58 universes and 32 cues. All 7,309 frames fit the 25 ms computation budget on the test Windows PC. The 99th percentile was 4.49 ms. The simulator found no missing cues, dark-state errors, position errors or decoded mismatches. It deliberately dropped 93 frames to exercise stale data and recovery. In memory, the Art-Net and sACN checks covered 425,488 and 427,054 packets respectively.

The [Three Voices](show-assistant.md#edit-several-surfaces-together) run added separate tracks on the 768 backline and 256 ambient LEDs. All 96 cue and surface settings matched the editable rehearsal draft. On the same 7,309-frame exercise the 99th percentile was 6.25 ms, with no computation overruns, missing cues, dark-state errors, position errors or decoded mismatches. A separate test changed just the backline, compared all 400 fixtures and removed the override. The encoded output returned to the original bytes.

The [pixel transfer exercise](rig-transfer.md#route-the-pixel-score) used shows exported through the browser after saving and reopening each rig map. Both ran 7,309 frames at 40 Hz. Both runs completed with no missing cues, never-lit fixtures, computation overruns, dark-state errors, position errors or decoded mismatches. Each fault exercise deliberately dropped 93 frames.

| Destination | Programmed looks routed | Universes | 99th percentile computation | Visual differences flagged in Review |
| --- | --- | --- | --- | --- |
| Arena · 48 fixtures | 96 of 96 after recovery | 8 | 2.53 ms | 0 threshold changes. The wall projects onto 64 center LEDs. |
| Single 120-LED strip | 32 of 96 | 1 | 1.76 ms | 31 cues lose the moving beams. All 32 cues light the strip. |

Reproduce with `scripts/smoke_tour_pixels.py` against the built site, `scripts/rehearse_rig.ts` on the exported shows and `scripts/check_wire.py` on their captures. Set `STUDIO_SAMPLE_DIR` to retain the browser exports. The clock and packet transport are simulated. These timings exclude browser graphics, real network delivery, fixture processing and optical response. An M1 frame rate, calibrated wall appearance and live failover still need independent measurement.

## Checking the impact of a draft

In the [output exercise](show-assistant.md#output-check), a two-step edit in cue 7 changed 2,352 shared DMX slots on 60 fixtures during 300 samples. Dropping the footlight step left 2,304 slots on 48 backline strips. The 7,309-sample comparison found changes in cues 7 and 8 because of the fade. All 29,184 assigned addresses were shared by both patches. Run `python scripts/smoke_output_trace.py http://127.0.0.1:5284/ --full` against the preview build to repeat the exercise in Chrome.

A local Qwen2.5 3B Instruct session initially produced Blades but omitted a requested speed. With **Keep exact** active the validated draft used speed 92. Manual reversal gave −92 without another request. In both cue checks all affected fixtures were on the backline. This is one controlled example of a model working with operator constraints.

## Working from the same show

Click the project name. **Design**, **Program** and **Live prep** group tools by task. Search spans every group. These views do not change the OS, firewall, device permissions, GPU settings or network adapter.

1. **Design** — Establish one authoritative plot. Bring in supported scenic geometry and fixture data. Preserve IDs. Resolve all MVR conflicts before replacing the patch. Check actual fixture mode, fixture order, focus and address at the destination. Use [Circuit schedule](circuit-book.md) for entered load, cable length and circuit assignments. Save the separate planning budgets with the show archive.
2. **Program** — Choose the music workflow or a theatrical GO stack. Keep a baseline show. Edit the Song arc, layer colors, movement, palettes, timing and transitions. Check each major change from the intended camera. Recheck physical focus after moving or replacing fixtures. For a multi-song show, prepare and relink each recording before scoring. Use [AI connections](ai-connections.md) and [Set list](set-lists.md) for an editable proposal.
3. **Live prep** — Run Show check and the full set check. Review cue triggers, offsets, skipped entries, transfers, media availability, take playback and recovery. Use [Rehearsal changes](rehearsal-diff.md) to compare against the baseline. Save the crew CSV, snapshot and production ZIP. Store the original CAD, profiles, music, media and console-native files alongside them. Reopen a copy on a second workstation offline before the handoff.

## Assessment against the reference workflows

| Workstream | Implemented here | Remaining work before claiming parity |
| --- | --- | --- |
| [Spotlight design and previsualization](https://app-help.vectorworks.net/2026/eng/VW2026_Guide/LightingDesign1/Workflow_Previsualization_with_Spotlight.htm) | Venue and scenic editing, [fixture attachments](stage-geometry.md#move-a-lighting-position), local spacing and interactive focus checks, OBJ/DXF/GLB subsets, targeted [MVR exchange](production-exchange.md), fixture profiles, cue and focus paperwork | Complete CAD and BIM round trips, manufacturer-specific truss systems, distributed loads and suspension points, orientation fidelity, structural calculations and full fixture geometry |
| [Power schematics](https://app-help.vectorworks.net/2026/eng/VW2026_Guide/Cables/Concept_Power_schematics.htm) and [ConnectCAD reporting](https://app-help.vectorworks.net/2026/eng/VW2026_Guide/ConnectCAD/Creating_ConnectCAD_reports.htm) | Shared fixture fields, grouped circuit budgets, incomplete-data checks, patch spans and CSV | Connected electrical and signal graph, routed cable lengths, rack-unit allocation, feeder and phase modeling, validated engineering calculations and sign-off |
| [grandMA3 sessions](https://help.malighting.com/grandMA3/2.2/HTML/network_session.html) and [multi-user operation](https://help.malighting.com/grandMA3/2.3/HTML/user.html) | GO sequences, split timing, effects, motion, executors, playback recording, linked palettes, external input and a read-only monitor | Independent programmers with partitioned control, tracking and cue-list equivalence, concurrent edit arbitration, redundancy across hosts and tested master takeover |
| [Augment3d fixture workflows](https://www.etcconnect.com/WebDocs/Controls/EosFamilyOnlineHelp/en/Content/19_Augment3d/03_Fixtures_in_Augment3d/Working_with_Fixtures_in_Augment3d.htm) and [scene import](https://www.etcconnect.com/webdocs/Controls/EosFamilyOnlineHelp/en/Content/19_Augment3d/04_Augment3d_Objects/Supported_3D_File_Formats.htm) | GPU stage, volumetric beam preview, recorded focus points, placement and configurable audience cameras | Survey alignment, mobile AR focus, complete orientation and optics, calibrated IES/photometric modeling, measured color response and glare analysis |
| [Layered production data](https://openusd.org/release/intro.html) | One Studio show, undo history, versionable JSON, snapshots, production archives, worker-based ID comparison | Layered USD composition, departmental write authority, merge conflict handling, linked external revisions, distributed storage and recovery tests |
| Music direction | Beat and structure estimates, signal-based peak ranking, browser and model scoring, set-wide revision, protected layers and locks | Live unknown songs have no guaranteed advance knowledge of a drop. Improve with annotated recordings, stems and operator-confirmed markers. Measure false hits, missed returns and latency across genres |
| Control and timing | [Independent player](independent-player.md) with dual renderer threads and a local journal, [ArtTimeCode timeline input](independent-player.md#follow-arttimecode), browser engine, reviewed per-universe routing and mirrors via [Art-Net and sACN bridge](show-network.md), semantic fixture attributes, MIDI, LTC, MTC, timecode editing, live takes | Direct MIDI and LTC in the independent player, external set-list chase, PTP/genlock, backup state replication between computers, priority merge, multi-interface routing, receiver diagnostics, broader console/show-control adapters and device verification |
| Extended stage effects | Cueable visual simulations and an effects timeline | Simulation volume and brightness do not predict physical effect performance. Model proposals do not operate pyro or audience lasers. Keep specialist effect systems and approvals separate |
| Offline use | Application assets, local state, downloadable shows, local model option | Verified pinning of a complete show and assets for a defined period. A browser cache can be evicted. No automatic remote archive, guaranteed retention window or licensing proxy |

## What a venue replacement would have to demonstrate

**Independent playback and recovery.** Studio’s own output depends on its browser frame loop. The [independent player](independent-player.md) runs a detached timeline or GO stack outside the browser. Two worker threads compare output and share one supervisor. Local rehearsals continued after closing the editor and desk and after terminating one renderer. A routed rehearsal sent 11 sparse universes across three simulated destinations with two mirrors. In-memory captures checked changed-address rejection, mapped bytes, held positions, stop, watchdog and sACN termination. A second test compared the 400-fixture festival worksheet with 2,316 in-memory datagrams from two short player runs across five simulated nodes, including a deliberate link loss. It covered 58 universes with 74 packets per ordinary frame. These checks leave host loss, independent standby takeover, timecode drift, actual packet delivery and recovery on the physical rig unresolved. Test the full show under representative load with independent instrumentation. Keep a proven fallback in control until those tests pass.

**ArtTimeCode rehearsal.** A local 30 fps loopback source drove the downloaded [festival clock kit](https://eric-rolph.github.io/open-ambilight/?show=clock) from pre-roll through the complete two-minute Nightfall timeline. Both browser tabs closed after GO. The test observed all 20 cues on 400 fixtures across 70 universes, two renderers, 4,994 rendered frames, no scheduler misses, no lock change and a dark end. The highest sampled rolling compute p95 was 3.05 ms. At roughly 90 ms polling intervals, the newest input label led the last completed position by up to 66.67 ms. These are observations on one Windows computer with no bridge. They do not bound jitter or measure time from a media server to a visible light. Separately, a 25 fps test checked loss, rejoin and blackout through the routed bridge with simulated lighting sockets.

**Theatre acceptance.** Run an entire prompt book with long cue lists, nested follows, late GO, hold, back, jump, interruptions, rehearsal edits and a second operator. Compare fixture parameters and timing against the production console at every transition. Prove operator isolation and recovery during the run. The present 512-cue ceiling alone can exclude a production.

**Touring acceptance.** Use the actual plot, including mode revisions and calibration. Rehearse every cue against console output, then verify signal loss and recovery, busking over timecode, backup desk handoff and patched fixture substitutions. A 400-fixture visualization test measures render performance only. It cannot establish real fixture output, throw, venue coverage or backup readiness.

**Lighting positions.** The [Spotlight attachment workflow](https://app-help.vectorworks.net/2027/eng/VW2027_Guide/LightingDesign1/Concept_Attaching_loads_to_rigging_objects.htm) informed the separation of set pieces from fixture assignments. The festival exercise has 144 attached fixtures across ten pieces. Browser tests move 24 lights together, adjust an individual light and verify coordinates, fixture IDs and addresses after reload. Unit tests cover MVR orientation and a production ZIP round trip. These tests leave external CAD interchange, rigging engineering, routed cable length updates and real-world optical alignment open.

**Production data acceptance.** Move a truss in the authoritative plot and verify all attached transforms, relative focus, patch, load and cable changes. Export and re-import through each external tool. Require an explicit diff of omissions and conflicts. Run a clean offline restore from the handoff package. Validate each manufacturer's channel chart on the selected mode before approving a hardware profile.

ETC · [Trademark and patent info: etcconnect.com/IP](https://www.etcconnect.com/IP/)
