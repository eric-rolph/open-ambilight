# Synchronized lighting transport

Open [Universe routing](show-network.md) and expand **Synchronization & multicast**. Select **Bind to a network interface and use advanced settings** to write a version 2 file. The public editor prepares the file offline. The local bridge and player must use the same reviewed plan. Existing version 1 unicast files still work.

## Example

The addresses here are documentation examples. Choose an interface assigned to the show computer. Confirm the subnet and multicast policy with the venue before enabling output. The bridge never learns a destination from an incoming frame.

```json
{
  "version": 2,
  "routes": [
    {"protocol":"artnet","ip":"192.0.2.10","first":1,"last":3,"start":0},
    {"protocol":"sacn","ip":"multicast","first":1,"last":3,"start":255}
  ],
  "transport": {
    "sourceIp":"192.0.2.1",
    "artSyncPrefix":24,
    "sacnPriority":120,
    "sacnSync":63999
  }
}
```

This plan mirrors Studio U1–3 as Art-Net 0–2 and sACN 255–257. **Use multicast** selects the sACN groups automatically. The first group is 239.255.0.255 and the next is 239.255.1.0. Those addresses identify groups even though the last octets would be invalid for manually entered node addresses.

| Setting | Behavior |
| --- | --- |
| Interface IPv4 | Binds every output to the reviewed local interface. The optional command-line source must match. Art-Net uses one socket on UDP 6454, including when sync is disabled. |
| ArtSync prefix | Zero disables [ArtSync](art-sync.md). Prefixes 8–30 require every Art-Net target and the sender to be host addresses inside that subnet. Verify the prefix against the actual adapter. The bridge computes the directed broadcast address without changing system settings. |
| sACN priority | One priority from 0 through 200 for all sACN data. The default is 100. Confirm any increase with the operator managing other senders. Priority works per universe. Per-address priority is a separate receiver feature. |
| Sync universe | Zero disables sACN synchronization. Otherwise reserve 1–63999 outside every data range. Each sACN destination has its own source ID and independent sync sequence. Unicast sends sync directly to each active node. Multicast sends a single pulse to the group derived from this address. |

A multicast route and a unicast route may cover the same Studio source only when their sACN output universes differ. One multicast sender carries all active multicast data. It advertises the sorted active multicast universes and optional sync address in pages of 512 on 239.255.250.214 UDP 5568 at startup of the stream and approximately every 10 seconds. Stop attempts a withdrawal with an empty list. IPv4 multicast TTL is 1. Unicast-only senders do not publish multicast discovery advertisements.

## Check reception and loss

Review the [E1.31 data and synchronization packet formats](https://tsp.esta.org/tsp/documents/docs/ANSI_E1-31-2018.pdf#page=19), [synchronization loss behavior](https://tsp.esta.org/tsp/documents/docs/ANSI_E1-31-2018.pdf#page=25), [universe discovery](https://tsp.esta.org/tsp/documents/docs/ANSI_E1-31-2018.pdf#page=34) and [Art-Net 4](https://art-net.org.uk/downloads/art-net.pdf#page=77). The bridge sets data option bit 5 on synchronized sACN packets to allow a fallback after sync loss. A receiver may begin displaying levels before it locks to its first pulse. Join both the data and sync groups on a multicast receiver. Review switch configuration and receiver support separately.

On disconnect, watchdog expiry or a local send failure, the bridge revokes the session and attempts three release frames preserving marked motor positions. Art-Net repeats the directed pulse after each dark batch. sACN release frames bypass synchronization, followed by three stream terminations. UDP send success gives no evidence of receiver delivery, physical response or cross-protocol timing. These settings do not provide cross-host failover, per-address priority output, IPv6 or a native console session.

Run `python -m unittest discover -s tests -p test_dmx_transport.py -v` to check packet order, sequences, discovery, synchronization with the [preview decoders](console-input.md), injected failures and release behavior. The suite uses in-memory destinations for all group traffic and one ephemeral 127.0.0.1 unicast receiver. No equipment or external network is required.
