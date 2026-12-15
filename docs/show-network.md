# Route a lighting patch

[Open the festival network study](https://eric-rolph.github.io/open-ambilight/?show=routes) to inspect a 400-fixture patch with five example destinations. Choose **U1** in Patch trace. The two targets carry the same fixture channels on Art-Net 0 and sACN 101. Compare **U17**, which goes to a second Art-Net node on output 0. The fixture addresses inside Studio stay the same. All 58 occupied universes fit, with 16 mirrored for a total of 74 planned packets per frame.

The example uses practice addresses. No plan is selected on load. The public site is for planning and file exchange. Local Studio and the [independent player](independent-player.md) can use the same route file with a separately configured local bridge.

## Build a route plan

1. Open the show name → **Live prep → Universe routing**, or **Preview → Universe routing**. Start with a valid [patch](patch-studio.md). Resolve channel conflicts there first.
2. Enter a controller’s IPv4 address and protocol. **First U** and **Last U** are inclusive Studio universes. **Start** is the controller’s first output number. **End** shows the last one. **In use** counts occupied Studio universes in this row. For a single strip in U1, use 1 in both Studio fields.
3. Use **Auto-split** for a rack of sequentially addressed nodes. Set the first address, universes per node and starting output on each. **Replace draft** packs only occupied universes in order. A gap in the patch starts another row. Each new node increments the last address number. Confirm each generated address against the rack.
4. To split a range manually, shorten it, then click **Add route** to pick up the first gap. To mirror, click the copy icon in the row and supply a different destination. The two receivers get the same channel bytes. Channels inside one universe always travel together.
5. Click a universe or search for a fixture name or **U58**. The strip under each number shows occupied slots. A fixture spanning several universes appears on each with its local channel range. Check every destination, including intentional mirrors. The editor rejects gaps, overlapping outputs and repeated input ranges on one protocol and IP.
6. **Save JSON** writes `routes.json`. **Port list CSV** lists one line per occupied universe and destination. **Import JSON** replaces the draft after validation. **Use plan** selects it for this tab and opens Output routing without starting output. Close the editor to discard draft changes. **Clear selection** returns to ordinary bridge settings. A changed patch requires renewed review.

Addresses stay outside show files, snapshots and automatic saves. Keep the route file with the local venue handoff. The bridge reads its own copy at startup. Neither the show nor a browser request can reprogram its destinations.

For a pinned interface, [ArtSync](art-sync.md), sACN universe priority, synchronization or IPv4 multicast, expand **Synchronization & multicast**. Enable the advanced settings and follow the [version 2 transport guide](dmx-transport.md). The planned packet count covers data copies only. Include pulses and discovery traffic in your network budget. For read-only receiver operation, see [console input](console-input.md).

## Rehearse source loss and inspect a capture

Open **Universe routing → Network rehearsal**. The [festival study](https://eric-rolph.github.io/open-ambilight/?show=routes) has 74 planned destination and universe pairs. You can return to the routing draft with **Routes**. The panel works offline. It never opens a socket, probes a device or configures a sender.

**Try an interruption.** Start with priorities 100 and 90. Drag the time control or click a time below it. At 2 s the simulated primary stops sending. A receiver following the [E1.31 source loss rule](https://tsp.esta.org/tsp/documents/docs/ANSI_E1-31-2018.pdf#page=31) can retain that source for another [2.5 seconds](https://tsp.esta.org/tsp/documents/docs/E1-31-2018.pdf#page=42). At 4.5 s the lower priority standby becomes the candidate. The primary returns at 6.5 s. Try explicit termination for immediate withdrawal, simultaneous loss for no available source or equal priorities for a merge review. The exercise models two senders on one universe. Standby synchronization, equal-priority merge policy, output holds, gateway configuration and physical behavior must be checked separately. The bridge does not perform live takeover.

**Review evidence.** Choose **Open capture** to inspect a previously recorded classic PCAP or PCAPNG file. Use Ethernet with optional VLAN tags, or raw IPv4, with complete unfragmented UDP datagrams. PCAPNG needs enhanced packets. Use one clock and capture point. The panel accepts up to 16 MiB and 100,000 packets with a limit on distinct stream and discovery records. Select a shorter interval if needed. The first 150 rows of each table appear in Studio. **Report JSON** includes the full decoded metadata, route comparison and simulated incident. Review device names, IP addresses and node reports before sharing. Channel values and raw packets are omitted.

- **Controller feedback.** [Art-Net 4](https://art-net.org.uk/downloads/art-net.pdf) ArtPollReply records show the most recent report for each advertised IP and bind index. Inspect port addresses, reported activity, merge and short flags. An absent reply can reflect where and when the file was recorded.
- **Source discovery.** [E1.31 Universe Discovery](https://tsp.esta.org/tsp/documents/docs/ANSI_E1-31-2018.pdf#page=34) lists advertised universes by sender and page. One page may represent only part of a sender's inventory. An advertisement alone does not prove a receiver is present.
- **Synchronization.** An ArtSync pulse is correlated by source IPv4. A requested [E1.31 synchronization](https://tsp.esta.org/tsp/documents/docs/ANSI_E1-31-2018.pdf#page=30) pulse must match the sender CID and synchronization address. The report counts requests without a matching pulse before the next frame or capture end. Inspect the recording boundaries, clock, sender settings and loss before diagnosing missed cues.
- **Patch coverage.** Compare each planned IP, protocol and output universe against observed ArtDmx or sACN level packets. For multicast, the planner derives each group from its output universe. Review the highest patched slot, sequence discontinuities, sACN timeout gaps, explicit terminations and tied universe priorities. The priority candidate uses the last eligible packets in the file. The panel skips preview data and alternate start codes including per-address priority. Changing the draft never changes a device.

## Use a reviewed file locally

On the lighting computer, use the same revision of Studio, bridge and player. Keep the two files separate and check the physical patch independently. Start the bridge in the repository folder with a reviewed plan.

```powershell
python bridge.py --port 8091 --studio-dmx --studio-routes routes.json
```

Select `http://127.0.0.1:8091` in local Studio. Import the same file and choose **Use plan**. Check all modes, controller addresses, output ranges and movement areas before **Connect & send**. For a change, disconnect, restart the bridge with the revised plan and review it again. The version 2 handshake checks all fields and row order. Missing routes, an unreviewed bridge or a different plan stop connection before the first frame.

**Lighting only.** The file replaces the single-target flags and starting universe options. It cannot be combined with manual atmosphere. Keep special effects separate. The optional `--dmx-source-ip` applies to all the nodes. An operating system send error on a routed frame ends the session and requests dark frames on all its streams. This cannot detect lost UDP packets, wrong node configuration or an offline receiver. Mirroring carries identical data and provides no failover or priority merge.

## File format

This example splits four Studio universes over two nodes and mirrors U1 on a third.

```json
{
  "version": 1,
  "routes": [
    {"protocol":"artnet","ip":"192.0.2.11","first":1,"last":2,"start":0},
    {"protocol":"artnet","ip":"192.0.2.12","first":3,"last":4,"start":0},
    {"protocol":"sacn","ip":"192.0.2.31","first":1,"last":1,"start":101}
  ]
}
```

Use UTF-8 JSON without a byte order mark, up to 64 KiB. Use the exact keys shown and integer notation. The editor and bridge accept 1–128 rows, Studio U1–32768, Art-Net 0–32767 and sACN 1–63999. Route files use dotted decimal IPv4 with first octet 1–223 and last octet 1–254. Use individually assigned node addresses. The special value `multicast` requires a version 2 sACN row. The sum of range lengths, including mirrors and unused numbers inside a range, is limited to 4,096. This is a validation limit. Check timing under load separately.

## Choose a source address for show output

When a computer has separate adapters for the venue and the general network, use `--dmx-source-ip` to specify the IPv4 address assigned to the local show adapter. Both Art-Net and sACN senders use that address. For direct output and version 1 plans, omitting it lets the operating system choose. Version 2 always uses the reviewed interface. If you also provide the CLI flag it must match the plan.

### Single-target bridge options

Use your own adapter and controller addresses in place of the example addresses below. Here the computer owns `192.0.2.4` and the controller receives Art-Net at `192.0.2.11`.

```powershell
python bridge.py --port 8091 --studio-dmx --dmx-source-ip 192.0.2.4 --artnet-ip 192.0.2.11
```

For sACN, replace `--artnet-ip 192.0.2.11` with `--sacn-ip 192.0.2.12`. If you specify both, the same Studio patch goes to both destinations. Studio universe 1 maps to Art-Net 0 and sACN 1 by default. Check [Patch Studio](patch-studio.md) before connecting.

- Look for **DMX source IPv4** at startup. Confirm it matches the address on the show adapter. The two senders also use it as the outbound multicast interface.
- Enter `http://127.0.0.1:8091` as Studio’s bridge address. The Studio client talks to the bridge on the same computer. Starting the bridge leaves Studio in Preview.
- Use a single assigned IPv4 address. Hostnames, wildcard addresses, subnets and multicast addresses are invalid as source addresses. An unavailable binding stops startup. The bridge closes any partially initialized DMX sockets. Correct the address and restart.

### What the source address controls

The source choice applies to the bridge’s Art-Net and sACN UDP sockets. It also works when the bridge runs without `--studio-dmx`. Other protocols and the bridge’s HTTP listener retain their normal network settings. External console preview has its own `--interface` option in `scripts/console_input.py`.

Source binding alone cannot isolate a network or prove delivery. OS routes and network configuration still determine the path. The bridge does not modify adapters, firewall settings, wireless connectivity or VLANs. It does not supply automatic failover, assign destinations per fixture or monitor whether the controller actually received a frame. Check the venue configuration separately and repeat the check after any adapter or address change.
