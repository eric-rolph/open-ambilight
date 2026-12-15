# Cue timing

Open [Crossing lines on 400 fixtures](https://eric-rolph.github.io/open-ambilight/?show=timing&cue=4) or [the same transition on a 120-pixel strip](https://eric-rolph.github.io/open-ambilight/?show=timing&rig=strip&cue=4). Both practice shows start in Preview. Press **I** from an unlocked Studio show or use the bars next to a fade in **Cues**.

## Rehearse the entrance

1. Select cue 4. At 128 BPM an eight-beat fade lasts 3.75 seconds. Choose **Fade only** and pause halfway. Inspect the delayed color and early movement. In **Transition** the loop includes music on either side where available. The speaker button enables audio monitoring.
2. Try **Bloom**. The center enters first. The sides, rim and ambient groups wait. Compare **Original** and **Draft** at the same time in the song. The bars and ruler keep showing your draft in both views.
3. In **Attributes**, pull the right end of **Position** toward the start. Pull the left end of **Fade up** toward the end. Drag the middle of a bar to keep its duration. The cue boundary remains fixed.
4. In **Groups**, delay the wings or change the order and stagger under **Design**. In **Inspect**, select a fixture and click the lane name to read its scheduled time. On one strip, try pixels 1, 60 and 120 on the Color lane. Selecting the graph seeks without editing.
5. **Apply** returns the whole revision to Studio as one undo step. Before applying, the download button exports the draft show. The top undo and redo buttons operate within the draft.

Space pauses and resumes. Left and right step through the fade in 2.5% increments. Shift with either arrow changes cue. Escape cancels an active drag. To hear the transition against an imported track, relink the recording first. Nightfall uses a generated test signal.

## Rehearse the motors

[Open the 400-fixture touring show](https://eric-rolph.github.io/open-ambilight/?show=motors). For an existing project, choose **Show → Motor rehearsal**, **Show check → Rehearse motors** or **Cue timing → Motors**. The rehearsal runs on the draft, including edits from Direct or AI. An attached audio file supplies the timing preview. Otherwise Studio uses the Nightfall test signal.

1. Check the whole show or change the scope to **Cue range** and choose **Check**. The opener establishes the starting pose. A cut has zero travel time. When a fade crosses the next GO, the report samples just before the interruption. A long part can extend the checked time beyond the base fade.
2. Filter to **Needs review** and select a cue. The stage pauses at the sampled time. Choose a motor to read its start, target, simulated axis errors and settle allowance. **Inspect fixture** opens the selected fixture in the timing editor. Use **Locate** to return to the arrival after scrubbing.
3. **Fit moves** considers every flagged cue in this report. **Fit this cue** limits edits to one. The solver tries an earlier finish on a separate position part while keeping the GO, base fade, light levels and target pose. It skips cuts, interruptions, locked cues, managed reference passages and conflicting timing or dark moves. Select an affected cue to read the reason. Use [Reference studio](reference-studio.md) to change a saved passage.
4. Compare **Draft** and **Proposal**. The table puts improved fixtures first. **CSV** includes both versions while a proposal is open. **Add to draft** lets you adjust the new clocks under **Parts**, undo the change or run another check. **Apply** returns the draft to Studio. **Discard** leaves the draft alone.
5. In **AI** or **Direct**, try “Fix late movers in cues 3–5” or “Check motor travel across the whole show”. These directions run the same local solver without a provider call. Omitting the scope uses the current cue selection. A scoped check only evaluates the selected arrivals. Recheck the whole show after edits to see downstream changes.

A flag indicates a sampled limit violation, insufficient move or settling time, or simulated error above 2° on either axis. The rate estimate uses configured speeds, with defaults of 155°/s pan, 115°/s tilt and zero added settling. Studio’s drive model estimates the axis error separately. Enter measured values under **Design → Motor timing** to refine the rate estimate. A report holds up to 262,144 fixture arrivals. Split larger shows into ranges.

The comparison rejects new flags, increases in axis error above 0.05°, target shifts above 0.01° and timing shortfall increases above 0.00001 s. Up to three simulation passes remove conflicting movers and recheck the retained timings. The check covers the main cue timeline and enabled motors with active levels. It cannot verify live overrides, physical feedback, scenery clearance or encoder precision. Rehearse the actual rig before a performance.

## Program multipart cues

Open [After the downbeat on 400 fixtures](https://eric-rolph.github.io/open-ambilight/?show=parts&cue=4) or [Color tide on a 120-pixel strip](https://eric-rolph.github.io/open-ambilight/?show=parts&cue=4&rig=strip). Both use the Nightfall rehearsal track. In Studio press **I** and choose **Parts** to work on your own show.

**One GO starts every part.** Each part owns a set of attributes on specific fixtures. Studio keeps the destination values in the existing cue. The part decides when those values change. The shaded **Base fade** row covers everything left unassigned. The overall transition lasts until the base fade and every part have finished. A zero base fade still lets a delayed part run.

### Rehearse the handoff

Pause cue 4 and set **Fade only** and **Units → Beats**. The base fade ends at beat 2. On the concert rig, the 96 overhead heads cross for eight beats. Their irises start opening at beat 4 and finish by beat 10. Select **Open iris** and use **Start** and **End** to check the selected fixture’s actual preview values. The percentage on a part row shows its clock. A fixture can reach its target earlier.

| Cue 4 at 128 BPM | Time from GO | What to check |
| --- | ---: | --- |
| Base fade finishes | 0.9375 s | The part rows are still running. |
| Iris starts | 1.875 s | The first fixture still reads 25% in this preview. |
| Middle of the transition | 2.34375 s | The first iris reads 75%. Other heads have different delays. |
| Longest part finishes | 4.6875 s | Follow starts counting its 2.8125 s wait. |
| Cue 5 | 7.5 s | The stack takes the next cue. |

On the strip, **Color tide** starts after one beat and lasts seven. Its 20–78% individual color window runs from 1.125 to 3.028125 seconds after GO. Brightening and dimming each have their own part. **Fine timing** opens the selected fixtures on the first attribute in the part. The ruler shows the whole cue. Start and End fields use offsets inside that part. **Inspect** shows absolute times from GO for an individual fixture or pixel.

### Build and revise

1. Select **Add part**. Studio chooses an available attribute and captures the unassigned fixtures. Set a name, number, attributes and fixture numbers. Use **Choose group** to capture the current members, or select **Fixture selection** to use the fixtures you last selected in the timing desk. Patch numbers can include ranges, such as `1-6,10`.
2. Drag a bar to delay the entire change. Drag either end to trim it. Escape cancels the drag. Choose a snap grid or enter exact **Delay** and **Fade** values. Each accepts 0–120 seconds or its equivalent in beats. A zero duration snaps after the delay. Hold waits until the end of the part. The ruler shows the next timeline boundary as a dashed vertical line when it falls inside the view.
3. Use **Split bank** to put the second half in patch order into a new part. Change its time without changing the first half. The split keeps the same curves, destination values and fine timing. **Remove** returns the selected part’s attributes to the base clock.
4. **Edit** can target several cues. Editing a part changes that part number in each selected cue. A missing part or conflicting assignment rejects the batch. Add and split find an unused number across the selection. Compare **Original** with **Draft** before **Apply**.

A fixture attribute can belong to only one part. Position includes pan and tilt. Beam includes zoom, iris, frost, framing and gobo. Choose specific attributes to give them different clocks. A part replaces shared group and lane timing for the assigned attributes. A solo strip retains pixel stagger on unedited color and level rows. Individual timing takes precedence inside the part. **Clear fine timing** releases just those overrides, preserving siblings on other clocks. This workflow uses the [Eos multipart assignment rule](https://www.etcconnect.com/WebDocs/Controls/EosFamilyOnlineHelp/en/Content/12_Cues_and_Cue_Lists/10_Multipart_Cues/Multipart_Cues.htm) and the [grandMA3 Follow convention](https://help.malighting.com/grandMA3/2.1/HTML/cue_sequence_sheet.html). Studio supports part numbers 1–99.

### Score and direct the parts

**Score parts** replaces part assignments across the selected cues. The built-in scorer uses section tags, phrase identity, tempo, available time and captured dynamics when present. It favors a fast level and color hit on drops with a longer movement, a short pullback before the drop and longer openings through a breakdown. It preserves cue values, individual overrides and base fade. Review the result against the recording. A mistagged drop or unchanged target can still miss the moment.

In **Direct** or **AI**, try “Make part 3 slower”, “Retime part 1 after 1 second over 3 seconds” or “Rename part 2 to Indigo Reply”. A model can choose the amount of a qualitative change. Review the proposed commands before previewing them. **Retime a part** fills in a command you can edit. These lines work in the cue timing editor. In Show Assistant or Cue stack, prefix each line with `cue 4 timing `.

```text
part 5 1-6 frost 1b 4b smooth name Soft edge
part 5 time 0.5s 2s
part 5 stretch 150
part 5 rename Diffusion
```

The first line creates or replaces part 5. The next sets its delay and duration in seconds. Stretch changes only duration to 150% of its previous value. Use `part 5 clear` to remove one part, `part all clear` to remove all parts or `part score` to replace them from the music. The local model receives a summary of up to twelve current parts. Exact commands can address all 99 numbers.

**Live behavior.** Follow waits for the longest transition. Time, beat, audio and manual GO can interrupt a part. Finish fade finishes all parts immediately. Timeline playback uses the scheduled song positions. Manual playback steps use the stored seconds. Timed chases compress the whole transition to fit the step. Changing the base fade leaves part clocks unchanged.

## Three clocks to keep apart

- **GO** or a song time starts a cue. Live triggers and follows are described in the [cue stack guide](cue-stack.md). The first cue opens directly on the song timeline.
- **Base fade** sets the duration for unassigned attributes. **Cut** makes those changes instant. Parts have independent durations. A subsequent timeline cue can interrupt a long fade. The editor flags this and leaves cue positions intact. Resizing the fade preserves its proportions.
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

As in the [grandMA3 timing hierarchy](https://help.malighting.com/grandMA3/2.3/HTML/cue_timing.html), a specific setting takes priority. Studio resolves pan and tilt individually first, then Position. Zoom, iris, frost, framing and gobo fall back to Beam. Fade up, fade down and color have their own rows. Each individual window runs inside its assigned part or the base fade. It bypasses group and stagger offsets for that attribute only. Other attributes continue following the shared timing. On a single strip, an individual color override syncs the pixel color transition while unedited level waves still travel along the strip.

**Fan row** spreads start times across the selected bank. A 45% spread on a two-second fade starts the last change at 0.90 s and gives each fixture 1.10 s to change. At 100% each fixture snaps. Direction follows the selected positions or patch order. Choose Fixture order when selected lights share a position. The fan uses each fixture’s easing and the duration of its assigned part or base fade. A hold curve snaps at the end of its window.

**Score row** writes only the selected attribute. It uses the section, phrase, BPM, lead layer and available analysis of a kept live performance. An intro opens out, a build closes inward and the drop snaps together. Repeated phrases keep a common sweep direction. The scoring works locally. It keeps each cue's duration, so a cut still snaps and a long move can still be interrupted. Score a selection containing real value changes. A timing edit alone cannot introduce an iris change, move an unchanged focus or add support for an unmapped attribute.

Use **Direct** or **AI** to try “Fan pan left to right across selected fixtures by 45%” or “Score iris on selected fixtures”. When a model request fails and the browser recognizes the wording, it offers a labeled built-in draft for review. The **Fixtures** selection and the incoming cue range are independent. Review both before applying.

```text
fixture 1-6,8 pan fan left 45
fixture 1-6,8 tilt 0s 1.25s smooth
fixture 1-6,8 iris score
fixture 4 color 0b 1b out
fixture 4 framing 70 70 hold
```

In Show Assistant or the stack editor use `cue 4 timing fixture 1-6 pan fan left 45`. Endpoints use percentages unless both have an `s` or `b` suffix. Fixed times must fit every receiving part or base fade. When a family spans several part clocks, use percentages or edit a specific attribute. Use `fixture 4 tilt clear` for a single row or `fixture 4 all clear` for that fixture. Other presets keep individual overrides. **Classic** clears them. Very large multi-cue edits must fit the 16 MiB project limit.

## Draft from the music or a direction

**Score cue** uses the arrangement and keeps the existing fade duration. The song scorer uses the section, recurring phrase and lead movement speed. Builds can pull inward, breakdowns drift, and repeated hooks reuse a direction. Drops, suspense and finales receive no additional stagger by default. A preset replaces timing windows for each selected cue. **Classic** clears shared windows, individual timing and parts. It preserves cue values and the base fade.

On the site, **Direct** recognizes a limited set of English phrases in the browser. Try “Move first, then bring up intensity over two seconds” or “Delay color until 60 percent, snap the beam at 75 percent”. With the [local AI launcher](../STUDIO.md#direct-a-song-with-ai), **AI → Draft with AI** can interpret a broader direction. It receives the text, section, tempo, selection count, current fade, wave settings, group names, selected fixture numbers and summaries of up to twelve parts including names. The timing request contains no audio. Both paths produce editable commands. Choose the target cues in **Edit**, then choose **Preview on selection** and inspect the result before applying.

To build pressure twice before a returning drop, select a build, choose **Same section**, and enter the following commands.

```text
preset split
fade 4 beats
lane position 0 40 out
lane up 40 100 smooth
```

Put a preset first when replacing the existing windows. Omit that line to keep unmentioned edits. The commands `wave center 35`, `group wings 50 100` and `lane beam 75 75 hold` use percentages. In Show Assistant and the stack editor, prefix each command with a cue selector, for example `cue 2-4 timing wave center 35`. Use `cue current timing preset classic` to clear a split. Commands cannot patch or trigger equipment.

## Hand off a transition

Under **Share**, copy a cue and paste onto the selection, or save a `.timing.json` file. Opening a file loads the clipboard. Paste replaces its duration in seconds and normalized windows in the draft. The schema is `open-ambilight/timing/1` with a `fade` from 0 to 120 seconds and a `transition` object. The optional `transition.individual` map uses stable fixture IDs. The optional `transition.parts` array stores each part’s number, name, fixtures, lanes, delay, duration and easing. Parts and individual windows require matching IDs. For a different rig, use [rig transfer](rig-transfer.md). The file contains no fixture definitions, sound or output connection settings.

**Timing sheet · CSV** lists each active group's five lanes per cue. Delays are relative to GO, durations are per fixture and latest end is the last programmed endpoint in the group. The sheet uses actual occupied positions, ignores muted fixtures, and reports a hold as zero duration at the snap point. For the first cue, it lists the stored recall timing. Compare **Before next s** against **Latest end s** to find interrupted transitions.

When the show contains parts or individual settings, the group rows describe the shared defaults. Part rows give absolute windows and captured fixture numbers. Additional rows list each override, including muted fixtures labeled as such. In a production archive, `lighting/cue-parts.csv` and `lighting/individual-timing.csv` also cover stored playback steps.

Parts time twelve controls. [Cue tracking](cue-tracking.md) covers fixture and cell level and RGB, pan, tilt, zoom and gobos on the main list and independent playbacks. [Move in Black](move-in-black.md) covers selected marks. Arbitrary raw console attribute timing remains outside this scope. The CSV is for review. It cannot be loaded as a native desk show. Verify modes, routing, physical travel and timing in a separate venue rehearsal. Effects previews do not authorize operation of laser or pyrotechnic equipment.

ETC · [Trademark and patent info: etcconnect.com/IP](https://www.etcconnect.com/IP/)
