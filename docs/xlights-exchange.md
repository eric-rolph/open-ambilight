# xLights timing tracks

Use a UTF-8, fixed-point xLights `.xsq` sequence as a template. Studio reads regular single-layer [timing tracks](https://manual.xlights.org/xlights/chapters/chapter-four-sequencer/timing-tracks) and writes a new one in a copy of the same sequence. Timing marks are guides. Existing model effects, palettes, audio references and channel layouts stay in the template. For playback samples, use the separate [FSEQ rehearsal](fseq-rehearsal.md) to open a rendered sequence, inspect channels or render an original Studio show.

## Move cue boundaries in xLights

1. Choose a sequence with the same music and starting point as the Studio show. Its duration must be at least as long. Check the [sequence timing](https://manual.xlights.org/xlights/chapters/chapter-five-menus/file/sequence-settings) in milliseconds.
2. Save a copy with the Studio cue starts. In the Master View look for **Open Ambilight cues**. If a track already uses that name, the new track gets a numeric suffix. Original tracks are never replaced.
3. Edit the timing boundaries and save in xLights. Keep the first start at zero. Use one non-overlapping mark per cue and keep their starts inside the show. Do not split or remove marks.
4. Review that track in Studio. Timing marks are matched by order, irrespective of labels. Confirm the proposed starts. Cue IDs, names, fixture tracking, trigger rules, movement and fade lengths stay attached to the original cues. Effects on independent timelines do not move. Check any long fades and coordinated effects before playback.

The writer rounds boundaries to the sequence frame interval. A final boundary uses the last available whole frame if necessary. Starts that collapse onto the same frame stop the exchange. Import reads absolute milliseconds from zero with no stretching. The reader supports one XML sequence up to 16 MiB with an integer frame interval. Multi-layer lyric tracks and fixed grids are omitted from the list. Source media is never opened by this converter.

## Rehearsal evidence

Run `npx vitest run src/studio/__tests__/xlightsExchange.test.ts`. With [Google's Northbound Gradient sequence](https://github.com/google/kir-holiday-lights/blob/032794d621093fcc188cc42d3bb77ea62db62314/xlights/Northbound%20Gradient.xsq) as an external template, all 32 Nightfall cue starts fit its 25 ms frame grid. The largest start shift was 12.435 ms. Python's XML reader verified contiguous timings and the unchanged original XML tree after removing the two inserted nodes. Six timing tracks from a [Tesla example](https://github.com/teslamotors/light-show/blob/9f949512146d881b6eb66d042b22ee3f9e115afb/examples/lightshow_example_3_The_Arrival_5_Car/Car%20%231/LightShow/lightshow.xsq) supplied 548 marks across six matching cue lists. The examples were tested locally and are not redistributed. Native xLights reload remains unverified.

## Check the returned sequence

In **Native projects**, compare the copy you sent with the XSQ saved by xLights. Studio compares start and end times by track and mark number. A changed label appears as a separate setting. Display and effect entries, their order and remaining XML settings are checked separately so an added cue track does not hide a change to an existing model. A model entry is identified by its ordinal among the other elements. Reordering those entries can change several records. Check the render and external assets in the xLights show folder.
