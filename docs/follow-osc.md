# Follow desk OSC output

Use the local Follow desk to send up to eight calibrated floor positions to an OSC receiver. Each slot represents a lighting target. A receiver can assign that slot to one fixture, a group or an operator display. This is an Open Ambilight address convention over OSC. Configure the mapping in your console or a compatible translator.

## Rehearse on this computer

If you downloaded the [Followspot kit](https://eric-rolph.github.io/open-ambilight/Open-Ambilight-Followspot.zip), extract it and run `python scripts/follow_osc.py` from its folder. The kit already contains the built desk.

To build from source, install the project dependencies with `npm ci` if needed. Build the app and start the loopback runner with Python 3.11 or newer.

```powershell
npm run build
python scripts/follow_osc.py
```

Open [the local Follow desk](http://127.0.0.1:5198/follow.html). This default mode sends no OSC packets. Use `--port` to choose a different local HTTP port. The runner serves only the built Follow page and its static dependencies. Restart it after rebuilding.

For a local test, set your OSC monitor to listen on UDP port 9000. Stop the runner with Ctrl+C and start it with both destination flags.

```powershell
python scripts/follow_osc.py --osc-host 127.0.0.1 --osc-port 9000
```

1. Verify the [configured destination](http://127.0.0.1:5198/api/follow/status). The runner resolves the host once when it starts. Browser clients cannot change it.
2. Use **Take by hand** for a manual check. With **Camera**, map the four stage corners in order, as seen from the audience, starting at the far left and continuing through far right, near right and near left. Check the stage dimensions and the direction of each axis. Recalibrate if the camera moves.
3. Select the target. Under **Live output**, check **I verified the stage and routing** only after checking those settings, then select **Take control**. Confirm the expected slot and values on the monitor. Select **Release** and verify a final gain of zero.
4. For an external receiver, replace the loopback destination with its unicast host and UDP port. Only outgoing OSC crosses the network. Keep the HTTP desk on the local machine and use a trusted network.

The runner transmits target positions, gain and diameter. It sends no footage, body landmarks, fixture addresses or arbitrary console commands. OSC over UDP provides no delivery acknowledgement. The receiver should drop gain on timeout even if a release packet never arrives. An active status confirms configuration only.

## Wire format

Each target uses one UDP datagram with a single [OSC 1.0 message](https://opensoundcontrol.stanford.edu/spec-1_0.html). The address is `/open-ambilight/follow/1` through `/open-ambilight/follow/8`. Every message uses the type tag `,fffff` and five big-endian float32 arguments. With OSC string padding the packet is 56 bytes.

| Argument | Field | Units and range |
| --- | --- | --- |
| 1 | `x` | Normalized stage width, 0 left to 1 right |
| 2 | `depth` | Normalized stage depth, 0 downstage to 1 upstage |
| 3 | `height` | Metres above the stage floor, 0 to 15 |
| 4 | `gain` | Relative output, 0 dark to 1 full |
| 5 | `diameter` | Coverage diameter in metres, 0.1 to 250 |

Multiply `x` by the surveyed stage width and `depth` by the stage depth to obtain distances from the downstage-left corner. Apply the receiver’s surveyed coordinate transform before using its position controls.

## Local API

`GET /api/follow/status` returns `{"active":false,"destination":""}` by default. With the local test settings it returns `{"active":true,"destination":"127.0.0.1:9000"}`.

`POST /api/follow/positions` accepts one complete snapshot at a time. The request must come from the same HTTP origin, including its port, using `Content-Type: application/json`. The body is limited to 4,096 UTF-8 bytes. Each slot number must be a unique integer from 1 through 8.

```json
{
  "targets": [
    {"slot": 1, "x": 0.2, "depth": 0.7, "height": 1.3, "gain": 1, "diameter": 2.4}
  ]
}
```

Wait for each response before submitting the latest frame. A successful response such as `{"ok":true,"sent":1}` counts submitted datagrams. An omitted slot or zero gain releases a previously active slot at its last position. Send `{"targets":[]}` to release all active slots. The runner sends a single zero-gain message per active slot when updates stop for 0.5 seconds, then stays quiet. Closing the runner normally also attempts to release active slots.

The runner rejects unexpected keys, duplicate slots, invalid numbers and out-of-range values before forwarding anything. HTTP 409 indicates disabled output or a stale snapshot. HTTP 503 indicates a local UDP send failure. Stop the take and check the receiver before resuming.

Run `python -m unittest discover -s tests -p test_follow_osc.py` to exercise the API with a simulated sender and an isolated loopback UDP receiver.
