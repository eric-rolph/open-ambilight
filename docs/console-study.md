# How a lighting plot becomes a show

**The essential distinction is ownership.** A rigger moves a pipe, a programmer updates the focus, and an operator presses GO. These actions affect the same light. The software needs to know which person or process may change each value, what should follow it and how to undo it. AI edits need the same discipline.

This study uses installed Vectorworks 2027 (32.2.0, build 893273) and grandMA3 onPC 2.5.1.1 resources, vendor documentation, eight Vision MVRs, one MA demo MVR and five ETC demo archives. It describes observable behavior and file structures. It makes no claim about private implementation code. The local ETC installer and demo files were available. An installed Eos executable could not be independently verified.

All measurements below were made offline. The [Nightfall test](mvr-interoperability.md#spotlight-return) includes a Vectorworks Spotlight MVR import, a native VWX save and reopen, and an MVR export from that drawing. [Native project checks](native-projects.md#recorded-checks) also cover grandMA3 sequence reloads and REAPER transport. Eos and TouchDesigner editor reloads, live output, photometry and structural suitability remain unverified. The demo archives and installed product resources are excluded from the distribution. See the [independent design and interoperability guide](independent-design.md) for source boundaries and sharing options.

## Follow one fixture

| Question | Authoritative data | Failure to guard against |
| --- | --- | --- |
| Which physical unit? | Persistent instance UUID, separate from type and displayed numbers | A renumbered unit silently inherits another unit’s cues |
| Where is it? | Parent world matrix × local mount transform | Applying the parent twice, or moving all lights when the deck datum shifts |
| Where does it aim? | Calibrated pivot, fixture basis, pan/tilt convention and focus target | A plausible head drawn at the clamp with the wrong optical origin |
| What does DMX mean? | Exact profile, mode, address, break and channel functions | Recognizing a footprint while assigning unintended semantics |
| What is stored? | Explicit moves, references, timing and tracking boundaries | Baking a temporary look into every subsequent cue |
| Who controls it now? | Active playbacks, programmer, override and release state | The stage jumps when a temporary fader is released |
| What leaves the system? | Resolved attributes, encoder, universe route and output state | Treating a valid preview as proof of a verified hardware patch |

## Vectorworks Spotlight

**Definition and instance.** A reusable symbol has 2D drafting and 3D representation. Its [3D construction](https://app-help.vectorworks.net/2027/eng/VW2027_Guide/LightingDesign2/Workflow_Creating_lighting_device_symbol_definitions.htm) separates base, yoke, body, lens and rotation locus. An instance adds placement and plot fields. The local lighting instrument catalogue indexed 12,619 resources across 364 files, including 8,919 symbol records and 8,700 distinct symbol names. This is a catalogue count including accessories. It cannot be used as a count of available DMX modes.

**A real identity collision.** The [Awards Show](https://university.vectorworks.net/mod/page/view.php?id=7386) instrument schedule and hookup agreed on all 228 rows across 29 positions. Two distinct fixtures shared the same position and unit number while using different channels and DMX addresses. Matching by position and unit would silently lose one. [MVR export](https://app-help.vectorworks.net/2027/eng/VW2027_Guide/Export/Exporting_MVR_files.htm) maps Channel to FixtureID and MA FID. Unit Number travels separately, as does the address. Studio matches UUIDs for coordinate revisions.

**Fixture libraries.** Studio parsed eight modes from seven installed GDTF archives. The four generic lights passed profile validation with widths 3, 6, 4 and 1. The three-channel glow texture also passed as RGB, losing its material target. The two camera modes (11 and 18 slots) and the 15-slot transform failed light validation. This is useful evidence for separate camera, material and [object transform tracks](https://app-help.vectorworks.net/2027/eng/VW2027_Guide/EventDesign2/PSN_and_DMX_transforms_for_scene_objects.htm). Keep channels that lack a verified meaning unassigned.

**Exchange.** Vectorworks [offers data, geometry or both](https://app-help.vectorworks.net/2027/eng/VW2027_Guide/Import/Importing_MVR.htm) and review of updates to existing objects. Studio now lets the user select scenery classes within layers, review the resulting plot and decide whether to retain the local set. There is no native VWX editor, drawing-sheet system or structural calculation engine here.

## grandMA3

**Programming is a temporary state.** In the [programmer](https://help.malighting.com/grandMA3/2.5/HTML/operate_programmer.html), selection, visible values and what a Store operation can capture are distinct. Clear can deselect fixtures, then deactivate values, then remove them. The first two operations can leave the visible stage unchanged. A test based only on screenshots misses whether the next Store is empty.

**Data is reusable.** [Recipes](https://help.malighting.com/grandMA3/2.5/HTML/recipes.html) retain selection, preset, distribution and timing inputs. Cooking generates cue-part values. Merge and overwrite have different consequences for hand edits. [Executor assignments](https://help.malighting.com/grandMA3/2.5/HTML/executor_assign.html) let an operator address a playback object from a control. In Studio, [executors](../src/studio/executors.ts) currently embed cue steps. A shared sequence, two independently assigned controls and a reliable ownership trace remain important gaps.

**A test for the AI director.** Ask for an alternating cyan fan across the back truss on every second beat, then manually warm fixture 101 and add two heads. Recompute the fan. A good review should show order, phase, grouping, added heads and any conflict at 101. Merge should preserve the hand edit. Overwrite should identify the exact values it would replace. Undo should recover both the recipe and its generated values. Current editable layers and palette links cover only part of this test.

## ETC Eos consoles and Augment3d visualization

**Tracking and control are separate.** [Eos tracking, Block and Assert](https://www.etcconnect.com/WebDocs/Controls/EosFamilyOnlineHelp/en/Content/04_System_Basics/Important_Concepts.htm) distinguish a barrier to upstream edits from reclaiming an attribute during playback. For example, set a dimmer to 40% in cue 1, change only color in cue 2 and leave intensity untouched in cue 3. Edit cue 2 to 70%. With tracking, cue 3 inherits 70%. A Cue Only edit preserves 40% in cue 3. [MA's Cue Only behavior](https://help.malighting.com/grandMA3/2.5/HTML/cue_tracking_cue-only.html) also protects the next cue or part. [Studio’s tracking rehearsal](cue-tracking.md) covers level, RGB, position, zoom, gobos and individual cells. Each lane exposes its source cue, owner and protection. Block stops an upstream edit. [Tracked playbacks](live-playbacks.md#track-individual-attributes) can assert the active step’s values. See the [verification limits](tracking-verification.md).

**Scene and console identity.** Read-only inspection of [four ETC demo venues](https://www.etcconnect.com/Products/Consoles/Eos-Consoles/Augment3d-Demo-Files.aspx) and [Light Lab](https://www.etcconnect.com/Products/Consoles/Eos-Consoles/Eos-for-Educators/Augment3d-Light-Lab.aspx) found 352 placements in the embedded Augment3d scenes. All placement UIDs appeared in the scene trees. Console channel, placement ID and shared fixture definition were distinct. These older examples describe their own saved scenes. They do not establish a current ESF3D specification or certify the active console patch.

| Reference | Scene entries | PDF channels | Finding |
| --- | ---: | ---: | --- |
| Concert | 36 | 36 | Channel sets agree. Sixteen SolaFrame 750s, sixteen ColorSource PARs and four dimmers |
| Fashion Show | 86 | 36 | Supplied paperwork names Concert and matches its channel set. The runway scene includes 50 linear fixtures |
| Light Lab | 23 | — | Includes two scenic elements on channels 101 and 102 |
| Proscenium | 133 | 143 | Ten additional paper channels, 39–40, 77–80 and 87–90 |
| Theatre in the round | 74 | 75 | Paper-only channel 109. Four types referenced without an embedded Fixture.json |

**Aiming accuracy.** In the sample scenes, the hanging point and the stored fixture center were at different elevations. The offset varied by fixture type. Neither value alone locates the aiming pivot. The renderer, aiming solver and fixture drawing should share a transform from the hanger to the pivot, then the moving head and lens. [Studio's hanger](../src/studio/hanging.ts) and [generic emitter model](../src/studio/gpu/emitters.ts) leave this calibration work open.

Each sample stored four reference points. [Fixture Position Estimation](https://www.etcconnect.com/WebDocs/Controls/EosFamilyOnlineHelp/en/Content/19_Augment3d/03_Fixtures_in_Augment3d/FPE/Fixture_Position_Estimation_%28FPE%29.htm) pairs four or more known stage coordinates with focus palettes to estimate a fixture's pose. A camera-to-floor mapping solves a different problem. Verify a pose on independent targets and report the error in metres. For moving existing lights, [ETC's XYZ-only import and scenery merge](https://www.etcconnect.com/webdocs/Controls/EosFamilyOnlineHelp/en/Content/19_Augment3d/03_Fixtures_in_Augment3d/Importing_Fixtures_for_Augment3d.htm) inspired Studio's separate position review.

## Results from actual exchange files

Nine local MVRs opened, applied and undid in a muted Chrome preview. The eight [Vision project](https://university.vectorworks.net/mod/page/view.php?id=5792) examples may share assets. Counts describe individual exports. No native show programming is inferred from these fixtures.

| Source | Lights | Scenic objects | Studio triangles | Other archive files preserved in revision |
| --- | ---: | ---: | ---: | ---: |
| MA Demostage | 119 | 54 | 20,503 of 108,701 | 55 |
| Vision Motion Demo 2 | 17 | 30 | 20,907 of 64,554 | 18 |
| Curtain Pipe | 12 | 1 | 1,569 | 2 |
| DS Truss | 8 | 4 | 11,792 | 2 |
| Spiral Truss Hi | 4 | 4 | 15,208 | 2 |
| Spiral Truss Lo | 4 | 4 | 15,208 | 2 |
| Scenic | — | 16 | 13,160 | — |
| Tubes | — | 4 | 496 | — |
| Tubes Truss | — | 4 | 15,208 | — |

MA Demostage used seven profiles, 7,508 assigned slots across 28 universes and 69 model placements referencing 48 GLBs. A general-purpose UUID validator missed 28 of its identifiers. The revised matcher handles all 119. The MA regression moves fixture 101 horizontally by 250 mm. It verifies unchanged addresses, plot numbers, parent transforms, orientation, the other 118 positions and every non-scene file after decompression. The same check passed for the five Vision files with fixtures. The three geometry-only files retained the existing patch.

When replacing Nightfall's 400 fixtures directly with MA Demostage, 113 cue layers would lose all explicit targets. Studio now warns before the change. **Patch → Transfer rig** can build a proposed map and preserve the imported scenery. A designer still needs to verify the selections, focus, mode functions and dark cues.

### Reproduce the check

Run the following from the repository after installing project dependencies. The browser regression generates its own plot and profiles. No vendor sample files are required.

```powershell
npm.cmd run build
node node_modules/vite/bin/vite.js preview --host 127.0.0.1 --port 5284 --strictPort
```

In another shell with Python Playwright and Chrome installed, test import, layer selection, XYZ deltas, both export options, undo, redo and transfer mapping. The last two commands are optional. Supply only a plot you have permission to use, with embedded GDTF profiles, supported GLB scenery and an independent first fixture with room to move 250 mm in positive X. The browser test accepts private files only on a loopback preview.

```powershell
python scripts/smoke_mvr_import.py
& .\node_modules\.bin\jiti.cmd scripts/check_mvr.ts 'C:\path\to\your-plot.mvr'
python scripts/smoke_mvr_import.py --plot 'C:\path\to\your-plot.mvr'
```

For the operator workflow see [MVR import and revision](production-exchange.md#mvr-import-checks). Original meshes remain in the source archive. Studio uses [meshoptimizer](https://github.com/zeux/meshoptimizer/tree/master/js) for large preview sets. The next interoperability check is to open a revised plot independently in each receiving system, including [MA Partial Show Read](https://help.malighting.com/grandMA3/2.5/HTML/sc_psr.html) on an offline copy. Compare UUID, fixture number, coordinates, scale, orientation, mode, address and geometry against the authoring file before any onsite use.

ETC · [Trademark and patent info: etcconnect.com/IP](https://www.etcconnect.com/IP/)
