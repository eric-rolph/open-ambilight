# Cue timing

Open [Crossing lines on 400 fixtures](https://eric-rolph.github.io/open-ambilight/?show=timing&cue=4) or [the same transition on a 120-pixel strip](https://eric-rolph.github.io/open-ambilight/?show=timing&rig=strip&cue=4). Both practice shows start in Preview. Press **I** from an unlocked Studio show or use the bars next to a fade in **Cues**.

## Rehearse the entrance

1. Select cue 4. At 128 BPM an eight-beat fade lasts 3.75 seconds. Choose **Fade only** and pause halfway. Inspect the delayed color and early movement. In **Transition** the loop includes music on either side where available. The speaker button enables audio monitoring.
2. Try **Bloom**. The center enters first. The sides, rim and ambient groups wait. Compare **Original** and **Draft** at the same time in the song. The bars and ruler keep showing your draft in both views.
3. In **Attributes**, pull the right end of **Position** toward the start. Pull the left end of **Fade up** toward the end. Drag the middle of a bar to keep its duration. The cue boundary remains fixed.
4. In **Groups**, delay the wings or change the order and stagger under **Design**. In **Inspect**, select a fixture and click the lane name to read its scheduled time. On one strip, try pixels 1, 60 and 120 on the Color lane. Selecting the graph seeks without editing.
5. **Apply** returns the whole revision to Studio as one undo step. Before applying, the download button exports the draft show. The top undo and redo buttons operate within the draft.

Space pauses and resumes. Left and right step through the fade in 2.5% increments. Shift with either arrow changes cue. Escape cancels an active drag. To hear the transition against an imported track, relink the recording first. Nightfall uses a generated test signal.

## Three clocks to keep apart

- **GO** or a song time starts a cue. Live triggers and follows are described in the [cue stack guide](cue-stack.md). The first cue opens directly on the song timeline.
- **Fade time** limits the transition into that cue. **Cut** keeps a hard entrance even if a timing plan is stored. A subsequent timeline cue can interrupt a long fade. The editor flags this and leaves cue positions intact. Resizing the fade preserves its proportions.
- **Movement during the look** is edited in [Choreography](choreography.md) with **J**. A short position fade can hand off to a long movement.

**Edit** selects one cue, the same section type, a recognized returning phrase, a cue range or the full song. Check the highlighted cues before editing. The selected bar shows the current cue. Dragging moves the corresponding bars by a relative amount. Entering an endpoint in seconds or beats sets that point on each selected fade's local ruler. The edit must fit all selected fades. A percent edit keeps its proportion even on cuts. Beat entries use the current project BPM and are saved as time or proportions.

## Understand the bars

[ETC Eos cue timing](https://www.etcconnect.com/WebDocs/Controls/EosFamilyOnlineHelp/en/Content/12_Cues_and_Cue_Lists/03_Timing/Setting_Cue_Level_Timing.htm) and [grandMA3 cue timing](https://help.malighting.com/grandMA3/2.3/HTML/cue_timing.html) describe split transitions and the timing of different attributes. Studio works with five shared lanes inside the incoming fade. Each group occupies a window in the fade. Stagger spreads starts within that group. Each attribute occupies a fraction of the remaining fixture window.

For a two-second fade with a group starting halfway through and a 40% stagger, a fixture at the leading edge starts at 1.00 s and has 0.60 s to change. The trailing edge starts at 1.40 s and finishes at 2.00 s. Starting Color halfway through each fixture window moves those starts to 1.30 s and 1.70 s. **Inspect** shows the combined times.

| Lane | What changes |
| --- | --- |
| Fade up / Fade down | The brighter or dimmer direction is selected from the graded peak RGB at each pixel. |
| Color | The relative RGB mix can change separately from intensity. |
| Position | Pan and tilt targets move together. |
| Beam | Zoom follows the curve. The gobo and its rotation switch at the midpoint of the eased change. |

Linear, Smooth, Ease in and Ease out shape the change. Hold waits until the end and then snaps. A zero-width bar also snaps. Together uses no stagger. Left, right, center and edges use normalized horizontal position. Fixture order includes muted patch slots. On a single strip, level and color travel by pixel index while the shared motor uses one timing window. The graphic under Stagger illustrates the direction. Only Inspect accounts for the selected fixture's position and group.

The times describe programmed targets. A muted group, unchanging value, masked layer, interrupted transition, hardware capability, motor response or output path can change the visible result. Position and Beam have no physical effect on an ordinary LED strip. A delayed fade up cannot guarantee dark movement from a bright outgoing cue.

## Draft from the music or a direction

**Score cue** uses the arrangement and keeps the existing fade duration. The song scorer uses the section, recurring phrase and lead movement speed. Builds can pull inward, breakdowns drift, and repeated hooks reuse a direction. Drops, suspense and finales receive no additional stagger by default. A preset replaces timing windows for each selected cue. **Classic** removes them. It leaves the cue content and duration alone.

On the site, **Direct** recognizes a limited set of English phrases in the browser. Try “Move first, then bring up intensity over two seconds” or “Delay color until 60 percent, snap the beam at 75 percent”. With the [local AI launcher](../STUDIO.md#direct-a-song-with-ai), **AI → Draft with AI** can interpret a broader direction. It receives the text, section, tempo, selection count, current fade and wave settings. The timing request contains no audio. Both paths produce editable commands. Choose the target cues in **Edit**, then choose **Preview on selection** and inspect the result before applying.

To build pressure twice before a returning drop, select a build, choose **Same section**, and enter the following commands.

```text
preset split
fade 4 beats
lane position 0 40 out
lane up 40 100 smooth
```

Put a preset first when replacing the existing windows. Omit that line to keep unmentioned edits. The commands `wave center 35`, `group wings 50 100` and `lane beam 75 75 hold` use percentages. In Show Assistant and the stack editor, prefix each command with a cue selector, for example `cue 2-4 timing wave center 35`. Use `cue current timing preset classic` to clear a split. Commands cannot patch or trigger equipment.

## Hand off a transition

Under **Share**, copy a cue and paste onto the selection, or save a `.timing.json` file. Opening a file loads the clipboard. Paste applies its duration in seconds and its normalized windows to the draft. A timing file carries no rig, sound, playback or device settings. The schema is `open-ambilight/timing/1` with a `fade` from 0 to 120 seconds and a `transition` object. A full show stores the optional `transition` on each cue. Existing shows without it retain their previous fades.

**Timing sheet · CSV** lists each active group's five lanes per cue. Delays are relative to GO, durations are per fixture and latest end is the last programmed endpoint in the group. The sheet uses actual occupied positions, ignores muted fixtures, and reports a hold as zero duration at the snap point. For the first cue, it lists the stored recall timing. Compare **Before next s** against **Latest end s** to find interrupted transitions.

Studio does not model every console's cue parts, tracking, mark behavior or individual channel overrides. The CSV is for review. It cannot be loaded as a native desk show. Verify modes, routing, physical travel and timing in a separate venue rehearsal. Effects previews do not authorize operation of laser or pyrotechnic equipment.
