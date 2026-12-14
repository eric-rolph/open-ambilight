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

Use UTF-8 JSON without a byte order mark, up to 64 KiB. Use the exact keys shown and integer notation. The editor and bridge accept 1–128 rows, Studio U1–32768, Art-Net 0–32767 and sACN 1–63999. Route files use dotted decimal IPv4 with first octet 1–223 and last octet 1–254. No hostnames or multicast. Use individually assigned node addresses. The software does not know your subnet mask. The sum of range lengths, including mirrors and unused numbers inside a range, is limited to 4,096. This is a validation limit. Check timing under load separately.

## Choose a source address for show output

When a computer has separate adapters for the venue and the general network, use `--dmx-source-ip` to specify the IPv4 address assigned to the local show adapter. Both Art-Net and sACN senders use that address. Omit the option to leave source selection to the operating system.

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
