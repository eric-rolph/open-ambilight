# Move a show to a different rig

**Show → Rig transfer** keeps your cues, stack triggers, palettes, effects, playbacks and recorded take. The new rig supplies the fixtures, patch, venue and scenery.

Export the original show and disconnect output. Keep live Director cues, stop external chase and MIDI Show Control, and let audio loading finish.

## Rehearse 88 fixtures on a 400-fixture stage

1. Open [Nightfall · Curtain call](https://eric-rolph.github.io/open-ambilight/?show=tour) or choose **Show → Try a touring rig**. The destination is **Outdoor festival · 400**.
2. In **Match**, keep **Match by capability** and **Follow fixture matches**. All 88 source movers have moving destinations. Their programming is spread across the 192 moving heads. The 208 pixel fixtures are spare.
3. Select **09 · Electric dawn**. Pause the loop and switch between **Original** and **New rig**. Use the speaker icon to listen. Starting a transfer pauses the main transport. The audition starts muted and has its own loop clock.
4. Open **Compare**. Select **Keep moving heads** and expand **Capability + Backline**. Choose **Try this map** to copy Backline color onto the wall and apron pixels. You can also use **Match → All spare → Backline → Fill**. Confirm all 400 destinations have assignments.
5. Choose **Review rig**. Select a bar in **Levels** to audition the corresponding look. Compare **08 · Held breath** with **09 · Electric dawn**. Inspect the piano special and the silhouette cue before the second drop. On a phone the bottom shortcut jumps between the preview and the current panel.
6. Select **Plot** to inspect assignments. The changed-type filter shows the donors that also drive other fixture types. A pixel strip can carry color but cannot reproduce head movement. Review the notes and check the box before downloading or applying.

### What to check by eye

In the demo, **Capability + Backline** keeps all 88 source movers, assigns 400 fixtures and lights each one in at least one sample. It flags three level changes. The new wall has thousands of pixels, so it strongly influences a pixel average even when the light on the performer stays much the same.

| Look | Original mean | Festival mean | Check on stage |
| --- | ---: | ---: | --- |
| 08 · Held breath | 5.1% | 0.2% | The pause before the kick should feel deliberate. |
| 12 · Piano solo | 9.8% | 0.3% | Keep the soloist readable against the dark wall. |
| 17 · Silhouette | 7.2% | 30.6% | Check that the wall leaves a strong outline before the finale. |

### Compare alternatives

**Compare** evaluates up to eight distinct assignments against the same cues and playback steps. Existing pins and routes stay in the draft. Larger shows use a sample of up to 48 looks. The count appears at the top. Choose a priority and inspect the results. Maps that lose entire looks always rank behind those that preserve them. The Δ column measures absolute differences in simulated mean pixel level, averaged across looks in percentage points. **Protect quiet moments** uses only the dimmest quarter of the original looks. **Dark fixtures** counts enabled fixtures that never lit in the sample.

With a running local model, choose **Recommend with AI**. Try “Keep the moving heads and use the full stage. Preserve quiet looks.” The companion receives your brief and the measurement table, including the match method and donor group. It can select only a measured map. Choosing **Try this map** puts the commands in the editor. Adjust any assignment, undo, or change the command text. For a fresh comparison from the original map, undo before trying another.

## Route the pixel score

[Rehearse Nightfall on the Arena rig](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=voices&panel=transfer&at=31). This opens **Show → Rig transfer → Pixels** at cue 7, *Open water*. The guided example saves its own local project, separate from the Three Voices editor. The source stays untouched while you audition the draft.

1. Compare **Original** and **New rig**. The 400-fixture version has a wall, backline strips and ambient strips. Each has 32 programmed looks. The Arena starts with the ambient pattern on two banks and no wall. The meter reads **64 of 96**.
2. Choose **Recover missing tracks**. Look for *Chevrons* on the 64 center LEDs, *Orbit* on the backline and *Ripple* on the ambient strips. Recovery uses spare or duplicate outputs, leaves at least one route for each playing feed, and skips pinned banks, locked banks and explicit feed choices. **Undo** restores the draft.
3. Choose **Single strip · 120 pixels**. Select **Ambient strips** to play the ripple instead of the wall. Choose **Automatic** to return to the fixture match. One receiver can play one feed at a time. The other 64 looks stay in the show for a later assignment. A strip samples a line through a two-dimensional pattern. Expect different detail and motion.
4. Run **Review rig**. Coverage counts programmed cue and playback looks with an enabled destination. A routed look can still be dark because of its level, the master, a group fader or the content of the pattern. Review samples actual RGB separately. A strip cannot reproduce moving beams.
5. Save the map and export the show. After **Apply rig**, select a fixture in Design and use **Pixel feed** to change its assignment across the song. **Follow group** uses its physical type and group. The [pixel editor](show-assistant.md#pixel-design) edits the source pattern and identifies redirected outputs. Songs on the same physical patch can use different feeds.

**Automatic** follows individual matches or the selected group policy. A group receiving incompatible feeds uses ordinary layers until you choose a feed. A manual choice takes priority for the whole bank, including spare fixtures. **Layers only** bypasses pixel patterns. Fixture CSV stores each explicit feed. The transfer CSV shows the resolved input on both sides.

In the local launcher, lock the backline and ambient banks, then type “Put the wall on the center stage strips” under **Direct pixel routing**. Choose **Draft routes with AI**. The selected model receives the brief, bank identifiers, fixture and LED counts, programmed look counts, current overrides and editable bank list. Review the proposed path, edit its command if needed, then choose **Try routes**. Locks apply to this routing assistant and recovery during the draft. Manual edits remain available. The public site provides recovery and manual controls.

## Match your own plot

Pick a destination template or choose **Open rig** for a Studio show, a [rig or whole production package](production-exchange.md), a saved map, a Studio fixture CSV or an MVR file. CSV uses the source venue dimensions. [MVR import checks](production-exchange.md#mvr-import-checks) run before a destination replaces the current transfer draft. Fix unmapped profiles, broken transforms and overlapping addresses in the source file. External GDTF fixtures start disabled. Verify modes, orientation and scenery before mapping cues.

| Match fixtures | How automatic assignments work |
| --- | --- |
| **Match by capability** | Separate beams from pixels. Prioritize motor axes, fixture family and optics, then position. Can cross groups unless a route limits the match. |
| **ID and name only** | Match shared IDs, then unique names with matching fixture types. |
| **One to one** | Also match by group, capabilities and relative position. Each source gets at most one automatic destination. |
| **Spread across rig** | Distribute additional destinations within matching groups. |

[Cue timing](cue-timing.md) travels with both the main cues and playback steps. Individual overrides follow fixture matches in either transfer mode. Cloning one special to four heads gives each its own editable copy. Skipping the special drops its individual settings and adds a warning.

Named cue parts also follow the fixture matches in both modes. A part that originally addressed one special now controls all four clones together. Reassign fixtures in **Cue timing** to give a clone its own delay or duration. Individual percentages still run inside the assigned part. Skipping the last member removes the part. Check the next **Follow** and any timed chase steps because the transition can finish earlier.

Main cue marks follow the fixture matches in both modes. Each copy has independent attributes, delay, move and settle times. A defined mark keeps its source cue. Skipping a fixture removes its marks and adds a warning. The destination rig can change which heads go dark, when they finish fading out and whether they can move. Studio recalculates these windows and reports skipped marks and early automatic calls. Check the [mark calls](production-exchange.md#reading-mark-calls) before rehearsal, particularly after changing group assignments or clearing stored focus.

With **Follow destination groups**, redirected banks share the destination's group window. Review any warning about conflicting or widened windows. With **Follow fixture matches**, Studio preserves differences between merged banks by adding individual overrides to the fixtures that would otherwise change. The calculation uses each destination fixture's position and patch order for stagger. Existing individual edits retain priority, including a pan delay within a position fade.

If pan belongs to a part and tilt follows the bank, a merge changes only tilt's individual timing. This preserves the part's original pan timing. Review **Cue parts** in the printed plan or the [production worksheets](production-exchange.md#reviewing-cue-parts-and-individual-timing) to confirm the new assignments.

For example, suppose overheads rise in the first half of a cue and side lights in the second. Map both to a single side bank using **Follow fixture matches**. The side bank keeps its later window. The former overheads get their earlier times as individual settings. Those settings follow changes in total cue fade length. Later group or stagger edits bypass those settings until you clear them. Inspect the resulting timing before applying the transfer.

Use **Groups** to redirect or skip a section. Pins take priority. Select a source on the left, then click destinations on the right or enter `1,3-6` and press **Pin**. Each destination belongs to at most one source. **Skip** removes the assignment. **Auto** releases the override. A single source fixture starts pinned to the entire rig.

- **Follow fixture matches** stores fixed selections on cue and playback layers. Use this for precise clones and skips.
- **Follow destination groups** keeps ordinary group and all-fixture layers dynamic. Those layers can include unmatched lights and ignore individual pins and skips. Explicit selections and shared fixture groups still use the map.
- **Unchanged mounts only** keeps recorded angles for matching IDs with unchanged mounts and venue dimensions. **Clear stored angles** drops them. **Copy compatible angles** copies supported moving-head angles without correcting for the new hang. Check every copied position and revisit normalized point palettes, especially **Center mic** and **Piano** in the demo.

## Enter mapping commands

**Try edits** tests up to 24 lines together. Use fixture numbers starting at 1 in each plot. A failed step leaves the draft intact.

| Command | Result |
| --- | --- |
| `match capability`, `match identity`, `match spatial`, `match spread` | Select the automatic match method. |
| `map truss to wings` | Route Overhead to Side towers. |
| `map floor to none`, `map floor to reset` | Skip Footlights or restore automatic routing. |
| `clone 1 to 3-6` | Pin one source to four destinations. |
| `clone 2-4 to 8-10` | Pair the fixtures in order. |
| `skip 1-3`, `release 1-3` | Skip the sources or release their overrides. |
| `fill all from truss` | Fill remaining destinations from Overhead after earlier assignments. |
| `feed strip-center from matrix-center` | Send the center wall score to all center strips. |
| `feed strip-center from layers`, `feed strip-center from auto` | Bypass patterns or restore automatic matching. |
| `clear overrides` | Remove pins, skips, group routes and pixel feeds while keeping the match method. |

With the Windows launcher and local model, enter “Match by capability then fill all from backline” in **AI mapping**. **Draft with AI** uses your brief, fixture counts, groups and match mode. Check the returned commands before choosing **Try edits**.

## Review, save and recover

**Render check** samples each cue and isolated playback step at 3%, 38% and 82% of its duration. It tests the incoming look at full mix and the playback step at its saved fader value. The stage preview also shows timed fades. Rows compare lit fixture counts. **Levels** compares the mean of the highest RGB channel per pixel across the three samples. **Check CSV** adds peak levels and lit head counts. Investigate lost or new light, missing heads, large changes and **Never lit** fixtures. Brief effects can fall between samples. Simulated levels cannot establish venue brightness or physical focus. Rerun after editing.

When a music file is loaded, Studio measures frequencies and onsets from the decoded audio and follows its beat grid. The offline analyzer uses a short history around each seek, so expect some differences from continuous playback. Without a file it uses a repeatable Nightfall test signal. It cannot replay a live input. The speaker toggle is available when the track can be looped at a supported rate.

A transfer stops if it would discard a protected tracking command, including a zero level or a restore instruction. Review the reported cue, fixture and attribute. Choose a destination with a compatible lane or explicitly release protection in the source if you intend to drop the instruction. Review independent playbacks and later songs as well as the first cue list.

Resolve patch conflicts before export or application. **Repatch** replaces destination addresses with a sequential patch starting at 1.001. Inspect the notes and confirm changed selections and focus when prompted.

- **CSV** exports the fixture map, including skipped sources and unassigned destinations. **Save map** stores the destination rig and rules in `Tour-map.json`. Reopen it with **Open rig** against the same source plot. Names, order, positions, modes and resulting assignments must still match. Copying angles requires fresh approval.
- **Show** downloads `Transferred.show.json` without changing the original. Keep audio files separately. **Apply rig** updates the open project in one undo step.
- Inside the editor, **Undo** restores the previous draft and closing discards unapplied changes. After applying, use Studio **Undo** while disconnected to restore the source. Check the actual patch, focus and [cue stack](cue-stack.md) before connecting.

## Take the same rig through a set

Use **Set list → Running order → Rig map** to review the saved map across every enabled song. A single incompatible plot stops the transfer. Check each song in Original and Proposed, then apply them together. Skipped spares keep their own rigs. See [Set lists](set-lists.md) for saving, checking and recovery.

A single Studio show must fit in 16 MiB of compact JSON. If a new rig's expanded fixture masks exceed that limit, Studio tries a draft using destination groups and displays a warning. This changes the behavior of dynamic layers. Reopening an existing map or explicitly choosing fixture matches never silently changes that choice. A rig map can be up to 32 MiB and the set list up to 64 MiB. Download a copy before closing if local storage is full.
