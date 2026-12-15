# MVR interoperability tests

Use the portable plot for exchanging a rig with a collaborator. It includes a [GDTF](https://github.com/mvrdevelopment/spec/blob/main/gdtf-spec.md) planning profile per distinct exported fixture description. An [MVR](https://github.com/mvrdevelopment/spec/blob/main/mvr-spec.md#node-definition-fixture) carries the profile links, patch, fixture identity and placement. Where included, scenery travels as GLB geometry. Keep the original [Studio production](production-exchange.md) for editable cues, media decisions, fixture settings and scenery. Use **Update MVR plot** with the original external file to preserve a vendor's profiles, resources and layout.

## Return scenery adjustments to a source plot

After importing a set, choose **File exchange → Update original → Scenery transforms**. Select the same original archive and inspect the center, dimensions and rotations. Save a revised copy or share just the object UUIDs, new world bases and origins. Fixture updates use the separate **Fixture edits** option. Each operation applies only its selected changes to the file you choose.

Studio reads static GLB and legacy 3DS editor meshes, including the [MVR Geometry3D default](https://github.com/mvrdevelopment/spec/blob/main/mvr-spec.md#node-definition-geometry3d) of 3DS for extensionless references. A transform updates a linked object's matrix in its parent frame, including objects backed by shared symbols or reduced previews. Embedded resources stay byte-identical after decompression. XML formatting may change. The matching test checks UUID and normalized mesh contents. It cannot distinguish every version of the same source, so retain the original.

This workflow excludes additions, deletions, material edits and mesh reshaping. Resolve attachments, child objects and connections in the source design tool. Rigging and structural checks remain separate. Unsupported source objects can remain in the archive without a Studio preview.

Run `npx jiti scripts/check_mvr_scenery.ts path/to/plot.mvr` with trusted source plots. For the MA Demostage and eight Vision samples, the test moved one object by 250 mm per file, checked full-detail positions within 0.001 mm across 245,896 triangles, compared fixture data and verified every resource after decompression. The reduced preview was never substituted into the archive. This uses Studio's reader for verification. Vendor application testing remains separate.

## Nightfall at Red Rocks

The test uses two versions of the same simulated show. These are study rigs. No venue survey, physical fixture or live output was used.

| Version | Fixtures | Profiles | Pixels in Studio | Universes | Occupied slots | Scenic objects |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Extended | 400 | 7 | 9,600 | 101 | 40,440 | 21 |
| Compact | 400 | 7 | 9,600 | 93 | 37,344 | 21 |

The plot includes 96 overhead fixtures, 48 on side towers, 24 rock washes, 24 floor beams, 48 pixel rails, 128 wall tiles and 32 apron units. The automated checks cover two distinct paths.

1. **Studio round trip.** Export and import the actual archive, verify every fixture against its source, then simulate a 250 mm move. Test preservation of the pixel feed, accessory, authored controls, personality and patch. Check custom deck height separately. **Update XYZ** matches all 400 fixture UUIDs, changes one and leaves cues and the original patch intact.
2. **Independent round trip.** Read every exported UUID, DMX break, start and linked mode footprint using pymvr and pygdtf. Use pymvr to move one fixture 250 mm and write a new scene without Studio's private data. Copy all resources back unchanged. Check the revised plot independently and reopen in Studio. Both rigs retained all expected addresses, channel counts and fixture origins, including the edited position. Studio read all 21 scenic objects and kept the returned fixtures disabled. This test compares object counts, not mesh equivalence.

3. **Repacked GDTF return.** The independent writer repeats the test after Python reverses the ZIP entry order and recompresses each of the seven GDTFs. Both 400-fixture variants retain all identities, widths and starts. The report identifies every repacked assignment. The CAD merge updates only the one moved mount.

When an editor retains Studio metadata, the importer recomputes each generated GDTF and checks its files, mode and filename before restoring the Studio personality. A repacked GDTF with identical files keeps the authored controls and mutes the affected fixtures pending review. A changed resource requires external profile review. Missing or ambiguous links block patch import. This check compares file contents and cannot authenticate the author. Only open trusted files and review channel assignments independently. Generated profiles represent patch occupancy. Slots marked **NoFeature** reserve addresses without describing a hardware function.

## Spotlight return

With the matching Studio master open, use **File exchange → Compare** for a [read-only comparison](mvr-comparison.md). Choose **Open MVR** to preview changes. A returned archive stripped of Studio metadata can qualify for **CAD revision** when the complete set of fixture UUIDs, single-break modes and embedded planning profile contents matches. A GDTF can be renamed or recompressed. Every member inside must retain its exact filename and contents. A match establishes file consistency only.

Position and orientation start selected. Names and DMX starts are opt-in. Uncheck individual fixtures to leave them unchanged, or use **Clear all** and select only the mounts to revise. Expand a displacement or roll to inspect both world positions or bases. Select both sides of a DMX address swap together. Studio validates the selected changes as a single edit, keeps local IDs, cue targets, groups, controls and scenery, and disables each repatched fixture. Verify the mounting, origin, focus and patch before enabling any output. The export carries the complete mount basis. Studio previews roll. Use **Update original** to send edits back in a copy with the original hierarchy and associated resources. Retain the original file.

The extended rehearsal used Vectorworks Spotlight 2027, build 32.2.0.893273, on Windows. Import the portable MVR in a blank drawing. Check plan and shaded isometric views, save a native VWX, close it, reopen and [export MVR](https://app-help.vectorworks.net/2027/eng/VW2027_Guide/Export/Exporting_MVR_files.htm) with all layers, data and geometry. Leave GDTF updates and legacy 3DS off. Studio reads and writes the MVR. Vectorworks owns the VWX.

- An early test returned only six definitions. Two Pixelator lengths shared a type name and 32 fixtures lost their correct link. Distinct [profile names](gdtf-planning.md) fixed the collision. The final native save cycle retained 400 of 400 fixture UUIDs, names, modes and DMX starts. All seven GDTFs came back byte-identical. The largest measured fixture displacement was below 0.000001 mm.
- Repeated the native import, VWX save and MVR export with the third planning profile revision. All 400 starts across 101 universes and seven profiles matched again. The independent checker reported no lost triangles, maximum scenic point drift of 0.00077 mm and 12,416 reversed triangles on double-sided meshes. This pass exported from the saved drawing in the same session. The earlier version also passed a native close and reopen.
- The version 4 export with articulated moving heads went into a new blank Spotlight 2027 document. We saved the native drawing and exported MVR in the same session. All 400 UUIDs and starts and all seven GDTF files matched. Maximum fixture drift was under 0.000001 mm and maximum point drift was 0.00077 mm. The same double-sided winding change persisted. Chrome linked 192 returned bodies and released them without changing a single saved show field. See [fixture inspection](fixture-inspection.md).
- Spotlight changed profile filenames, removed Function and FixtureIDNumeric on all 400 units and retained FixtureID and UnitNumber. Replacing the rig from scratch can discard group membership. The revision workflow retains the existing groups. The [ASCII patch test](usitt-exchange.md#testing) exposed invalid addresses in a separate transfer. Use MVR for this rig.
- All 21 scenic objects returned with their original UUIDs on parent groups and new child names. All 7,680 unique points matched within 0.001 mm. The 12,416 triangles had the same connectivity with reversed winding. Every returned mesh specified double-sided rendering. Studio now preserves that visibility in GLB and MVR exports. A flattened mesh uses two-sided rendering throughout if any part requires it. Materials, UVs, normals, native CAD behavior and visual parity are outside the check.
- The generated bodies are schematic. Manufacturer-specific shape, collision clearances, loadings, photometry and physical control require separate verification.

To repeat the independent geometry check, install NumPy, SciPy and trimesh. Run `python scripts/check_spotlight_return.py original.mvr returned.mvr` on this pair. It fails on reversed winding by default. Review the report before adding `--allow-double-sided-flips` to accept a complete face reversal on explicitly double-sided meshes. Use `--details` for each object. The vendor project and returned file stay local.

## Vendor archives

The offline regression also read an MA Demostage file and eight [Vectorworks Vision samples](https://university.vectorworks.net/mod/page/view.php?id=5792). Six contained fixtures. Each received one 250 mm position revision with all other archive resources checked byte for byte after decompression. The independent readers agreed with Studio on all 164 fixture IDs, breaks, starts and slot widths across the original and revised files. Counts refer to file entries. The examples can share equipment.

| Source | Fixtures | Occupied slots |
| --- | ---: | ---: |
| MA Demostage | 119 | 7,508 |
| Vision Motion Demo 2 | 17 | 697 |
| Curtain Pipe | 12 | 492 |
| DS Truss | 8 | 328 |
| Spiral Truss Hi | 4 | 164 |
| Spiral Truss Lo | 4 | 164 |

A separate Chrome test opened the MA Demostage MVR and matched 119 fixtures. It exercised undo, redo, a 250 mm edit, the changes-only report, a revised MVR and a saved tour map. The 54 scenic objects were reduced from 108,701 source triangles to 20,503 for the Studio preview. **Update original** retained all the embedded resources byte for byte after decompression. Keep the source archive when you need full geometry.

The other three Vision archives contained scenery only. Studio opened 16, 4 and 4 scenic placements respectively. See [the console and CAD study](console-study.md#results-from-actual-exchange-files) for more detail. These results do not establish successful loading by a specific vendor application. Check on the actual recipient version in an offline workspace before delivery.

## Repeat the checks

Run from a checkout with project dependencies installed. The Python comparison needs two optional libraries. The generated Nightfall tests do not require any vendor files.

```sh
npm test -- src/studio/__tests__/mvrTouring.test.ts
python -m pip install pymvr==1.0.7 pygdtf==1.4.5
python scripts/check_portable_mvr.py
```

To test a trusted local fixture plot with linked profiles, use `python scripts/cross_read_mvr.py "Plot.mvr"`. This additional test requires a movable fixture and verifies the original vendor resources and one Studio revision in memory. Sample archives are excluded from the repository.
