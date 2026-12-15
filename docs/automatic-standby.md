# Paired chase for the independent player

Experimental, opt-in automatic takeover for ordinary lighting. Default rehearsal and manual standby stay unchanged. Validate on a simulator first. This feature has no physical qualification.

## One output owner

Both renderers must agree before each update. A frame that aged out during rendering can be discarded if a newer label is already locked in the same clock generation and no transfer is pending. The discard is journaled and counted as skipped. No late sample or heartbeat goes to the authority. The original takeover and expiry deadlines keep running, so a sustained stall can still cause a transfer or stop.

Paired review v3 includes the age of the sampled ArtTimeCode label in each desk update. This separates local render time from observed clock drift. The authority still uses actual receipt time for lease expiration and transfer alignment. It rejects labels older than 125 ms and stops on stalled or discontinuous timecode. Unknown network transit time remains part of the error budget. Run `--inspect` again on the same build for every station.

Two computers follow the same ArtTimeCode, each with two independent rendering workers. A separate authority runs beside the Studio bridge and alone holds its lease. Only the authority may reach the lighting VLAN. Use one authority, one bridge and one reviewed synchronized sACN-only v2 route plan. Isolate both players from the lighting network and any direct bridge access. If either player can separately output to the same fixtures the design cannot fence it.

Players report clock and cue after their workers agree. They cannot supply DMX values through this interface. The authority renders from its own verified timeline, preserving one motion clock and one stream identity. Each frame answers a short-lived, single-use challenge. Only one role drives output.

The authority checks each desk’s cue against the reviewed show at that desk’s exact timecode position. This allows the two desks to straddle a real cue boundary. A wrong cue on either desk ends the run, including during backup preparation.

After five advancing backup samples agree with primary timing within 85 ms, the desks indicate availability. A primary absence of **250 ms** can transfer playback, provided the backup still tracks the expected position, has advanced past the last primary position and was seen within 125 ms. The authority rejects commands from the former primary and waits for a new backup frame. That first frame must arrive within 125 ms of the preceding backup sample and remain within 85 ms of the position projected from the last primary frame. Otherwise the run ends. There is no automatic failback. Expect a visible hold during the gap.

This version changes the paired review digest. Run `--inspect` again and use the same player build everywhere. The primary watchdog is now part of the review. Keep the 250 ms default unless you have measured performance on the intended hosts and network. To rehearse a shorter timeout, append `--takeover-ms 125` to inspection, authority and **every** desk command. That profile also requires a backup sample at most 75 ms old at takeover. A short stall can cause a transfer or end the run. This setting governs when to declare the primary lost. It cannot guarantee when the next frame will reach a receiver.

Losing a frame response disconnects that player. The player discards its ticket and does not reconnect to issue a global stop. Look at the authority to identify the active owner. A manual stop from a joined, unfenced player, an invalid live sample or a reported clock error still ends the run.

## Replace a disconnected standby

If the backup goes silent for 250 ms **while the primary owns output**, the authority retires the backup ticket and clears its alignment history. Late frames and stops from that ticket are rejected. The primary keeps its existing lease. It has no takeover protection until another standby has qualified. If the backup already owns playback, its loss ends the run.

Each new authority directory also contains **backup-spare.json**. Keep this single-use recovery ticket separate from the original backup. Prepare for a restart using the same verified player version, review, show, routes and clock. For direct TLS, the authority still requires the original backup identity. This workflow covers a restarted standby with that identity. It cannot substitute another certificate or recover a compromised host.

1. Verify that the original backup is isolated and that the primary is still on air. Prepare the restarted standby as described below, replacing only the ticket argument with `--pair backup-spare.json`. Keep it at Ready until timecode locks.
2. On the primary, choose **Allow replacement backup**. Confirm while the current cue and external clock remain valid. This gives the spare 60 seconds to join. An unused window may be opened again after it expires.
3. Press **GO** on the restarted standby during the window. Check for five fresh advancing samples and **Automatic takeover ready**. The restarted player is silent until a subsequent takeover. Admission does not transfer output or open another bridge session.

The spare can join once in this run. If it loses its link, the primary remains unprotected. To restore redundancy again, stop in a maintenance window and start a new authority with fresh tickets. Do not press Stop to simulate a lost backup. A deliberate stop from either joined, unfenced desk ends paired playback.

## Planned handover

When both desks are following the same clock, the local console shows the age of the other desk’s last sample at the authority, the signed backup offset corrected for sample arrival times and progress toward five aligned samples. These figures describe player agreement at the authority. They cannot measure physical light output.

On the active primary choose **Hand over to backup**. Confirm only while the intended cue and timecode lock remain current. Cancel leaves the primary running. The next fresh primary frame carries the one-time request. The authority checks agreement, prior bridge acknowledgement and no outstanding output frame. If it accepts, it permanently fences that primary ticket. The backup must advance beyond that position within its freshness window. A short hold can occur. Losing the backup at this point ends the run. **Check the backup for active output.** A retired primary cannot stop the new owner. If confirmation is lost, check both the authority and the backup before taking any other action.

The handover check waits up to 80 ms for the previous write to drain and the backup to report the same or a later label. It requires a backup sample at most 45 ms old. This reserves at least 80 ms of the freshness window for an advancing backup label. A request may be declined even if automatic takeover was available when the operator opened the dialog.

## Return playback to a recovered primary

After either primary loss or a planned handover, leave the backup running. Confirm active output at the authority. Losing the backup while it owns output ends the run, even with another desk ready.

1. Verify the original desk is isolated. Start a fresh primary process with `--pair primary-return.json`, the same review and, for TLS, the same primary identity. Keep it at Ready until locked. The first ticket stays retired even after recovery.
2. On the active backup, choose **Admit returning primary** and confirm. Press **GO** on the new primary within 60 seconds. An unused admission window can be reopened. Once joined, the new primary follows silently. Five fresh advancing samples must agree before handback is offered.
3. On the backup, confirm **Return to primary** while the cue, clock and alignment are current. The authority drains pending output and checks agreement again. If accepted, the backup becomes silent. Verify active output on the recovered primary, then verify **Automatic takeover ready** after another five advancing backup matches.

The return ticket is single-use. A second primary loss can transfer to a qualified backup, which remains the final owner. To restore a full complement of tickets, end the run in a maintenance window and start a new authority.

## Rehearse without equipment

In the source checkout, after installing dependencies, run the following commands.

~~~sh
node --test scripts/test_player_host.mjs scripts/test_player_pair.mjs
python scripts/smoke_player_pair.py
python scripts/smoke_player_pair.py --touring
python scripts/smoke_player_pair.py --tls --touring --browser --report nightfall-check.json
python scripts/smoke_player_pair.py --tls --touring --takeover-ms 125 --scenario failback --report nightfall-fast.json
~~~

The normal run exercises 48 fixtures on 11 sparse universes. The touring option runs the 400-fixture Nightfall Red Rocks show on 101 universes. The optional browser check uses Python Playwright and Chrome to cancel and confirm planned handover, replacement admission and primary recovery. The nine scenarios exercise primary loss, planned handover, replacement of a dead standby, handback followed by a second primary loss, deliberate stop, dropped timecode, a failed universe write, bridge disconnect and authority loss. Repeat `--scenario` for a subset.

Choose an unused path for each JSON report. The drill checks for one lease, one source identity, advancing packet sequences, complete synchronized frames and three termination packets per universe. It also checks that stale tickets cannot stop the active owner and that a failed universe write suppresses sync. Each transfer window records the longest interval between simulated sync packets and the time until a desk was observed reporting active output. The latter includes polling and operator interface overhead. Inspect both figures alongside the median interval for the run.

The drill uses loopback ArtTimeCode, separate player and authority processes and a simulated bridge with an in-memory packet sink. It requires loopback addresses 127.0.0.2 and 127.0.0.3 on UDP 6454.

For regression testing add `--max-sync-gap-ms N` with your own positive integer budget. The drill exits with a failure and saves the measured interval if any gap exceeds the budget, including during takeover. Without this option, timing is recorded for review. The report includes the snapshot and review digests so you can compare like configurations.

## Direct connections between hosts

For two separate players and one authority, choose either mutual TLS on a private control network or the tunnel method below. The output bridge and both desk interfaces always remain on loopback. The authority is still a single point of failure. Do not put either desk on the lighting VLAN.

Use the same snapshot, build, synchronized route file and clock source on all three hosts. Review with the inspection command below. On a trusted machine with Python and the cryptography package, create three short-lived identities in a new directory outside the checkout. Use an owner-only parent directory, including restrictive ACLs on Windows. Substitute the authority's exact private control address. Only allow the two chosen hosts through the firewall.

~~~sh
python provision_pair.py private-run --host 192.168.10.4 --port 5195 --days 7
~~~

Move each private identity securely to its corresponding host only. On Unix restrict the identity to its owner. Ensure accurate host clocks and enough certificate life for the whole performance. Keep the four run tickets separate from these files. Start the authority with its own identity and the reviewed local bridge.

~~~sh
node player.mjs show.oap --routes routes.json --timecode clock.json --pair authority --port 5195 --pair-tls authority.pair-tls.json --tickets new-tickets --bridge http://127.0.0.1:8091 --review REVIEW
~~~

Privately distribute primary.json and backup.json from new-tickets to their matching players. Retain backup-spare.json for [a standby restart](#replace-a-disconnected-standby) and primary-return.json for [controlled recovery](#return-playback-to-a-recovered-primary). On the primary use the following command. On the backup replace both primary filenames with their backup counterparts.

~~~sh
node player.mjs show.oap --routes routes.json --timecode clock.json --pair primary.json --pair-tls primary.pair-tls.json --bridge https://192.168.10.4:5195 --review REVIEW --open
~~~

Use the same lock, GO, stop and recovery procedure below. This path uses TLS 1.3 with a private issuer, server IP verification and role-specific peer fingerprints. Tickets are bound to both certificates. No automatic downgrade or reconnection occurs. Reissue all three identities if a key is lost or exposed. Never share credentials with a project, journal or bug report.

For an isolated exercise in the source checkout, run `python scripts/smoke_player_pair.py --tls --touring`. The test creates temporary identities, rejects a backup certificate paired with the primary ticket, kills the primary, verifies deliberate stop and tests authority failure. This is a multi-process loopback exercise with a simulated output bridge. Timing across separate hosts remains unverified.

## Tunnel setup on a controlled test network

Use the same player build, show snapshot, route file and clock configuration everywhere. Only the clock's local bind address may differ. Review each interface locally. The authority reads the clock configuration for review only. Both players must independently receive the same source, stream, rate and start. In the unpacked player directory inspect the review hash and resolved destinations on every host.

~~~sh
node player.mjs show.oap --routes routes.json --timecode clock.json --pair authority --inspect
~~~

Check that each reviewSha256 matches. The pair digest is distinct from a single player or manual standby. Replace REVIEW with that digest. On the bridge computer, choose a fresh, private directory outside shared folders and source control for tickets. Configure user-only access to its parent including Windows ACLs. Run the authority locally with the reviewed bridge port.

~~~sh
node player.mjs show.oap --routes routes.json --timecode clock.json --pair authority --port 5195 --bridge http://127.0.0.1:8091 --review REVIEW --tickets run-01
~~~

Securely transfer only primary.json to the primary and only backup.json to the backup. Keep these single-run secrets private. Forward only the loopback authority port to each player using separate authenticated, encrypted tunnels with host verification and forwarding restricted to this destination. Never expose the authority or bridge publicly. Use a dedicated restricted account. Example on each player when authorized SSH forwarding is available

~~~sh
ssh -N -L 127.0.0.1:5195:127.0.0.1:5195 restricted@bridge-host
~~~

In a second terminal launch each desk, replacing primary.json with backup.json on the backup.

~~~sh
node player.mjs show.oap --routes routes.json --timecode clock.json --pair primary.json --bridge http://127.0.0.1:5195 --review REVIEW --open
~~~

After both lock, press GO on the primary. This starts output immediately. Wait for On air, then press GO on the backup. Confirm automatic takeover is ready on both. Stop or End pair on either joined, unfenced desk ends the session. Pause, locate and restore are unavailable. For another run stop the authority, verify release, discard all four tickets and restart with a fresh directory.

## Limits and recovery

A lost link can look like a failed primary. A stop from a partitioned desk cannot be guaranteed to arrive. Always check the authority and bridge directly. Never rely on this path as an emergency stop. A reported clock fault, renderer disagreement, invalid takeover or lost bridge closes the run. On authority loss the players have no output path and the existing bridge lease timeout governs release. Gateway hold behavior is independent. This does not duplicate the authority, Studio bridge, network or timecode source. Test link interruption, stale timecode, blackout and downstream loss behavior on isolated equipment before considering use. Real tunnels, physical gateways, multi-machine timing and site conditions remain unqualified. Specialist effects are excluded.

Before accepting a paired GO, each renderer exercises the start and first transition on a disposable copy. The copy has no output connection. Its motor history, clock generation and cue state are discarded. The live renderer starts from Ready. This preparation can lengthen setup, especially when replacing a station. It does not extend the deadlines for a fresh timecode label or a healthy second renderer.
