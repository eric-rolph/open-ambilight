# Preview an external console

Use local [Studio](../STUDIO.md) at `http://127.0.0.1:5191/`. Disconnect lighting outputs first. Match the incoming fixture modes, addresses, universe numbers and cell order to your Studio patch. Start one receiver in another terminal, then choose **Output routing → Preview an external console → Start preview**. Studio polls the receiver on `127.0.0.1:5194`.

**Blackout affects this preview only.** The preview disables output and editing. The local music clock keeps running. Press **Esc** to exit the view and **Ctrl+C** in the receiver terminal to stop listening. The receiver does not forward or record incoming DMX.

## Network examples

Replace the documentation addresses with the receiving PC's IPv4 address and the allowed desk addresses. Choose one command per session.

```powershell
python scripts/console_input.py --protocol artnet --interface 192.0.2.10 --source 192.0.2.1 --sync
python scripts/console_input.py --protocol sacn --interface 192.0.2.10 --source 192.0.2.1 --join 255-257 --join 63999 --start-universe 255 --sync
python scripts/console_input.py --protocol sacn --interface 192.0.2.10 --source 192.0.2.1 --source 192.0.2.2 --merge
```

The first two commands correspond to the [synchronized routing example](dmx-transport.md). By default, wire universe 0 for Art-Net and 1 for sACN map to Studio U1. The second command maps sACN 255–257 to U1–3 and joins the separate synchronization group. UDP ports are 6454 and 5568 respectively.

- **Single desk** — Omit `--sync` and `--merge` for ordinary unsynchronized levels from one source. Simple sACN mode ignores synchronized data and per-address priority.
- **Synchronization** — `--sync` enables the merge receiver, including multiple source identities from one allowed address. After a matching pulse, it buffers subsequent synchronized data for the next pulse. With multiple active Art-Net sources on a universe, the receiver ignores ArtSync for that universe. Leaving out `--sync` rejects sACN levels that specify a sync address, even with `--merge`.
- **Multicast** — Repeat `--join` for sACN data and sync universes, up to 512 groups total. The OS may impose a lower limit. Multicast joins use the selected interface. Joined sACN and synchronized Art-Net listen on a wildcard socket so the OS can deliver group or broadcast traffic. The receiver filters by sender address. Address filtering cannot authenticate senders.
- **Merging** — Repeat `--source` with `--merge` to allow up to 16 source IPs. Each universe accepts two Art-Net streams or 16 sACN streams. Highest priority wins each slot. Equal priorities take the higher level, including pan, tilt and other non-intensity attributes. A per-address priority of zero releases that address. The preview accepts up to 4,096 mapped universes and 8,192 merged streams.

## Direct DMX

For a dedicated [ENTTEC DMX USB Pro](dmx-usb-pro.md) on COM5 with `pyserial` installed, route one incoming universe to Studio U3 with this command.

```powershell
python scripts/console_input.py --protocol usb --usb-port COM5 --usb-universe 3
```

The receiver selects input mode on the widget. Do not share its port with an output process. Only valid label 5, zero-status, zero-start-code input messages update the preview. Omit `--usb-universe` for U1.

## Check a dark fixture

Verify the source IP, wire universe offset, sync group and patch. Check master, mute, solo and group levels. Missing data goes dark and recorded levels expire at 2.5 seconds of age. Each snapshot uses the oldest winning slot or priority timestamp for the whole universe. During a poll interruption, that universe can go dark until the next snapshot. A partial personality or an unrecognized shutter setting can keep a fixture dark. The browser displays snapshots, so this view cannot certify physical timing.

Run `python -m unittest discover -s tests -p "test_console*.py"` for receiver tests without hardware. See [synchronized output rehearsal](rig-discovery.md#rehearse-synchronized-output-offline) for an end-to-end software check.
