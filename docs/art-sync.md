# ArtSync and Studio output

Studio sends each ArtDmx universe individually to its configured destinations. A frame can span multiple universes, nodes and mirrors. Successful submission reports local writes only. Expect possible timing differences between outputs, especially across a video wall.

[Art-Net 4 revision 1.4dp, ArtSync packet strategy, pages 66–68](https://art-net.org.uk/downloads/art-net.pdf#page=77) specifies a directed broadcast after the ArtDmx batch. Direct output and version 1 plans leave synchronization off. In [version 2 routes](dmx-transport.md), explicitly set the sending interface IPv4 and the verified network prefix. Prefix 0 disables the pulse. With prefix 24 and sender `192.0.2.4`, all Art-Net nodes must be hosts on that subnet and the pulse goes to `192.0.2.255`. Every listener on the subnet can see this pulse. Confirm the venue permits this traffic.

The bridge binds one Art-Net socket on the selected IPv4 address at UDP 6454, shared across all version 2 Art-Net routes. A port already occupied by another app can prevent startup. ArtDmx remains unicast. A successful batch with active Art-Net destinations ends in one ArtSync, regardless of mirrors. A failed data write suppresses that live pulse, revokes the session and attempts three dark batches with pulses for reachable nodes. A lost ArtSync can leave a receiver holding stale values. Never rely on these pulses for an emergency stop.

For a production requiring simultaneous updates, have the network lead verify the controller and gateways together on an isolated rehearsal network. The protocol ties synchronization to the ArtDmx source IP. Receivers ignore sync from a different source or while merging sources on a port. After four seconds without sync, a receiver should revert to immediate output. Review stop behavior as well as normal playback.

[Network rehearsal](show-network.md#rehearse-source-loss-and-inspect-a-capture) can correlate ArtSync and ArtDmx from a recorded packet capture offline. A pulse in a recording alone cannot confirm when a fixture emitted light.
