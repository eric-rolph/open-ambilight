# File exchange

[Open the 400-fixture Nightfall rehearsal](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=redrocks&panel=exchange&at=42) or select **Show file → File exchange**. Stop playback and work offline. Save a **Production ZIP** first. Keep the original project and media together.

Use **Find an app or format** to search all four tabs. Enter an application, extension or filename such as `show.vwx`. Each result explains what opens and what you can save. Enter goes to the first matching tool. Esc clears your search.

Choose [Native projects](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=redrocks&panel=exchange&view=native&at=42) to pair a project with its export, write a revision and compare the returned file. See the [handoff and return guide](native-projects.md) for the exact fields checked and the native application tests.

Choose **Open file** or drop a file on the panel. For a grandMA3 sequence and its timecode, select both XML files together. For matching files, **Studio** shows current values and **File** shows incoming values. **Apply to Studio** takes values from the file. **Save … to copy** goes in the other direction. It writes the current Studio values into a new copy of the selected file. Check the direction before applying. To send back edits later, reopen the same source file. Review and save the copy before applying incoming values that could replace your edits.

The file readers work locally. Treat copies as private. They can contain unrelated show data, device settings, links and scripts retained from the original. Check every copy in an offline instance of the receiving program. Keep output disconnected.

[Try the timing review](timing-review.md) to select individual hits, preview whether other lanes should follow, and save a proposed marker copy before changing Studio.

[Try the intensity review](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=redrocks&panel=exchange&view=levels&at=61) to compare three looks against a 400-fixture rig. Check fixture matches, change individual levels, scale selections and send the result to the Assistant or save a revised CSV. Each source look has its own draft until you leave the levels review.

[Edit 400 mounts in 3D](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=redrocks&panel=exchange&view=design&at=42) or [render and verify the complete show](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=redrocks&panel=exchange&view=frames&at=42). For an offline rehearsal, compare a returned file with the unchanged production before accepting any changes.

## Choose a file for the job

| Job | Open in Studio | Save from Studio | Scope |
| --- | --- | --- | --- |
| [Studio production](production-exchange.md) | Production ZIP, Studio JSON, saved modules | Production ZIP, show and module JSON | Editable Studio programming, rig and scenic data. Keep media separately. Use a ZIP for recovery. |
| [Touring plot](mvr-interoperability.md) | MVR rig, scene, matching XYZ or [verified CAD revisions](mvr-interoperability.md#spotlight-return) | New MVR with planning profiles and optional GLBs, or a revision of an original MVR | Use **Update original** for vendor resources, relationships and hierarchy. A new plot writes one unit per patch row. Cue programming stays with the console or in the Studio master. |
| [Fixture inspector](fixture-inspection.md) | GDTF or embedded MVR modes | Posed GLB and JSON report | Link session models to a matching rig or preview the incoming geometry. The posed copy is static. |
| [Fixture profiles](gdtf-planning.md) | Supported GDTF modes, OFL JSON and ZIP, Studio profiles | GDTF planning profile per distinct patch mode, Studio profile JSON | Each generated profile reserves slots for unknown functions. Its model and optics are incomplete. |
| [USITT ASCII](usitt-exchange.md) | Conventional ASC dimmer patch and cue stack | ASC rehearsal copy | Opens a separate show with all dimmers disabled. Review directional timing and GO delays. Moving-light data stays in its original project. |
| [ETC Eos patch](desk-exchange.md) | Eos CSV inventory and matching addresses | Address changes in an Eos CSV copy | Confirm channel identity and mode. An address without an end assumes the Studio width. |
| [ETC Eos cue lists](eos-targets.md) | Parent and part labels, notes, eligible simple fades and FOLLOW values | Selected fields in an Eos CSV copy | Review list and patch independently or use Native projects for a combined revision. |
| [ETC Eos levels](eos-levels.md) | Static subs, presets and complete literal cues | Intensity edits to one look in a CSV copy | Compare against a Studio cue or open a [separate study](eos-study.md). Explicit tracking, effects and mixed parameter looks stay with the console. |
| [ETC Augment3d](augment-exchange.md) | Supported flat scenes in A3D or ESF3D | World XYZ edits in a matching archive copy | Experimental. Opening a reference replaces the show with disabled position markers and temporary addresses. No Eos console programming or fixture modes. |
| [QLC+](qlc-exchange.md) | QXW inventory and matching patch | QXW copy, or new generic dimmer workspace | Uses unique names and exact widths. Existing functions stay in the file. |
| [grandMA3 objects](ma-objects.md) | Sequence labels and explicit Goto times, individually or as paired XML | Single-object XML or both revised XMLs in a ZIP | Confirm pool references offline. Pairing requires an unambiguous sequence and explicit Goto track. |
| [grandMA2 positions](ma2-exchange.md) | Supported 3.x fixture layer XML | Matching XYZ edits in an XML copy | Single-instance placement references, disabled with temporary addresses. Keep programming and patch on the console. |
| [Resolume](resolume.md) | Supported Arena and Avenue 6/7 AVC decks and Studio call CSV | Updated column and clip labels, selected generator parameters in an AVC copy and editable cue call sheet | Human calls. Relink media and rehearse playback in Resolume. |
| [Resolume Wire](wire-project.md) | Uncompiled WIRE graph and connections | Reposition nodes or adjust one unconnected numeric input in a copy | Reopen in Wire to check resources and rendering. |
| [TouchDesigner projects](touch-native.md) | TOE project and local comparison JSON | Revise a supported visual parameter or Studio cue DAT using the local helper | Review changed operators, connections and parameters in Native projects. Check playback in the editor. |
| [TouchDesigner](touchdesigner-table.md) | Studio TSV cue table with returned edits | New TSV or names and starts in a revised copy | Check ID and ordinal. Returned custom columns and reference fields stay in the copy. |
| [Max](max-exchange.md) | MAXPAT inventory, supported Studio Signals mappings | [Layout and saved numbers](max-project.md), calibration patches from Stage or Wall Signals | Load supported controls in bypass. Open arbitrary graphs in Max. |
| [Blender fixture plot](fixture-plot-3d.md) | Tagged Studio GLB returned with Custom Properties | Individually selectable mount objects and a stage reference | Review XYZ moves, select fixtures, save a draft or edit a selection in Assistant. Native BLEND files stay in Blender. |
| [Ground plan](svg-plot.md) | An edited Studio SVG | Layered SVG | Move fixture groups in X and depth. Keep all markers and the original stage frame. |
| Scenery | Supported GLB, embedded glTF, OBJ and ASCII DXF | GLB, OBJ and DXF | Set geometry in metres. Check scale and axes. Keep parametric CAD and materials in the authoring project. |
| [Standard MIDI](midi-exchange.md) | Type 0 or 1 Markers and Cue Points | New marker file, selected track or new type 1 track | Preserve musical events and follow the source tempo map. Production ZIP includes a Max 9 cue monitor. |
| [REAPER](reaper-exchange.md) | RPP point markers | New cue project or edited project copy | Review cue times and retain unrelated content. REAPER 7.86 reopened a copy and played through 32 Nightfall markers on Dummy Audio. |
| [Ableton Live](ableton-exchange.md) | ALS arrangement locators | Update or add locators in a set copy | Constant tempo, aligned song start, unique names or numbered cues. |
| [xLights and Falcon Player](fseq-rehearsal.md) | FSEQ v1/v2 rendered channels, including supported sparse or compressed data | Full timeline, excerpt or file range as dense v2 | Check absolute slots, step through the rig or capture levels and colors into one cue. No original effect layers. |
| [xLights](xlights-exchange.md) | XSQ timing track | Append one timing track to a sequence copy | Cue starts must fit the sequence grid. Effects remain in xLights. |
| [Wall Studio](wall-interchange.md) | Wall score, OTIO or CMX 3600 EDL in [Studio → Wall](wall-studio.md#edit-video-against-the-lighting-cues) or [Wall Studio](https://eric-rolph.github.io/open-ambilight/walls.html?panel=direct) | Wall score, OTIO and CMX 3600 at six rates | One continuous track of cuts. Relink sources. Keep the native score for procedural looks. |
| [Simulated effects](production-exchange.md) | Studio FX OTIO via Production exchange | FX OTIO, marker MIDI, CSV, WebVTT | Keep Studio metadata for returning edits. This OTIO timeline is separate from the video wall. |

## Prepare a touring plot

1. In [Vectorworks Spotlight](https://app-help.vectorworks.net/2027/eng/VW2027_Guide/Export/Exporting_MVR_files.htm) or [grandMA3](https://help.malighting.com/grandMA3/2.4/HTML/patch_mvr.html), export MVR. Include fixture definitions, modes and embedded models where available. For an ETC destination, check the [Augment3d fixture workflow](https://www.etcconnect.com/webdocs/Controls/EosFamilyOnlineHelp/en/Content/19_Augment3d/03_Fixtures_in_Augment3d/Importing_Fixtures_for_Augment3d.htm).
2. Choose [Compare](mvr-comparison.md) to check the returned MVR against your master before applying edits. Open the returned file and use **CAD revision** when available to keep your groups and cues. Review fixture counts, UUIDs, modes, axes, floor height, breaks, overlaps and missing assets. Use **Update XYZ** to keep existing programming when a revised plot moves known fixtures. Choose **Scenery only** if the patch cannot be reconciled.
3. For an original design, use **Save MVR**. One generated mode covers each distinct mapping. All addresses of a unit must fit one universe. For a supplied plot, **Update original** keeps vendor resources and writes supported fixture edits back to a copy. New scenery and Studio programming need their own handoff.
4. Import the copy offline and verify the patch and scenery against the master. Verify channel functions independently. A matching footprint establishes only the number of occupied slots. Keep specialist effects simulated and separate from fixture output.

Keep native grandMA show backups, Vectorworks VWX drawings, full Eos programming, Capture projects, rendered Resolume effects, TouchDesigner networks and general Max graphs in their authoring software. Use the available exchange files or [Signals](signals.md) for interactive control. Other private show archives require an export from their original software. See the [format specifications](https://github.com/mvrdevelopment/spec) and [application comparison](console-study.md).

## What the rehearsal checked

Nightfall is a Red Rocks–style example. Its inventory and placement are illustrative. The extended and compact rigs each have 400 fixtures, 9,600 pixels, seven profiles and 21 scenic pieces. Extended uses 40,440 slots across 101 universes. Of these, **696 are fully reserved** and 1,080 more have unmapped ranges. Compact uses 37,344 slots across 93 universes. See the [mode coverage table](gdtf-planning.md).

- [Blender 5.3.1](fixture-plot-3d.md) saved and reopened the rig as a native BLEND project. All 400 mounts matched the returned GLB. A two-mount selection passed through Assistant and a 400-mount edit passed directly. Undo restored the original project.
- [Full-song FSEQ](fseq-rehearsal.md) returned all 377,027,456 values through Studio and the native Falcon Player file reader. Simulated effects stay in Studio. This test verifies uncompressed file decoding only.
- Independent MVR and GDTF readers checked identities, addresses and footprints. A second writer removed private data and moved one fixture 250 mm in each variant. All 400 fixtures matched and only the expected position changed. The [vendor sample log](mvr-interoperability.md) covers a further 164 fixture entries across six fixture plots.
- The [fixture rehearsal](fixture-inspection.md) checks 192 moving heads, seven modes, and exact recovery after a focus edit. The [REAPER check](reaper-exchange.md) verifies 32 cue markers, 31 timing revisions and unchanged project content outside the marker edits.
- Chrome reopened the exported MVR, GDTF and production ZIP. A 400-position SVG edit was applied and undone. A recovery test compared every serialized Studio show field. It excludes media and operator settings.
- The linked format guides record separate fixture, scene, timing and cut-list tests. The Eos 400-channel worksheet and large QLC+ workspace are generated tests. Vendor samples are kept out of the repository.
- [Spotlight returned all 400 fixtures](mvr-interoperability.md#spotlight-return) through a native VWX save and reopen. A separate browser test applies position, axes, name and address edits together, checks that the repatched fixture starts disabled, then undoes the edit and compares the exported archive byte for byte.
- The [timing rehearsal](timing-review.md) applies 31 marker edits and 12 linked visual effects, checks Assistant and direct edits, and verifies the entire Studio project after Undo. Max 9 received all 32 new MIDI markers in the companion monitor.
- The Max 9 desktop opened the exported Stage patch. The two sliders drove the expected hue and intensity ranges. The installation disabled saving. Other native reloads, third-party playback, rigging suitability and physical equipment still need qualification.
- Run `python scripts/smoke_levels.py http://127.0.0.1:5191/` and `python scripts/smoke_ma_pair.py http://127.0.0.1:5191/` against a local build. They verify 1,200 static levels, 400 moves and restorations, direct and Assistant returns, paired XML, unsupported references, revised ZIP contents, small screens and Undo. These tests use generated data. No console, live provider or equipment is connected.
- Repeat the 400-mount layer and Max checks with `python scripts/smoke_console_files.py http://127.0.0.1:5284/`. Run `python scripts/smoke_video_calls.py http://127.0.0.1:5284/` for the VJ planner, call sheet, mobile sizing, label copies and production recovery.

Run `npm test` and `npm run build`. For the independent MVR test install the optional Python dependencies in the [plot guide](mvr-interoperability.md) and run `python scripts/check_portable_mvr.py`. With Python Playwright and Google Chrome, run `python scripts/smoke_file_exchange.py http://127.0.0.1:5284/` against a local preview on that port. The browser test uses only generated data.
