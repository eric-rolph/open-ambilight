# Single-universe output with ENTTEC DMX USB Pro

Studio’s local Python bridge supports **DMX output on the original [ENTTEC DMX USB Pro, part 70304](https://www.enttec.com/product/dmx-usb-interfaces/dmx-usb-pro-professional-1u-usb-to-dmx512-converter/)**. The adapter provides one physical DMX line. Studio sends the entire selected universe and rejects a patch that occupies any other universe. For example, 120 RGB pixels occupy 360 slots. Patching them from channel 1 leaves 152 slots on that line.

The bridge handles output. A separate [read-only console receiver](console-input.md#direct-dmx) supports input on a dedicated port. Pick one direction per adapter. Neither tool provides direct USB RDM, adapter discovery, device identification, parameter changes, Open DMX USB or the Pro Mk2’s second port. Check the exact model and the [manufacturer’s driver and firmware instructions](https://support.enttec.com/user-manuals/dmx-usb-pro) before connecting.

## Test without an adapter

From a source checkout with Python 3.11 or newer, run

```powershell
python -m pip install pyserial==3.5
python -m unittest discover -s tests -p test_dmx_usb_pro.py -v
```

The tests use synthetic frames, mock serial streams and pySerial’s in-memory loopback. No physical ports are opened. Without pySerial, the loopback case is skipped. The checks cover framing, slot 512, single-universe enforcement, exclusive ownership, disconnect, watchdog expiry, shutdown, short writes and I/O errors. They leave driver behavior, DMX timing, fixture movement and physical blackout unverified.

## Connect a reviewed patch

1. Confirm which local serial port belongs to the 70304. Close other applications using it. Studio relies on your selection and sends no device-identification requests.
2. In **Patch**, check that every occupied address belongs to a single universe. Review mode, fixture start addresses and motor channels. Leave any network route plan disabled.
3. Install pySerial as above. Start the bridge in the repository directory. This example opens COM5 and accepts only Studio U7. Replace both values with your verified choices. The default is U1 if you omit `--dmx-usb-universe`.

```powershell
python bridge.py --port 8091 --studio-dmx --dmx-usb-pro COM5 --dmx-usb-universe 7
```

4. In local Studio, open **Output routing**, select **Patched DMX** and use `http://127.0.0.1:8091`. Confirm the patch with the operator before **Connect & send**. **USB strip · Serial** uses different framing.
5. Disconnect before repatching. To change the port or selected universe, stop and restart the bridge. The USB mode is exclusive of network DMX, manual atmosphere and the legacy strip serial port.

The bridge opens the explicit local device at startup. Examples of supported device paths include `COM5`, `/dev/ttyUSB0` and `/dev/cu.usbserial-1234`. The addressed DMX endpoint accepts local callers only. Existing companion services retain their usual network behavior.

## What reaches the output

Each update uses the [ENTTEC 70304 API, pages 1 and 4](https://cdn.enttec.com/pdf/assets/70304/70304_DMX_USB_PRO_API.pdf#page=4) label 6 framing. A 518-byte message contains the header, a zero start code, 512 unmodified slots and a closing delimiter. The port’s nominal 57,600 baud setting does not control the physical DMX refresh rate. The bridge limits submissions to 40 per second. The [adapter’s own frame buffer](https://support.enttec.com/dmx/usbdmx-dmx-usb-pro-70304/dmx-usb-pro-api) controls line updates.

**Disconnect and loss of input.** After valid data, a normal stop, bridge shutdown or expiration of the 2.5-second input lease requests three dark frames. Reviewed hold-mask slots retain their last values. Other slots go to zero. The interface can repeat the last received frame. A serial write returning success cannot confirm the fixture’s state.

**Write failure.** The bridge revokes the session, attempts dark frames and requires a bridge restart. Treat output as unknown. A disconnected cable, a crashed bridge or a failed adapter can prevent dark frames from arriving. Confirm the actual response with an isolated test rig and an independent means of stopping output before relying on a live setup.
