# Red Rocks lighting studies

[Try Nightfall from row 36](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=redrocks&row=36&seat=94&eye=standing&crowd=seated&at=32) · [Explore the bowl](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=redrocks&house=bowl&crowd=seated&at=32) · [See the house and tour plots and estimated geometry](venue-studies.md)

[Watch the 400-fixture finale](https://eric-rolph.github.io/open-ambilight/?show=festival&at=99) · [Try the Classic designer](https://eric-rolph.github.io/open-ambilight-classic/?show=waves&at=41#designer) · [Read the fixture charts](touring-fixtures.md)

These three studies translate production interviews, equipment lists and stage photographs into editable shows. They share a 34 × 14 × 20 m working volume. The volume, trims, deployment angles, levels, circuit labels, patch order and cues are our design choices. The original console files, surveyed venue geometry, support loads and venue network assignments are unknown. Inventory counts cover the reported fixture families only. Each show represents one approach to a touring rig.

## What to watch

**Linear waves** · [Watch the build turn white](https://eric-rolph.github.io/open-ambilight/?show=waves&at=41) · [Open Classic](https://eric-rolph.github.io/open-ambilight-classic/?show=waves&at=41#designer)

For Black Coffee in 2024, Brown Note Productions supplied 120 GLP impression X4 Bar 20 units and 12 JDC1s. James Dutton of High Scream designed the set and Chris Thoms operated the lighting. The [manufacturer's photo gallery](https://glp.de/en/news/news-stories/glp-impression-x4-bars-and-jdc1-project-black-coffee-to-dance-music-enthusiasts-at-red-rocks-amphitheatre) shows upright bars behind the artist, dark seams between tiers and red and white looks. The [production account](https://www.usitt.org/news/brown-note-productions-and-high-scream-join-forces-red-rocks-amphitheater) explains the importance of trim to spectators looking down on the stage.

Our six rows of 20 bars fold in toward the center. Turning a bar upright changes how its single motor moves the sheet. The long edge stays vertical while the sheet sweeps horizontally. Each cell carries its own color. Look down the rows from **House right**, then pick **Front view** to see the symmetry. At 30 seconds the color contracts to reds. At 45 seconds the rows open in cool white with a warm accent. Compare the quieter 75-second receding wave with the 105-second full release. The red and white contrast comes from the photos. The timing follows the Nightfall rehearsal track.

**Sandstone** · [Watch the layered profiles](https://eric-rolph.github.io/open-ambilight/?show=sandstone&at=44) · [Open Classic](https://eric-rolph.github.io/open-ambilight-classic/?show=sandstone&at=44#designer)

André Petrus described using 88 Ayrton Rivale units across three truss depths, low side positions, key, backlight and an upstage ground row for Brandi Carlile in 2025. He left the upstage view open so the rock could carry color. See the [designer interview in Live Design](https://www.livedesignonline.com/news/ayrton-rivale-light-red-rocks-amphitheatre-three-nights-brandi-carlile-concert).

We distributed 48 units on three overhead lines, 20 toward the sandstone, 12 low on the sides and eight as front specials. The keys stay warm while the backlight answers the moving fan. Solo the footlights to see the texture without the aerial layers. Turn haze off to see how the look survives when the visible shafts disappear.

**Profile texture** · [Watch the pattern change](https://eric-rolph.github.io/open-ambilight/?show=breakup&at=24) · [Open Classic](https://eric-rolph.github.io/open-ambilight-classic/?show=breakup&at=24#designer)

For [Lainey Wilson's September 2023 show](https://www.redrocksonline.com/events/lainey-wilson-479779/), Mitch Mueller described 32 VL3600 Profile IPs as keys, front and overhead coverage. He combined patterned breakup with large movements and used the framing system to isolate performers. See the [Vari-Lite production report](https://www.vari-lite.com/global/news/touring/lainey-wilson).

We hold eight keys and split the other 24 into texture and overhead banks. Compare the slow pendulum with the scissors movement, then switch from a pattern to an open beam. The simulated breakup is a generic texture. It does not reproduce the VL3600 wheel or its framing system.

## Program a look

1. In **Studio → New show**, pick a study and a fixture package. Generic preview opens with simple RGB cells or eight-channel heads. Every link above has separate local storage for the example. Export important edits before replacing a show.
2. In **Design**, choose a cue and layer, then **Movement & optics**. Change **Path**, **Travel**, **Phase**, **Beam angle** or **Pattern**. **Hold focus** uses the rig or recorded cue position. **Marquee chase** and **Twin tracers** run along each strip. **Color blocks**, **Tilt curtain** and **Warm crowd swell** work across the plot.
3. The seven **House** paths are preview choreography. Opening fan expands a mirror pair, Scissors crosses it, Side sweep moves a bank together, Zipper separates alternate heads, Searchlights spreads the phases, Tilt wave travels along a row and Fly out releases the fan from the center. Watch from **Audience** and a house side. The two perspectives reveal different gaps and overlaps.
4. The music director uses the available groups, the song section and its repeat count. Compare the first build with the second at 90 seconds in the [festival demo](https://eric-rolph.github.io/open-ambilight/?show=festival&at=90). During breaks, pay attention to how much space goes dark. Use **Live** to play a different effect or path over the current cue.
5. In **Classic → 3D designer**, choose a layout and use **Moving lights** for a temporary override. **Follow show** restores the running cues. Choose **Audience** from **Camera**. The direct study links start a silent beat with seven editable cues. **Music director → Edit** changes movement, travel, phase and lens per layer. Attach your own song to retime the cues or choose a new input to generate a fresh show. Classic streams the primary strip. Its fixture patch is for planning.

## From visualization to a physical patch

| Study | Factory package choices in Studio | How these differ from the original show |
| --- | --- | --- |
| Linear waves | 120 GLP X4 Bar 20 SPix or SPixH units with 12 GLP JDC1 Easy units or 12 STRIKE Array 4 units | JDC1 Easy uses one RGBW zone with a shared tilt and the center beam off. STRIKE is a substitute with four white intensities. The generic preview uses 12 color cells per panel. |
| Sandstone | 88 Ayrton Rivale Profile Standard or Extended units | The model matches the reported family. We chose the mode, positions, orientation and addresses. |
| Profile texture | 32 Vari-Lite VL3600 Profile IP 49 or 54 channel units or 32 Elation Proteus Lucius Standard or Extended units | The [VL3600](vl3600.md) offers stationary gobo positions. Framing blades stay at zero. The optional Lucius mapping is for a different fixture. |

The stage studies start in preview. The fixture package shows its DMX universe and channel count before you create the show. To set a JDC1 motor angle, select the fixture and change **Rig tilt**. This applies to the whole show. Manufacturer packages created in **New show** have enabled fixtures for simulation. **Patch → Profiles** supports individual or batch swaps, including a Rogue R2X Wash, and importing GDTF or Open Fixture Library drafts. Review each footprint and the actual firmware and mode against the [channel references](touring-fixtures.md). Check address conflicts and all motor, lens and fixed channel settings. The desktop local output workflow requires an explicit review before connecting a factory-mode patch. GitHub Pages is for design and rehearsal.

A **House** path holds the recorded or base pan and tilt in the physical stream. A separate simulated drive keeps preview momentum out of the output, including through fades. Intensity, color and supported lens channels still follow the cue. Other movement paths and focus changes can drive real motors. Visual focus, relative angles and blackout do not establish a safe beam path. Use measured fixture orientations and venue-specific limits, and have a qualified operator verify the patch and throw before bringing up real equipment. No physical fixtures, fixture macros, laser control, pyrotechnics or haze machines were operated during testing.


## Make a cue your own

1. Open **Design → Refine**, **Cues → Refine** or **Refine & keep** in Show Director. For the first pass, target a single layer and cue. For a recurring look, select a musical section and a matching group of fixtures.
2. Try “Teal and amber. 20% dimmer, half speed, 6° beams, fade 1.5s.” Select **Review changes**. Compare **Original** and **Proposed** on the stage and inspect the changes for each cue. Uncheck **Cue fade** if the existing cut should stay on the downbeat.
3. Choose **Apply**. Use Undo or Redo for the whole revision. For one-off exceptions, edit the layer by hand. Save the show to keep a separate version.
4. On GitHub Pages, quick commands use a limited vocabulary in the browser. The Windows launcher with the local director lets a model interpret a brief. Both routes support palettes, effects, movement, speed, travel, phase, spread, intensity, audio response, blend, gobo, zoom and cue fade. Neither can change wiring, bypass review or connect output. In Classic see [Open Ambilight Classic](https://github.com/eric-rolph/open-ambilight-classic).

## Operator assessment

**Ready for a design rehearsal.** Inspect lines of sight from both sides and the audience. Check each layer solo and then in combination. Compare a low-energy verse, a build, the first drop and the final release with your own music. The rehearsal soundtrack and inferred song sections are starting points. Confirm critical hits against the actual performance timeline.

**Before handoff**, run **Show check** in Studio from the project menu, Patch or Live. It groups blocking issues, review items and notes. Open the relevant cue or patch while disconnected, correct the issue and rerun the check. Export the full text report alongside the show and CSV. It inspects programmed data including missing targets, masks, stale addresses, audio dependencies and fades. It cannot see a cable fault or verify what a fixture did.

**Before a headline show**, compare the patch and mode sheets to the actual inventory. The factory profiles implement selected controls. Some channels hold fixed values. Resolve substitutions, measure focus, test fixture response and shutdown behavior in isolation, and rehearse clock loss, loss of network, backup control and recovery with the venue team. A simulator pass leaves those tests open. This build has no verified venue sign-off or hardware failover result.
