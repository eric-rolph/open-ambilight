# Revise fixture positions in a DXF drawing

Open **Set designer → Fixture positions → DXF blocks**. This tool moves existing fixtures and their matching block references. Use **CAD import & export** for scenic meshes and ground-plan walls.

## Send a drawing to a designer

1. Choose **Export markers**. Studio writes an ASCII DXF with one numbered marker block per fixture, grouped on layers such as `OA_TRUSS` and `OA_FLOOR`. The visible number reflects patch order at export. Each marker carries its Studio ID in the hidden `FIXTURE_ID` attribute.
2. Move the blocks in your CAD editor and keep their attached attributes. Use metres and keep the origin at the downstage left corner as seen from the audience. X runs right, Y runs upstage, and Z measures height above the deck.
3. Return to the same Studio show and choose **Open DXF**. The default mapping follows the persistent IDs even after patch reordering. If the CAD editor stripped the units header, select metres and click **Review**.

## Start with an existing drawing

Choose the ID attribute tag on the fixture blocks and the matching field in Studio. Tags and the optional layer filter ignore case. ID values retain case and leading zeroes. Whitespace at the ends is trimmed.

| Match with | Use when |
| --- | --- |
| Studio ID | The drawing has each fixture's persistent Studio ID. |
| MVR FixtureID | The rig came from an MVR and has unique retained FixtureID labels. Copies cannot claim their original's label. |
| Fixture number | The drawing has the current one-based Studio fixture numbers. Check patch order before trusting this match. |

Set units explicitly or use the drawing’s `$INSUNITS` declaration. Studio recognizes metres, centimetres, millimetres, feet and inches. Enter the drawing coordinates of the downstage left deck corner under **Origin**. If your survey uses the downstage center instead, enable **Center X** and enter that point. The origin uses drawing units. Comparisons use metres.

For example, if downstage center in a millimetre drawing is (50000, 12000, 3000), a mount at (51500, 16000, 9000) is 1.5 m to the right, 4 m upstage and 6 m above the deck. For a flat plot choose **Plan only**. Each side then keeps its own elevation.

## Review and return changes

- Choose **Review** after changing the mapping, moving fixtures, or undoing a move. The list shows Studio and drawing coordinates for each change. Check the skipped and unmatched IDs. Filter by layer if legends repeat IDs.
- Select individual rows or all eligible rows. Nothing is selected by default.
- **Move in Studio** applies the chosen DXF positions to the current draft as one undoable edit. Patch, cue data, orientation and hanging membership stay intact. Check support offsets, cable lengths and focus before applying the draft.
- **Save DXF copy** sends the selected Studio positions back to a new copy of the loaded drawing. Attached attribute labels move by the same delta. The tool leaves block definitions, rotation, scale, unrelated records and drawing line endings intact. Studio reopens the copy internally to check the revised positions.
- The source stays in the current editor session. **Clear drawing** forgets it. Each downloaded revision starts from the loaded source. Reopen a downloaded revision before making incremental changes to that revision.

## Exchange boundaries

Use ASCII or UTF-8 text DXF up to 12 MiB and 720,000 lines. The generated R12-style marker template requires printable ASCII Studio IDs. Drawings use standard model-space [INSERT](https://help.autodesk.com/cloudhelp/2020/ENU/AutoCAD-DXF/files/GUID-28FA4CFB-9D5E-4880-9F11-36C97578252F.htm) records with attached single-line [ATTRIB](https://help.autodesk.com/cloudhelp/2023/ENU/AutoCAD-DXF/files/GUID-7DD8B495-C3F8-48CD-A766-14F9D7D0DD9B.htm) values and named local [blocks](https://help.autodesk.com/cloudhelp/2024/ENU/AutoCAD-DXF/files/GUID-66D32572-005A-4E23-8B8B-8726E8C14302.htm). The insertion point must represent the fixture mount.

This workflow supports translation. It excludes tilted extrusion axes, arrays, nested references, anonymous and externally referenced blocks, paper space, multiline attributes and positions outside the venue. Duplicate drawing IDs in the filtered selection stop review. Missing or ambiguous show IDs are skipped. Changes under 0.0000001 m per axis are treated as rounding noise.

CAD-specific constraints, fields, associative dimensions and cached extents are not recomputed. Check the copy in the originating CAD editor before distribution. There is no native VWX or DWG editor here. A successful file check says nothing about a physical installation.

## Reproduce the independent reader check

Run `npm test -- dxfFixtures` for focused exchange tests including a 400-fixture Nightfall rig. With Chrome, Python Playwright, ezdxf 1.4.3 and a locally built site available, run the following.

```sh
python scripts/check_fixture_dxf.py path/to/built-site
```

The script intercepts all page requests locally. It opens 400 Studio marker blocks in ezdxf and creates an independent R2013 millimetre drawing with rotated, nonuniformly scaled references, custom attributes, XDATA and a paper-space duplicate. It checks selection, plan-only review, draft import, undo, redo and saving two adjusted blocks. The reader verifies all 400 positions, rotated label offsets and alignment, handles and layers. Every drawing line outside the changed coordinate values is compared.

Optionally supply `--bricscad-example path/to/insert_bricscad_level_1.dxf` to include the six existing references from [the ezdxf BricsCAD example](https://github.com/mozman/ezdxf/blob/master/examples_dxf/insert_bricscad_level_1.dxf) in the independent drawing. The script adds test blocks in memory and never writes to the example. This exercises foreign drawing content without running BricsCAD.
