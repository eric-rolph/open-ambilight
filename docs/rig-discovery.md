# Read a lighting inventory

The [discovery tool](../scripts/rig_discovery.py) collects a single read-only snapshot. Studio's show file and output routes stay untouched. Normal startup never initiates these queries. Use an isolated lighting interface and a maintenance window approved by the operator. Even identity queries consume network and gateway time.

## Try it offline

```powershell
python scripts/rig_discovery.py demo --output inventory.json
python -m unittest discover -s tests -p test_rig_discovery.py -v
```

The demo makes no socket calls. It creates one fictional gateway with two DMX ports, a 65-slot profile with a simulated 52.3 °C sensor reading, an 89-slot bar and a broker with a connected RPT device and downstream responder. The JSON starts with `"schema": "open-ambilight/discovery-1"` and `"simulated": true`. All commands use this format. Omit `--output` to print JSON or use a new filename for each run. A valid report can be empty. Review `warnings` before making decisions.

In [Studio → Control coverage → Protocols](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=redrocks&panel=coverage&tab=protocols), select **Inspect inventory** and open the report. Select a reviewed route plan to relate Art-Net port addresses to Studio universes. The example devices deliberately use fictional names so you can see where the comparison asks for a model check.

## Rehearse synchronized output offline

From the repository root with Node, the project dependencies and Python installed, run

```powershell
python scripts/check_transport.py --output Nightfall-synchronized.json
python scripts/check_transport.py --full --output Nightfall-full.json
```

The [integration check](../scripts/check_transport.py) runs the [Studio player and console decoder](../scripts/checkTransport.ts) on the 400-fixture Nightfall Extended show. It opens a version 2 route plan through the actual bridge, replacing UDP sockets with an in-memory recorder. Each of the 101 universes receives a unicast ArtDmx route and a multicast sACN route at priority 120. The test reserves sACN 63999 for synchronization.

One 25 ms grid point near the middle of each cue supplies the 32 samples. The first batch establishes both synchronization clocks. The next 31 must retain the previous levels until each protocol receives its own valid pulse. The test inserts a wrong sender, incorrect sync address, foreign CID and stale sequence, checks all slots on both paths and returns the resulting 64 console snapshots to Studio. The shutdown check compares the bridge's three release frames with Studio's independently encoded blackout, including held motor positions. It also checks multicast withdrawal, stream termination and Art-Net expiry.

Use `--full` to examine every 25 ms tick of the Red Rocks show. Allow about 500 MiB of temporary disk space for the encoded player records. This checks 7,309 frames, 755,926,016 DMX bytes, sequence rollovers and discovery cadence. It also sends the first available frame of each cue back through the Studio console renderer for a color comparison.

The JSON is a verification record for your files. Use the separate inventory command above for Studio import. All datagrams stay in memory. Both tests use a simulated clock. They cannot establish real-time performance, actual multicast delivery or physical fixture behavior.

## Art-Net and RDM

The example IP addresses are documentation placeholders. Substitute the exact local adapter IP and CIDR prefix, the gateway IP and the gateway's own Art-Net port address. Read the latter from [Universe routing](show-network.md). Studio U1 can have a completely different on-wire address.

```powershell
python scripts/rig_discovery.py artnet --interface 192.0.2.10/24 --node 192.0.2.20 --output node.json
python scripts/rig_discovery.py artnet --interface 192.0.2.10/24 --broadcast --output nodes.json
python scripts/rig_discovery.py rdm --interface 192.0.2.10/24 --node 192.0.2.20 --universe 0 --output uids.json
python scripts/rig_discovery.py rdm --interface 192.0.2.10/24 --node 192.0.2.20 --universe 0 --controller-uid $ControllerUid --limit 8 --output fixtures.json
```

- **artnet** sends one targeted ArtPoll to the specified node, or one directed broadcast to the selected subnet only with `--broadcast`. Optional `--universe` targets one address in 0–32767. The tool binds UDP 6454 and waits up to three seconds. Stop any other program holding that socket first. Review node name, bind index, report, transmitting, merge, short, sACN and RDM flags. These are node reports. A missing reply can indicate an unsupported query or blocked path.
- **rdm** reads the gateway's cached ArtTodData for one ArtTodRequest. Partial or inconsistent blocks produce warnings. No flush or forced rediscovery occurs. A cached UID can be stale.
- **Identity GET** requires your own unique, assigned controller UID in `$ControllerUid` using four hexadecimal digits, a colon and eight hexadecimal digits. The tool queries DEVICE_INFO and, after successful acknowledgment, model, manufacturer and label via ArtRdm. The default cap is 32 responders. `--limit` allows 1–512. A timeout, NACK, deferred response or unsupported field can leave a partial row. If a returned address overlaps another known fixture on the same gateway and universe, check the report. Zero-footprint devices have no start address. The report does not infer a manufacturer profile from a name.
- The discovery CLI accepts an explicit IPv4 interface on a /8 through /30 subnet. Target addresses must be on that subnet. It collects at most 1,024 node rows or 4,096 cached fixture UIDs. Discovery never issues SET commands. See [separate commissioning tools](rdm-management.md) for supported edits. RDM sub-device queries, direct serial RDM, periodic node advertisement and browser-driven broadcast are unsupported.

### Read firmware, mode and sensors

Add `--mode-details` to an identity request for the firmware label and active DMX personality description. Check the returned mode name alongside the Studio mode. The reader flags a difference between the personality footprint and DEVICE_INFO. Names alone cannot establish equivalence.

Add `--sensor-limit 2` for the first two reported sensors per requested device. The limit is 0–8, default 0. Start with one responder. Each sensor adds two sequential GETs. The reader pairs SENSOR_DEFINITION with SENSOR_VALUE by number. JSON retains the raw signed values, units, SI prefix, available extrema and recorded value, and UTC collection time. Studio converts the scale and flags values outside device-reported normal limits. Missing limits remain unknown. For repeated observations use [Sensor watch](#sensor-watch).

```powershell
python scripts/rig_discovery.py rdm --interface 192.0.2.10/24 --node 192.0.2.20 --universe 0 --controller-uid $ControllerUid --limit 1 --mode-details --sensor-limit 2 --output sample.json
```

The packet layouts follow the [Art-Net 4 specification](https://art-net.org.uk/downloads/art-net.pdf#page=27), including [the RDM gateway section](https://art-net.org.uk/downloads/art-net.pdf#page=94). See also the [ESTA standards catalogue](https://tsp.esta.org/tsp/documents/published_docs.php), [RDM packet offsets](https://github.com/ETCLabs/RDM/blob/main/include/rdm/message.h) and [parameter identifiers](https://github.com/ETCLabs/RDM/blob/main/include/rdm/defs.h).

Use `--sensor-first 8 --sensor-limit 4` to read zero-based sensors 8–11. Both ArtRdm and RPT permit up to eight readings per responder per request, ending at the last advertised sensor.

Use `--service` with an identity query on either `rdm` or `clients` to read SUPPORTED_PARAMETERS on lighting fixtures. Only advertised device hours, lamp hours, lamp strikes and power cycle counters receive additional GETs. The reader does not reset counters or query unknown vendor PIDs. **Inspect inventory** shows the first sixteen advertised IDs and valid counter readings, including zero. The source JSON retains the full returned list up to 1,024 IDs. Unsupported, partial and unavailable responses remain distinct from a zero counter. Check [RDM parameter identifiers](https://www.rdmprotocol.org/rdm/developers/developer-resources/) and [the OLA service counter field definitions](https://github.com/OpenLightingProject/ola/blob/master/data/rdm/pids.proto#L4147).

## RDMnet

```powershell
python -m pip install zeroconf==0.148.0
python scripts/rig_discovery.py brokers --interface 192.0.2.10/24 --scope default --output brokers.json
python scripts/rig_discovery.py clients --interface 192.0.2.10/24 --node 192.0.2.21 --port 8888 --scope default --controller-uid $ControllerUid --cid $ControllerCid --output clients.json
```

**brokers** uses the optional zeroconf package to look for local IPv4 DNS-SD advertisements on the specified interface. It filters by the exact advertised scope when provided, resolves up to 64 services and checks the version, UID, CID and endpoint. It never connects to an advertised endpoint automatically. See [RDMnet discovery](https://etclabs.github.io/RDMnetDocs/head/discovery.html) and [TXT record keys](https://github.com/ETCLabs/RDMnet/blob/main/src/rdmnet/disc/common.h).

**clients** needs only Python. Choose one broker IP and its actual advertised TCP port. Set `$ControllerUid` to this inventory controller's unique static UID and `$ControllerCid` to its persistent component UUID. Never borrow another running controller's identity. This command briefly joins the specified scope as an RPT controller. Other clients may see it join and leave. It requests one Connected Client List, omits itself and sends Disconnect. Each listed client has a CID, UID, role and binding CID.

### Inspect one RPT device

After reviewing the list, set `$DeviceUid` to a single device UID. Only use feedback queries with an approved lighting fixture or gateway. Leave specialist equipment disconnected. The command checks that the UID still identifies one device on the selected broker before querying it.

```powershell
python scripts/rig_discovery.py clients --interface 192.0.2.10/24 --node 192.0.2.21 --port 8888 --scope default --controller-uid $ControllerUid --cid $ControllerCid --device-uid $DeviceUid --mode-details --sensor-limit 2 --endpoint-limit 4 --responder-limit 2 --output device.json
```

- `--device-uid` requests the device's own identity at the null endpoint. The optional mode and sensor flags work as above.
- `--endpoint-limit 4` requests ENDPOINT_LIST and then ENDPOINT_RESPONDERS for the first four physical or virtual endpoints. The JSON records endpoint and responder list change numbers. A missing list means unqueried or unavailable. An empty array means an empty reply. The inspector never equates an endpoint ID with an Art-Net port address or Studio universe.
- Use `--endpoint 18` instead of `--endpoint-limit` to select one advertised endpoint by number. Add `--endpoint-details` to read its universe, mode, label, RDM enablement, discovery state and known responder count. See [RDMnet commissioning](rdm-management.md#rdmnet-physical-endpoint-commissioning).
- `--responder-limit 2` requests identity and any selected mode or sensor feedback for up to two downstream responders in total. Both limits default to zero and allow up to 32. Check the selected gateway's routing first.
- The session allows 160 RPT requests and six seconds after TCP connect, with up to two seconds per response. Incomplete feedback produces warnings. Review partial rows individually. The receiver checks the RPT sender, endpoint, sequence number, original command and each RDM reply. It accepts ACK_OVERFLOW fragments within one notification.

This reader supports E1.33 v1, one complete message per TCP block, full headers, a static controller UID and an RPT-only list. TCP fragmentation is supported. It rejects redirects and unsupported lists. It implements no EPT, TLS, LLRP recovery, dynamic UID allocation or persistent connection. Broker replies are unauthenticated. Check endpoint and scope independently. Treat labels, network addresses and identifiers as venue data when sharing a report.

See [ESTA's endpoint model](https://tsp.esta.org/tsp/documents/docs/ANSI%20E1.37-7%20-%202019.pdf#page=18), [ETC's RDMnet controller guide](https://etclabs.github.io/RDMnetDocs/head/using_controller.html) and the [published RPT GET example](https://github.com/ETCLabs/RDMnet/blob/main/tests/data/messages/rdm_get_command.data.txt).

## Sensor watch

In **Protocols → Sensor watch → Try example**, inspect a simulated LED engine rising above its reported 70 °C limit. Two lost replies break the graph. A recovery marks the next actual value. **Save copy** preserves the source trace, including failures. The graph shows the reported value at each successful poll. It does not predict temperatures or operate equipment.

The [local recorder](../scripts/rdm_watch.py) writes a new JSON Lines file with one header, one line per attempt, and a final state. The offline example makes no network calls.

```powershell
python scripts/rdm_watch.py demo --output example.jsonl
```

Select **Open trace** for a static review on any supported browser. In a browser with a [local file picker](https://developer.mozilla.org/en-US/docs/Web/API/Window/showOpenFilePicker), choose **Follow local file** and select a growing recorder file. Studio reads it approximately once a second while the panel is open. No file is uploaded. Browser throttling or a sleeping computer can delay updates. A red dashed mark indicates a missed read. Amber marks indicate out-of-range readings. Stale means no new record arrived within the configured interval plus ten seconds. An incomplete final line is ignored while following. Replacing a trace with a different file stops review. **Stop following** stops only the display. Use Ctrl+C in the recorder terminal to end collection early.

For an approved bench, first review a discovery report and confirm the selected fixture, sensor index, controller identifiers, interface and gateway or broker with the operator. Use an isolated network with ordinary lighting only. Leave specialist equipment disconnected. These examples use documentation addresses. Use the Art-Net port address on the gateway, or the physical endpoint and downstream UID on RDMnet.

```powershell
python scripts/rdm_watch.py artnet --interface 192.0.2.10/24 --node 192.0.2.20 --universe 0 --controller-uid $ControllerUid --uid $FixtureUid --sensor 0 --samples 12 --interval 15 --output art.jsonl
python scripts/rdm_watch.py rpt --interface 192.0.2.10/24 --node 192.0.2.21 --port 8888 --scope default --cid $ControllerCid --controller-uid $ControllerUid --device-uid $DeviceUid --endpoint 5 --uid $FixtureUid --sensor 0 --samples 12 --interval 15 --output rpt.jsonl
```

- For an RPT lighting fixture's own sensor omit `--endpoint` and use its UID for both device and fixture. Each RPT attempt uses a new short session and client list. For downstream requests the recorder also checks physical endpoint membership. ArtRdm uses only the named unicast gateway and requires UDP 6454 on the selected adapter.
- The recorder queries one sensor on one fixture, checking DEVICE_INFO and SENSOR_DEFINITION on every read. It pins device information, sensor definition and, for RPT, broker and client identities on first observation. A changed identity or definition stops recording. A timeout produces a gap. A subsequent read can recover. The recorder sends no SETs. Identities and readings remain self-reported. See [ETC's controller guide](https://etclabs.github.io/RDMnetDocs/head/using_controller.html) and [E1.20 identifiers](https://github.com/ETCLabs/RDM/blob/main/include/rdm/defs.h#L106).
- Choose 1–360 attempts. The pause between attempts is 5–300 seconds for ArtRdm or 15–300 for RPT. The default is twelve attempts, fifteen seconds apart plus response times. A missed reply or early stop yields exit status 1 with a reviewable record. Out-of-range values are valid measurements. Keep the file private because it includes network and equipment identifiers.
- Tests use loopback UDP and TCP responders, with deliberate loss, definition changes and a changed broker identity. The Chrome test uses a browser-local test file to exercise refresh, stale data and file replacement. This is bounded polling for maintenance and rehearsal. Continuous venue telemetry, real broker load, physical sensor accuracy and response latency are unqualified.

## Verification boundary

Tests use independent binary examples, synthetic DNS-SD announcements and loopback UDP and TCP peers. They check bad checksums, malformed lengths, duplicate UIDs, reordered blocks, stale transactions, fragmented records, redirects, timeout handling and role decoding. Packet formats were also checked against [ETCLabs' published RDMnet message examples](https://github.com/ETCLabs/RDMnet/tree/main/tests/data/messages), including [the RPT client list](https://github.com/ETCLabs/RDMnet/blob/main/tests/data/messages/rpt_connected_client_list.data.txt). An additional isolated Linux test on 15 December used the [ETCLabs broker and prototype device](https://github.com/ETCLabs/RDMnet/tree/c59acb37b0248aa802c55d2dff522c47179f90df/examples). The CLI discovered the broker by IPv4 multicast DNS-SD, listed its clients, reconnected and queried the device. Broker identities agreed across both reports. Studio displayed the prototype, software 1.0.0.11, zero sensors and an explicitly empty endpoint list. Unqueried or unavailable endpoint lists remain distinct. This test exercised live software peers on private virtual links. Physical responders, venue multicast, real sensor behavior, gateways and additional brokers require separate qualification.
