# Rehearse a show with visual effects

Open [Sky bloom at 00:41](https://eric-rolph.github.io/open-ambilight/?show=effects&at=41) or [jump to the finale](https://eric-rolph.github.io/open-ambilight/?show=effects&at=103). The demo has an independent browser save. Nightfall starts muted. Use the speaker to hear it.

At 00:43 a narrow fan and two spark fountains tighten the picture. The stage takes a short breath before the kick returns at 00:45. Plumes mark the first downbeat and a flame accent answers four beats later. At 01:45 the fountains span the deck. Watch the sky and then the paper falling over the apron.

## Rehearse the lasers

[Control coverage](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=redrocks&panel=coverage) lists virtual lasers by time, highlights intervals above 48 simultaneous sources and opens individual FX clips. **Save report** exports a creative brief. [Compare specialist systems and audience safety requirements](control-coverage.md).

**Playback includes flashing lights.** Open the [first fan](https://eric-rolph.github.io/open-ambilight/walls.html?view=stage&at=32.5), [green liquid sheet](https://eric-rolph.github.io/open-ambilight/walls.html?view=stage&at=46.8), [gold tunnel](https://eric-rolph.github.io/open-ambilight/walls.html?view=stage&at=117.2) or [braided return](https://eric-rolph.github.io/open-ambilight/walls.html?view=stage&at=121.5). These camera studies open paused. Press Play to judge movement. Switch to Balcony to see how the banks cross.

To edit the [concert show](https://eric-rolph.github.io/open-ambilight/?show=nightfall&at=32.5), press **E** and select a laser clip. The FX editor previews the stock demo wall in context. Existing saves retain their own clip choices.

* **Shape** offers Fan, Cone, Sheet, Wave, Burst, Tunnel, Braid and Liquid. Tunnel rotates a rippled ring, Braid pivots two combs through each other and Liquid folds a thin surface into moving bands.
* **Spread** positions the projectors along the row. **Opening** changes the width of each scan independently. **Aim down** adjusts the image vertically. **Ray count** accepts 3–24 rays per source. A sheet keeps most of its light in the surface.
* **Spectrum** spreads hues around the clip swatch. At zero all rays keep the swatch. The studio models bands of colored light, a bright aperture, scattering in haze and the extra light seen along a grazing edge. This is a GPU approximation for design and rehearsal.
* **Phrasing** changes the relationship to the clip’s beats. Flow keeps the sweep continuous. Beat fold gathers and reopens the fan. Chase moves emphasis along the curve. Trade banks passes the emphasis between the inner and outer projectors. Speed scales the sweep. Phrasing stays on the song tempo until you set speed to zero to freeze the image. Air still moves.

Try this editable sequence in **FX assistant**. Preview the draft, compare with Original and use Apply to keep it.

```text
fx add laser drop 6
fx last pattern tunnel
fx last count 2
fx last rays 16
fx last opening 55%
fx last incline 45%
fx last spectrum 38%
fx last phrasing chase
```

## Edit the performance

1. Choose **FX** above the stage or press **E**. The overview shows a waveform for available tracks, lighting cues and effect lanes. Click the ruler to seek. Click a clip to see it in progress. Space plays and pauses. A seekable source follows your preview. Cancel restores its previous position and playback state.
2. Choose a source type, then **Add FX**. Drag a clip to move it or drag either edge to trim. Pick free, beat, four-beat bar or cue snapping. Hold Shift to bypass snapping. Zoom in for short clips. Parallel events get separate rows when their times overlap.
3. Change color, time, fades, brightness, volume, spread, speed, distribution, source count and variation. The same variation and time reproduce the same trajectories. **Place** lets you drag the center on the camera image. Set **Upstage** for depth. **Across** goes left to right and **From top** descends from the grid to the deck. Use **Balcony** or a side view to check the row.
4. Mute, duplicate, remove, undo or redo. **Original** compares the incoming show at the current playhead. **Apply** keeps the edited timeline as a single project change. Escape discards the draft. Export a ZIP if browser storage is full.

The FX clock follows project time, including MIDI timecode. Manual lighting cue holds do not freeze a running effects timeline. Master and blackout affect the preview. The 3D effects and custom meshes require WebGL 2. If unavailable, use the cue sheets and timeline, or retry GPU rendering under the stage.

## Score a song

Choose a music file in Director for an analysis of the whole track. Open FX from the completed score. **Score FX** takes the current musical sections, energy, cue colors and tempo and replaces the draft FX arrangement. Review it before applying. An unclocked live input opens a snapshot of the recorded section through the displayed time. The editor cannot see future drops in that input. Keep the snapshot only if you want to stop recording the Director take.

| Style | Musical approach |
| --- | --- |
| Festival | Laser builds, a suspension before impact, downbeat accents and a wider finale |
| Laser club | Two laser planes answering one another over a plume accent |
| Cinema | Quiet atmospheric layers and occasional warm fountains |
| Winter | Falling snow, rising bubbles and a confetti release |

The in-browser composer uses rules and the available song analysis. When a full analysis is unavailable it reads cue section tags, names, layer colors and levels. Unrecognized sections get a general arrangement. Correct the cue times in Director or on the timeline, then score again. The timing and colors remain editable.

## Ask for a change

With [local Studio and its model running](../STUDIO.md#local-model-setup), open **FX assistant**. Try “Add a teal laser fan at the drop for 4 seconds at 65% intensity.” Preview the draft, select that clip, then ask “Change the selected clip to 50% intensity.” Check the actual commands. Choosing Preview again applies the steps again to your draft. Use Undo before repeating an insertion. You can also use the [Show assistant](show-assistant.md) to propose lighting and effect edits together.

The hosted **FX commands** editor takes steps directly. For example, use these steps with Sky bloom.

```text
fx add laser drop 4
fx last color teal
fx last pattern fan
fx last intensity 65%
fx last count 3
fx last spread 80%
fx last name Tide
```

| Edit | Command |
| --- | --- |
| Arrange a whole timeline | `fx score festival`, `fx score club`, `fx score cinema` or `fx score winter` |
| Add a clip | `fx add KIND START DURATION` |
| Set times in seconds | `fx 1 start 12.5`, `fx last duration 4`, `fx 2 fadein 0.2`, `fx 2 fadeout 1` |
| Shape the row | `fx 3 x 50%`, `fx 3 y 20%`, `fx 3 depth 60%`, `fx 3 count 4` |
| Adjust appearance | `fx last color #65eaff`, `fx last speed 1.2`, `fx last pattern sheet`, `fx 3 seed 216` |
| Set levels | `fx 2 volume 75%`, `fx 2 intensity 60%`, `fx 2 spread 45%` |
| Organize | `fx 2 name Pickup`, `fx 2 duplicate 55`, `fx last mute`, `fx last unmute`, `fx 1 remove`, `fx clear` |

Use the displayed one-based number or `last`. Numbers follow the clip list, so deleting a clip can renumber the rest. Start accepts elapsed seconds, mm:ss, `current` for the selected cue start, or the first matching section among `intro`, `groove`, `build`, `suspense`, `drop`, `breakdown`, `finale` and `outro`. Supported types are `laser`, `flame`, `spark`, `fog`, `haze`, `jet`, `confetti`, `snow`, `bubbles` and `firework`. All types support `fan`, `cone`, `sheet`, `wave` and `burst`. Lasers also support `tunnel`, `braid` and `liquid`.

## What the preview represents

Studio stores up to 2,048 timed effects with 1–32 sources each. Brightness and volume are artistic controls. Volume affects the apparent reach, size or density of the simulated material. These normalized values do not predict physical output, throw, atmospheric concentration, exclusion distances or exposure. The GPU uses scene depth, volumetric integration, analytic particle paths, glow and limited screen-space reflections. Dense simultaneous rows share rendering budgets of eight atmosphere sources, 48 plume or flame sources, 48 laser sources and 64 particle sources. Finer particles are sampled by quality. A source can disappear when the budget is exceeded.

**FX clips have no hardware channel mapping.** Discuss the [CSV, captions, OTIO timeline and MIDI markers](production-exchange.md) with the specialist operator. These are rehearsal references. The separate [manual fog and haze panel](manual-atmosphere.md) is local, opt-in and independent of all clips and AI edits. Studio does not fire pyrotechnics or output laser scanner frames.

Use [Set designer](stage-geometry.md) to add platforms, scenery, static fixture bodies or imported meshes. [Production exchange](production-exchange.md) transfers appearance and fixture channel profiles in Studio JSON. A mesh file alone carries geometry. It does not establish an operational fixture mode.
