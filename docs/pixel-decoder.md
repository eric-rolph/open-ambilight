# Pixelator Mini RGB port segments

The two custom profiles describe consecutive pixels on an **ENTTEC Pixelator Mini 70067** output. Each Studio row is a logical segment. Several rows can share the same port. The controller model identifies the decoder, while the show supplies the geometry and video mapping. These profiles make no assumption about the LED tile manufacturer, cabinet resolution, processor, or number of decoder boxes at a venue.

The [ENTTEC manual, document 5934948](https://support.enttec.com/user-manuals/pixelator-mini) describes the model, per-port colour order, mapped pixel count, grouping, and universe assignment. Its [RGB addressing examples](https://cdn.enttec.com/pdf/assets/70067/70067_PIXELATOR_MINI_USER_MANUAL_REVC.pdf#page=11) use three consecutive 8-bit slots per RGB pixel. The Studio profiles assume RGB order and a group size of one. The two segment lengths come from the show design. They are editable local profiles.

| Surface in the 400-fixture design | Segments | Cells per segment | DMX slots per segment | Total cells |
| --- | ---: | ---: | ---: | ---: |
| Matrix wall | 128 | 64 | 192 | 8,192 |
| Apron | 32 | 8 | 24 | 256 |

For segment start address `S`, cell `n` occupies red at `S + 3 × (n − 1)`, green one slot later, and blue two slots later. Cell numbers start at one and follow the pixel cable. Verify the relationship between cable order and the image, especially for rotated or serpentine tiles. The profile has no master, white, movement, effect, or device-configuration channels. A video processor taking a standard video signal needs its own video routing.

## Example port allocation

Auto-patch keeps a whole segment within a universe. It does not know the order of physical runs, decoder port boundaries, or which outputs share a protocol. A valid DMX patch can still send the wrong content to a surface. Plan the physical runs and reserve separate ranges before combining them with the rest of a rig.

For a simple layout, use one dedicated input universe per 128-pixel run. Reserve 66 unused consecutive universes starting at `U`. Each row in the following table describes how to fill **one** run.

| Run type | Universe range | Segment starts in each universe | Active slots |
| --- | --- | --- | --- |
| 64 wall runs | `U` through `U + 63` | Two tiles starting at 1 and 193 | 1–384 |
| 2 apron runs | `U + 64` and `U + 65` | Sixteen strips starting at 1, 25, 49, …, 361 | 1–384 |

Leave slots 385–512 empty in this layout. Start the apron on a fresh universe even if the final wall universe has space. For each run, record the controller, output port, input protocol, universe, start address, mapped count, segment IDs and cable direction. Match the port configuration to the run's first address and **total** pixel count. Check the actual universe numbers displayed on the receiving device, since Art-Net and sACN use different numbering conventions. The [controller settings](https://support.enttec.com/user-manuals/pixelator-mini) explain how several universes can feed one port and how outputs share LED protocols. Verify any multi-universe packing against the real controller configuration. Studio does not upload these settings.

## Offline verification

Run `npm test -- src/studio/__tests__/pixelDecoder.test.ts`. The tests check channel order, patch boundaries, cell addressing and project, CSV and Studio MVR round trips. They also compare 25,344 RGB bytes against the encoded patch, reconstruct all 8,448 pixels in the console preview, and check the blackout frame. No hardware or network output is used. Verify the actual controller, LEDs, colour order, wiring and physical layout separately before commissioning.
