# Touring fixture profiles

Use [Equipment & score](equipment-and-score.md) to compare a selected mode with the controls available to the Director and the visualizer.

Open **Studio → Patch → Profiles** and select a mode marked **Factory**. Compare the mode name, channel count, firmware and pan and tilt settings with the unit. Each profile links to the manufacturer's chart. **Locked channel map** shows the assignments. Factory here means a built-in mapping based on the published chart. These mappings have software tests only. No manufacturer certification or hardware testing is implied.

Choose **Add new fixtures** or **Swap listed fixtures**. For a swap, enter the fixture numbers and check the patch for collisions. Studio preserves positions, groups and cue references. Repatching the entire rig changes addresses. Every fixture mode occupies one contiguous block in one universe. New assignments start muted unless you explicitly enable them. Changing the mode clears that checkbox.

## Available modes

| Fixture and chart | Mode | Movement settings on the fixture | Studio control |
| --- | --- | --- | --- |
| [Vari-Lite VL3600 Profile IP](https://vari-lite.s3.eu-west-1.amazonaws.com/graphics/technical/documents/vl3600-profile-ip-dmx.pdf) | 16-bit 49 or Extended 54 | Verify 540° pan and 270° tilt | Dimmer, pan, tilt, focus, approximate zoom, CMY, framing, rotating gobo, VLFX, stepped motion and dual prisms. See [mode notes](vl3600.md). |
| [Elation Proteus Lucius](https://assets.centryngroup.com/dl/files/ElationProteusLucius_DMXTraits.pdf) | Standard 43 or Extended 68 | Select 540° pan and verify 250° tilt | Pan, tilt, zoom, focus, dimmer, CMY, both rotating gobos, dual prisms and 16 prism macros |
| [Ayrton Rivale Profile V117](https://www.ayrton.eu/wp-content/uploads/2024/04/Rivale-Profile-DMX-chart_V117.pdf) | Standard 42 or Extended 65 | Select 540° pan and 270° tilt | Pan, tilt, zoom, focus, dimmer, CMY, rotating gobo, two rotating prisms and stationary inserts |
| [CHAUVET Professional Rogue R2X Wash rev. 5](https://chauvetprofessional.com/wp-content/uploads/2019/10/Rogue_R2X_Wash_DMX_Chart_Rev5.pdf) | 15, 17, 22, 23, 33, 33 MS, 54, 54 MS, 55 or 56 CH | Select 540° pan and 230° tilt. Verify MS order and firmware. | Pan, tilt, dimmer, zoom, one or five independent RGBW zones and nominal CTC on 23 and 55 CH |
| [CHAUVET Professional STRIKE Array 4 rev. 3](https://chauvetprofessional.com/wp-content/uploads/2021/02/STRIKE_Array_4_DMX_Chart_Rev3.pdf) | 1 Ch or 4 Ch | Fixed position | One white intensity or four independent white intensities in channel order |
| [GLP impression X4 Bar 20 v1.8](https://glp.de/files/products/impression-x4-bar-20-product-data/impression_X4_Bar_20_User_Manual_v1.8_EN.pdf#page=23) | SPix 88 or SPixH 89 | Tilt only, 210° travel, normal zoom direction | 20 independent RGBW cells, shared zoom and master dimmer |
| [GLP JDC1 DMX Channel Index v4.0](https://glp.de/files/products/jdc1-product-data/JDC1_DMX_Channel_Index_EN_V.4.0_Rev.20191023.pdf#page=33) | Mode 6 · Easy 11 ch | Tilt only, 185° travel | Grouped RGBW plates with the center beam off |

Use these as operator-selected profiles. A stage study or fixture label alone does not identify the installed equipment or its firmware. Compare the actual model and revision with the linked chart before using any profile.

## Programming rotating gobos

Select a fixture in **Tracking → Wheels → Indexed** and choose a gobo. A nonzero slot on a current Rivale or Lucius profile reveals **Index**, **Forward** and **Reverse**. Index controls orientation in whole percentages of travel. The two rotation choices accept speed from 1% through 100%. The slot and its motion form a single protected move in the main stack or an executor step. **Open** clears that wheel. **Release** returns it to the underlying look.

For example, the Assistant can draft `cue 2 fixture 1 indexedgobo 2@forward25 only` or `executor 1 step 2 fixture 1 indexedgobo 3@index50 track`.

To see the projected image, enable **Patch → Equipment → Match preview to patch**. On a Lucius, select a fixed gobo, spin the first rotating gobo forward and run Gobo 2 in reverse. Only the parts of the beam that pass through all three patterns stay bright. Set one wheel to **Open** to isolate the others. Scrubbing back to a mark restores each wheel's simulated angle. **Preview DMX aim** uses the same patterns with the output motor targets.

The preview uses stylized shapes and estimates rotation from show time. It cannot predict the installed artwork, measured transmission, exact angles or motor speeds.

| Source | Standard selector and index | Extended selector and index | Stationary choices in Profiles |
| --- | --- | --- | --- |
| [Rivale V117, pp. 1–2](https://www.ayrton.eu/wp-content/uploads/2024/04/Rivale-Profile-DMX-chart_V117.pdf#page=2) | 21, 22–23 | 32, 33–34 | Five-facet and linear prisms |
| [Lucius, pp. 2–4](https://assets.centryngroup.com/dl/files/ElationProteusLucius_DMXTraits.pdf#page=2) | 10, 11–12 | 15, 16–17 | Second rotating wheel, four-facet and linear prisms |

The selector uses seven Rivale or six Lucius detents plus open. High bytes 0–127 index the glass, 128–189 spin forward and 194–255 spin in reverse. Studio uses the paired fine channel. A blackout or missing color frame returns both drive bytes to zero, and the disconnect mask excludes both bytes. For these modes the console monitor recognizes the documented selector bands and rounds index and speed within their own ranges. Shake, scroll and unknown stop angles require review.

### Prism and secondary wheel cues

Use **Tracking → Prisms** to insert, index or rotate either prism. Both can track independently across cues and executor steps. In **Wheels** on a Lucius, select Gobo 2 for the second rotating wheel. The patch settings still provide stationary defaults. An explicit Open overrides the default and Release gives it back.

| Optic | Standard selector then drive | Extended selector then drive |
| --- | --- | --- |
| Rivale circular | 27, 28 | 39, 40–41 |
| Rivale linear | 29, 30 | 42, 43–44 |
| Lucius circular | 17, 18 | 23, 24–25 |
| Lucius linear | 19, 20 | 26, 27–28 |
| Lucius second gobo | 13, 14–15 | 18, 19–20 |

The chart sources above cover these assignments. Standard prism drives have 8-bit resolution. Two speed percentages can produce the same byte. The console monitor shows a representative percentage for that byte. The Lucius circular selector also carries 16 manufacturer macros. They require a named cue choice, are unavailable as patch defaults, have no separate rotation and return to Open on blackout, zero intensity or loss of input. The bridge excludes that selector and all spin drives from disconnect hold. Recheck disconnect behavior at the downstream gateway and fixture.

Try `cue 1 fixture 1 prism2 1@reverse30 only` or `cue 2 fixture 1 secondgobo 4@index60 track`. On a Lucius, `cue 3 fixture 1 prism1 macro6 only` requests a built-in sequence. The visualizer cannot reproduce the manufacturer's internal sequences. Review each macro on the correct fixture revision before use.

### Calibrate the rehearsal image

Choose **Equipment → Prism calibration** on a supported unit. Use the deflection from the centre to an outer image in degrees for each prism, the full index travel in degrees and the maximum rotation in RPM. **Apply** stores the values with the fixture. The GPU uses them only when the mode matches. **Reset estimates** removes the override. The starting values of 6° circular radius, 9° linear half-span, 360° travel and 60 RPM are illustrative.

One physical aperture feeds three, four or five circular images and four linear images. With both inserted the GPU draws 12, 16 or 20 separate projections and shares the linear flux across them. The speed model is linear with a phase derived from show time. A speed edit can change phase. Each projected image includes all active gobo patterns. Real acceleration, prism loss, glass distortion and the internal macro choreography are outside this approximation. The calibration does not change output bytes or certify photometry.

Earlier saved profiles keep their original inactive slots. To enable the new assignments, choose the current factory mode in Profiles, restore any custom patch settings and review the resulting assignments before connecting. Shake, animation macros and continuous pan or tilt remain unmapped in these modes.

## Native blade motors

In **Cues → Tracking → Blades**, choose the fixture and motor end, then set travel from 0% open to 100% full. **Module turn** runs from −100% through center to +100%. Percentages follow DMX travel. An end and its partner can have separate timing sources and owners. Use **Add to draft** to program the next motor and apply the edits together. A main-stack release opens the selected end or centers the module. An executor release reveals the underlying owner.

| Factory chart | Blade channels, then module turn | Nominal rotation |
| --- | --- | --- |
| [Ayrton Rivale V117, p. 2](https://www.ayrton.eu/wp-content/uploads/2024/04/Rivale-Profile-DMX-chart_V117.pdf#page=2) | Standard 33–40, 41. Extended 47–62, 63–64 | ±90° |
| [Elation Proteus Lucius, p. 7](https://assets.centryngroup.com/dl/files/ElationProteusLucius_DMXTraits.pdf#page=7) | Standard 34–41, 42. Extended 47–62, 63–64 | ±45° |
| [Vari-Lite VL3600 Profile IP, p. 5](https://vari-lite.s3.eu-west-1.amazonaws.com/graphics/technical/documents/vl3600-profile-ip-dmx.pdf#page=5) | Both modes 29–36, 37 | ±60° |

Example Assistant drafts include `cue 1 fixture 1 blade1a 25% track`, `cue 2 fixture 1 blade1b 40% only` and `executor 1 step 1 fixture 1 moduleturn -50% track`. Motors use the framing fade clock. All motor bytes hold through blackout and are included in the bridge hold mask. Console feedback reads the native values. Recheck setup after replacing a head, including its numbering, orientation, mechanical limits and clearance. In [Equipment → Blade calibration](blade-calibration.md), fit the projected edges to measurements for a particular head and mode. Generic **Frame beam** cuts remain independent. The preview does not model mechanical collisions.

## Optics and output

For a Lucius or Rivale, choose a stationary color wheel position, fixed gobo, CTO, iris or either frost in the profile editor. Each selection shows its wire byte. Open wheels, full iris and no CTO or frost are the defaults. Only the listed positions are accepted when loading a saved factory mode. Studio stores the selections with the fixture. **Save mode** exports a reusable copy.

The profile and wash modes use paired pan and tilt channels. Positions are centered within the specified travel and the Studio controls can cover a smaller arc than the physical fixture. Continuous pan and tilt are disabled. The profile modes also use paired zoom and focus channels. Focus is normalized lens travel. Zoom is a linear estimate between endpoints and clamps at the ends. Real lenses can have a different response.

- The [Lucius specification](https://assets.centryngroup.com/dl/files/PRL546__DL__008.pdf) lists 5.5° to 50°. Use the 540° option in the [fixture menu](https://assets.centryngroup.com/dl/files/ProteusLuciusUserManual.pdf). Standard uses focus on 21–22 and zoom on 23–24. Extended uses 29–30 and 31–32.
- The [Rivale manual](https://www.ayrton.eu/wp-content/uploads/2024/04/RivaleProfile_Web_EN_Alu.pdf) describes selectable travel. Its [V117 chart](https://www.ayrton.eu/wp-content/uploads/2024/04/Rivale-Profile-DMX-chart_V117.pdf) specifies 4° to 52°. Standard uses zoom on 10–11 and focus on 12–13. Extended uses 11–12 and 13–14.
- The [Rogue R2X Wash specification](https://chauvetprofessional.com/wp-content/uploads/pdf/en/ROGUER2XWASH.pdf) distinguishes beam angle from field and cutoff angles. Studio maps zoom across the 7.3° to 35.2° beam range.
- STRIKE uses the peak RGB component of each cell as its white intensity. The visual model is approximate. Neither mode addresses a strobe channel.

Studio converts RGB to relative CMY on the two profiles and separates the shared white component on the wash. Extended modes encode fine CMY. The master intensity starts at eight bits and scales across the whole coarse and fine pair. The preview does not model spectral response, wheel artwork, filter transmission, physical obstructions or movement clearance. Generic visual gobos never drive physical wheels.

## Fine aperture travel

[Rivale V117 Extended, page 2](https://www.ayrton.eu/wp-content/uploads/2024/04/Rivale-Profile-DMX-chart_V117.pdf#page=2) uses slots 37–38. [Proteus Lucius Extended, page 5](https://assets.centryngroup.com/dl/files/ElationProteusLucius_DMXTraits.pdf#page=5) uses 39–40. Reapply the Extended factory mode to opt in on an older show. Check the new slot assignments and hold mask before qualifying the patch again.

Use **Iris diameter** in the Beam inspector or automate it on a layer. The preset in Profiles supplies the starting position with zero fine trim. Full aperture sends `00 00` and minimum sends `BF FF` in hexadecimal. Both bytes hold through blackout. The 49,152 stationary positions map to normalized travel. Actual aperture in millimeters needs physical measurement. The output never interpolates through the adjacent pulse ranges, and the console preview flags those ranges as unresolved. Standard and saved coarse-only profiles retain discrete stops.

## Rogue R2X Wash control order

**Check MS on the unit even if the channel count matches.** On a 54-channel fixture, a value for the first green emitter in the standard layout lands on the program selector in MS. Match the exact personality in Profiles. For a patch draft, use `mode rogue-r2x-wash-54-ms` or “Use Rogue R2X Wash 54CH MS”. Verify availability against the actual firmware. See [the manufacturer's Rev. 5 chart](https://chauvetprofessional.com/wp-content/uploads/2019/10/Rogue_R2X_Wash_DMX_Chart_Rev5.pdf).

| Mode | RGBW slots | Zones | Color bits | Zoom | Control held inactive |
| --- | --- | ---: | ---: | ---: | ---: |
| 15 | 9–12 | 1 | 8 | 14 | 15 |
| 17 | 8–11 | 1 | 8 | 16 | 17 |
| 22 | 9–16 | 1 | 16 | 21 | 22 |
| 23 | 10–17 | 1 | 16 | 22 | 23 |
| 33 | 8–27 | 5 | 8 | 32 | 33 |
| 33 MS | 14–33 | 5 | 8 | 12 | 13 |
| 54 | 9–48 | 5 | 16 | 53 | 54 |
| 54 MS | 15–54 | 5 | 16 | 13 | 14 |
| 55 | 10–49 | 5 | 16 | 54 | 55 |
| 56 | 9–48 | 5 | 16 | 55 | 56 |

In Tracking, assign color or level to cells 1–5 in wire order. The master follows the brightest component across all zones. White extraction happens separately in each zone. Source RGB has eight bits per component. Fine modes carry the normalized ratios across both bytes. The stage preview combines the five colors into one lens. Individual LED optics, actual white balance and transmission require measurement.

In 23CH and 55CH, choose CTC in Profiles or enter `fixtures 1 ctc 3200`. The six choices interpolate between 2800 and 10000 K at slot 9. The default is approximately 5500 K. These are nominal setpoints. Console feedback leaves the preview dark and reports an unresolved look if it detects an overriding color preset, zone mask, program or device command. The GDTF planning file describes the masked zones and programs for inspection. Studio keeps these autonomous modes inactive on output.

## Repeatable wire checks

Run `npx vitest run src/studio/__tests__/touringVectors.test.ts` or use the touring lab. [The independent examples](../src/studio/touringVectors.ts) put each mode at the last possible address of universe 1. They compare all 512 addresses against literal slot expectations for a lit frame, blackout, missing RGB and restored RGB, reusing the frame buffer throughout. Reserved slots and unpatched addresses must remain zero. Fixtures with framing receive asymmetric blade positions and a module turn. Every new mode requires its own example.

The tests exercise the encoder in memory. They cannot identify the mode selected on an actual device, measure optics or feedback latency, or qualify a gateway. The examples cover specific poses and levels. They do not exhaust every legal value or prove that a physical fixture follows the chart.

## GLP X4 Bar 20 mounting and patch

The [GLP manual, sections 5.6 and 5.7](https://glp.de/files/products/impression-x4-bar-20-product-data/impression_X4_Bar_20_User_Manual_v1.8_EN.pdf#page=23) covers software from v0.60. SPix starts the cell data at channel 9. SPixH adds a fine master dimmer at channel 5 and starts the cells at channel 10. Both use tilt on channels 1–2, shutter on 3 and an eight-bit zoom immediately before the first cell. The zoom runs from 50° at zero to 7° at full. Studio keeps CTO, special functions and crossfade at zero. A universe fits five complete bars of either mode.

Check pixel order against [GLP's orientation diagram](https://glp.de/files/products/impression-x4-bar-20-product-data/impression_X4_Bar_20_User_Manual_v1.8_EN.pdf#page=27). The bar has one physical motor. For upright bars Studio assumes the center of motor travel corresponds to zero preview pan. At +90° roll, positive motor tilt points toward the right as seen from the audience. At −90° the sign reverses. This is a mounting assumption. Verify the orientation and neutral position for each installation. Studio limits the outgoing upright sweep to ±90° and applies the inverse transform in console preview.

## GLP JDC1 steady panel control

Select **Mode 6 · Easy** on the fixture and verify that Dimmer Flash is disabled. Confirm firmware and tilt direction against the [JDC1 user manual, revision 20240830-01, pages 60–63](https://glp.de/files/products/jdc1-product-data/GLP_JDC1_User_Manual_EN_Rev20240830-01.pdf#page=60). The preview treats the two plates as one hybrid panel with a shared color. Use the fixture tilt setting to position the panel. There is no pan motor.

The [GLP channel index, pages 33–36](https://glp.de/files/products/jdc1-product-data/JDC1_DMX_Channel_Index_EN_V.4.0_Rev.20191023.pdf#page=33) assigns tilt to slots 1–2 and grouped RGBW to 8–11. Studio sends zero on slots 3–7, including the center beam intensity and control channel. It moves the common RGB component to the plate white channel. During blackout the two tilt bytes hold their last position and all other bytes clear.

Easy mode has no plate shutter. Studio exposes no JDC1 flash, effect, central beam or independent pixel controls. The [other GLP modes](https://glp.de/files/products/jdc1-product-data/GLP_JDC1_User_Manual_EN_Rev20240830-01.pdf#page=13) assign different functions to these slots. Never substitute a pixel mode for this 11-channel patch.

## Review and blackout

The local DMX connection is a separate step. Confirm the patch, addresses, fixture menus, every fixed value and the movement area before enabling output. The review lists Studio universe and slot ranges. Check how the bridge maps Studio universe 1 to each physical output. Each occupied universe sends all 512 slots, including zero on unassigned slots. Confirm that the desk has exclusive control of the affected universes.

Removing or changing a fixture assignment or changing the mounting roll of a moving bar requires a fresh review. Muted moving fixtures cannot establish initial positions. Review them before connecting or remove them from the output patch. During a session the desk retains the last motor position for a muted mover. If the renderer produces an invalid motor or lens position, the desk stops output.

The steady shutter values are 50 for Lucius, 15 for Rivale, 22 for Rogue, 255 for X4 Bar 20 and 0 for VL3600. Blackout clears dimmer and color levels. On the VL3600 the shutter remains open at zero. JDC1 plates in Easy mode have no separate shutter. The output holds established pan, tilt, zoom, focus and stationary optics through blackout. Console input is preview only. It displays movement and lens values, and shows light only for documented steady-open shutter ranges. No pulse or strobe simulation is generated.

The built-in maps leave device control, reset and reserved channels at zero. The Lucius circular selector supports explicit prism macros. The [VL3600](vl3600.md) defaults to midpoint index and uses the documented extended timing defaults. Its selector and drive bytes clear together on bridge disconnect. Other GDTF and Open Fixture Library imports are editable drafts that need their own review. A channel marked **Off** transmits zero, so check the meaning of zero in the correct manual.

Run `npx --no-install vitest run src/studio/__tests__/touring.test.ts` for the local tests. They compare encoded bytes, hold masks and in-memory console previews without opening a bridge or sending to fixtures.
