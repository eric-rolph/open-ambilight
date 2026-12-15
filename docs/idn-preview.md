# Review a copied IDN graphic channel

Use **Control coverage → Laser cues → View sample** to try the monitor. Choose **Save capture** to download one graphic snapshot as JSON. Use **Open capture** to inspect it later. An illustration stays marked as an example. A saved capture retains its original capture time. The file includes the peer address and port, so review it before sharing.

## Local monitoring

Extract the [operator kit](https://eric-rolph.github.io/open-ambilight/Open-Ambilight-Operator.zip) and use Python 3.11 or later. Start the local viewer from the extracted directory.

```powershell
python scripts/operator_view.py
```

In a second terminal in the same directory start a receive-only helper. This example listens on the loopback network and waits for a separate test source. It does not generate any traffic on the IDN network.

```powershell
python scripts/idn_preview.py --interface 127.0.0.1/8 --peer 127.0.0.2 --channel 3
```

Open [Laser cues in the local viewer](http://127.0.0.1:5191/?show=nightfall&mix=redrocks&panel=coverage&tab=lasers) and choose **Watch local feed**. Use Ctrl+C in each terminal to close the tools. Closing the tab stops the display but leaves the listener running.

For a production review, ask the specialist for a separate copy of one supported stream. Select the receiving IPv4 interface with its subnet prefix, a single peer on that subnet and a channel from 0 to 63. The default group is 0. Use `--group` for a different group from 0 to 15. Use `--source-port` to pin the sender port, otherwise the first valid feed selects it until expiry. The helper listens on UDP 7255. It does not acknowledge packets, forward traffic, open a projector connection or participate in playback. Never substitute the monitor for the intended receiver.

The read-only endpoint is `http://127.0.0.1:5210/api/idn-preview`. Browser access is restricted to the local Studio origin on port 5191. The public site supports file review and the sample only. Other processes on the same computer can read the endpoint. Keep the machine and input network trusted.

## Reading the display

- The canvas shows just the most recent complete supported graphic frame or wave chunk. It is a two-dimensional approximation. It cannot measure exposure, optical output, physical alignment or equipment state. It cannot authorize an effect.
- Sequence gaps and time discontinuities can break a line between chunks. A stale graphic expires after 500 ms. The counters describe the receiver's observations and do not identify the cause of a loss. ACK requests are counted without sending replies.
- The decoder accepts signed XY, optional Z, approximate visible colors, monochrome intensity and supported draw hints. It accepts up to four bytes of precision, displays XY at up to 16 bits, and uses the high byte of intensity and color. Depth is flagged and brush values are skipped. Space modifiers do not calibrate the graphic. Unsupported fields and duplicate color bands are rejected.
- Split graphic frames are assembled on one channel, including across timestamp wrap. A missing or misordered continuation, invalid timestamp, link closure, channel timeout or excess fragment size discards the partial drawing. Assembly is limited to 256 fragments, 512 KiB and 500 ms. A decoded chunk may contain at most 8,192 samples. The viewer draws up to 1,500 segments and flags truncation.
- Snapshots are limited to 256 KiB. There is no timeline replay, transmit function, projector control, emergency control or automatic routing to lights. Effects remain simulated.

The wire format subset follows the [IDN-Hello draft, IDN-RT commands](https://www.ilda.com/resources/StandardsDocs/IDN-Hello-2022-03-27-draft.pdf#page=21) and [IDN-Stream revision 002, sections 3.4, 6.1 and 6.2](https://www.ilda.com/resources/StandardsDocs/ILDA-IDN-Stream-rev002.pdf#page=7). Protocol conformance and physical interoperability have not been certified.
