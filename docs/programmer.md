# Cue programmer

Open the show menu and choose **Cue programmer**, or [rehearse the 400-fixture Nightfall rig](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=redrocks&panel=programmer). The editor uses a private stage. Disconnect output and stop other rehearsals before opening it.

## Build an editable wave

1. On **Grid**, select `truss` or a fixture range. For a strip use `1.1 thru 1.12`. The first number is the fixture's current one-based patch position. The second is the cell. Stored groups use persistent fixture IDs.
2. Store a named group. Choose **Try a mirrored wave**. Change X, Y, Z or selection order, then adjust interleave, offset, block and wings. Interleave picks occupied columns. Blocks bind adjacent columns and wings fold the spread. The underlying group keeps its coordinates.
3. On **Steps**, change widths, ramp, acceleration and deceleration. Widths are relative weights. A ramp of zero snaps at the start of a step. A full ramp uses the whole step to reach its target. Wheel choices switch discretely. **Original** compares the same destination and running time.
4. Use **Cue lines** to choose the part, world and filter. A world narrows the fixture set. A filter narrows the allowed attributes. Existing timed parts supply their own delay and fade. A grid timing spread replaces this clock for just that line. A part without timing falls back to the cue fade.
5. Choose **Store line** and inspect its member count. Review any exclusions. **Apply to show** commits the draft in a single undo step. Closing discards the draft. Keep a [production ZIP](production-exchange.md) for complete recovery.

To expand a group, recall it in Grid, change the range, press **Select**, then **Update group**. Coordinates of retained members stay in place. The count above the grid shows how many cues depend on the group. Choose **Selection** before storing to create a separate group. Rehearse before applying a shared change.

## Presets, collections and playback

A preset holds one attribute with 1–64 steps. Selective presets restrict the original members. Global presets restrict fixture models. Universal presets can reach compatible devices. A step may reference a single-value preset of the same attribute. Each scope in the reference chain applies. Self-references and cycles fail validation.

A recipe links a stored group, preset, timing, optional part and selection modifiers. Changing a shared preset or group recalculates its linked cue lines. Use **Copy** in Steps and store the new preset to isolate a change. **Multi-attribute collections** in Cue lines assemble two or more different attributes. Recall creates one linked line per matching attribute as a single draft edit. Updating the collection changes future recalls. Existing lines keep their individual preset references.

Step cycles use a preset BPM, the show tempo or one of eight speed masters. One cycle per second equals 60 BPM. Use Steps to set a saved speed, or assign Learn to a playback button for live tapping. Live tap changes preserve phase and reset on engine preparation.

Recipes run on their own cue. Manual values stored with **Store and track** continue until another instruction changes them. **Store cue only** restores the next cue's prior state. See [tracking](cue-tracking.md) and [playback ownership and Assert](live-playbacks.md). The main sequence is 1. A layer playback's source sequence is its slot plus one. Edit shared steps on the source. Each linked handle keeps its own level, timing and transport. Sparse tracked playbacks have their own editor.

## Try the command line

On a fresh 120-pixel strip with cue 1, enter this batch under **Command line and history**.

```text
Fixture 1.1 Thru 1.12
Store Group 7 Apron
At 65
Store Preset 3 Glow
At Color #26bbff
Store Preset 4 Ice
Clear All
Group 7
Store Collection 2 Presets 3,4 Blue edge
Collection 2 At Sequence 1 Cue 1
```

Try `Fixture 1.15 At 40` followed by `Store Sequence 1 Cue 2 /only` on a separate cell. Use `/track` to track forward. Decimal cue calls such as `Cue 1.5` address an existing cue number. The command line accepts up to 64 lines per batch, 512 characters each. A rejected batch leaves the previous draft intact. **Objects** searches the patch, groups, worlds, filters, presets, collections, sequences and playbacks. Try `/Fixtures/1/Cells/2`. Some entries provide inspection only.

**Live → Programmer** accepts one Fixture, Group, World, Filter, At or Clear command at a time. Start with an explicit selection. Values override ordinary playback in a disconnected renderer. Clear once to deselect, again to deactivate values for storage and a third time to release them. **Release all** clears immediately. Blackout or leaving Live also clears the preview. Stop playbacks, then **Review in cue editor** to store a look. Cancel returns to the previous Live preview. Held values never enter the output buffer or a take.

In **Assistant** try `cue 2 recipe fixtures 1.2-1.6 color #ff2200,#0022ff bpm 110 axis x wings 1 phase -90` on that strip. Review the resulting steps and selection before applying. Reopen the cue in the programmer to adjust the recipe. The local command path works without a model.

## Scope of the implementation

| Area | Working workflow | Qualification boundary |
| --- | --- | --- |
| Patch | [Fixture parameters and whole-attribute merge](console-input.md), cells, persistent group members, virtual address range 1–32,768 and [routing](show-network.md) | Merge is a receiver preview. The 1,024-universe exercise is synthetic. Multicast joins are limited to 512 groups or fewer depending on OS. A profile can have unimplemented channels. |
| Selection | Saved XYZ grids, spatial spreading, editable coordinates, phase and timing ranges | One axis per spread and up to 8,192 members. Fixture indexes can change when a patch is reordered. |
| Programmer | Temporary holds, scopes, preset links, collections, protected edits and human review | Live scratch is rehearsal-only. Generic hardware does not gain channels by selecting a more elaborate visual effect. |
| Steps | Static values and variable-width loops with shaped transitions and eight clocks | A step can reference a static preset. Arbitrarily nested running loops and conversion of all legacy effects to steps are outside this model. |
| Sequences | Decimal numbers, timed parts, editable cue-local recipes, tracking, Assert, independent faders, press and release actions, relative MIDI encoders | One-hop layer sequence links. No linked sparse tracked playbacks. At most 64 recipes and 32,768 recipe values per cue. |
| Exchange and sessions | [MVR](mvr-interoperability.md), [GDTF](gdtf-planning.md), [timecode](timecode-studio.md), [MIDI](midi-input.md), [OSC](console-session.md) and [reviewed show revisions](rehearsal-room.md) | The command history covers programmer commands. Studio has no universal action recorder or Lua runtime. A room exchanges whole revisions and samples the host clock twice a second. It does not provide lockstep playback or native console membership. [Standby](automatic-standby.md) needs separate qualification. |

Protocol exercises, simulated feedback and [touring lab runs](touring-lab.md) do not qualify real fixtures, gateways or venue failover. Specialist effects remain simulation-only.

## Comparison references

The programming workflow draws on documented [programmer behavior](https://help.malighting.com/grandMA3/2.1/HTML/operate_programmer.html), [preset scope](https://help.malighting.com/grandMA3/2.4/HTML/qsg_presets.html), [step effects](https://help.malighting.com/grandMA3/2.4/HTML/phaser.html) and [recipe concepts](https://help.malighting.com/grandMA3/2.3/HTML/recipes.html). Studio commands and show data follow Open Ambilight's own conventions.
