# Calling a show with Cue stack

Use **Cue stack** in Live when a performer, conductor or stage manager decides when a scene changes. The current cue is on stage. **Standby** is the next cue. **GO** takes standby immediately. Check the standby label before pressing GO because an automatic cue can already be counting down.

## Rehearse Nightfall · Curtain call

Open the show menu at the top left, choose **Call a show** and select [Canyon](https://eric-rolph.github.io/open-ambilight/?show=stack). Try the same timing on the [home strip](https://eric-rolph.github.io/open-ambilight/?show=stack&rig=strip) or [festival rig](https://eric-rolph.github.io/open-ambilight/?show=stack&rig=festival). These examples save separately in this browser. The rehearsal loads in Live with Nightfall at the beginning, **128 BPM** and **100%** stack rate. Leave output disconnected and try the House right camera. The first look uses a cyan fan and crossing pink beams above the canyon. The Nightfall score can drive both kick links with the sound muted. If no signal is available, call those two cues yourself.

| Cue | Song time | What to call or watch |
| --- | --- | --- |
| 01 · Prismatic overture | 0 s | Take **GO + play** to start together. The first cue opens on the full rig. |
| 02–07 · One voice to Scissor line | 3.75–37.5 s | Let the stack run. A warm special takes center, the band follows the fade, then the movement changes by beat. |
| 08–09 · Held breath to Electric dawn | 44.06–45 s | Stand by for the first drop. The stage narrows for two beats. The next strong kick opens the fan. Use GO on the downbeat if needed. |
| 10–11 · Mirror current to Orchid crown | 52.5–60 s | Let both changes run. Watch for Piano solo in standby. |
| 12 · Piano solo | 75 s | **GO** when the drums cut. If the band extends the chorus, let the current look continue. |
| 13–16 · Strings return to Open the roof | 78.75–97.5 s | The string texture and voice return, then the second roll widens the beams. |
| 17–18 · Silhouette to Gold release | 104.06–105 s | Stand by for the second kick. Call GO on the downbeat if the signal is missing. |
| 19–20 · Last refrain to Bows | 112.5–118.125 s | Let Last refrain take itself. **GO** for Bows on the final bar or wait for the conductor. Leave the band light up for applause. |

These times are rehearsal marks. Most links count from the previous cue, so a late call moves the next countdown too. A kick link waits for a fresh crossing. It can bring the stack back onto the beat after a small delay. A manual hold leaves song playback independent.

Try moving the **Piano** and **Center mic** focus marks in Shared palettes. Every linked special moves with its mark. Edit **Lagoon** or **Sunset** to recolor the opening and the later phrases that reuse that palette. House-facing movement is visualizer choreography. Review the rig and its real focus positions separately.

## Keep cue numbers stable

In the stack editor, choose **Keep numbers on inserts** before adding a pickup between two existing cues. Save the stack. An insert between 1 and 2 now receives 1.5. A second insert between 1 and 1.5 receives 1.25. Deleting a cue leaves the others numbered as before. Editing **Cue number** on a single row also enables this behavior. Choose **Reset numbers to row order** to return to automatic numbering. These changes stay in the draft until saved.

Use unique numbers from 0.001 through 99999.999. If a gap is too small, or numbers run backwards, a new cue gets a free whole number. GO and tracking follow timeline order. In Live, enter the displayed number into **Standby cue number** and press Enter to load it. The cue sheet, cue monitor, timing copy range and rehearsal log use those numbers.

In cue editing commands, use `cue @1.5 fade 2` or `cue @1.5-@3 trigger go` to select by call number. Bare integers such as `cue 3` continue to select the third row. External controller assignments retain their existing numbering.

## Choose a recipe

Applying a recipe replaces the stack links across the cue list. Cue names, start times, fades, notes, layers, focus marks and playback steps stay in place. The entry cue always waits for GO. Save a copy of any hand-programmed sequence before replacing its links.

| Recipe | How it calls the show |
| --- | --- |
| **Manual GO** | Clears automatic links so the operator calls each cue. |
| **Timeline intervals** | Uses the original seconds between consecutive cue starts. A change four seconds later runs four seconds after the preceding GO, even during a long fade. |
| **Tempo links** | Converts each gap to beats at the show BPM. For example, eight seconds at 120 BPM becomes 16 beats. Live tempo changes affect the remaining count. |
| **Live band** | Calls song sections and drops by hand. Links short fills, pickups and repeated phrases by beat, up to 32 beats. |
| **EDM · Kick returns** | Calls the start of builds, breaks and other major sections. Links the groove by beat. A drop after a short pickup can wait for a kick at 55%. Longer builds use their measured beat interval so an early kick cannot take the drop. |
| **Theatre · Scene changes** | Keeps named scenes and acts on GO. A short transition follows the prior fade if the gap is at most 12 seconds and the pause after that fade is zero to four seconds. Overlapping changes and longer waits remain manual. |

The band, EDM and theatre recipes recognize English labels at the start of a cue name or a leading Director section tag in its notes. Use **Scene 2** to require a call into the scene. Use **Hold for applause**, **Speech** or **Dialogue** to require a call both into and out of a pause. Review the resulting links, especially on imported or differently named cues.

For an EDM pickup, place a **Suspension** or **Pickup** cue up to four beats before **Drop**, **Climax** or **Finale**. A pickup without that label must be within two beats. Keep at least one eighth of a beat between them. The meter must fall below the threshold and rise through it while input is active. A sustained loud note or a paused input cannot take the cue. Press GO if the band skips the accent.

Time links accept 0.05–7,200 seconds, follows accept 0–7,200 seconds after the preceding fade and beat links accept 0.125–1,024 beats. A recipe leaves an interval outside its link range on GO. This preserves the caller's control over very long pauses and very short transitions.

## Program your own stack

1. In the show menu, choose **Cue stack**. You can also select a trigger in **Cues** or open **Edit** in a running stack. Editing pauses file or demo playback. Cancel to return to the held stack. Save to return to the pads or choose Save & rehearse to load a fresh standby. The editor previews one transition at a time.
2. To begin with a recipe, select one under **Build timing from a recipe** and press **Use**. Then adjust individual exceptions.
3. Select a cue in the left list. Under **Start this cue**, choose the incoming rule. Set **Fade in** separately. To advance on a drum hit, choose **Audio hit**, then set the signal and a threshold from 1 to 100%. Test the threshold with the actual music in Live. To reuse this timing, set **From cue** and **Through** under **Copy timing**. **Copy** applies the selected trigger and fade to that inclusive range. It preserves names, notes and looks.
4. Add a short handoff under **Operator notes**, such as “Stand by the solo when the drummer lifts both sticks.” Replay the transition or change the preview camera to inspect the result.
5. **Save** keeps the changes. **Save & rehearse** opens Live with the selected cue ready for GO. Select cue 1 before rehearsing from the top. **Reset draft** restores the original stack in the editor. The close button discards the draft. To undo a saved edit, exit the stack and use **Undo**.

### Change several cues together

Use **Try example** or type one command per line. This short rehearsal assumes a show with at least five cues.

```text
cue 2 trigger time 3.75
cue 2 fade 1.25
cue 3 trigger follow 2.5
cue 4 trigger beats 16
cue 5 trigger go
cue 5 rename Solo
cue 5 note Wait for the singer at center.
```

Choose **Preview edits**. Cue 2 runs 3.75 seconds after the opening GO. Cue 3 follows the 1.25-second fade and a further 2.5 seconds. Cue 4 counts 16 beats. Cue 5 waits for a call. Review the rows, then save. A rejected line leaves the entire batch unapplied.

For an audio cue, try `cue 9 trigger hit kick 55%`. The supported signal names are `kick`, `snare`, `hat` and `bass`. The stack editor accepts trigger, fade, timing, mark, rename and note commands. If the local launcher offers **Draft with AI**, check its proposed commands before previewing them. Typed commands also work without a model.

### Prepare a dark rig for the next entrance

Suppose the overhead heads go dark for a solo in cue 3 and return in cue 4. On the row for cue 4, try “Prepare overhead lights for cue 4 while dark” or set exact times in **Batch commands**.

```text
cue 4 mark truss from 3 0.2 1.5 0.3 pan,tilt
cue 4 trigger follow 2.5
```

Choose **Preview edits** and expand **Transition timing and marks**. The heads wait for darkness, delay 0.2 seconds, travel for 1.5 seconds and settle for 0.3 seconds. The follow counts 2.5 seconds from the end of cue 3’s transition. Check both clocks. A move that fits on the timeline can still meet an early Live GO. A manual GO or an audio hit needs rehearsal because its timing is unknown.

**Short** and **Blocked** marks are skipped. To shorten the move to one second, preview `cue 4 mark truss duration 1`. Use `cue 4 mark truss clear` to remove the marks. Neither command changes intensity. The [Show assistant examples](show-assistant.md#move-in-black) cover groups, individual heads, automatic timing and revising a draft.

## Run the show

In **Live**, choose **Cue stack** above the cue pads. Select a row, or type its number beside the playback page and press **Enter**, to load it into standby. Loading cancels any pending automatic advance and leaves the current look on stage. The selected cue waits for GO. Once taken, the following cue's trigger determines the next change.

| Control | Use |
| --- | --- |
| **GO** or **G** | Take standby now, including during a countdown or while waiting for audio. GO also resumes a paused stack. The last cue stays up at the end. |
| **H** | Pause or resume the stack clock. The music transport is independent. |
| **Hold next** | Cancel the pending automatic cue until GO. The current transition can finish. |
| **Finish fade** | Complete the current fade. A following wait begins when the fade finishes. |
| **Back** | Take the previous cue and hold its next change for GO. |
| **Rate** | Adjust the stack clock from 25% to 400%. Click the percentage to reset to 100%. The soundtrack keeps its speed. |
| **Blackout** or **B** | Black out the stage and pause the stack. Restore with B, then resume deliberately with H or GO. |

Use **Looks** for temporary live overrides and return to **Cue list** for standby selection. Exit the stack with the close button to return to the pads. To brief the crew, choose **Paperwork** → **Export cues & focus CSV**. The **Live stack** column lists each incoming rule beside the original timeline positions and notes. Use **Export show** to keep an editable copy.

### Call a multipart cue

[Program cue parts](cue-timing.md#program-multipart-cues) in Cue timing. Follow counts from the end of the base fade or the last part, whichever finishes later. **Finish fade** completes all parts, including delayed snaps. A time link still counts from GO. The fade field edits the base only. Select **Transition timing and marks** to inspect the parts and use `cue 4 timing part 1 time 1s 3s` to retime an existing part without changing its fixture list.

### Interrupt a fade

Use **I** outside Live to [program cue timing](cue-timing.md). In Live, **G** is GO. If a manual or stack GO interrupts an unfinished recall, the next fade starts at the last mixed color and position targets. The interrupted look freezes while the new one develops. Independent playback layers and master controls remain separate. A rapid double call before the intervening cue has rendered uses the starting look. This behavior applies to recalls. Scrubbing and song playback still derive the previous look from the timeline.

### Rehearsal takes

In Preview with a song file or the demo, choose **Rec calls** beside the playback faders. At the start, **GO + play** aligns the music with the cue in standby. You can also start recording during playback. The recorder logs actual cue recalls, including automatic changes and MIDI notes, against song position. Loading a standby alone makes no entry. The log has room for 4,096 calls.

Choose **Stop** to inspect the differences. A negative offset means an early call. **Call log** exports a CSV including cue IDs, source and notes. **Apply to timeline** updates the called cue starts in one undo step. Cue 1 stays at zero. Skipped cues keep their times. Existing Live triggers, fades, effects and executor events keep their settings. Use track playback to hear the new timing, or build a fresh timeline-interval recipe to use those gaps in a stack.

A backward jump, repeated cue, reversed clock, collision or stale source prevents the take from changing the show. The CSV remains available. **New take from cue 1** replaces the log and returns to the opening standby. Save the CSV before recording another pass or reloading the page.

### Clock and output boundaries

A blackout, hidden tab, modal dialog or gap longer than five seconds pauses an active stack. The soundtrack can continue. Check both clocks when returning. Resume deliberately with **H** or take a cue with **G**. **Track** exits the stack and returns to the current song position. **GO song** in a running set clears the old stack. Enter a new stack from the next song's Live pads.

An audio hit needs an active input. The example uses Nightfall's generated analysis. It does not prove that a live microphone or a different mix will land on the same beat. Rehearse with the actual source. Test the cue monitor, focus, outputs, backup and recovery independently before relying on a show. Special-effects clips in Studio remain simulations. No stack rule fires physical pyrotechnics or lasers.

Run `python scripts/smoke_stack.py http://127.0.0.1:5191/` against a running local build for a browser rehearsal without outputs.
