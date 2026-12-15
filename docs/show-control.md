# OSC and PosiStageNet show monitor

To map the local OSC preview level to color and intensity, see [Signals](signals.md), [Max](interaction-max.md) and [TouchDesigner](interaction-touchdesigner.md).

Run `python scripts/show_control.py` from the repository and open [Show monitor](http://127.0.0.1:5199/). This standalone adapter needs only Python 3.10 or newer. The local dashboard starts with both UDP listeners stopped. It never translates incoming traffic into cues or motion commands. **Stop** clears the corresponding stream. Close the process with Ctrl+C to close all sockets.

You can also launch both programs together with `python scripts/launch_studio.py --show-control` after building Studio. In the local app at port 5191, choose **Live prep → Control coverage → Protocols → Show control → Read monitor** for a snapshot of the listeners and up to eight tracker positions. Refresh with another click. The public Pages version links to these instructions and never polls your machine.

## Rehearse on one computer

```powershell
python scripts/show_control.py --check
python scripts/show_control.py --osc-listen 9000 --allow-osc 127.0.0.1 9000 --psn-listen 56565 --allow-psn 127.0.0.1 56565
```

The first command uses temporary loopback ports and exits after checking an OSC value, the OSCQuery response and a PSN tracker. The second opens a rehearsal adapter. Select **Studio preview level**, choose **Preview bytes**, then **Send once** and confirm. Check the level in OSC history and the [OSCQuery preview tree](http://127.0.0.1:5199/open-ambilight/preview). Repeat with **PSN · Tracker pair**. Expect an ID, name and XYZ position. Position ages turn orange after one second or while waiting for data. **Save snapshot** writes a local JSON file with recent messages, tracker fields and endpoint details. Review it for sensitive data before sharing.

The self-test button always uses its own loopback sockets. No LAN devices participate. Studio at 127.0.0.1 port 5191 can read `GET /api/status`. The adapter's own operator page handles sends. Running a second copy on the same HTTP port fails. Stop the other copy first.

## Route a rehearsal

- Set `--interface` to an explicit local IPv4 address on the rehearsal network. Set `--source` to the sole accepted sender IPv4 for both listeners. Both default to loopback. An address filter alone cannot authenticate a sender.
- Select the configured receive ports on the dashboard, or use `--osc-listen PORT` and `--psn-listen PORT`. Use ports 1024 through 65535. Select `--psn-multicast` at launch for the [VYV PSN group](https://github.com/vyv/psn-cpp/blob/master/include/psn_defs.hpp) 236.10.10.10. The default PSN port is 56565. Membership starts only when the PSN listener opens.
- An outgoing message requires a destination at launch, independent of the input source. For OSC use `--allow-osc IP PORT`. For PSN use `--allow-psn IP PORT`. Each protocol has a single approved endpoint. Destinations are unicast, except that PSN also accepts its standard multicast group with TTL 1. The OSC sender reuses its listener port if open. With no listener, it sends from a temporary port.
- Confirm the network, desk assignments and permissions separately on the receiving system. OSC faders change the remote desk. A receiving application can map tracking positions to physical equipment. Rehearse disconnected from production outputs. UDP writes alone cannot verify delivery.

## Interoperability

**OSC** uses UDP and [OSC 1.0](https://opensoundcontrol.stanford.edu/spec-1_0.html) framing. Compose individual messages and inspect incoming messages and nested bundles. The event log shows the most recent 24 messages. Bundle time tags are recorded as decimal strings. There is no time-based command execution, wildcard dispatch, array tags or OSC over TCP. The maximum packet is 16 KiB. Use one JSON array element for each type tag.

| Tags | JSON input |
| --- | --- |
| i, f, d | Signed 32-bit integer, float, double |
| s, S, c | Text, symbol, ASCII character |
| b | Base64 string |
| h, t | Signed 64-bit integer or unsigned time tag as decimal text |
| m, r | Four bytes of MIDI or RGBA as eight hexadecimal digits |
| T, F, N, I | true, false, null, null |

The monitor’s **OSC ping** example for ETC Eos consoles uses the documented [OSC ping](https://www.etcconnect.com/WebDocs/Controls/EosFamilyOnlineHelp/en/Content/22_Show_Control/08_OSC/OSC_Dictionary.htm) address. Check the Eos transmit address and receive port. Look for the matching payload on `/eos/out/ping`.

The **OSC fader** example uses a [documented grandMA3 console address](https://help.malighting.com/grandMA3/2.5/HTML/remote_inputs_osc.html). Review the case-sensitive prefix, page and fader identifiers, active assignments and integer range. The OSC examples do not join a native Eos or MA-Net3 session.

### Sequence comparison

In Studio, open **Control coverage → Protocols → Show control**. **Compare sequence · Lua** generates a small read-only component with the current Studio cue labels encoded as UTF-8 bytes. Review the file locally and keep the labels private. An authorized programmer can load it into a new plugin component on an offline grandMA3 test show, select the target sequence and run the component. It uses the documented [selected sequence](https://help.malighting.com/grandMA3/2.2/HTML/lua_objectfree_selectedsequence.html), [children](https://help.malighting.com/grandMA3/2.4/HTML/lua_object_children.html) and [object class](https://help.malighting.com/grandMA3/2.5/HTML/lua_object_getclass.html) functions. Inspect the system monitor for missing, repeated, out-of-order and extra labels. A child index is a position in the returned table. It may include a system cue. Compare cue numbers, parts, timing, tracking and levels independently. Run `python scripts/check_sequence.py` with the optional `lupa` test dependency to exercise the generated script on Lua 5.4 with simulated desk handles. Operation on a vendor console remains unverified.

**Console feedback** on the local monitor keeps the latest observed Eos event, active percentage and pending cue per list, plus integer page faders using the documented example addresses with or without the `/gma3` prefix. Values are raw because each desk can configure its fader range. The [Eos OSC dictionary](https://www.etcconnect.com/WebDocs/Controls/EosFamilyOnlineHelp/en/Content/22_Show_Control/08_OSC/OSC_Dictionary.htm) distinguishes event labels from progress updates. The newest 64 keys are retained while listening. Future time tags are excluded. Ages measure receipt time. A quiet desk can have old readings, and an address alone cannot identify the sender.

Use **Save snapshot** in Show monitor, then **Read OSC snapshot** in Studio. Exact Eos event label matches appear beside their Studio cue numbers. A repeated label is ambiguous. Numbers on the two desks are independent. No feedback drives a cue or takes ownership of output. For a one-time local read use **Read monitor**. An uploaded snapshot shows ages at the time it was saved. Neither option establishes a native console session.

**OSCQuery** implements a local [HTTP address tree](https://github.com/Vidvox/OSCQueryProposal) for the three preview endpoints under `/open-ambilight/preview` while OSC reception is active. Query `/?HOST_INFO`, request `/` with Accept application/json, or select a method followed by `?TYPE` or `?VALUE`. HTTP only reads the latest values. No WebSocket streaming or mDNS advertising is implemented.

**PosiStageNet** accepts [v2 info and data packets](https://github.com/vyv/psn-cpp) from one system. Complete frames expose tracker names, XYZ positions in metres, speed, orientation, status, acceleration, target position and timestamps when supplied. Sections of a multi-packet frame must contain disjoint tracker IDs and consistent headers. Incomplete frames expire after half a second. The monitor accepts up to 512 trackers per frame and 8 KiB per datagram. A single manual transmit submits an info packet and a position packet with the current timestamp. No automatic streaming, axis calibration, fixture assignment or motion output is provided. Dashboard polling at 250 ms supports inspection only.

Run `python -m unittest discover -s tests -p test_show_control.py` for wire, API and local UDP tests. Verification used local sockets, the Python OSC library and simulated packets. LAN multicast membership was checked with a socket double. Hardware and native desk behavior remain unverified.

ETC · [Trademark and patent info: etcconnect.com/IP](https://www.etcconnect.com/IP/)
