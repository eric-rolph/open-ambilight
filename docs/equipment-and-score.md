# Equipment and production scoring

Start with [Equipment](https://eric-rolph.github.io/open-ambilight/?show=equipment), [Production score](https://eric-rolph.github.io/open-ambilight/?show=equipment&tab=score) or [Laser design](https://eric-rolph.github.io/open-ambilight/?show=projection&at=24). Equipment, Production score and [Rig fit](https://eric-rolph.github.io/open-ambilight/?show=equipment&tab=review) share one Nightfall rehearsal. Laser design has its own copy. Each uses a separate autosave from the main concert. In your own show, choose **Equipment & score** or **Laser design** in the project menu.

## Inspect a fixture before scoring

1. Load the rig. **Patch → Profiles** imports a fixture mode. MVR can supply positions and matching profiles. Imported fixtures can be muted. Check the patch and mode before enabling a fixture in your disconnected rehearsal.
2. Open **Patch → Equipment**. Find a fixture by number, group, model or name. A check indicates a mapped control. A dash means that Studio cannot use it dynamically in this mode. A generic eight-channel moving head has pan and tilt but lacks a zoom channel. A white blinder can play intensity patterns without reproducing a color palette.
3. Search the channel map. For an imported GDTF, expand a logical channel to inspect attributes, inclusive function and channel-set ranges, physical endpoints, dependencies, timing, wheel slots and filters where supplied. Search for a named slot or a cell number. The inspector converts GDTF values to the selected channel width. For a 16-bit channel, `128/1` mirrors to 32896 and `128/1s` shifts to 32768. Conditional or overlapping declarations retain source notation and a review message. Geometry instances and cell assignments distinguish repeated elements. The [GDTF 1.2 file format](https://gdtf-beta.com/help/developers/gdtf_1_2/file-format-definition/index.html) explains how these declarations fit together. Studio preserves source notation on multi-byte offsets. A declaration alone cannot enable output.
4. On a spot or moving head, name a rehearsal accessory, enter transmission and optionally specify a fixed beam angle. Inspect the approximate diameter at 10 m. Clear the name to remove it. The visualizer applies these settings to the rendered beam only. A fixed accessory angle overrides animated zoom. For a single-emitter head, open [Photometry](photometry.md) to fit open-white measurements, compare throw estimates and preview the measured response.
5. Choose **Match preview to patch** to constrain preview poses to mapped axes, optics and zoom ranges. Studio keeps the authored effects for later editing. The checkbox leaves physical output data unchanged. Leave it off for conceptual visualization.
6. **Review JSON** exports the version on the active tab. **Apply equipment only** leaves out the Production score draft. If you edited that draft, you can return to it and apply both in one undo step. When starting from Show Director, **Keep Director + equipment** also keeps the Director cues.

The shared capability list covers enabled units in the selected mode. Manufacturer names and channel labels grant no permissions. Studio inspects the actual output map and the fixture type. A full color mapping needs a complete color set. Red, green and blue on three unrelated cells do not form an RGB emitter. Cells and the incoming pixel feed determine whether a mapped pixel surface can be offered. The AI sees counts by group. A mixed group can have a capability on only some units.

The inspector preserves more GDTF data than the encoder drives. See [independent breaks and geometry references](gdtf-breaks.md) for the supported cases. Arbitrary function dependencies, continuous wheel control, individual emitter spectra and automatic accessory identification remain incomplete. Recheck the source manual for each fixture and mode. The [touring mode guide](touring-fixtures.md) describes the tested channel subsets. Repeated manufacturer declarations share a table in native files and autosaves. Reviewed slot assignments remain separate per fixture. Expanded declarations have a 16 MiB budget.

## Check what a light can actually play

Open [Rig fit](https://eric-rolph.github.io/open-ambilight/?show=equipment&tab=review) or search for **Check rig fit**. It starts with the current show. You can also open it on a Show Director draft, or select **Review layer limits** from an individual Production score cue. Reviewing a show never creates a draft. Opening Production score starts one.

1. Choose **Next with limits**. Pick a layer and read why the requested look may differ on the rig. A color bar can play its colors even if it lacks the requested motor. The count covers enabled layer requests before tracking, fades and other playbacks. An empty list leaves untested hardware behavior unknown.
2. Choose an affected fixture. **Trace channels** finds all its patched addresses. **See equipment** opens the actual fixture mode. If you opened the saved show without pending edits, **Edit layer in Design** selects the source layer. With a draft open, return to **Production score** to adjust it without discarding the draft.
3. Check **Output at playhead**. A Director draft compares against Studio. A proposed production score compares against the version you started from, including a Director draft. Lead-ins follow the cue at the sampled time. Step by 25 ms, select a row and check coarse and fine bytes. Use **All patched channels** to include unchanged values. Search by address, fixture number, name or function. The arrows and Enter select a channel.
4. **Export CSV** includes all matches across pages, up to 100,000 rows. Use **Review JSON** for the fixture table and per-cue limits. Fixture numbers and layer positions are one-based in that report. Use the fixture ID to follow a unit across revisions. The call is the show’s cue number, while row numbers refer to list order.

The channel comparison uses a deterministic seek and the same musical input for both versions. Stored aim is used for simulated house movements. No data is sent to equipment. Motor history, external inputs and live executor gestures require separate rehearsal. For frame timing and fault simulation use the [touring rig lab](touring-lab.md).

## Direct a show by example

In the [400-fixture rehearsal](https://eric-rolph.github.io/open-ambilight/?show=equipment&tab=score), select **07 · Open water**. The draft recognizes four related entrances in the saved Nightfall map. The stock cinematic treatment recalls the first palette on cues 12, 23 and 28. It varies the wall pattern, the prism shape and the beam width. This is an editable draft. Nothing changes in the project until **Apply draft**.

1. Compare **Original** and **Proposed** at the same playhead. **Lead-in** plays the preceding four beats into the cue. **Accent** jumps to the proposed FX time. Sound starts muted. Enable the speaker for a decoded recording, then play. The independent transport leaves the main clock and output connections alone. Strip-only rigs and browsers without WebGL show sampled RGB rows.
2. For a precise edit, enter `Impacts glacier strike. Impacts wall facets ember 45%. Impacts optical halo.` and press **Edit by text**. These are local commands. Use the question mark for more examples. One invalid sentence rejects the complete edit. **Undo redraft** returns to the previous proposal.
3. To teach by example, start with the initial draft. Set the palette on cue 7 to Jade. Leave **Whole song** selected and press **Learn from edits**. Inspect the three returning entrances and their source cue. Only changed parameters vote. Studio considers up to three edited examples per parameter with a matching musical role, compatible energy and timbre. It requires a 60% weighted majority for categorical changes and caps relative shifts at 20 points. It leaves unrelated cues alone. The examples live only in this editor session. No training service is involved.
4. To reshape just the returns, pin cue 7, choose **Linked cues**, change the arrangement and redraft. The selector limits the next operation. **Include this cue** and the lane checkboxes govern what gets applied. A scope change does not remove previously drafted material. Use **None** and check only the cues you intend to apply for a surgical edit.
5. If review notes appear, inspect each affected cue. **Refine draft** can thin overlapping virtual accents, preserve space before an impact and lower a weak lead-in. It prioritizes impacts, checks eight-beat spacing and budgets roughly one added accent per 48 beats. Those are creative defaults. Review also reports optical requests that could not be programmed. It cannot qualify real-world effects. Existing clips, locked rows, pins and rows outside the chosen scope stay unchanged.

## Reuse a look across songs

Try this in [Production score](https://eric-rolph.github.io/open-ambilight/?show=equipment&tab=score). Set cue 7 to Jade. The edit pins that cue. **Learn from edits** uses it for this session. For a reusable example, open **Artist profiles**, type a name, choose **New**, check the pinned edits and press **Add selected edits**. Select an example to inspect the musical measurements and correct the preferences. **Update example** changes your working copy. **Save profile** stores it in this browser.

In another production, choose the scope in the score editor first. Select a saved profile and press **Compare**. The two strips show energy as height and palette as color. Dimmed cues are outside the editable scope. The list shows which examples contributed, the old and new values and the strength of each match. Expand unchanged cues to inspect skipped moments. Uncheck any change you want to leave out. **Compare stage** previews your selection at the same instant in both versions.

**Use in score** updates the draft only. Use **Undo redraft** to compare another artist from the same starting point. **Apply draft** commits one undoable change to the project. Saving or deleting a profile never alters a show. Each visit starts without a selected profile.

- Examples can carry level, palette, envelope, motion, width, optical intent, pixel level, screen pattern and backing palette. Relative changes are limited to 20 points. Save the actual project or a direction file separately for cue timings, fixture choices, specific animations and simulated effects.
- Matching uses musical role and similar energy, tone, bass, air, attacks, buildup and contrast. Live examples stay separate from recorded examples. Each field needs 60% weighted agreement among the closest examples, including ties. The score measures similarity and agreement. A 90/100 match does not predict approval.
- Keep up to 16 profiles, each with 48 examples. **Export** makes a portable JSON file without the name or recording. **Import** opens a new working copy. Give it a distinct name to save it. The trash button and **Confirm delete** remove a saved profile. A deleted browser profile cannot retract a file or a previous share.
- An [MCP assistant](studio-mcp.md#reuse-artist-preferences) can reuse a profile for the current shared snapshot. It receives no library access.

## Carry the same direction across rigs

Under **Scoring options & portable direction**, **Save direction** writes a versioned `open-ambilight.direction/1` JSON file of proposed creative choices. The file leaves out fixture IDs, addresses, prompts, project geometry and device settings. It is distinct from a **Review JSON** report, which documents compiled decisions and can include project metadata.

Open the same cue timeline on the receiving rig, select its pixel feed and virtual inventory, then **Load direction**. Duration, cue count and cue times must match. Check the song identity yourself. Loading compares timing, not an audio fingerprint. A missing motor or color control limits its parameter. When an explicit screen look is absent, a missing fan, halo or gobo can become chevrons, orbit or facets on an available feed. Explicit screen art takes priority. The selected cue reports substitutions and omissions. Review before applying, particularly when only a subset of a mixed rig supports the requested feature.

Only enumerated wheel positions and mapped drives in reviewed profiles can receive optical edits. Each move is scoped to its cue with restoration where required. Marked or playback-owned heads are conservatively reserved, held instructions survive, and the compiler skips requests that need an unwritable restore. Moving a direction file cannot create a manufacturer mapping. Keep the full show and original direction file for future transfers.

## Score a musical passage

Open **Cues → Production score**. The initial proposal is local and editable. The graph uses one column per cue. Height represents energy and color follows the proposed palette. Select a column or row to inspect its musical evidence, light envelope, motion, width, pixel pattern and virtual accent.

- A decoded file can be analyzed locally. Nightfall also has a stored phrase map. If measurements are unavailable, the panel labels the estimates. A measured attack can supply an accent time inside a cue. The cue boundary is the fallback.
- **Scoring options & portable direction** selects which lanes to apply and which virtual effects are available. By default the virtual inventory comes from existing enabled effects and projector design. Include laser, fog or confetti explicitly for a new virtual setup. This inventory has no device assignments.
- Choose a style and **Redraft** for the browser arrangement. The local Studio launcher also offers **Ask configured AI** using the active model route. Try “Build from deep blue to amber. Keep the verses sparse. Answer the downbeat with a broken geometric pattern and save confetti for the finale.” The model receives the brief, numeric musical summaries, existing cue treatments, group capability counts, selected feed and virtual kit. For a model-specific optical instruction, include a separate sentence such as “Cue 7 optical halo.” A natural-language brief can reshape all enabled lanes within the selected scope. Use **Edit by text** when only named parameters should change. The production request contains no audio samples. A configured remote route sends these summaries to its provider.
- Each model batch covers up to 16 selected cues with surrounding musical context. The response must include coordinated lighting and visual choices for exactly those cues. An out-of-scope choice rejects the draft. Studio chooses clip boundaries, validates the rig and checks protected tracking.
- Adjusting a row pins it for the current editing session. Uncheck **Keep this row when redrafting** to release it. **Include this cue** controls application. **Undo redraft** restores the previous proposal. Use [Song arc](song-arc.md) locks and [Cue tracking](cue-tracking.md) protection for saved decisions.
- **Apply draft** updates unlocked light arcs, tracked optics, selected pixel feeds and virtual FX as shown. Existing effects of the same type block an overlapping addition. Existing pixel tracks are retained unless **Replace existing pixels** is selected. Replacement covers all tracks of the chosen surface type, including group overrides. Other feeds survive. The video portion generates procedural pixel looks. Imported video edits and media-server transport remain separate in Wall Studio.
- The first new laser clip can supply a shared drawing and formation for newly scored clips. An existing projector design takes precedence. After applying, open **Laser design** for direct edits. Check the result with audio and use **Undo** to restore the previous version.

## Review the virtual projectors

**Projectors** supports up to 32 virtual units with individual positions and phase. Choose a starting formation and drag handles in Front and Plan views. **Artwork** and **Animation** have separate editable paths with up to 24 points each. Selected timeline clips share the design. Unassigned clips retain their procedural patterns. Applying in a show with no laser clips creates a virtual clip. The stage GPU preview uses generic housings and schematic mounting geometry. Neither represents a surveyed hang.

**Review zones** supports up to 24 volumes for audience, performers and crew. Replace the example areas with project-specific data for review. Coordinates are normalized to the venue. Changing the venue can change their real-world dimensions. The warning tests conservative geometric bounds across the motion loop. It can report extra intersections and omits obstructions, reflections, exposure and hardware behavior. Unassigned clips are outside this check. A clear display provides **no safety clearance**.

Export **Review JSON** from Laser design for the geometry, clip associations, missing areas and potential overlaps. Have the appropriate venue and laser specialists review the actual show independently. This workspace sends no physical laser or pyrotechnic commands.

## Rehearse the network and hand off

Open [Universe routing → Network rehearsal](https://eric-rolph.github.io/open-ambilight/?show=routes) to inspect recorded discovery and feedback, look for synchronization gaps and compare priority and source-loss scenarios. The [network guide](show-network.md#rehearse-source-loss-and-inspect-a-capture) gives capture limits and the distinction between a rehearsal and live redundancy.

Production **Review JSON** includes fixture modes, patch diagnostics, musical readings, per-cue decisions, unsupported requests and virtual-effect timing. Inspect names and project metadata before sharing. Use the [production ZIP](production-exchange.md) to transfer the editable show. A show review and an offline network drill cannot establish venue readiness.

## Design context

[SoundSwitch](https://www.soundswitch.com/software) describes music-section-aware automatic scripting. The [grandMA3 recipe editor](https://help2.malighting.com/grandMA3/2.5/HTML/recipe-sheet.html) documents reusable combinations of selection and values. [Zhao and colleagues](https://arxiv.org/abs/2506.01482) examine the relationship between rules and generative lighting design. Studio combines a song-wide plan, optional structured model choices, human examples and a separate equipment compiler. These references inform the design. They do not establish product parity or a comparative performance result.

## Repeat the offline checks

After `npm run build`, run `python scripts/smoke_direction.py` with Chrome and Python Playwright. The script hosts its own build on port 5191. Close an existing launcher first. For a real, optional local-model test, load `qwen2.5-3b-instruct` in LM Studio with a 16,384-token context, start its local server on port 1234 and run `python scripts/smoke_direction.py --local-model`. The test starts a temporary local director on 5193 and uses a fresh browser session. The smaller `python scripts/check_production_direction.py --model qwen2.5-3b-instruct` probe checks a synthetic three-cue passage through in-memory DMX encoding. Neither test calls physical gateways.

Run a built preview on loopback port 5284 with Python Playwright and Chrome. These scripts use isolated muted browsers.

```powershell
python scripts/smoke_equipment.py
python scripts/smoke_projection.py
python scripts/smoke_network_rehearsal.py
```
