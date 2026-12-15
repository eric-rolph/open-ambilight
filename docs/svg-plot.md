# Editing a fixture plan in SVG

Export the current rig as a 1:50 SVG plan. The top of the page is upstage. Each fixture group has a stable ID, a numbered center and an object label with its name, address and height. The reference frame uses stage millimetres. Colors identify the fixture banks.

1. Keep a copy of the original Studio project. Open the SVG in an editor that preserves group and circle IDs.
2. Select a fixture group or its bank and move it. In Inkscape, use **Layers and Objects** for vertical stacks. A mark such as **×8** means eight independent centers share a top-view location. Use the labels to choose the correct height. The stack labels are a snapshot and refresh on the next export.
3. Keep the reference layer, page origin, view box, IDs and circle shapes intact. Save as SVG without flattening, optimizing IDs, converting circles to paths, embedding media or introducing linked content.
4. Open the edited plan against the original rig. Check the proposed positions in metres from the left and downstage edges. Apply only after reviewing all affected fixtures. Save a fresh plan before the next revision.

The importer reads the transformed center of each original circle. It accepts nested [SVG transform lists](https://www.w3.org/TR/SVG11/coords.html#TransformAttribute) using translate, rotate, scale and matrix. Moving text, recoloring artwork or hiding a layer does not change the fixture. A transform can change the center of a group but cannot change hanging height, fixture orientation, patch, cue timing or optical settings. Check clearance, rigging and attachments independently.

Only Studio plans for the current fixture layout can be reopened. IDs and the original layout fingerprint prevent accidental merges across incompatible revisions. The importer rejects missing, cloned and ambiguous fixture groups, out-of-stage moves, external references, active content and unsupported document structures. It reads XML locally without inserting the file into the page. Use [MVR](mvr-interoperability.md) for three-dimensional exchange and external plots.

## Checks

Run `npm test -- src/studio/__tests__/svgPlot.test.ts`. The tests exercise a 400-fixture Nightfall plan, a move of 96 overhead fixtures, transformed child centers, fixture reordering, stale edits and invalid files. A separate Chrome check rendered 400 circles and translated one fixture through the SVG DOM. The saved result returned the same 250 mm horizontal and 125 mm upstage displacement in Studio. Native editor round trips remain unverified.
