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
