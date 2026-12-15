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

The desk has eight pages of eight slots. Use the page picker or arrows. Running playbacks persist across pages. A small screen can scroll the bank horizontally. Select **Show timeline** in the Playback panel to return to the cue strip.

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

**Manual GO** waits for the next command. **Loop** repeats the sequence. **One shot** plays it once, then releases. Automatic steps last ⅛–64 beats at show tempo. Step fades are limited to the length of an automatic step. Fade in and fade out control the whole playback. **Exclusive** groups 1–8 release the other members on GO, including members on other pages. Zero allows layering.

### Track individual attributes

1. Open the [Nightfall Live desk](https://eric-rolph.github.io/open-ambilight/?show=desk&at=41). In disconnected rehearsal, choose **Track** next to a stored playback. Use slots 1 and 3 for the exercise. Slots 1 and 2 share an exclusive group and would release each other.
2. Choose **Program moves**. On fixture 1, set a level in S01 and apply. The priority badge replaces **Track**. The original snapshots remain stored. Only tracked moves play on that slot. The name button edits stack order, step fades, launch settings and exclusivity. Added steps begin without moves.
3. Store a different level on slot 3 with the same priority. Press **GO** on 1, then 3. Open either priority badge to inspect claims across pages. **Refresh** takes another sample. Fades and faders can reveal lower sources. Filter the list by fixture, attribute or playback. Each page shows up to 100 claims in fixture order. Competing claims appear in priority order within each fixture.
4. Press **Assert** on 1 to reclaim its tracked values without advancing. Stop 1 to reveal 3, then stop 3 to return to the underlying stage. **Restore snapshots** removes that slot’s moves after confirmation. Remove recorded Assert events for that playback before restoring.

Priorities run from 0 to 100. Higher values win. At equal priority the last move on each attribute wins. Carried values and unchanged blocks keep their original precedence. A cue-only restore is a move. **Assert** acts on the whole active playback and can be recorded and replayed. Unprogrammed attributes remain transparent. A released cell can fall back to its own fixture default. Tracked moves sit above the snapshot mix and below manual pickups and output gates. The main list remains the base. A later main-list GO does not steal a tracked playback’s attributes.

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

Open **MIDI input**, select a device and channel, then choose **Use playback controls**. This input mode works on the visible page. Channel numbers are 1–16. Notes 36–43 launch, 44–51 bump, 52–59 release and CC 20–27 set levels. Stop listening or leave Live to detach the input. Cue notes, clock chase and MSC are separate input modes.

Editing, recording and replay require disconnected output. Applying a plan or opening a package never starts playback. Manually launched playbacks can affect the normal lighting stream when the operator has already connected an output. Playback slots contain lighting looks only. They cannot fire special effects. Effects clips remain in the visualizer.

The desk supports independent cue snapshots and tracked playbacks. Shared sequence pools, console-native show exchange, synchronized backup desks and automated failover remain outside the tested workflow. Before any venue use, verify fixture personalities, mechanical limits, clocks, transport and network performance on the actual equipment. Keep the established console and a recovery plan available.
