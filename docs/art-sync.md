# ArtSync and Studio output

Studio sends each ArtDmx universe individually to its configured destinations. A frame can span multiple universes, nodes and mirrors. Successful submission reports local writes only. Expect possible timing differences between outputs, especially across a video wall.

[Art-Net 4 revision 1.4dp, ArtSync packet strategy, pages 66–68](https://art-net.org.uk/downloads/art-net.pdf#page=77) prohibits a controller from unicasting ArtSync. It specifies a directed broadcast after the ArtDmx batch. Studio's unicast routing plan identifies individual destinations and gives no authority to address the whole subnet. The bridge therefore leaves ArtSync transmission disabled for both direct and routed Art-Net. Frame rate limiting, sequence numbers and repeated blackout frames do not synchronize receivers.

For a production requiring simultaneous updates, have the network lead verify the controller and gateways together on an isolated rehearsal network. The protocol ties synchronization to the ArtDmx source IP. Receivers ignore sync from a different source or while merging sources on a port. After four seconds without sync, a receiver should revert to immediate output. Review stop behavior as well as normal playback.

[Network rehearsal](show-network.md#rehearse-source-loss-and-inspect-a-capture) can correlate ArtSync and ArtDmx from a recorded packet capture offline. A pulse in a recording alone cannot confirm when a fixture emitted light.
