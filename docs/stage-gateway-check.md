# Compare a lighting sender with a gateway-side capture

This offline check answers one question. Did the same sequence of Studio level packets appear at both recording points? It works across multiple Art-Net and sACN destinations, including mirrors, in a single comparison. To check whether the sender produced the intended lighting in the first place, compare it with the show in [Touring Lab](touring-lab.md). Use [Network rehearsal](show-network.md#rehearse-source-loss-and-inspect-a-capture) for discovery, controller feedback or multiple senders.

## Prepare the evidence

- Keep the original show, [route plan](show-network.md), recordings, capture locations, independent clock notes and recording loss counters. Use a review copy of the plan containing exactly the active destinations covered by both recordings. Include each mirror being evaluated. Blank or unused routes produce findings.
- Use one excerpt from the sender side and an independently recorded excerpt from the gateway side of the same run. Select the same complete frame range. Use a single active Studio source per destination and universe, full 512-slot frames and the corresponding synchronization packets. Keep preview, discovery, unrelated traffic and shutdown data in separate review files. The comparison flags unsupported or skipped records.
- Use classic PCAP or enhanced-packet PCAPNG. Studio accepts Ethernet with optional VLAN tags or raw IPv4, complete unfragmented UDP, up to 16 MiB and 100,000 packets per file. Use a single clock per file. Their absolute times may differ.
- Choose at least two frames, up to 255 for Art-Net or 256 for sACN. A sequence counter can wrap from 255 to its first value inside the excerpt. Repeated sequence numbers in the reference prevent reliable pairing. Split larger recordings into shorter excerpts with known boundaries.

## Run the check

From the repository with Python 3.10+, Node 22 and the npm dependencies installed, run the following command. Replace 80 with the expected number of frames **per output universe** in your interval. Choose a maximum gap in milliseconds appropriate to the rehearsal.

```powershell
python scripts/check_stage_gateway.py routes.json sender.pcap receiver.pcapng --frames 80 --max-gap-ms 50 --max-frame-span-ms 25 --out comparison.json
```

The checker reads local files and launches Studio's local decoder. It never opens a lighting socket or replays packets. Omit `--out` to print JSON. File output requires a new filename. A missing `--frames` uses the longest planned reference stream. This cannot detect a common trim at both ends. The default gap threshold is 2,500 ms. Treat it as a coarse interruption check and tighten it for cadence testing.

## Read the result

| Exit | Meaning |
|---|---|
| 0 | `matched` across the inspected samples |
| 1 | `review` with findings in the JSON |
| 2 | The command could not read, decode or write the requested evidence |

The report includes SHA-256 hashes for both inputs and the plan. Identical capture files trigger review. A different hash alone cannot prove independent collection. Each port row gives the Studio universe, network universe, receiver address, observed counts, maximum within-file gaps and compared slots. The report may expose venue addresses and up to four pairs of mismatched channel values per route. Keep the evidence private.

- Check `issues` before relying on a slot count. A missing planned port plus an unexpected one can indicate incorrect addressing. Check assignment, destination, source, sACN CID, priority and synchronization settings. A version 1 plan expects the bridge defaults. Version 2 checks the pinned source and transport settings.
- `missing` means a sender sequence number did not occur at the other recording point. Inspect capture drops, filters and excerpt boundaries before diagnosing transport loss. Up to 16 missing sequence numbers appear per route. Duplicates are counted separately and the first occurrence is compared. Reordered packets are paired by sequence.
- `mirrorsDisagree` means two planned copies of a Studio universe differed at the sender. Comparisons use frame order within each sender stream. Resolve any count or ordering failures first.
- Synchronization checks use Studio's pulse correlation and per-file counts. ArtSync broadcast correlation supports byte-aligned directed broadcasts or the limited broadcast address. This check cannot establish when a gateway latched data. A per-file maximum gap says nothing about one-way latency.
- When continuity, route and payload checks pass, `frameTiming` groups all ports by frame ordinal within each excerpt. Check that the first level record for every port represents the same frame. The report measures the first-to-last data packet span across output universes for that ordinal, the widest frame number starting at 1, adjacent frame overlap and the intervals between successive final data packets. Pulses are excluded from these statistics. An optional `--max-frame-span-ms` flags multi-universe spreads over your chosen budget and any overlap. A stream can have regular 25 ms gaps and still be one frame behind its neighbors.

Every report sets `physicalQualification` to `false`. Packet evidence cannot verify gateway output, fixture address or personality, optical response, redundancy or fail-safe operation. Attach the evidence reference to the [equipment worksheet](equipment-qualification.md) and keep physical observations separate.

## Software verification

```powershell
python -m unittest discover -s tests -p "test_*gateway.py"
```

The test uses a pair of loopback UDP sockets with ephemeral ports. The bridge supplies actual protocol payloads. The test wraps those payloads and recording times in synthetic raw-IP PCAP and PCAPNG headers. A separate software run checked 80 synthetic frames across 101 mirrored Studio universes, totaling 16,160 datagrams and 8,273,920 slot comparisons. Its purpose was correctness. Throughput, cross-host delivery and physical equipment remain unmeasured.

## Rehearse Nightfall across both protocols

Use a new private output directory. This fixed test has no input project, media, receiver or network configuration options.

```powershell
python scripts/check_nightfall_gateway.py --out "$env:TEMP\oa-nightfall-gateway"
```

The player starts at zero using Nightfall's measured analysis. The test collects 80 pre-rendered 25 ms samples from 29 seconds up to 31 seconds, spanning *Last turn*, *Cut to blue* and *Open water*. A separate Python check compares each fixture's encoded slots with its pre-encoder targets. It pins the 400 assignments, dimensions and disconnect masks for the extended arrangement. It checks pan, tilt, zoom, master level and CMY or RGBW where present, including the reversed zoom on the 20-cell bars, plus every RGB cell in the wall and apron. The profile offsets are software regression references. They do not measure physical travel, optics or color.

The regular Studio bridge acquires a lease and mirrors the 101 universes to Art-Net and sACN. A test adapter checks intended destinations and redirects all payloads including both synchronization types to one ephemeral loopback receiver. Broadcast is disabled. The check compares all received bytes, sender identity, data sequences, pulse order, sACN synchronization address and priority. It checks three release frames, the independent hold mask, three sACN terminations and rejection of the old writer. No laser, pyro or atmosphere commands are sent.

The generated `report.json` covers all 17,232 UDP payloads including release and termination. The paired captures, `routes.json` and `comparison.json` cover only normal playback. The raw-IP headers in those captures are synthesized from the intended routes. Capture times reflect sender calls and receiver reads on this host. The receiver drains packets after each complete send batch. All 32,000 fixture samples and 768,000 cell samples are checked before network testing starts.

Inspect the p95 and worst completion intervals in the report. They include the last synchronization packet of each active frame. This bench flags intervals above 50 ms, cross-universe data spans above 25 ms and overlapping frames. These thresholds are local rehearsal choices. A passing run can exceed the nominal 25 ms frame period. It excludes real-time rendering cost, switch behavior, independent clocks, a physical gateway and optical latency.
