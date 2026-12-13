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

## Time one fixture or an entire bank

Open [Crossing beams](https://eric-rolph.github.io/open-ambilight/?show=individual&cue=4). In cue 4, the overhead bank pans across the stage while tilt spreads from the center and iris opens from the edges. The selected fixture's preview value appears above the stage. Compare **Original** and **Draft** at the same playhead position. For a home rig try the [120-pixel version](https://eric-rolph.github.io/open-ambilight/?show=individual&cue=4&rig=strip).

1. In Design, select a fixture and choose **Fixture timing**, or choose **Time these fixtures** on a layer. You can also choose **Fixtures** in Cue timing. These settings affect incoming cue timing across all layers using the selected fixtures.
2. Enter patch numbers such as `1-6,8` and press Enter or **Select**. Alternatively, choose a group. **Timed in this cue** finds fixtures with local edits. Use the arrows to inspect each fixture in the selection. The white line in the small chart highlights the fixture shown in the large editor. Each row in the chart represents one selected fixture in patch order. Dense charts sample that order.
3. Choose **Main**, **Position** or **Beam** above the ruler. Drag an edge, drag an entire bar or enter the start and end. A filled square indicates an individual edit. A half-filled square means the value follows an individual family. A hollow square and dashed bar indicate inherited shared timing.
4. **Match row** copies the selected fixture's current window to the other selected fixtures in each receiving cue. **Clear row** releases just this attribute. **Clear selected fixture timing** releases all local rows on those fixtures in the selected cues. Undo works inside the draft. Apply records the whole draft in one project edit.

As in the [grandMA3 timing hierarchy](https://help.malighting.com/grandMA3/2.3/HTML/cue_timing.html), a specific setting takes priority. Studio resolves pan and tilt individually first, then Position. Zoom, iris, frost, framing and gobo fall back to Beam. Fade up, fade down and color have their own rows. Every individual window is absolute within the full incoming fade. It bypasses group and stagger offsets for that attribute only. Other attributes continue following the shared timing. On a single strip, an individual color override syncs the pixel color transition while unedited level waves still travel along the strip.

**Fan row** spreads start times across the selected bank. A 45% spread on a two-second fade starts the last change at 0.90 s and gives each fixture 1.10 s to change. At 100% each fixture snaps. Direction follows the selected positions or patch order. Choose Fixture order when selected lights share a position. The fan uses each fixture’s easing and the entire fade. A hold curve snaps at the end of its window.

**Score row** writes only the selected attribute. It uses the section, phrase, BPM, lead layer and available analysis of a kept live performance. An intro opens out, a build closes inward and the drop snaps together. Repeated phrases keep a common sweep direction. The scoring works locally. It keeps each cue's duration, so a cut still snaps and a long move can still be interrupted. Score a selection containing real value changes. A timing edit alone cannot introduce an iris change, move an unchanged focus or add support for an unmapped attribute.

Use **Direct** or **AI** to try “Fan pan left to right across selected fixtures by 45%” or “Score iris on selected fixtures”. When a model request fails and the browser recognizes the wording, it offers a labeled built-in draft for review. The **Fixtures** selection and the incoming cue range are independent. Review both before applying.

```text
fixture 1-6,8 pan fan left 45
fixture 1-6,8 tilt 0s 1.25s smooth
fixture 1-6,8 iris score
fixture 4 color 0b 1b out
fixture 4 framing 70 70 hold
```

In Show Assistant or the stack editor use `cue 4 timing fixture 1-6 pan fan left 45`. Endpoints use percentages unless both have an `s` or `b` suffix. Fixed times must fit every receiving fade. Use `fixture 4 tilt clear` for a single row or `fixture 4 all clear` for that fixture. Other presets keep individual overrides. **Classic** clears them. Very large multi-cue edits must fit the 16 MiB project limit.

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

Under **Share**, copy a cue and paste onto the selection, or save a `.timing.json` file. Opening a file loads the clipboard. Paste replaces its duration in seconds and normalized windows in the draft. The schema is `open-ambilight/timing/1` with a `fade` from 0 to 120 seconds and a `transition` object. The optional `transition.individual` map uses stable fixture IDs. A file containing local windows needs matching IDs. For a different rig, use [rig transfer](rig-transfer.md). The file contains no fixture definitions, sound or output connection settings.

**Timing sheet · CSV** lists each active group's five lanes per cue. Delays are relative to GO, durations are per fixture and latest end is the last programmed endpoint in the group. The sheet uses actual occupied positions, ignores muted fixtures, and reports a hold as zero duration at the snap point. For the first cue, it lists the stored recall timing. Compare **Before next s** against **Latest end s** to find interrupted transitions.

When the show contains individual settings, the group rows describe the shared defaults. Additional rows list each override, including muted fixtures labeled as such. In a production archive, `lighting/individual-timing.csv` also covers stored playback steps.

These twelve controls share the incoming fade duration. Studio does not yet cover every raw console attribute, independently extended cue part, tracking or marking behavior. The CSV is for review. It cannot be loaded as a native desk show. Verify modes, routing, physical travel and timing in a separate venue rehearsal. Effects previews do not authorize operation of laser or pyrotechnic equipment.
