# Observe console feedback

Open **Control coverage → Protocols → Console feedback**. Choose **Set up observer** to generate a command for your desk and local interface. Copying it leaves the network untouched. Try either example without contacting a desk. For saved data, expand **Show control → Read OSC snapshot**. The local launcher also offers **Watch local desk**. Watching reads an existing Python helper. No page can select the desk, start queries, issue playback commands or route incoming data to outputs through this helper.

## Eos over TCP

Choose OSC TCP on an authorized rehearsal system with OSC reception and transmission enabled. Check the TCP mode and port configured on that Eos version. Use exactly one of these loopback examples from the repository root. For a remote peer, supply the desk IPv4 address with `--source` and the local network interface with `--interface`.

```powershell
python scripts/console_session.py --desk eos --source 127.0.0.1 --eos-tcp 3032 --framing length
python scripts/console_session.py --desk eos --source 127.0.0.1 --eos-tcp 3037 --framing slip --watch-focus
```

TCP uses a bidirectional OSC connection. Every new connection gets a fresh ping challenge. Only a valid echo unlocks session and version reads. Optional `--watch-focus` requests `/eos/subscribe/param/pan/tilt` once after a valid echo on each connection. It attempts to cancel that subscription on orderly shutdown. A dropped connection cannot confirm cancellation. No cue, key, fader or programming commands are sent.

- The panel distinguishes TCP connection state from recent echo status. A connected socket can still have no confirmed Eos replies. Link number and failure count cover this helper run.
- A ten-second echo gap, invalid framing, socket failure or disconnect clears observations and restarts the connection with bounded backoff. Each frame is limited to 16 KiB. Match OSC 1.0 packet length or OSC 1.1 SLIP explicitly. No automatic port or framing discovery runs.
- The monitor shows active channel, active wheel, subscribed parameters with reported ranges, cue text and both global and list-specific cue progress. Progress is transition completion. Parameter messages omit fixture identity and units. Channel events invalidate older wheel and parameter rows. No feedback is assigned automatically to a fixture.

See [ETC TCP setup](https://www.etcconnect.com/WebDocs/Controls/EosFamilyOnlineHelp/en/Content/22_Show_Control/08_OSC/Using_OSC_with_Eos/Eos_OSC_Setup.htm), [ETC port details](https://support.etcconnect.com/ETC/Consoles/Eos_Family/Software_and_Programming/TCP_port_for_OSC_communication_with_Eos_Software), [OSC stream sizing](https://opensoundcontrol.stanford.edu/spec-1_0.html) and [SLIP escaping](https://www.rfc-editor.org/rfc/rfc1055.html). OSC peers are unauthenticated. Use a trusted isolated network.

### Inspect one Eos channel

For an authorized OSC TCP rehearsal, choose **Read one channel part every 5 seconds** in **Set up observer**. For example, add `--patch 17 1` for channel 17, part 1. After the ping exchange the helper requests only the selected patch record in addition to the configured health and focus queries. It accepts matching responses during a two-second window. When present, review label, manufacturer, type, part count, addresses and associated Augment3d position and beam fields. The Studio fixture comparison uses internal addresses before network routing. A matching footprint alone cannot establish a shared fixture identity, geometry calibration or output ownership.

Use [ETC’s OSC dictionary](https://www.etcconnect.com/WebDocs/Controls/EosFamilyOnlineHelp/en/Content/22_Show_Control/08_OSC/OSC_Dictionary.htm) and [OSC Get reference](https://www.etcconnect.com/webdocs/Controls/EosFamilyOnlineHelp/en/Content/22_Show_Control/08_OSC/Using_OSC_with_Eos/OSC_Third-Party_Integration/OSC_Get.htm) to check the target software version. Eos multi-console roles and MA-Net3 station membership remain external.

## UDP monitoring

Run from the repository root with Python 3.11 or later. These examples use loopback addresses and illustrative ports. Match your desk's configured UDP OSC output destination to the helper's interface and listen port. For a separate computer, set `--interface` to the computer's local show-network IPv4 address and `--source` to the desk's IPv4 address. Use an isolated network. Source filtering and matching a ping token do not authenticate a console.

```powershell
python scripts/console_session.py --desk eos --source 127.0.0.1 --listen 8099
```

This listens passively for Eos cue events, active cue progress, pending cue parts and cue text. The most recent number per list and event type replaces its predecessor. Exact event label matches, duplicates and missing labels are reported against the open Studio show. Verify cue numbers, timing and playback ownership separately.

For a two-way check, **only when authorized**, add `--eos-query 8098` with the actual Eos input port. Eos must have OSC input and output enabled and route replies to the helper. This option sends a new random `/eos/ping` about once a second. A matching echo enables `/eos/get/session` and `/eos/get/version` at most once every five seconds during normal operation. These are the only three messages the UDP helper sends. Replies are bounded raw values with their OSC type tags. Session and version replies have a two-second window and no transaction IDs. No backup state is inferred. No echo means no confirmed query link, even if cue packets arrive. See the [ETC Eos OSC dictionary](https://www.etcconnect.com/WebDocs/Controls/EosFamilyOnlineHelp/en/Content/22_Show_Control/08_OSC/OSC_Dictionary.htm).

```powershell
python scripts/console_session.py --desk ma3 --source 127.0.0.1 --listen 8099 --prefix gma3 --fader-range 255
```

grandMA3 observation is always passive. Match the case-sensitive OSC prefix or omit the option for no prefix. Omit `--fader-range` for raw executor values. When specified, match the desk's FaderRange. The helper recognizes Fader, Encoder and Key forms with optional DataPool and Page addresses. Inputs show observed packets without claiming playback. Dotted object feedback includes button state with optional cue text, physical and onscreen faders and relative deltas. The general monitor preserves a possible one-part prefix without verifying it. The dedicated helper enforces the configured prefix. Object paths depend on the local desk directory. Verify each path there before associating it with a sequence. Use single UDP messages with the standard address names. See [MA Lighting's OSC reference](https://help.malighting.com/grandMA3/2.5/HTML/remote_inputs_osc.html) and [message examples](https://help.malighting.com/grandMA3/2.5/HTML/osc_advanced_examples.html).

## Capture a grandMA3 observation

Choose **grandMA3 capture** in Console feedback. This separate workflow runs a short operator-invoked Lua component inside the host software. It needs no bridge, OSC configuration or network connection.

1. Choose a desk universe from 1 to 1024 and select **Download Lua**, or use **Whole patch Lua** for all occupied Studio universes including split fixtures. Every requested universe must be in range. The component includes the universe numbers and no Studio cue names.
2. Review the source before use. On an authorized grandMA3 test station, use a copy of the show. Put the Lua source in a plug-in component. Select the intended sequence and run the component once at a known static cue position. It reads host data and attempts to save one JSON file in the host library folder. It does not edit programming or send network messages.
3. Locate the reported `OpenAmbilight_U…json` or `OpenAmbilight_Patch_…json` path in Command Line History. The plug-in checks up to 100 filenames. It stops if those names are occupied or the host cannot export. Treat the files as private show data.
4. Choose **Read desk JSON** in Studio. Inspect the recorded host type, build, show-file status, DataPool, executor page, selected sequence and last activated cue. Missing context is left blank. Verify your session role on the actual desk. A loaded show cannot establish which station has authority.
5. If a complete universe is present, choose a Studio cue and position. Select **Compare slots** and optionally **Save comparison**. The report lists each differing slot, the Studio fixture that owns it, both values and any unpatched differences. A missing universe stays unavailable. No zero-filled substitute is used.

The comparison uses the same internal universe number in both applications before network remapping. Studio samples the offline cue preview with demo audio analysis, including fades but without prior drive history or live overrides. The captured values are a host snapshot, with no timecode or frame lock between the reads. Confirm patch, masks, held values, grants and overrides independently. A match at one instant cannot certify physical output.

The component uses the published [grandMA3 Lua API](https://help.malighting.com/grandMA3/2.5/HTML/lua_objectfree.html), including [show-file status](https://help.malighting.com/grandMA3/2.5/HTML/lua_objectfree_getshowfilestatus.html), [last activated cue](https://help.malighting.com/grandMA3/2.5/HTML/lua_objectfree_getcurrentcue.html) and [DMX universe](https://help.malighting.com/grandMA3/2.5/HTML/lua_objectfree_getdmxuniverse.html). Only complete, granted 512-byte observations are compared. The vendor documents [JSON export limitations](https://help.malighting.com/grandMA3/2.5/HTML/lua_objectfree_exportjson.html). The component writes text and slot data as hex strings, and Studio rejects malformed files. No plug-in registration with MA-Net3 or station authorization is implied.

Whole-patch comparison samples the Studio cue once. The desk reads each requested universe sequentially, so compare held looks. Use the universe selector to inspect differences and missing grants. A desk universe outside the current Studio patch is reported separately. The saved JSON includes fixture IDs, span boundaries and differences as [slot, Studio, desk]. Unavailable and absent universes have no sample values. A partial comparison with zero differences is still incomplete.

For a software contract check, run `python scripts/smoke_console_host.py` with npm dependencies installed and the optional Python package `lupa` providing Lua 5.4. Seven simulated host cases exercise granted, unavailable, partial and invalid universes, missing cue, occupied names and export failure. A separate 101-universe Nightfall case withholds one grant. The real host and desk still need verification.

## Check a link

1. From the local launcher at `http://127.0.0.1:5191`, choose **Watch local desk**. The panel reads `http://127.0.0.1:5209/api/console-session` twice per second. Only local HTTP reads are supported.
2. Compare observed values with the desk in an offline show. A ping round trip measures the OSC path. It does not measure fixture latency. **Ignored** includes unsupported messages, unexpected senders and expired replies.
3. In an isolated rehearsal, pause the source. After three seconds without a matching echo or passive update, the panel marks readings for review. After ten seconds it hides prior rows. An idle passive console may simply have no changes. Confirm fresh data returns when the source resumes.
4. **Save snapshot** captures up to 64 latest readings with their ages. Files may include desk addresses, session details and cue names. Review before sharing. **Stop watching** ends browser polling. **Ctrl+C in the helper terminal** ends the listener and any Eos queries.

Run `python -m unittest discover -s tests -p test_console_session.py` for source filtering, missed and replayed echoes, simulated link recovery, MA decoding, UDP/HTTP loopback and two Eos TCP peer simulations. The TCP tests disconnect mid-message and replay an old echo on the next connection. No physical desk, vendor software session or network failover is qualified by these checks.

## Boundaries

OSC observation is separate from membership in [MA-Net3](https://help.malighting.com/grandMA3/2.5/HTML/network_design_protocols.html) or an [Eos multi-console system](https://support.etcconnect.com/ETC/Consoles/Eos_Family/Software_and_Programming/Setting_up_Multi-Console_System). This tool provides no show replication, output authority, session login or native takeover. [ETC trademark and patent information](https://www.etcconnect.com/IP/).
