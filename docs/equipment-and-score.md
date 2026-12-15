# Equipment and production scoring

Start with [Equipment](https://eric-rolph.github.io/open-ambilight/?show=equipment), [Production score](https://eric-rolph.github.io/open-ambilight/?show=equipment&tab=score) or [Laser design](https://eric-rolph.github.io/open-ambilight/?show=projection&at=24). The first two links share one Nightfall rehearsal. Laser design has its own copy. Each uses a separate autosave from the main concert. In your own show, choose **Equipment & score** or **Laser design** in the project menu.

## Inspect a fixture before scoring

1. Load the rig. **Patch → Profiles** imports a fixture mode. MVR can supply positions and matching profiles. Imported fixtures can be muted. Check the patch and mode before enabling a fixture in your disconnected rehearsal.
2. Open **Patch → Equipment**. Find a fixture by number, group, model or name. A check indicates a mapped control. A dash means that Studio cannot use it dynamically in this mode. A generic eight-channel moving head has pan and tilt but lacks a zoom channel. A white blinder can play intensity patterns without reproducing a color palette.
3. Search the channel map. For an imported GDTF, expand a logical channel to inspect attributes, function starts, physical ranges, dependencies, wheel references and sets where supplied. Geometry instances and cell assignments distinguish repeated elements. The [GDTF 1.2 file format](https://gdtf-beta.com/help/developers/gdtf_1_2/file-format-definition/index.html) explains how these declarations fit together. Studio preserves source notation on multi-byte offsets. A declaration alone cannot enable output.
4. On a spot or moving head, name a rehearsal accessory, enter transmission and optionally specify a fixed beam angle. Inspect the approximate diameter at 10 m. Clear the name to remove it. The visualizer applies these settings to the rendered beam only. An angle overrides animated zoom. These are simplified estimates without calibrated photometry, filter spectra or measured lens curves.
5. Choose **Match preview to patch** to constrain preview poses to mapped axes, optics and zoom ranges. Studio keeps the authored effects for later editing. The checkbox leaves physical output data unchanged. Leave it off for conceptual visualization.
6. **Review JSON** exports the current equipment review. If you open the score tab, it exports the draft instead. **Apply** saves changes in one undo step.

The shared capability list covers enabled units in the selected mode. Manufacturer names and channel labels grant no permissions. Studio inspects the actual output map and the fixture type. A full color mapping needs a complete color set. Red, green and blue on three unrelated cells do not form an RGB emitter. Cells and the incoming pixel feed determine whether a mapped pixel surface can be offered. The AI sees counts by group. A mixed group can have a capability on only some units.

The inspector preserves more GDTF data than the encoder drives. Arbitrary function dependencies, all multi-break modes, nested geometry references, continuous wheel control, individual emitter spectra and automatic accessory identification remain incomplete. Recheck the source manual for each fixture and mode. The [touring mode guide](touring-fixtures.md) describes the tested channel subsets. Repeated manufacturer declarations share a table in native files and autosaves. Reviewed slot assignments remain separate per fixture. Expanded declarations have a 16 MiB budget.

## Score a musical passage

Open **Cues → Production score**. The initial proposal is local and editable. The graph uses one column per cue. Height represents energy and color follows the proposed palette. Select a column or row to inspect its musical evidence, light envelope, motion, width, pixel pattern and virtual accent.

- A decoded file can be analyzed locally. Nightfall also has a stored phrase map. If measurements are unavailable, the panel labels the estimates. A measured attack can supply an accent time inside a cue. The cue boundary is the fallback.
- **Scoring options & AI brief** selects which lanes to apply and which virtual effects are available. By default the virtual inventory comes from existing enabled effects and projector design. Include laser, fog or confetti explicitly for a new virtual setup. This inventory has no device assignments.
- Choose a style and **Redraft** for the browser arrangement. The local Studio launcher also offers **Ask configured AI** using the active model route. Try “Build from deep blue to amber. Keep the verses sparse. Answer the downbeat with a broken geometric pattern and save confetti for the finale.” The model receives the brief, numeric musical summaries, existing cue treatments, group capability counts, selected feed and virtual kit. The production request contains no audio samples. A configured remote route sends these summaries to its provider.
- Each model batch covers up to 16 selected cues with surrounding musical context. The response must include coordinated lighting and visual choices for exactly those cues. An out-of-scope choice rejects the draft. Studio chooses clip boundaries, validates the rig and checks protected tracking.
- Adjusting a row pins it for the current editing session. Uncheck **Keep this row when redrafting** to release it. **Include this cue** controls application. **Undo redraft** restores the previous proposal. Use [Song arc](song-arc.md) locks and [Cue tracking](cue-tracking.md) protection for saved decisions.
- **Apply draft** updates unlocked light arcs, selected pixel feeds and virtual FX as shown. Existing effects of the same type block an overlapping addition. Existing pixel tracks are retained unless **Replace existing pixels** is selected. Replacement covers all tracks of the chosen surface type, including group overrides. Other feeds survive. The video portion generates procedural pixel looks. Imported video edits and media-server transport remain separate in Wall Studio.
- The first new laser clip can supply a shared drawing and formation for newly scored clips. An existing projector design takes precedence. After applying, open **Laser design** for direct edits. Check the result with audio and use **Undo** to restore the previous version.

## Review the virtual projectors

**Projectors** supports up to 32 virtual units with individual positions and phase. Choose a starting formation and drag handles in Front and Plan views. **Artwork** and **Animation** have separate editable paths with up to 24 points each. Selected timeline clips share the design. Unassigned clips retain their procedural patterns. Applying in a show with no laser clips creates a virtual clip. The stage GPU preview uses generic housings and schematic mounting geometry. Neither represents a surveyed hang.

**Review zones** supports up to 24 volumes for audience, performers and crew. Replace the example areas with project-specific data for review. Coordinates are normalized to the venue. Changing the venue can change their real-world dimensions. The warning tests conservative geometric bounds across the motion loop. It can report extra intersections and omits obstructions, reflections, exposure and hardware behavior. Unassigned clips are outside this check. A clear display provides **no safety clearance**.

Export **Review JSON** from Laser design for the geometry, clip associations, missing areas and potential overlaps. Have the appropriate venue and laser specialists review the actual show independently. This workspace sends no physical laser or pyrotechnic commands.

## Rehearse the network and hand off

Open [Universe routing → Network rehearsal](https://eric-rolph.github.io/open-ambilight/?show=routes) to inspect recorded discovery and feedback, look for synchronization gaps and compare priority and source-loss scenarios. The [network guide](show-network.md#rehearse-source-loss-and-inspect-a-capture) gives capture limits and the distinction between a rehearsal and live redundancy.

Production **Review JSON** includes fixture modes, patch diagnostics, musical readings, per-cue decisions, unsupported requests and virtual-effect timing. Inspect names and project metadata before sharing. Use the [production ZIP](production-exchange.md) to transfer the editable show. A show review and an offline network drill cannot establish venue readiness.

## Repeat the offline checks

Run a built preview on loopback port 5284 with Python Playwright and Chrome. These scripts use isolated muted browsers.

```powershell
python scripts/smoke_equipment.py
python scripts/smoke_projection.py
python scripts/smoke_network_rehearsal.py
```
