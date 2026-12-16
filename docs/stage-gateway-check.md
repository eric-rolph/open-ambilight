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
python scripts/check_stage_gateway.py routes.json sender.pcap receiver.pcapng --frames 80 --max-gap-ms 50 --out comparison.json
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

Every report sets `physicalQualification` to `false`. Packet evidence cannot verify gateway output, fixture address or personality, optical response, redundancy or fail-safe operation. Attach the evidence reference to the [equipment worksheet](equipment-qualification.md) and keep physical observations separate.

## Software verification

```powershell
python -m unittest discover -s tests -p test_stage_gateway.py
```

The test uses a pair of loopback UDP sockets with ephemeral ports. The bridge supplies actual protocol payloads. The test wraps those payloads and recording times in synthetic raw-IP PCAP and PCAPNG headers. A separate software run checked 80 synthetic frames across 101 mirrored Studio universes, totaling 16,160 datagrams and 8,273,920 slot comparisons. Its purpose was correctness. Throughput, cross-host delivery and physical equipment remain unmeasured.
