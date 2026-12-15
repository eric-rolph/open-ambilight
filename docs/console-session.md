# Observe console feedback

Open **Control coverage → Protocols → Console feedback**. Try either example without contacting a desk. For saved data, expand **Show control → Read OSC snapshot**. The local launcher also offers **Watch local desk**. Watching reads an existing Python helper. No page can select the desk, start queries, issue playback commands or route incoming data to outputs through this helper.

## One desk at a time

Run from the repository root with Python 3.11 or later. These examples use loopback addresses and illustrative ports. Match your desk's configured UDP OSC output destination to the helper's interface and listen port. For a separate computer, set `--interface` to the computer's local show-network IPv4 address and `--source` to the desk's IPv4 address. Use an isolated network. Source filtering and matching a ping token do not authenticate a console.

```powershell
python scripts/console_session.py --desk eos --source 127.0.0.1 --listen 8099
```

This listens passively for Eos cue events, active levels, pending cue parts and cue text. The most recent number per list and event type replaces its predecessor. Exact event label matches, duplicates and missing labels are reported against the open Studio show. Verify cue numbers, timing and playback ownership separately.

For a two-way check, **only when authorized**, add `--eos-query 8098` with the actual Eos input port. Eos must have OSC input and output enabled and route replies to the helper. This option sends a new random `/eos/ping` about once a second. A matching echo enables `/eos/get/session` and `/eos/get/version` at most once every five seconds during normal operation. These are the only three messages the helper sends. Replies are bounded raw values with their OSC type tags. Session and version replies have a two-second window and no transaction IDs. No backup state is inferred. No echo means no confirmed query link, even if cue packets arrive. See the [ETC Eos OSC dictionary](https://www.etcconnect.com/WebDocs/Controls/EosFamilyOnlineHelp/en/Content/22_Show_Control/08_OSC/OSC_Dictionary.htm).

```powershell
python scripts/console_session.py --desk ma3 --source 127.0.0.1 --listen 8099 --prefix gma3 --fader-range 255
```

grandMA3 observation is always passive. Match the case-sensitive OSC prefix or omit the option for no prefix. Omit `--fader-range` for raw executor values. When specified, match the desk's FaderRange. The helper recognizes the standard Fader and Page/Fader addresses with integer values, and dotted numeric object addresses with button, absolute fader or relative delta arguments. Deltas are shown separately. Object paths depend on the local desk directory. Verify each path there before associating it with a sequence. Use single UDP messages with the standard address names. See [MA Lighting's OSC reference](https://help.malighting.com/grandMA3/2.5/HTML/remote_inputs_osc.html).

## Check a link

1. From the local launcher at `http://127.0.0.1:5191`, choose **Watch local desk**. The panel reads `http://127.0.0.1:5209/api/console-session` twice per second. Only local HTTP reads are supported.
2. Compare observed values with the desk in an offline show. A ping round trip measures the OSC path. It does not measure fixture latency. **Ignored** includes unsupported messages, unexpected senders and expired replies.
3. In an isolated rehearsal, pause the source. After three seconds without a matching echo or passive update, the panel marks readings for review. After ten seconds it hides prior rows. An idle passive console may simply have no changes. Confirm fresh data returns when the source resumes.
4. **Save snapshot** captures up to 64 latest readings with their ages. Files may include desk addresses, session details and cue names. Review before sharing. **Stop watching** ends browser polling. **Ctrl+C in the helper terminal** ends the listener and any Eos queries.

Run `python -m unittest discover -s tests -p test_console_session.py` for source filtering, missed and replayed echoes, simulated link recovery, MA decoding, and UDP/HTTP loopback tests. No physical desk, vendor software session or network failover is qualified by these checks.

## Boundaries

OSC observation is separate from membership in [MA-Net3](https://help.malighting.com/grandMA3/2.5/HTML/network_design_protocols.html) or an [Eos multi-console system](https://support.etcconnect.com/ETC/Consoles/Eos_Family/Software_and_Programming/Setting_up_Multi-Console_System). This tool provides no show replication, output authority, session login or native takeover. [ETC trademark and patent information](https://www.etcconnect.com/IP/).
