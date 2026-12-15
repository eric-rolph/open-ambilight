# RDM commissioning

The [maintenance tool](../scripts/rdm_manage.py) can change one ordinary lighting fixture's label or DMX start address through unicast ArtRdm. It never runs at startup, through the bridge, or as part of a show. [Discovery](rig-discovery.md) remains read-only. Run commands from the checkout with Python 3.11 or later.

## Practice offline

```powershell
python scripts/rig_discovery.py demo --output practice.json
python scripts/rdm_manage.py draft practice.json --uid 7FF0:00000001 --label "House Left" --output example.json
python scripts/rdm_manage.py review example.json
python -m unittest discover -s tests -p test_rdm_manage.py -v
```

Draft and review never open a socket. The CLI rejects simulated reports for both live commands. Use a new filename for each draft. Review validates the exact proposed edit and reports its SHA-256 digest. Network identity, reachability, collisions with other equipment and device support remain unverified at this stage.

To prepare the same files visually, open **Control coverage → Protocol checks → Inspect inventory** in Studio. Load the discovery JSON, expand **Prepare an RDM change**, select one responder, enter the desired value and choose **Save draft**. For an ArtRdm responder, select either Device label or DMX start. For an RDMnet responder the DMX start option requires an idle, unpatched physical output and a complete slot inventory. Check the route displayed beside the review guide. For the practice report the third item is the downstream wash on endpoint 5. Studio saves a separate file without opening a device connection or modifying the patch. Use the corresponding local review command below.

Both commissioning tools use a fresh random value for each five-minute confirmation. Immediately before attempting a SET, the operator’s local CLI exclusively creates a marker named with a token hash under `~/.open-ambilight/rdm-used`. If that marker already exists or storage fails, the CLI sends no SET. Every SET attempt consumes its confirmation, including a lost reply or interrupted run. Inspect the equipment and run a fresh check before retrying. This protection applies only to processes sharing that intact local profile. It cannot prevent reuse across hosts or accounts.

## Dedicated bench only

Keep the rig disconnected from playback and isolate a single approved lighting port. Stop other Art-Net clients sharing UDP 6454 on that adapter. Confirm the gateway’s real port address, node IP and fixture UID from independent equipment records. Use your assigned static controller UID. Never try this on a shared or live rig. Exclude lasers, pyrotechnics and other specialist equipment. RDM device categories are self-reported. They cannot prove what is attached.

The following addresses are documentation examples. Set the variables to the verified gateway, adapter CIDR, controller UID and responder UID. Collect a fresh inventory with complete identities.

```powershell
$Interface = '192.0.2.10/24'
$Gateway = '192.0.2.20'
python scripts/rig_discovery.py rdm --interface $Interface --node $Gateway --universe 0 --controller-uid $ControllerUid --limit 128 --output before.json
python scripts/rdm_manage.py draft before.json --uid $FixtureUid --start-address 101 --output draft.json
python scripts/rdm_manage.py review draft.json
python scripts/rdm_manage.py check draft.json --interface $Interface --node $Gateway --controller-uid $ControllerUid
```

An equivalent Studio draft uses `open-ambilight/rdm-change-1`. Its current identity contains ip, universe (Art-Net port address), uid, modelId, softwareVersionId, personality, footprint, startAddress and label. Its simulated field must be an explicit boolean. The change object contains exactly one label or startAddress. Labels use printable ASCII, 1–32 bytes without outer spaces. Choose a start address whose entire footprint fits within slots 1–512. Compare against the Studio patch and all physically present devices, including equipment absent from the inventory.

**Check** reads an idle RDM-enabled Art-Net DMX output, bind and port, the cached table of devices, the target's DEVICE_INFO, DMX_START_ADDRESS and DEVICE_LABEL. It requires a root lighting fixture in the standard fixture categories without sub-devices. For readdressing it reads every other listed DEVICE_INFO and rejects ambiguous footprints and collisions with the proposed range. A port may report 1–128 responders. A 30-second per-invocation deadline bounds the check. An RDM timeout or incompatible gateway can block the change.

**Apply** is the only write command. Inspect the check receipt. Only after accepting the exact draft, current values and route, set $Confirmation to the printed confirm value and run once within five minutes.

```powershell
python scripts/rdm_manage.py apply draft.json --interface $Interface --node $Gateway --controller-uid $ControllerUid --confirm $Confirmation
```

It repeats the checks, compares their digest against the confirmation, then issues at most one SET to the indicated UID. The token covers the change, controller, interface, route, target, responder list and address-check inputs. It catches stale reviews. It provides no authentication. Art-Net and RDM can be spoofed. The table is cached, non-RDM equipment is invisible, and concurrent changes are possible. Isolate the test and retain the check and apply receipts privately.

- A preflight failure stops before SET. Correct the issue and review a new check.
- `verified` means an immediate ACK followed by matching readback of the entire target identity, including the new value. Reinspect the fixture and refresh the Studio inventory. Its patch is unchanged.
- `unverified` returns exit code 3. A timeout, malformed response, NACK, deferred response or readback mismatch triggers no automatic retry or rollback. Treat interrupted runs as unverified. Determine the actual state at the bench before any further action. To restore the old value, collect another inventory and make a separate reviewed change.

## Qualification boundary

The tests use independent request vectors, a stateful fake responder and a UDP exchange restricted to IPv4 loopback. They cover both allowed parameters, changed inventory, duplicate identities, partial responses, malformed checksums, fixture replacement, asynchronous failures, overlap, readback mismatch and lost acknowledgments. No commercial gateway or fixture was used. There is no bulk SET, generic PID access, automatic addressing, personality change, identify, reset, firmware update, or direct serial support.

The wire format follows the [Art-Net 4 ArtRdm packet](https://art-net.org.uk/downloads/art-net.pdf#page=103) and [device table](https://art-net.org.uk/downloads/art-net.pdf#page=96). See [ETC’s RDM constants](https://github.com/ETCLabs/RDM/blob/main/include/rdm/defs.h) and [message offsets](https://github.com/ETCLabs/RDM/blob/main/include/rdm/message.h).

## RDMnet physical endpoint commissioning

The [RDMnet tool](../scripts/rdmnet_manage.py) supports one label or DMX start address change on one downstream lighting fixture over E1.33 v1. Keep the isolated bench and manual checks described above. No gateway, universe mapping, virtual endpoint or routing writes are provided.

For a start address, use `--start-address 99` in place of `--label "Front wash"`. The address draft records the slot map of all 1–32 static responders. Require a physical output with universe 0 (unpatched), RDM enabled and discovery idle with a matching device count. See [ANSI E1.37-7 §§6.4–6.8 and 6.12](https://tsp.esta.org/tsp/documents/docs/ANSI%20E1.37-7%20-%202019.pdf#page=18). The tool compares DEVICE_INFO and DMX_START_ADDRESS for each responder and checks for occupied slots. Subdevices and incomplete evidence block address changes. Check for non-RDM fixtures manually. Discovery cannot identify all slot users or prove isolation.

Practice with the current sample inventory. No network connection is made.

```powershell
python scripts/rdmnet_manage.py draft practice.json --device-cid 00112233445546778899AABBCCDDEEF1 --endpoint 5 --uid 7FF0:00000005 --label "Front wash" --output practice-label.json
python scripts/rdmnet_manage.py review practice-label.json
python -m unittest discover -s tests -p test_rdmnet_manage.py -v
```

For an approved isolated lighting bench, first collect a [direct clients inventory](rig-discovery.md#inspect-one-rpt-device). Use a unique assigned static controller UID and persistent controller CID. Identify one gateway by its RPT device UID and CID, one physical endpoint by number, and one complete responder by UID. Select the exact broker IPv4 address, TCP port and scope independently. The connection is unauthenticated. The commands below expect operator-supplied values for those variables, including the controller, gateway and responder identities.

```powershell
$Link = @('--interface', $Interface, '--node', $Broker, '--port', $Port, '--scope', $Scope, '--cid', $ControllerCid, '--controller-uid', $ControllerUid)
python scripts/rig_discovery.py clients @Link --device-uid $DeviceUid --endpoint $Endpoint --endpoint-details --responder-limit 32 --output clients.json
python scripts/rdmnet_manage.py draft clients.json --device-cid $DeviceCid --endpoint $Endpoint --uid $FixtureUid --label "Front wash" --output name.json
python scripts/rdmnet_manage.py review name.json
python scripts/rdmnet_manage.py check name.json @Link
```

The live check reconnects and checks the broker CID and UID, gateway CID and UID, binding CID, physical endpoint, endpoint and responder change counters, full returned membership for the selected endpoint, fixture identity and current label. A changed UID, even a dynamic assignment for the same CID, needs fresh discovery. A simulated draft cannot make a connection.

After manual approval of the displayed values, set $Confirmation from the current check. The same five-minute confirmation window, single SET attempt, immediate readback, exit statuses and post-change inspection apply.

```powershell
python scripts/rdmnet_manage.py apply name.json @Link --confirm $Confirmation
```

Sessions allow 12 seconds for labels and 30 seconds for addresses after TCP connect. The tool supports the same full-header RPT lists as discovery. It rejects redirects, missing membership and unsupported packet forms. The response decoder checks the exact command echo and sequence, source device CID and UID, endpoint, checksum and class. For a successful SET, it expects the [controller-wide notification](https://github.com/ETCLabs/RDMnet/blob/c59acb37b0248aa802c55d2dff522c47179f90df/src/rdmnet/core/client.c#L1568-L1582) and [embedded broadcast response](https://github.com/ETCLabs/RDMnet/blob/c59acb37b0248aa802c55d2dff522c47179f90df/src/rdmnet/core/client.c#L2453-L2468). This reply is visible to other controllers. All outgoing commands address only the selected recipient.

An independent TCP loopback simulator exercised the controller connection, client list, physical endpoint and responder queries, label and address acknowledgment, two-responder slot verification, readback and disconnect. No live ETC device, third-party RPT gateway or physical wiring was involved.
