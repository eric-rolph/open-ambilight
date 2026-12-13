# Choose a source address for show output

When a computer has separate adapters for the venue and the general network, use `--dmx-source-ip` to specify the IPv4 address assigned to the local show adapter. Both Art-Net and sACN senders use that address. Omit the option to leave source selection to the operating system.

## Configure the bridge

Use your own adapter and controller addresses in place of the example addresses below. Here the computer owns `192.0.2.4` and the controller receives Art-Net at `192.0.2.11`.

```powershell
python bridge.py --port 8091 --studio-dmx --dmx-source-ip 192.0.2.4 --artnet-ip 192.0.2.11
```

For sACN, replace `--artnet-ip 192.0.2.11` with `--sacn-ip 192.0.2.12`. If you specify both, the same Studio patch goes to both destinations. Studio universe 1 maps to Art-Net 0 and sACN 1 by default. Check [Patch Studio](patch-studio.md) before connecting.

- Look for **DMX source IPv4** at startup. Confirm it matches the address on the show adapter. The two senders also use it as the outbound multicast interface.
- Enter `http://127.0.0.1:8091` as Studio’s bridge address. The Studio client talks to the bridge on the same computer. Starting the bridge leaves Studio in Preview.
- Use a single assigned IPv4 address. Hostnames, wildcard addresses, subnets and multicast addresses are invalid as source addresses. An unavailable binding stops startup. The bridge closes any partially initialized DMX sockets. Correct the address and restart.

## What this controls

The source choice applies to the bridge’s Art-Net and sACN UDP sockets. It also works when the bridge runs without `--studio-dmx`. Other protocols and the bridge’s HTTP listener retain their normal network settings. External console preview has its own `--interface` option in `scripts/console_input.py`.

Source binding alone cannot isolate a network or prove delivery. OS routes and network configuration still determine the path. The bridge does not modify adapters, firewall settings, wireless connectivity or VLANs. It does not supply automatic failover, assign destinations per fixture or monitor whether the controller actually received a frame. Check the venue configuration separately and repeat the check after any adapter or address change.
