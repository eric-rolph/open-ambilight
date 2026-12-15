# Move in black

A soloist holds the stage. The overheads fade out, change focus in three waves, then return on the ensemble downbeat. Studio takes the position and beam settings from the cue where each light comes back on. The operator chooses when and how to get there.

Try [A change of focus on 400 fixtures](https://eric-rolph.github.io/open-ambilight/?show=marks&cue=4) or [the smaller 88-fixture rig](https://eric-rolph.github.io/open-ambilight/?show=marks&cue=4&rig=theatre). Both are practice designs. Each example has its own browser save.

## Rehearse the change

1. Pause playback and select the first bank in **Move schedule**. **Start** goes to the first frame of travel. **Ready** includes settling time. The readout shows rendered pan, tilt, zoom, iris and peak output. The marker plots horizontal pan against vertical tilt. It describes the simulated yoke, independent of the camera.
2. Select **Move only** and play. Watch the marker move during darkness. **Bypass** removes all marks for comparison. **Original** plays the show as opened. **Draft** plays your edits. All three use the same song clock.
3. Select **Reveal** and press **GO** to locate the entrance at 15 seconds. Play through it. The cast of light should open on the crossed focus. Compare with **Bypass**.
4. Select a bank and drag its travel bar. The striped area is time for the head to settle. The margin is spare time after settling. Choose a beat grid or free dragging. Moving an early or referenced bar changes its delay. Moving a late bar changes the reserved settling time.
5. Use **Set mark** to preview changes from the inspector. **Apply** saves the draft to the project. Undo is available in both places. The download button saves a complete show with its draft marks.

The first wave begins at 5.234375 seconds, after the fade to black. The second references cue 3 and starts at 8.4375 seconds. The last wave begins at 12.65625 seconds. All three arrive before the ensemble entrance.

## Program your own entrance

Open **Project → Program → Move in black**, the spot icon in the cue list or **Move in black** in a head or layer inspector. Select the **destination cue** where the light comes back on. Choose a bank, a group, all heads, or fixture numbers such as `1-8,12`. Use **Inspect** to check one fixture without narrowing the edit. With mixed marks, the inspector starts from that fixture. **Set mark** applies those settings to the entire selection.

- **Early** starts after the programmed fade to black and the requested delay.
- **From cue** waits for a specific cue in the uninterrupted dark interval, then uses the delay. References use cue identity. Moving or deleting a referenced cue can block the mark. Assign a valid source or clear the mark.
- **Late** works back from the reveal, leaving travel time and settling time. Delay reserves a minimum wait after darkness.
- **Attributes** can include pan, tilt, zoom, iris, frost, framing and gobo. The remaining attributes follow their own [fade and part clocks](cue-timing.md). Intensity and color stay on the programmed cue. Unmapped attributes may appear only in the visualizer.
- **Auto** searches the selected fixtures for unmarked entrances. It looks for whole beats of travel, up to four beats, plus room to settle. For a whole-show pass, select **All heads** and **Auto-mark all cues**. Existing marks are preserved. To replace one, clear it first.

The planner looks at enabled layers, fixture masks, zero gain in matching cue balance zones, song arc levels and dimmer-down timing. It deliberately ignores temporary master and solo changes, silent audio, effect gaps and apparently black colors in an otherwise active layer. For an unambiguous interval, exclude the head from the preceding cue or set the relevant cue balance gain to zero. Keep other groups lit if the scene calls for it. For a strip, use [individual timing and pixel waves](cue-timing.md) instead.

## Direct and AI

**Direct** on the web and **AI** with the local Studio launcher both return one editable command for the current destination and selection. Try these in order, using **Preview on selection** after each one.

1. “Move after 0.2 seconds over 2 seconds with 0.25 to settle using pan and tilt”
2. “Make the mark slower”
3. “Start the mark earlier”

The last request removes the delay and uses Early. It preserves the revised duration, settling time and attributes. To choose an exact value, edit the command or go back to **Design**. An unavailable model can fall back to the built-in parser. A failed request leaves the draft unchanged. For multi-cue work, use [Show Assistant](show-assistant.md#move-in-black) or the [cue stack](cue-stack.md).

## Calling the show

A short or blocked mark stays in the show for correction and is skipped. The scheduled move uses the destination's opening pose. Rehearse any moving effect that continues from that point. In a manual stack the source GO starts the mark clock. Calling the destination early can interrupt travel. **Show check** reviews the saved timeline and checks predictable early calls in a sequential stack at the saved tempo. A human GO or sound trigger can change the available time.

Marks belong to the main cue list. Executor snapshots omit them. Live overrides can take control of a head. External console input, media and live Director paths have separate playback behavior. Keep the Director's cues before programming marks. The timeline and Player do not read physical encoder feedback. A **Ready** indication means the scheduled time has elapsed. Verify the actual mode, axis ranges, travel, settling, dimmer behavior, fixture support and controller handoff on the intended rig. Simulations cannot certify the site or motors.

Use the [production report](production-exchange.md#reading-mark-calls) to brief the crew and review remapped cues after a [rig transfer](rig-transfer.md). Studio stores these timings in its own project and Player formats. This implementation covers a subset of the workflows described in [grandMA3 Move In Black](https://help.malighting.com/grandMA3/2.4/HTML/cue_mib.html), [ETC Eos AutoMark](https://www.etcconnect.com/WebDocs/Controls/EosFamilyOnlineHelp/en/Content/12_Cues_and_Cue_Lists/06_Mark/01_AutoMark/About_AutoMark.htm) and [ETC Eos referenced marks](https://www.etcconnect.com/WebDocs/Controls/EosFamilyOnlineHelp/en/Content/12_Cues_and_Cue_Lists/06_Mark/02_Referenced_Marks/About_Referenced_Marks.htm). Full tracking, arbitrary attribute marking and vendor-native console show exchange remain separate work.

ETC · [Trademark and patent info: etcconnect.com/IP](https://www.etcconnect.com/IP/)
