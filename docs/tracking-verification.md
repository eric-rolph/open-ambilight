# Rehearsing fixture and playback tracking

Open [Nightfall tracking](https://eric-rolph.github.io/open-ambilight/?show=tracking&cue=2) for cue editing or [the Live desk](https://eric-rolph.github.io/open-ambilight/?show=desk&at=41) for independent playbacks. Start with [the cue exercise](cue-tracking.md) and [the two-playback handoff](live-playbacks.md#track-individual-attributes).

## What the tests establish

The following measurements came from one Windows development PC. The timeline runs offline in simulated show time. Its 25 ms budget at 40 Hz covers CPU rendering, DMX encoding and receiver comparison. It excludes browser graphics, network delivery and fixture response.

| Exercise | Workload | 99th percentile | Result |
| --- | --- | --- | --- |
| Nightfall tracking | 182.72 seconds, 400 fixtures, 58 universes, 7,309 frames | 5.75 ms | No receiver discrepancies, all 32 cues tested under blackout, 847 wheel samples and 7,309 zoom samples |
| Touring stress | 10 seconds, 399 profiled devices plus a 100,000-pixel strip, 626 universes, 400 frames | 11.11 ms | No receiver discrepancies across 113,532 zoom checks. No tracked wheel moves in this score. |

Both runs finished every measured cycle within 25 ms. The separate interruption scenario deliberately holds the last received values for three frames at each change. It measures potential stale data and does not predict switch behavior. The encoder and receiver share a factory catalog. A round trip can detect mapping and transport regressions while missing a mistake in a shared chart.

### Repeat the checks

Run from a checkout with project dependencies installed. Use fresh report names.

```sh
npx jiti scripts/rehearse_rig.ts tracking tracking-report.json
npx jiti scripts/rehearse_rig.ts stress stress-report.json
python -m unittest discover -s tests -p test_tracking_loopback.py
```

The tracking script adds a synthetic take to a copy of the practice score. Its two playbacks compete for pan, move zoom, select a stationary fixed gobo, address one RGB cell, assert and release. This exercise stays disconnected. The in-app **Show check → Rehearse virtual rig** uses your current timeline and take.

The UDP test sends a different synthetic frame through the Python bridge. It uses ephemeral ports on 127.0.0.1. Two cases cover operator Stop and a 2.5-second input timeout. The receivers verify 20 Art-Net and 32 sACN packets in total, including sparse universes, slot 512, packet sequence, dark output, held motion bytes and sACN stream termination. These tests do not measure plant latency, interference, multicast routing, node failover or actual fixture response.

The [tracking wire rehearsal](tracking-wire.md) connects the actual player to the bridge and two local UDP receivers. A Windows run verified 920 pre-rendered frames, including individual cells, independently selected wheels, a change of owner on pan alone, handback and a backward seek. The receivers compared 3,786,752 bytes without discrepancies including stop and termination. Across runs the longest observed interval varied from about 26 to 51 ms. The simulated fixture results and blank qualification sheet are separate. There is no physical device evidence.

The [AI tracking check](ai-tracking-check.md) made eight real requests to Qwen2.5 3B Instruct through LM Studio on CPU in 18.072 seconds total. Studio validated 13 commands. The model selected a blue shade. The brief prescribed the targets, operations and numeric values. After a competing full-strip level, the middle emitter alone returned to 50%. Studio rejected a protected pan, missing emitter, unsupported zoom and incompatible optics. This measures reviewed drafts. No live cue depends on inference timing.

Separate open-ended Nightfall scores used the same local model and the configured Cloudflare Cue Worker. The worker supplied five sections and Studio inferred three others. Its first draft had one distinct lead hue. Applying Color arc to that response gave five. The local draft had four. On the extended 400-fixture patch each of the two final drafts ran 7,309 samples with no receiver differences and two CPU cycles over 25 ms. Neither draft selected a physical wheel. These single examples establish provider connectivity and editable output. They do not establish general artistic quality or hosted fixture-level editing.

### Test the interface

With a build running at the address below, Chrome and Python Playwright installed, run

```sh
python scripts/smoke_tracking.py http://127.0.0.1:5284/
python scripts/smoke_tracking_depth.py http://127.0.0.1:5284/
python scripts/smoke_tracking_range.py http://127.0.0.1:5284/
python scripts/smoke_playback_tracking.py http://127.0.0.1:5284/
python scripts/smoke_playbacks.py http://127.0.0.1:5284/
python scripts/smoke_virtual_rig.py http://127.0.0.1:5284/
```

## Scope of the comparison

| Reference workflow | Studio evidence | Remaining gap |
| --- | --- | --- |
| [Eos multicell control](https://www.etcconnect.com/webdocs/Controls/EosFamilyOnlineHelp/en/Content/08_Manual_Control/Multicell_Fixtures.htm) | Independent level and mapped RGB per emitter, fixtures and cells traced separately | Arbitrary per-cell parameter sets and Eos master semantics |
| [Eos Assert](https://www.etcconnect.com/webdocs/Controls/EosFamilyOnlineHelp/en/Content/12_Cues_and_Cue_Lists/11_Multiple_Cue_Lists/01_Recording_to_a_New_Cue_List/Using_Assert.htm) | [Stored choices](live-playbacks.md#reclaim-only-the-values-you-need) per playback, step, existing part, fixture and tracked parameter. Manual Assert for a playback, one fixture or individual values, including emitter level and color. Editable take replay | Console-specific list semantics and live multi-fixture selection in one press |
| [grandMA3 playback](https://help.malighting.com/grandMA3/2.1/HTML/cue_playback.html) | Eight priority classes, per-cell HTP intensity and soft or hard LTP among tracked playbacks | Main timeline, programmer and snapshot arbitration comparable across all sources, native sessions and console-specific Goto behavior |
| [Augment3d fixtures](https://www.etcconnect.com/WebDocs/Controls/EosFamilyOnlineHelp/en/Content/19_Augment3d/03_Fixtures_in_Augment3d/Fixtures_in_Augment3d.htm) | Shared fixture IDs, [DXF fixture positions](dxf-fixture-positions.md), local motor transforms and [blade reference fits](blade-calibration.md) | Independent survey alignment, measured optical accuracy and actual wheel imagery |
| [Vectorworks Spotlight properties](https://app-help.vectorworks.net/2026/eng/VW2026_Guide/LightingDesign1/Lighting_device_properties.htm) | Tested patch validation, mode changes and fixture remapping | Native editable drawing fidelity, accessory and cell geometry, documentation and production paperwork |

The independent review reproduced and retested a takeover from a hidden pan, interrupted linear and delayed fades, a dark move under color-only playback, a cell held under a new parent level, and both mounting directions of an upright X4 Bar. The reviewer also checked all 74 catalogued stationary positions including open across six factory modes. That evidence supports these rehearsal paths. It does not certify a touring console replacement.

ETC · [Trademark and patent info: etcconnect.com/IP](https://www.etcconnect.com/IP/)
