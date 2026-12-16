# Direct DMX USB Pro in Studio

Studio can send one reviewed universe to a buffered ENTTEC DMX USB Pro (70304) through Web Serial. This foreground output path is for supervised tests of ordinary lighting. It has been exercised with simulated ports only. For the independent local bridge, see [DMX USB Pro through the Studio bridge](dmx-usb-pro.md).

## Review and connection

1. Use an isolated fixture test setup. Check the addresses, modes, channel functions, movement clearance and emergency controls. The adapter receives **all 512 slots**. Keep every device on that line in the review. Exclude lasers, pyrotechnics, atmosphere and other specialist effects.
2. Open Studio over HTTPS or localhost in a browser with [Web Serial](https://developer.chrome.com/docs/capabilities/serial/), such as desktop Chrome or Edge. The OS must expose the adapter as a serial port. Close any other app using the port.
3. Patch exactly one occupied universe. Clear any selected network routes. Open **Output routing** and choose **Direct DMX USB Pro**. Verify the assignments and the physical adapter, then check both boxes. If known, enter the 1–8 digit decimal widget serial printed on the unit. This check uses the widget number, separate from the FTDI driver identifier.
4. **Choose port & send** starts output after the browser selection and both device replies. The first requested frame has the intensity down. Moving fixtures can still move. Confirm the displayed serial and universe. Keep Studio visible while connected.
5. Disconnect before repatching. Verify the actual line state independently after stopping or on any error. Opening a show never reconnects the port.

## What the transport verifies

Studio filters the chooser to FTDI 0403:6001 and queries widget parameters and serial number before sending any DMX frame. It checks firmware family 1 or 2, timing field ranges and a nonzero, four-byte BCD serial. A supplied serial must match. These checks cannot certify the model, fixture personalities or wiring. The [Open DMX USB and other interfaces](https://support.enttec.com/dmx/usbdmx/usbdmx-compare-enttecs-dmx-usb-devices) are outside this path. Unnumbered adapters are rejected.

The [70304 API, pages 1–5](https://cdn.enttec.com/pdf/assets/70304/70304_DMX_USB_PRO_API.pdf) defines messages 3 and 10 for the queries and message 6 for DMX output. The driver opens the serial port at a nominal 57,600 baud. Each message 6 carries a zero start code and 512 data bytes. The [widget](https://support.enttec.com/user-manuals/dmx-usb-pro) generates DMX line timing. Studio leaves the configured refresh rate unchanged. RDM, network routing, failover and worker playback are unavailable on this direct path.

## Timing and loss of control

Studio normally submits at most one frame per 25 ms, with one write outstanding. A blackout takes precedence over normal updates. A changed layout, hidden page, port loss, 250 ms write timeout or one second without a Studio frame ends the session. After output starts, a controlled stop requests three dark frames retaining the last commanded position channels. A serial write only confirms acceptance by the stream.

**A failed or suspended browser can leave the previous look active.** Timers cannot run while the page is suspended. An unplugged adapter cannot receive the stop frames. Establish independent control before testing. This implementation has no physical output qualification or guaranteed hardware cutoff.

## Repeatable checks without equipment

Run `npm test -- src/studio/__tests__/usbPro.test.ts` for the stream, fault injection and worker clock tests. With Studio served locally, run `python scripts/smoke_usb_pro.py http://127.0.0.1:5298/` using the actual server address. The Chrome test replaces Web Serial before app startup and rejects network DMX calls. It covers the review workflow, identity mismatch, a 120-pixel patch, blackout, disconnect and multi-universe refusal.
