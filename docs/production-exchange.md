# Production exchange

Use the production ZIP for a complete handoff. Use individual JSON modules when another designer needs only the plot, a set, the power schedule, a palette library, a cue range, the playback bank or the effects timeline. All conversions run locally. The package contains design data, including fixture names, addresses, palette names and settings, cue notes, recorded playback events and circuit labels. Review those fields before sharing. Audio, video, credentials and application preferences stay outside the package.

Where supported, the ZIP also includes the [TouchDesigner cue table](touchdesigner-table.md) in `video/cues.tsv`, the [3D mount plot](fixture-plot-3d.md) in `lighting/mounts.glb`, the editable [ground plan](svg-plot.md) in `lighting/plan.svg` and the [REAPER marker project](reaper-exchange.md) in `music/cues.rpp`. Extract the [MIDI cue file and Max 9 monitor](midi-exchange.md#native-max-9-check) together from `music/`. See README.txt inside the ZIP for any omissions.

Shows with [focus paths](focus-paths.md) include a `lighting/focus-paths.csv` worksheet for the crew. It lists timed positions in metres, fixture numbers and individual overrides. The JSON in the ZIP is the editable source. Importing the show also restores paths on recorded playback steps.

Projects with [lighting positions](stage-geometry.md#move-a-lighting-position) include `lighting/hanging-positions.csv`. For an exact rig transfer, export the rig or whole production. Importing just the set transfers the links and keeps the receiving fixtures at their existing coordinates. Review the new local offsets and check any missing references. Geometry-only exports do not preserve these links.

## Opening and combining projects

On import, check the summary, choose **Replace** or **Append**, then review the resulting plot and timing. The file keeps each fixture's authored visibility. Importing this data never connects a device. Check fixture modes, addressing and links before enabling output.

| Module | Replace | Append |
| --- | --- | --- |
| Show | Restores the whole production | Import separate modules to combine productions |
| Rig | Loads the venue, plot, fixture capabilities, power and set. Relinks existing cues, playback steps and saved group palettes | Keeps the destination venue. Adds fixtures and associated set pieces, assigning the incoming patch from the next unused universe by default |
| Palette library | **Update matching IDs** refreshes linked layers when palette IDs and types match. Other entries stay available | **Append independent copies** adds palettes without changing existing layers |
| Cues | Loads the selected stack from zero | Places its first cue at the chosen time, defaulting to the end of the show |
| Playbacks | Replaces the bank and clears the previous take. Loads the incoming recording if selected | Places playbacks in free slots and merges the selected recording with the current take |
| Effects | Loads the visual timeline including muted clips | Adds a timeline at the chosen time, retaining the initial silence and permitting overlaps |
| Set | Loads scenery, including embedded mesh data | Adds pieces at their authored positions in metres |
| Power | Updates the matched fixtures' circuit, load and cable fields only | Fills fixtures with an empty circuit. Existing assignments are kept |

Cue and effects modules preserve elapsed seconds and the destination BPM. They extend the show if necessary. They leave a longer destination duration unchanged. A cue export includes both ends of a one-based range. The last cue holds until the next source cue or the end of the original show. The importer rejects a range containing an existing cue start. A single scene is a range with identical first and last cue numbers.

**Example.** Cues 3 and 4 start at 12 and 18 seconds. Cue 5 starts at 23. Copying cues 3–4 creates an 11-second module. Appending at 90 seconds places the two cues at 90 and 96 seconds. It retains layer order, fades, masks, movement, colors, notes and recorded focus.

Studio matches explicit references first by fixture ID, then by a unique name and kind. A matching group can break a tie. Two references may never collapse onto the same fixture. A missing or ambiguous target normally stops the import. Choosing to omit unmatched targets skips those power rows, focus records, individual timing overrides and anchored pieces and trims masks. An empty mask keeps selecting nothing. A group-based layer continues to follow that group on the new plot.

Appended cues, layers and effects receive fresh IDs. Appending fixtures and set pieces changes colliding IDs and updates links. Imported channel maps are independent even if they were stored once. Repatching leaves the original address block alone on append. Preserving addresses rejects overlaps, including addresses of muted fixtures.

## Reading mark calls

A mark prepares a head for a destination cue while its light is out. Export the full range from the first dark cue through the reveal. The cue module keeps each fixture ID and the selected attributes. Early and Late recalculate against the receiving timeline. A defined mark follows its source cue by ID even if the cue number changes. When appending a range, Studio links to the copy of that source. Leaving the source out keeps the mark blocked, even if another cue has the old ID. Include the source or choose a new one and check **Show preflight**.

The printed **Mark calls** sheet groups matching calls by fixture number. For a single reveal with up to ten groups, a chart shows the move and settling time against GO. Each fixture also has a row in `lighting/marks.csv`. Read **First dark cue** and **Dark at s** together. A dimmer fade may leave the fixture lit beyond the cue start. **Source cue** identifies the cue that starts the mark clock. The sheet separates the programmed delay, duration and settle times from absolute **Start**, **End** and **Ready** times.

| Status | What to check |
| --- | --- |
| Ready | The move fits on the timeline. **Margin** is the time left after settling. Zero leaves no room for an early GO. |
| Short | Studio skips the move. The proposed times and negative margin show how much time is missing. Allow more darkness or adjust the timing. |
| Blocked | Studio skips the move and leaves its times blank. Check **Reason**, the source, the fixture and the preceding look. |

For example, a fixture finishes fading out at 6 s. After a 0.5 s delay, a 2 s move and 0.25 s settle, it is ready at 8.75 s. A reveal at 15 s leaves 6.25 s to spare. **Auto stack margin** checks the same move against scheduled GO intervals at project tempo, including cue parts before Follow. A negative number warns of an early Live stack call. The field stays blank for skipped moves and for sequences that depend on a manual GO or audio hit. Rehearse actual calls and confirm each fixture's travel. The timing sheet cannot verify motor speed.

Only main cues carry marks. Storing a cue on a standalone playback keeps its look and omits the mark. Use the production ZIP, native show or cue module to transfer editable marks.

## Reviewing cue parts and individual timing

A part or an override references specific fixtures even when the layer follows a whole group. Studio relinks these assignments in cue and playback imports, rig replacement and set list alignment. Repatching keeps the same fixture ID. Duplicating a fixture in Design includes the new ID in each matching part and copies its individual overrides. A duplicate still needs an assignment to any layer with a fixed selection.

Look for `lighting/cue-parts.csv` when a cue or playback step has parts. Find the cue number, or the playback slot and step. **Fixture numbers** match the patch sheet. **Stored delay** and **Stored duration** are the editable seconds. **Window start**, **Window duration** and **Window end** give the times used at the saved tempo. **Transition end** includes the base fade and every part. A Live stack **Follow** waits until this point before counting its own delay. If you omit an unmatched fixture during import, Studio trims that part. Removing the last member drops the part and can move a Follow earlier.

The printed **Cue parts** sheet compares each window against the whole transition, with a tick at the end of the base fade. The main cue sheet distinguishes **Fade** from **Finish** in seconds. The OTIO cue markers include part names and stored times for reference. Import the JSON or ZIP to restore the lighting data.

When a production contains [individual timing](cue-timing.md), look for `lighting/individual-timing.csv` in the ZIP. Rows identify a cue or a playback slot and step, the fixture number from the patch, its ID and the overridden attribute. A specific parameter takes precedence over the broader family. For example, a pan override leaves tilt on the position window.

Start and end percentages follow the assigned part window or the base fade. **Delay** measures seconds from GO, including the part offset. **Duration** shows the time spent changing. A **Hold** snaps at the end of its window and has zero movement duration. If one family spans different windows, read one row per clock and check **Applies to**. An **Overridden** family is stored for future edits while its individual attributes take precedence.

For example, set a two-second base fade. Give pan a three-second part starting one second after GO and leave tilt on the base fade. An individual Position window from 25% to 75% moves pan from 1.75 to 3.25 seconds and tilt from 0.5 to 1.5 seconds. Follow waits four seconds. A one-beat chase at 120 BPM scales all these times to fit the half-second step. A playback's first GO without a preceding step has no crossfade. If a worksheet is too large, the ZIP's README identifies the omission.

## Sharing palettes

Choose **Palette library** and **Save JSON** for all saved colors, movements, beams, intensity settings, fixture groups and focus points. The complete show and ZIP also keep every palette. To send one scene, export its cue range instead. A cue range or playback bank automatically includes just its linked palettes. Each layer carries both the link and the current values. Studio rejects missing links or mismatched values.

For a new project, load the rig first, then the library and the cue or playback modules. A free palette ID is preserved. Cues and playback steps reuse a destination palette only when its ID, type, name and settings all match after fixture remapping. Otherwise Studio adds a separate entry and points the imported layers to it. This rule also applies when replacing a cue stack or playback bank.

For example, imagine both projects use a color palette called **Ice** with the same ID. The visiting designer changed its colors. Importing their cues keeps the original **Ice** and links the new cues to **Ice (2)**. To deliberately revise your own linked layers, import their library and choose **Update matching IDs**. Review the affected cue and playback layer counts before applying. The default **Append independent copies** keeps existing links untouched.

The library holds 256 entries. Names are unique within each type, ignoring case. The importer adds numbered suffixes to resolve conflicts within the 96-character name limit. It stops before applying a merge that would exceed capacity. Group palettes carry explicit fixture selections. When replacing a rig, Studio also remaps groups that have no linked layers. Skipping every unresolved member leaves that group empty.

Choose **Palette CSV** to see saved values, linked layer counts, cue numbers and playback slots and steps. Fixture numbers match the patch sheet. Focus coordinates are percentages of the stage dimensions.

## Playback banks and recorded takes

Choose **Playbacks & take** in **Production exchange** to save all playback slots and their step snapshots independently of the main cue stack. Clear **Include recorded take** to share only the bank. When importing this module, clear **Import recorded take** to leave the incoming events behind. Whole productions and production ZIPs always carry the recording when one exists. Importing a recording never starts it. Enable replay manually in Preview.

**Append** preserves each free incoming slot before filling gaps from the lowest number. For example, when the destination already uses slot 1, importing slots 1 and 2 moves 1 to 3 and keeps 2 in place. The review lists slot changes. The importer creates fresh IDs for each incoming playback, step and layer, then rewrites the recording to address the new IDs. Shared nonzero exclusive groups retain their meaning across banks. A warning flags groups where starting one playback may release an existing one.

Recorded events keep elapsed seconds from show zero. Existing events at the same time run first, followed by incoming events in recorded order. A late event extends the destination show as needed. Beat-based chases use the destination tempo. Explicit masks and recorded focus use the same matching rules as main cues. When all references are omitted, the mask stays empty.

The `playbacks` JSON module carries `refs`, `duration`, `bpm`, `executors` and optional `take` and `library` arrays. Slots run from 1 through 64 across eight pages. Each playback holds 1–32 steps with local times starting at zero. A bank holds up to 256 steps in total. A take contains up to 8,192 time-ordered events. Each event stores `at` in seconds, an `executor` ID and an `action` of `go`, `off`, `bump`, `release` or `level`. Only `level` stores a `value` from 0 to 1. The importer checks the combined limits before applying any changes.

Choose **Playback CSV** for the crew. Print in landscape with wrapped text, fitting columns to one page wide. Each row describes a step. The event count applies to the whole playback and repeats on each row. The sheet omits the event stream.

In **Edit recorded take**, adjust event times in seconds, playback slots, actions and level percentages. Select events across pages, enter a signed offset and choose **Shift selected** to correct only that selection. With nothing selected, **Shift all** moves the entire recording. A shift outside the show is rejected in full. **Jump to** moves the playhead without saving edits. **Apply take** sorts events by time and saves them together. **Cancel** discards the edits.

## Files for other departments

| Archive entry | Purpose |
| --- | --- |
| `production.json` | Authoritative versioned package. Studio reads this entry alone when opening the ZIP |
| `show.json` | Native Studio recovery copy when the expanded show fits in 32 MiB |
| `modules/*.json` | Independently importable rig, cues, playbacks, library, effects, set and power |
| `lighting/rig.mvr`, `lighting/patch.csv` | [Portable plot](file-exchange.md), patch and fixture schedule. Check README.txt for fallback to a fixture-only plot or an omitted file. The rig JSON preserves Studio channel roles and stationary options |
| `lighting/cues.csv` | Stage manager's run sheet with fixture numbers matching the patch |
| `lighting/cue-parts.csv` | Named parts, fixture numbers, attributes and stored and effective timing for cues and playback steps, when present |
| `lighting/marks.csv` | Main cue marks by fixture, with source, timing, margin, status and conflict details, when present |
| `lighting/individual-timing.csv` | Fixture overrides, including their part offsets and actual windows, when present |
| `lighting/library.csv` | Saved palettes with values and the cue or playback layers that use them |
| `lighting/playbacks.csv` | Playback sheet ordered by slot and step with levels, timing, layer targets, recorded focus and crew notes |
| `scenery/set.obj`, `set.dxf`, `set.glb` | Geometry for CAD and 3D review when scenery exists. The set JSON retains editable pieces and fixture anchors |
| `power/fixtures.csv`, `power/circuits.csv` | Per-fixture schedule and circuit totals. Includes muted fixtures. Watts and cable metres come from authored estimates |
| `effects/timeline.csv` | All visual previews, including muted clips. Times use elapsed HH:MM:SS.mmm and numeric seconds |
| `effects/previews.vtt` | [WebVTT](https://www.w3.org/TR/webvtt/) captions showing enabled preview names and intervals. Captions may overlap |
| `effects/previews.otio` | Editable [OpenTimelineIO](https://opentimelineio.readthedocs.io/en/v0.18.1/tutorials/otio-serialized-schema.html) timeline with separate visual preview rows, lighting cue markers and Studio metadata |
| `effects/markers.mid` | [Standard MIDI File](https://midi.org/standard-midi-files), format 0. A tempo map and IN/OUT text markers for each enabled preview. Uses 480 ticks per quarter and ASCII approximations of titles |

Effect timing is relative to show zero. The CSV, caption track and marker file are planning aids only. The MIDI file contains only [tempo, marker and end-of-track meta events](https://www.personal.kent.edu/~sbirch/Music_Production/MP-II/MIDI/midi_file_format.htm). It contains no notes, channel messages, device commands, machine control or triggers. Muted clips remain editable in the JSON. Read `README.txt` in the archive for a file inventory and any omitted secondary exports. Edits to secondary files do not change the authoritative JSON.

## MVR import checks

Open **Paperwork → Import MVR** while disconnected. Check the proposed result in **3D**, **Plan** and **Front**. Teal dots mark fixtures, including disabled ones. **Import notes → Save full report** lists conflicts and skipped objects. Cancel leaves the project alone. **Import selection** creates a single undo step.

| Choose | Consequence |
| --- | --- |
| Rig + scenery | Replace the patch and load the selected scenery. Review any warning about cue layers losing all their targets. |
| Fixtures only | Replace the patch. Keep the current set and detach anchors whose fixtures disappear. |
| Scenery only | Keep the patch and cues. Replace the set or check **Keep current set pieces** to append. Use the checkboxes to choose classes by layer. Available even when the source fixture patch fails review, if readable geometry remains. |
| Update XYZ | Apply only position changes for matching UUIDs. Amber rings highlight moved fixtures. The list gives signed deltas in MVR millimetres with Z up. Addresses, orientation, modes, enabled states, cues and scenery records remain unchanged. Attached scenery follows its fixture. |

For a **different** touring rig, use [Patch → Transfer rig](rig-transfer.md) to map cue targets. Loading an MVR there brings the supported scenery into the destination and saved map. Direct patch replacement removes references to missing fixture IDs. An empty selection can leave a layer dark.

The XYZ workflow requires a valid fixture import. Names and channel numbers do not establish identity. The reader accepts case differences and vendor UUIDs with nonstandard version bits. Missing IDs, duplicate IDs, ambiguous matches, differing fitted deck heights and out-of-bounds moves require review in the source plot. Check that both designs share an origin and orientation.

### Scenic geometry

Studio resolves nested MVR symbols and embedded GLB meshes on scene objects, trusses, supports and video screens. Select a class to see the resulting set with the current lights. Imported meshes are editable set pieces. Colors are estimates. The [fixture inspector](fixture-inspection.md) separately reads supported bodies from embedded GDTF files and can link them for this session. Materials, animated attachments, weight ratings and load paths require separate review. Studio does not infer physical attachment or load capacity from proximity.

The browser reads up to 128 MiB per MVR (64 MiB for Transfer rig), 12 MiB per GLB and 240,000 triangles across placements. An individual object must fit the 24,000-triangle set limit. Studio uses the original mesh when the selected pieces fit. For larger sets it tries to reduce geometry for the Studio copy and displays both triangle counts. If the result still exceeds the limit, deselect classes or export fewer layers. Check the original for dimensions and clearances. The source archive remains unchanged.

### Fixture checks

- **Fixture identity and modes.** An unchanged Studio fixture can use its stored profile. For external fixtures, include a GDTF archive at the root of the MVR. Set `GDTFSpec` to its filename with or without the `.gdtf` extension. Set `GDTFMode` to the exact mode name. Missing, ambiguous and unsupported assignments block import. A new external assignment supersedes the Studio profile.
- **Placement.** Layer, group and fixture matrices compose in scene order. An omitted matrix inherits the parent space. An empty, malformed or singular matrix blocks import. Resolve broken references and bake animated `ChildPosition` attachments into world-space transforms in the authoring application.
- **Patch.** Supply a primary address on break 0. Studio checks the entire channel footprint, including gaps in a mode and disabled fixtures. For example, a five-channel mode at `1.004` occupies slots 4 through 8. A second fixture at `1.008` conflicts. Resolve multipatch before importing. Network addresses stay in the source plot. Configure output routes in Studio separately.
- **After import.** Embedded GDTF assignments start disabled. Check the channel map and each **Off** slot in [Patch Studio](patch-studio.md) against the actual mode. Verify focus, groups and rotation before enabling fixtures.

Studio previews fixture positions and planar roll. When you import an external plot, Studio retains each fixture’s original `FixtureID`, optional `FixtureIDNumeric` and `UnitNumber` through native saves, set lists, patch CSV and production archives. The UUID identifies the fixture. A unit label may occur on several fixtures. Duplicating a unit gives the copy a new identity and export number. Reordering the patch preserves imported numbers.

### Independent reader check

For a trusted local plot with linked fixture profiles, run `python scripts/cross_read_mvr.py "Plot.mvr"` with optional test dependencies `pymvr==1.0.7` and `pygdtf==1.4.5`. The check compares Studio’s UUID, DMX break, universe, starting slot and profile footprint with the two independent Python readers on the original and Studio's revision. It requires one movable fixture. The fixture list may be nested in groups. The revision and resources remain in memory. Only counts are printed. A discrepancy can reflect limitations in any reader. This does not compare meshes, optical simulation, control functions or vendor software operation.

### Independent DMX breaks

**Specialist devices stay outside the lighting patch.** The standalone GDTF and MVR readers reject explicit laser geometry, recognized specialist equipment identifiers and specialist control attributes anywhere in the device, including another mode. A simple RGB or dimmer mode on that device also stays unavailable. The reader ignores scenic labels, wheel artwork and slot captions. A Studio archive can retain only part of the source description. Missing declarations, custom aliases and inaccurate profiles can conceal equipment type. Keep specialist hardware and its addresses isolated from all Studio lighting routes. No file check identifies connected hardware or authorizes its use.

One physical fixture can need several start addresses. Studio pairs consecutive [MVR addresses](https://github.com/mvrdevelopment/spec/blob/main/mvr-spec.md#node-definition-address) starting at break 0 with [GDTF DMX channels](https://github.com/mvrdevelopment/spec/blob/main/gdtf-spec.md) starting at break 1. This is Studio’s supported numbering convention. Confirm that the exporting application uses it. Studio accepts absolute and universe.channel addresses in any XML order.

For example, two independently controlled panels with MVR breaks 0 and 1 at `2.1` and `7.1` appear as **1 fixture · 2 patch rows**. Review both mode names and addresses. Each row starts disabled. The primary row keeps the source UUID. Studio derives each additional UUID from the source identity and break number so **Update XYZ** can match both rows after repatching. The two rows share a location on import. Each has independent controls, visibility and geometry in Studio. Account for shared power and housing once.

Supply every address. Duplicate, missing, nonconsecutive and overlapping assignments block the patch. The [independent GDTF limits](gdtf-breaks.md) apply, including at most 32 breaks per fixture and one universe per break. Geometry references, linked controls, specialist effects and mode-dependent switching require separate review. A rig can contain up to 8,192 rows after expansion.

Use **Update MVR plot** to keep a single source fixture. Move and rename all its rows together. Repatch each row separately. Studio refuses conflicting names or mounts, updates the original addresses in place and verifies the revised copy. **Changes only** reports a repatched multi-break fixture once in `open-ambilight/plot-changes/2`, with an `addresses` array of changed MVR break numbers, universes and channels. Other reports retain version 1. A fresh **Export MVR** lists each patch row separately.

Run `python scripts/smoke_mvr_import.py http://127.0.0.1:5284 --breaks` against a local preview to rehearse a two-break import, position update, revision and undo. The synthetic fixture exercises the file workflow only. Verify the physical fixture and the receiving console independently.

### Return edits to the original plot

1. Import the external MVR. Keep that exact file alongside the Studio project. The browser holds a reference only for this session. After reopening a show or using Undo or Redo, choose the original again.
2. Edit names, DMX addresses, positions or roll. Keep the original fixture set, UUIDs, fixture numbers, embedded GDTF assignments and channel maps. A venue resize can move every fixture. Check the full change list.
3. Select **Show → Import & paperwork → Update MVR plot**. Check the source filename, fixture numbers, addresses and movements in millimetres. Studio converts world positions to the original parent space and rotates mount axes around world Y. It rereads the new archive and checks the resulting fixture values.
4. Choose **Changes only · JSON** to send the recipient a report of new values for edited fixtures. Match by UUID against the same original plot. The report lists only changed fields, which can include a new name, a universe and channel, an absolute world position in millimetres or a world U/V/W mount basis. It omits original names, profiles, models, cue data and archive attachments. Review sharing rights for the edits themselves. This report is for comparison and does not import as an MVR.
5. When you have permission to send the original content, choose **Save revised MVR**. This creates a separate copy. Studio rewrites the scene XML, retains layers and hierarchy, and carries the other files through without changing their decoded contents. The ZIP compression and XML formatting can change. The revised MVR preserves the original scenic models, including their full geometry. To keep Studio edits to scenery, save a Studio project or export the set separately. Check hanging hardware and orientation in the original design application.

This workflow requires a complete address set, valid UUIDs and supported embedded GDTF profiles. Archives must have flat filenames, at most 8,192 files and at most 128 MiB compressed, 192 MiB expanded and 32 MiB of scene XML. Moving fixtures with attached child objects requires the original authoring application.

**Export MVR** builds a new plot with world-space mount axes, Studio metadata, linked [GDTF planning profiles](mvr-interoperability.md) and individual GLB set meshes. Use **File exchange** to inspect reserved slots, save a profile or omit scenery. Each patch row must fit a single universe. The original hierarchy, vendor profiles, materials and programming stay in their source files. Studio may enlarge the venue or shift the floor to retain distances.

### Check a handoff

Use a copy of the show. Open each revision separately. Match fixtures by UUID, then compare fixture numbers, universe and start address, modes, position and mount orientation with the authoring file. A matching fixture count can hide renumbered positions or an earlier revision of a patch. See the [console and CAD study](console-study.md) for a repeatable round-trip check.

For current [Eos and Augment3d workflows](https://support.etcconnect.com/ETC/Consoles/Augment3d/Where_is_the_latest_Vectorworks_Plugin_for_Augment3d%3F), use the original Vectorworks MVR with its model and profile data. In grandMA3, review an import using [Partial Show Read](https://help.malighting.com/grandMA3/2.5/HTML/sc_psr.html) in an offline copy with an empty programmer. Verify the receiving application’s patch before connecting hardware.

See the [MVR fixture definition](https://github.com/mvrdevelopment/spec/blob/main/mvr-spec.md#node-definition-fixture) and [GDTF specification](https://github.com/mvrdevelopment/spec/blob/main/gdtf-spec.md).

## Editing visual previews in OpenTimelineIO

1. Choose **OpenTimelineIO** or extract `effects/previews.otio` from the production ZIP.
2. Open the file with an OTIO editor that preserves custom metadata. Every visual effect is a named placeholder. Missing media is expected because Studio generates these images during playback.
3. Move, rename, split, shorten or mute clips. Keep ordinary video and audio on separate tracks. Save a new `.otio` file.
4. Choose **Import package**, open the edited file and inspect the proposed visual clip count. **Replace** updates visual previews only. **Append** retains existing previews and offsets the imported timeline. Lighting markers are references. Changes to those markers leave Studio's lighting cues untouched.

The file follows the [OpenTimelineIO time range model](https://opentimelineio.readthedocs.io/en/v0.18.1/tutorials/time-ranges.html). Each FX row becomes a video track. Gaps set placement, including initial silence and padding to show end. Overlaps use separate tracks. The default rate is 30 frames per second, with fractional frame values preserving subframe starts. Imports read each value at its own rate. The sequence starts at elapsed zero regardless of external timecode origin.

Clip duration, track trims and top-level stack trims determine the visible interval. Trimming restarts the preview simulation and retains its seed. Shortened clips keep their original fades in seconds unless the fades must shrink to fit. A positive [LinearTimeWarp](https://opentimelineio.readthedocs.io/en/v0.18.1/tutorials/otio-serialized-schema.html#lineartimewarp-1) multiplies animation speed. Set clip length separately. The resulting speed must remain within Studio's 0–4 range.

Keep the `org.openambilight.studio` metadata on the timeline, tracks and clips. The `open-ambilight/otio-fx/1` metadata stores the source look, seed, clip ID and original list position. Copies receive new IDs on import. Studio ignores unrelated tracks and never loads linked media. Unsupported edits on an FX row, including transitions, nested sequences, freeze frames and reverse playback, stop import. Use a flat timeline under 32 MiB with at most 2,048 preview clips.

The reference OpenTimelineIO 0.18.1 library was used to verify the interchange. This example opens the exported timeline, changes the first preview name and writes an edited copy.

```python
import opentimelineio as otio

timeline = otio.adapters.read_from_file("previews.otio")
clip = next(iter(timeline.find_clips()))
clip.name = "First snowfall"
otio.adapters.write_to_file(timeline, "review.otio")
```

## Version 1 contract

The UTF-8 format identifier is `open-ambilight/production/1`. The TypeScript discriminated union in `src/studio/bundleData.ts` defines each module. The following standalone power schedule can be saved as a JSON file and imported against a matching fixture.

```json
{
  "format": "open-ambilight/production/1",
  "kind": "power",
  "name": "Orchard tour",
  "rows": [
    {
      "id": "front-left",
      "name": "Front left",
      "kind": "moving_head",
      "group": "truss",
      "circuit": "LX A",
      "watts": 480,
      "cable": 12
    }
  ]
}
```

Rig and show fixtures use a zero-based `profileIndex` into `profiles` for custom modes. Each mode holds the channel map in wire order. Generic modes use the fixture's `profile` field. Fixture coordinates are fractions of the venue. Set coordinates use metres from the front-left corner of the deck, with positive X to the right, Y up and Z upstage. A set piece with `fixtureId` stores offsets from that fixture.

Cue, playback, library and set packages include minimal `refs` rows for explicit links. A cue module records `origin` in the original timeline, `duration` for the selected span and starts relative to zero. The effects module stores the complete authoring timebase and deterministic preview seeds. Each `library` entry has an `id`, `name`, `kind` and `values`. A layer's `links` object maps attribute families to entry IDs. Valid families are `color`, `move`, `beam`, `level`, `group` and `point`.

```ts
import { exportBundle, parseBundle, importBundle } from './bundle';

const json = exportBundle(source, 'cues', { first: 3, last: 4 });
const warnings: string[] = [];
const proposed = importBundle(destination, parseBundle(json), {
  mode: 'append',
  at: 90,
  reconcile: 'strict',
  warnings,
});
```

The importer creates a new show and checks references, timeline, fixture maps and scene geometry before returning it. Input limits are 32 MiB per JSON document and 64 MiB per ZIP with up to 256 entries. The exporter limits the combined uncompressed files to 128 MiB. Rig modules allow up to 524,288 expanded custom channel slots. Split larger projects by module. Unknown versions and extra fields are rejected.

ETC · [Trademark and patent info: etcconnect.com/IP](https://www.etcconnect.com/IP/)
