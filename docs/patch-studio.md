# Patch Studio

Press **U**, choose **Show → Patch studio**, or open [Nightfall · Touring rig](https://eric-rolph.github.io/open-ambilight/?show=patch). Disconnect output and stop external chase and MIDI Show Control before editing. Patch Studio works on a draft and sends no device output.

## Move the side towers to a new universe

1. Filter by **Side towers**. Filters and search only narrow the list. Click **Select all** to replace the selection with all matches. Shift extends a range and Ctrl or Cmd toggles a row. You can also enter fixture numbers such as `1, 4-8, 12`.
2. In **Universe map**, click an empty channel to set the route start, or enter a start universe and channel in **Route**. For example, `12.001` means universe 12, channel 1. Unselected fixtures reserve their addresses even when muted.
3. Choose **Serpentine** to alternate direction across rows. **Pack in sequence** advances from the previous end. **Keep valid starts** preserves usable addresses from the selected start onward. **Fill gaps first** lets smaller units use earlier openings. Set a gap, cap starts per universe or set a last universe if needed. **Compare placements** shows how many selected addresses would move and how many universes the full plot would occupy. Click a row to load that policy, then **Route selection** to stage it.
4. Use **Locate** to inspect the first selected fixture. Check individual channels on the map. Choose **Review** to see the before and after values in **Changes**. Resolve **Patch issues**, then **Apply patch**. Draft undo and redo let you compare alternatives before applying.

## Framing shutters

The verified import is Martin Professional MAC Ultra Performance, Basic 48, GDTF 1.2 revision 16 March 2023. Studio checks the fixture identity, mode structure, physical functions and ranges together. A similarly named blade in another file does not qualify. Import the original source in a separate project to evaluate new assignments. Previously saved channel maps stay as saved.

The [Martin manual, revision H, pages 10, 22 and 29–30](https://adn.harmanpro.com/site_elements/resources/26375_1772527739/MAC%20Ultra%20Performance%20-%20User%2C%20Safety%20and%20Installation%20Manual_H_original.pdf#page=29) shows the projected orientation. The sample GDTF numbers the blades differently. For this exact mode Studio follows the manufacturer's order.

| Channels | Projected control |
| --- | --- |
| 29–30 | Top insertion and angle |
| 31–32 | Right insertion and angle |
| 33–34 | Bottom insertion and angle |
| 35–36 | Left insertion and angle |
| 37 | Entire assembly, up to 83° either way |

Verify the installed firmware, mounting orientation, mode and patch before enabling any fixture. The preview assumes STANDARD travel. LEGACY limits insertion. Mechanical collision handling, speed, focus and optical losses can change the physical result. The editor permits ±90° for a general design. Mapped preview and output follow the supported range and byte resolution. The mask represents the projected aperture. It is not a photometric measurement.

**Preview only** means there is no corresponding physical control for that parameter. Unmapped slots send zero, which can be a valid position on a real fixture. Confirm those values against the installed mode. The Studio project and its own MVR extension retain fixture defaults. Standard MVR interchange does not transfer the Studio cue stack.

## Review beam controls

A previously saved show keeps its channel assignments. To evaluate new mappings, open a separate copy and import the original GDTF or MVR again. Review the mode before enabling it. An **Off** slot stays at zero. Confirm the fixture manual, firmware, mode, shutter and blackout before any live use.

- **Steady shutter** uses the verified static open default while the fixture emits light. A dark frame, mute or blackout closes the shutter. Studio never interpolates across shutter or effect ranges. Console preview recognizes that one open byte for an imported shutter. Other open positions may appear dark.
- **Iris diameter** and **Frost** use a verified continuous single-byte interval. Studio clamps the requested value to the physical endpoints. A profile with a 16% minimum diameter cannot fully close its iris. Use the dimmer for darkness. Unsupported ranges, pulses and ambiguous functions stay unmapped.
- The Rivale, Lucius and VL3600 factory charts use only their reviewed stationary stops. A cue can override the iris and primary frost. A separate second frost keeps its programmed position. Percentages describe travel. Transmission varies with the lens and mechanism.
- During a blackout, the output holds beam positions and cuts light. The stage approximates beam spread and diffusion. It does not predict photometric output or the exact time a mechanical assembly takes to move.

## Check fine channels

A 16-bit dimmer or additive red, green, blue or white channel uses two slots. Check that each fine channel belongs to the same color and cell as its coarse channel. GDTF offsets and Open Fixture Library aliases can put the fine byte before its parent. Studio leaves ambiguous or missing color and intensity aliases off. Review any unassigned slots against the actual fixture mode. Mapping both bytes preserves the DMX layout. An 8-bit color source still supplies only 256 distinct levels per component.

## Replace fixtures and update paperwork

Use **Modes** to choose a fixture or import a GDTF or JSON profile. Check the channel list against the installed mode. **Compare with new modes** runs all three placement policies using the new channel widths. **Replace modes** mutes replacements by default and can repatch them with the current Route settings. Verify power, focus and movement before enabling fixtures.

When a GDTF file contains both supported and unavailable modes, **Review GDTF import** lists the rejected modes and explains each problem. Choose **Cancel** to leave the current draft untouched, or **Open supported drafts** to inspect the available modes. Each draft supports one DMX break with up to 512 slots. A standalone file can also supply [independent numbered breaks](gdtf-breaks.md) for separate review and addressing. An **Off** slot sends zero. Check reserved channels, wheels, shutter settings and device-specific functions in the manufacturer’s map. Importing a profile does not connect to a fixture.

For a complete plot, see [MVR import checks](production-exchange.md#mvr-import-checks). A plot needs its exact named modes. Studio will stop if one of them is unavailable.

Use **Details** for batch labels and circuits, or **Equipment** for single cells. Changing a group can change which cues light a fixture. Rehearse the affected scenes.

In **AI**, paste commands directly or use **Draft with AI** in the Windows launcher. Check the selection and editable commands before clicking **Stage commands**. This example numbers the side washes, groups them eight per circuit and routes from universe 12.

```text
label Side wash
circuits LX every 8
patch 12.001 pack snake gap 2 limit 0 together
```

## Check the encoded DMX values

In **Universe map**, press **DMX**. Choose a cue and move the slider to a point within it. Each cell represents one DMX byte. Hover or use the arrow keys to read the address, fixture, parameter and value. The download icon exports all 512 values for that universe. The map uses the same encoder as output, with the proposed patch and a simulated Nightfall audio signal. Cue fades, master and group levels apply. Live inputs, media, recorded playback takes and previous motor positions are excluded. The set list uses the first enabled song.

**Blackout** simulates cutting the light at that instant. Some motor and lens values can remain nonzero. This sample sends no packets. Verify the installed profile and actual output separately.

**Select U** includes fixtures sharing an overlapping address. Shift-click in the grid extends selection in channel order within this universe. In the table it extends through matching rows. If a filter hides part of the selection, the summary shows how many fixtures are outside the filter.

## Merge a crew worksheet

1. Use **Files → Worksheet · selection** or **Worksheet · all**. Keep **ID** and **Studio baseline** unchanged. Sort entire rows. You can omit untouched fixtures.
2. Edit names, groups, addresses, circuits, watts, cable lengths in metres, focus notes or positions. X, Y and depth run from 0 to 1, increasing rightward, downward and away from the audience. Save as UTF-8 CSV.
3. Choose **Files → Import worksheet**. Compare **Original**, **In Studio** and **Incoming**. If the crew changed a circuit while you edited focus, both edits survive. If both changed the same circuit differently, **Check** flags it. **Clean only** excludes conflicts. Tick individual incoming values to accept them. A **Full patch CSV** lacks the baseline, so every difference needs review.
4. Click **Stage edits**, fix any overlaps and review **Changes** before applying.

## Update a set list

Press **L** and choose **Check → Patch Studio**. The first enabled song supplies the patch. Enabled songs need matching fixture order and settings, venue, master and group levels. Where fixture IDs differ, names must match. Use [Rig transfer](rig-transfer.md) for a different plot.

**Apply to … songs** updates the enabled songs in one undoable edit. Each keeps its own fixture IDs, programming and unchanged labels. Skipped songs stay untouched. Review the refreshed checks before loading the set.
