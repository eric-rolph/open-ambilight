# Tracking through a pair of UDP receivers

Use this rehearsal to check whether a stored programming decision survives a save, a change of playback owner, motor travel, DMX encoding and receipt over Art-Net and sACN. The rig is entirely synthetic. Both bridge outputs and both receivers bind to 127.0.0.1 on temporary ports. The command accepts no destination, show or model credentials.

## Reproduce

Use Node 22, Python 3.11 or later and a checkout with dependencies installed by `npm ci`. Choose a fresh report name for each run. The UDP exercise takes about 25 seconds.

```sh
python -m unittest discover -s tests -p test_tracking_wire.py
python scripts/check_tracking_wire.py --output reports/tracking-wire.json --bench-dir reports/bench
```

The first command tests the checker with deliberately corrupted pose, wheel, cell, blackout, hold mask and clock data in memory. The second runs 920 real player samples through the local bridge. It exits with an error at the first discrepancy. The report includes a digest of the rendered OAD2 output and a list of programmed events. A different digest is a reason to inspect the motion trajectory even when both runs pass.

## Reopen the exact program

The optional `--bench-dir` writes to a new directory after the receiver checks succeed. Specify any separate `--output` file outside that directory. The show has enabled lights at unity master, including full-level cells. Leave hardware output disconnected.

1. Open **Tracking.show.json** in Studio. The player was loaded from this exact serialization. Choose **Live → Replay** from the beginning to include the recorded actions. The take has two named playbacks, with the fixtures separated on stage for inspection.
2. Compare **Expected-results.md** against the cues. Its target angles, wheel numbers and individual cell levels come from the independent receiver expectations. The seek, blackout and restore are extra player commands outside the recorded take.
3. Inspect **Loopback.json** for motor words, packet counts, timing, and SHA-256 digests of the show, blank worksheet and player output.
4. Keep **Equipment-check.csv** as a blank reference. All four spans lack a reviewed route and physical observations. The checker rejects an export if even one blank span passes Studio review. For an actual rig, generate a new [worksheet](equipment-qualification.md) after reviewing the hardware patch and routing. Simulated results cannot complete that record.

## Inspect the rig

| Fixture | Studio address | What to inspect |
| --- | --- | --- |
| [Rivale Profile Standard V117](https://www.ayrton.eu/wp-content/uploads/2024/04/Rivale-Profile-DMX-chart_V117.pdf) | U1.471–512 | 16-bit pan, tilt and zoom, separate fixed and rotating wheels, spin, framing, shutter and dimmer |
| [Rogue R2X Wash 54 MS](https://chauvetprofessional.com/wp-content/uploads/2019/10/Rogue_R2X_Wash_DMX_Chart_Rev5.pdf) | U7.55–108 | Five RGBW zones with paired fine bytes, a common master and unused program channels |
| Four RGB pixels | U3.507–512 and U4.1–6 | Two emitters on each side of a universe boundary |

Studio fans pan, tilt and zoom across both heads. At 2 seconds a cue-only move changes the profile, two individual emitters and a six-cell intensity fan over the wash and strip. At 4 seconds these restore independently. A and B take control at 6 and 8 seconds.

**Inspect the split at 10 seconds.** A reclaims pan, wash zone 3 intensity and strip cell 3 color. B keeps tilt, zoom, both wheels, wash color and strip intensity. The target becomes 38°, −24°, 40°. The wash zone is green at 60% and the strip cell is red at 100%. Three recorded selective Assert actions then reclaim only the fixed wheel, strip intensity and wash color. Later events cover whole playback Assert, release of selected values, turning each playback off, and releasing a cue under a running playback. A backward seek at 21 seconds reconstructs the split, followed by a 250 ms blackout and restore.

## Interpret the result

- Python supplies its own expected cue times, channel positions, selector and emitter bytes. It checks the player packet, including unused slots and the mechanical hold mask. It checks every received 512-slot universe, packet sequence through rollover and source address. Stop must produce three dark repeats on each protocol followed by three sACN termination messages per universe.
- The lens follows the software response curve. Pan and tilt checks bound velocity, acceleration, braking and settling. The transport compares actual moving words to those checked player samples. Settled targets must match within half a 16-bit step. Short interrupted moves might never reach the nominal target. The event entries distinguish target degrees from the observed player words.
- The two transports send the same four universes at different offsets. A passing run contains 3,692 ArtDmx packets and 3,704 sACN packets, including 12 terminations. The 3,786,752 slot bytes include zeros and repeated shutdown frames.
- The player renders in advance. Timing reports the interval between completed sets of both receivers on one host. It excludes the rendering workload, wire propagation through a production network, gateway buffering, a physical rig and optical response. See [equipment qualification](equipment-qualification.md) for the distinct bench process and [touring lab](touring-lab.md) for the full-show simulation.
