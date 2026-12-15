# IDN-Hello identification

This local CLI identifies a single known IDN-Hello peer for inventory and specialist handoff. By default it sends one four-byte identification request and reads a matching reply. An optional second request reads a service map. It does not open an output session, stream frames, modify the unit, broadcast to the network or indicate whether an effect is safe.

## Local rehearsal

```powershell
python scripts/idn_monitor.py --check
python scripts/idn_monitor.py --check --services --output practice-services.json
python -m unittest discover -s tests -p test_idn_monitor.py
```

The check uses a synthetic peer on a temporary loopback port. In the JSON result, `simulation` must be true. The sample unit ID is `01-123456789ABC`. Tests cover the exact wire header, version and length handling, status bits, identifiers, Unicode, unrelated replies, timeout, one-request behavior and report preservation.

Open the saved JSON with **Protocols → Inspect inventory**. The service example identifies a default local service and one service behind a named relay. Service IDs, types and defaults describe advertised routes and give no assurance of ownership, readiness or emission. The helper checks the packet envelope, structure sizes, source, sequence, IDs, UTF-8 names and relay references. A missing or invalid requested map fails the inspection.

## Inventory a known unit

With authorization from the network and laser teams, supply the local IPv4 address with its actual prefix length and the assigned peer address. Replace both documentation addresses before using this example.

```powershell
python scripts/idn_monitor.py --interface 192.0.2.5/24 --peer 192.0.2.30 --output idn-unit.json
```

Both addresses must be unicast on the same subnet. Add `--services` to request a service map after verifying the identity reply. The default timeout per request is one second and the default client group is zero. Options are `--timeout` from 0.05 to 5 seconds and `--group` from 0 to 15. Output goes to stdout and optionally to a new file. A timeout or invalid address exits with a failure code. A timeout alone cannot distinguish a network issue from a device issue.

The report contains the peer, round-trip time, version, unit identifier, supplied name and reported flags. Review any malfunction, offline, excluded or occupied state with the specialist. The realtime bit records what the peer advertises. No real-time capability is exercised. Treat all names as untrusted and keep the report private if the network or equipment inventory is sensitive.

The implementation follows the [ILDA IDN-Hello draft dated March 27, 2022](https://www.ilda.com/resources/StandardsDocs/IDN-Hello-2022-03-27-draft.pdf#page=12), sections 2, 4.1, 4.2 and 7.1. It accepts major version 0 replies on UDP port 7255 with a matching source endpoint, group and sequence. Only loopback tests have been run. No production projector was contacted.
