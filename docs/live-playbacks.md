# Perform and rehearse with playbacks

[Open the Nightfall live desk](https://eric-rolph.github.io/open-ambilight/?show=desk&at=41) in a browser. The demo has a dedicated autosave. Its 400 fixtures, 9,408 pixels and 58 universes form a rehearsal plot. No equipment is needed.

1. Press **Replay**. Page 5 opens on a pass generated from the song. Watch the climb pull back just before 00:45. Scrub the replay bar to 01:44 and compare the wider finish at 01:45. The demo starts muted. Use the speaker in the transport to listen.
2. Press **Stop**. On Page 1, press **1** for a violet base, **4** for an alternating chase on the wings and **5** for the overhead movement. Lower the first fader. Tap **2** to crossfade the base to blue while the wings keep moving.
3. Hold **Shift+7** for an accent. Let go and press **Esc** to release the running playbacks across all pages. The underlying timeline keeps playing.
4. Open **Build page**. Choose **This song** and scrub the preview. Pick one row to inspect its contribution over the base cue. **Full take** puts all the programmed gestures back in the preview. Close without applying to leave the saved page intact.

## Create a page for your music

Use **Show Director** or the local **AI Director** to create cues from a song. Keep the cues, open **Live** and select an empty page. Choose **Build page → This song**. The designer reads the cue starts, section labels in notes or names, tempo, lead colors, intensity and fixture groups. It uses the saved score, so a new audio file needs a new cue pass first. A manually timed show can use labels like Build, Suspension, Drop and Finale. Without section labels the designer estimates roles from the looks.

A song page adds eight editable playbacks and a timed performance. An opening wash, bass accents and an alternating chase make room for the snare rise. A short dip gives the return of the bass more contrast. A later peak can widen the fan. If the plot has no moving heads, the design uses pixel patterns. Unavailable groups fall back to available targets. The designer runs in the browser and does not require a model.

**Applying a song page replaces the whole saved take**, including events on other pages. The warning shows the event count. Other playback pages remain programmed. Use Undo to recover the previous version. To keep several versions, export each bank before replacing the take.

Festival, Club, Theatre and Winter build pages without writing a new take. Reprogramming a page removes only the events addressed to the replaced playbacks. Shows without saved playbacks get a starter page in Live. Saving a playback, recording or exporting from Live includes the page.

## Program the desk

The desk has eight pages of eight slots. Use the page picker or arrows. Running playbacks persist across pages. A small screen can scroll the bank horizontally. Select **Show timeline** in the Playback panel to return to the cue strip. The table describes the default button assignments.

| Control | During performance |
| --- | --- |
| **GO** or **1–8** | Launch the matching slot on the visible page. Manual GO advances through the stored steps. A loop or one-shot restarts. |
| **Launch cues** | Immediate, next beat or next bar applies to cue pads and playback GO. Repeat a pending GO to cancel it. Paused transport runs manual playbacks immediately. |
| Lightning button or **Shift+1–8** | Hold full level. Releasing returns a running playback to its fader. A temporary bump fades out. |
| Level slider | Set a temporary mixing level. The stored starting level is in the editor. |
| Stop button | Cancel a pending launch or fade out that playback. |
| **Release all** or **Esc** | Cancel pending playback launches and release all pages using the programmed fade times. During replay this exits replay. |
| **B** | Toggle the existing master blackout. A blackout can hide a running playback. Check what is running before restoring light. |

Click a slot name to edit it. An empty slot captures the current cue and temporary Live looks. Add snapshots from other cues, reorder steps or replace an individual step. Each snapshot has its own layers, palette, targeting, music mapping and movement settings. Later edits to the original cue do not change the snapshot. **Also store a copy** writes a separate playback to a free slot. Saving stops running playbacks.

### Use one sequence on several faders

Open an empty slot and set **Sequence source** to a named layer playback on any page. Set this slot to **Loop** with a different number of beats, or choose **Manual GO** for independent stepping. The slot has its own start level, mix, movement switch, exclusive group, controls and recorded actions. Set the exclusive group to **Off** on both slots if they should play together.

Selecting a source on a populated slot replaces its local steps when saved. Recorded events on that slot will run the newly linked sequence. The **Link** badge opens the follower for preview. To edit all linked steps, open the source playback. Its editor lists every affected destination. To edit just one follower, select **Detach as a local copy** and save. Detachment keeps references to shared palettes and presets.

Only independent layer stacks can be sources. Detach the followers before deleting a source or switching it to tracking. A bank export retains links, including when imported slots move. The playback CSV lists the source slot for each step.

**Manual GO** waits for the next command. **Loop** repeats the sequence. **One shot** plays it once, then releases. Automatic steps last ⅛–64 beats at show tempo. Step fades are limited to the length of an automatic step. Fade in and fade out control the whole playback. **Exclusive** groups 1–8 release the other members on GO, including members on other pages. Zero allows layering.

### Assign the buttons and MIDI encoder

Click a playback name and open **Button assignments & MIDI**. Each slot has three buttons with separate press and release settings. Keys **1–8** follow the left button and **Shift+1–8** follow the middle one. On a focused button, hold **Space** or **Enter**. An upward arrow marks a programmed release action. Hover for the action names. **Reset controls** restores the default buttons, fader, speed target and Swop protection for this slot. Save to apply, or dismiss the editor to discard the draft.

| Action | Behavior |
| --- | --- |
| Go+ | Launch or advance. GO respects the launch quantization setting. |
| Off | Cancel a pending launch and fade out. |
| Toggle | Start an idle slot. Stop a running slot or cancel a queued launch. |
| Flash | Hold at full. A latched playback returns to its fader when you lift. |
| Temp | Hold at the current fader level using the programmed fade in and out. |
| Swop | Hold at full and temporarily mute other unprotected playbacks across pages. Their clocks continue. The main timeline remains underneath. |
| Learn speed | Tap a selected speed master from 1 to 8. This is a live control outside recording and replay. |
| None | Leave an edge unassigned. For example, combine None on press with Go+ on release. |

Flash, Temp and Swop end automatically before the release action runs. Holding several controls on the same slot prioritizes Swop, then Flash, then Temp. Two different slots can Swop together. Use **Protect from Swop** to keep a playback in the mix. Losing focus or changing pages cancels holds and suppresses release-triggered launches. A programmed Off still runs on cancellation.

For example, on slot 1 assign **Toggle** to the left button and **Swop** to the middle. Launch a loop in slot 3. Hold **Shift+1** to isolate the look from slot 1. Release to see the loop resume at its current beat. To keep slot 3 visible throughout, enable its protection.

These assignments are stored in the show and playback bank. A recorded take stores the resulting actions, including Temp, Swop and releases. A Toggle records the resulting GO or Off. Remapping a button later leaves existing take events intact. Releases can also be edited in the event list. Add a Release or Off after a manually inserted hold to end it.

### Track individual attributes

1. Open the [Nightfall Live desk](https://eric-rolph.github.io/open-ambilight/?show=desk&at=41). In disconnected rehearsal, choose **Track** next to a stored playback. Use slots 1 and 3 for the exercise. Slots 1 and 2 share an exclusive group and would release each other.
2. Choose **Program moves**. On fixture 1, set a level in S01 and apply. The priority badge replaces **Track**. The original snapshots remain stored. Only tracked moves play on that slot. The name button edits stack order, step fades, launch settings and exclusivity. Added steps begin without moves.
3. Store a different level on slot 3 with the same priority. Press **GO** on 1, then 3. Open either priority badge to inspect claims across pages. **Refresh** takes another sample. Fades and faders can reveal lower sources. Filter the list by fixture, attribute or playback. Each page shows up to 100 claims in fixture order. Competing claims appear in priority order within each fixture.
4. Press **Assert** on 1 to reclaim its tracked values without advancing. Stop 1 to reveal 3, then stop 3 to return to the underlying stage. **Restore snapshots** removes that slot’s moves after confirmation. Remove recorded Assert events for that playback before restoring.

### Reclaim only the values you need

Suppose the band playback holds pan and color. A second playback takes both for the solo. At the return, the band should get its position back while the solo color stays on.

1. Open the band playback’s priority badge. Under **Stored Assert** select the return step and choose **Selected values**.
2. Pick the fixture and its tracked pan. Add it. Check the count of affected values and save. Run both playbacks again and GO to the return step. Inspect pan and color separately.
3. To reclaim a wider selection, add more parameters, a whole fixture, or a numbered part already in the step. Use **Whole step** for all its active values. **Every step** overrides the step selections while checked. Turning it off reveals them again.

Assert refreshes precedence for values this playback still holds. An unchanged block keeps the original precedence. A cue-only restore counts as a move. A release drops the claim and an empty cell can fall back to a fixture default.

### Reclaim a single value during playback

1. Start two tracked playbacks with conflicting moves. Open **Track** on the playback you want to bring forward. Scroll to **Active claims** and filter by fixture, parameter or playback. This table is a snapshot. Use **Refresh** to follow a chase.
2. On a highlighted row choose **Assert** for just that parameter. **Fixture** reclaims all the active tracked values on that fixture, including those hidden by a filter. The strip's **Assert** button reclaims the entire playback. None of these controls advance the step. Higher priority and HTP rules still apply.
3. During recording, open **Edit recorded events** after stopping. **Assert selection** keeps a fixture ID and either a parameter or **All tracked**. Change the parameter, shift the timing or duplicate the event. Applying the take checks GO order, release and active values at the resulting time. A released value cannot be recalled with Assert.

Replay and set takeover are monitor-only. A changed step or stopped playback invalidates an open selection. An operator can still perform a live Assert while editing stored moves is locked. A targeted Assert uses the new `reclaim` event. Update Studio and any independent players together. Older players can reject takes containing the new event. See the [two-receiver rehearsal](tracking-wire.md).

### Choose a priority and fader

The classes in rising order are **Lowest, Low, Normal, High, Highest, HTP, Swap, Super**. The first five use the numeric priority (0–100) to break ties within the class, then the last move on each parameter wins. Existing numeric playbacks share the Normal tier and crossfade all parameters.

| Setting | What happens with two tracked playbacks |
| --- | --- |
| Soft LTP | Moving the intensity master blends from the underlying level toward the new level. |
| Hard LTP | The winning level scales from zero. At full attack a target of 40% with a half master yields 20%, even over a brighter source. |
| HTP | The brightest scaled HTP level wins separately on each cell. Color and motion still use the latest move. |
| Swap | Can take a level below the winning HTP level. |
| Super | Highest tracked priority. Manual pickups, followspots, output limits and blackout remain above the tracked mix. |

With named classes the master controls intensity. At zero the playback yields its claims. Bringing it back up can reclaim intensity. Tracked moves sit above the snapshot mix and main timeline. These classes arbitrate within the tracked playback rack. The main timeline remains the base when a new main cue begins.

### Propose a change with the Assistant

Use these commands together on a tracked two-step playback whose first fixture supports pan. Review the step and fixture changes before applying.

```text
executor 1 priority high soft
executor 1 step 1 fixture 1 pan 38 track
executor 1 step 2 assert fixture 1 pan
```

Use `executor 1 priority htp` or `executor 1 priority numeric` without a fader suffix. For Assert, `executor 1 assert all` enables every step and `executor 1 assert off` clears that override. Use `executor 1 step 2 assert off` to clear that step’s selections before replacing them. Selections such as `part 2` and `fixture 4 cell 3 color` add to the step. Studio rejects absent values and changes to protected ownership. These commands edit a draft and never trigger GO.

### Snapshot mixing

| Mix | Result on each addressed color channel |
| --- | --- |
| Highest (HTP) | Keep the brighter of the existing channel and the faded playback. |
| Add | Add the faded playback, up to full output. |
| Replace | Crossfade from the underlying channel to the playback by the fader amount. |
| Multiply | Attenuate the existing channel using the playback as a color filter. |

The mixer processes the most recently launched playback last. **Drive movement** lets the playback contribute to the aiming target before the motor simulation. House-directed paths stay visual. The output path uses the programmed stage focus. Check the stage focus separately. Main group levels, solo, master and blackout still apply.

## Edit with the assistant

Open **Assistant** and try these lines on Nightfall. The first creates a new song pass. The next lines adjust the second step of its chase and the levels of two stored looks.

```text
desk song page 6
executor 43 step 2 layer 1 teal and amber, half speed
executor 47 level 70%
executor 48 release 2
```

The numbers in commands are absolute slots. On page 6, keys 1–8 address slots 41–48. Choose **Full take** in review for the complete pass, or choose an individual playback and step. **Original** and **Proposed** let you compare the change. Apply only after reviewing what gets replaced. The [assistant reference](show-assistant.md) includes fixture swaps, 3D scenery, cue editing and the local model option.

## Record and edit actions

Choose a seekable file or the demo in Preview. Stop external timecode first. Press **Rec** to start a fresh pass from the playhead with stored levels and no running playbacks. Play GO, level, bump and release gestures. Press **Stop** to finish. Reaching the show end or wrapping back finishes a recording. An empty recording leaves the previous take in place.

**Replay** starts at the playhead if it is inside the take. Hold **Shift** while clicking Replay to restart near the first event. Drag the replay bar to inspect an earlier or later moment. The desk rebuilds the active playbacks from recorded actions. Motion simulation and live audio analysis can still depend on recent frames. Recording captures playback gestures only. It excludes microphone or system audio, the main cue buttons, blackout, live look controls, group levels and master.

The list button beside **Build page** opens the event editor. Change time, slot, action or level, duplicate and remove events, or shift multiple selected events together. Equal-time actions keep their order. A take holds 8,192 events. Closely spaced fader updates are coalesced. A slot holds 1–32 steps, with a combined maximum of 256 steps. See [Production exchange](production-exchange.md) for the bank JSON, CSV and recovery ZIP.

## MIDI and output boundaries

Open **MIDI input**, select a device and channel, then choose **Use playback controls**. This input mode works on the visible page. Channel numbers are 1–16. Notes 36–43 press the left buttons, 44–51 the middle and 52–59 the right. Note Off and zero-velocity Note On both lift a button. CC 20–27 control the matching levels. The default absolute fader maps 0–127 to 0–100%. For relative encoders choose the pair your device sends for one clockwise and one counterclockwise tick, either 1 / 127 or 65 / 63. Each tick adjusts the fader by one percentage point. In relative modes 0 and 64 are ignored. Stop listening or leave Live to detach the input. Cue notes, clock chase and MSC are separate input modes.

Editing, recording and replay require disconnected output. Applying a plan or opening a package never starts playback. Manually launched playbacks can affect the normal lighting stream when the operator has already connected an output. Playback slots contain lighting looks only. They cannot fire special effects. Effects clips remain in the visualizer.

In a layer playback editor, choose **Sequence source** to run another playback's steps with independent faders, buttons and cue clocks. Edit steps on the source or choose **Detach as a local copy**. Remove links before deleting a source. Links cannot be chained or used on tracked playbacks. See [Cue programmer](programmer.md) for editable cue lines and temporary playback overrides.

Native console sessions and synchronized backup hardware remain outside the tested workflow. Before any venue use, verify fixture personalities, mechanical limits, clocks, transport and network performance on the actual equipment. Keep the established console and a recovery plan available.
