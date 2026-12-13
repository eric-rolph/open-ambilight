# Classic 3D scenes

## Start a design

1. Open Designer in Classic and choose a project from **New layout**. **120-light roofline** divides one strip into four runs of 36, 32, 28 and 24 pixels. Set the physical strip count to 120 in **Outputs** if that matches your hardware. The template only edits the virtual design. **Family home** includes windows, a garage, trees and a front walk. **Club stage** starts with a small rig. **Touring festival** has 400 lights. **Red Rocks · inspired** is a visual approximation built from generic stage dimensions and sandstone shapes. Use measured dimensions for a real site.
2. Pick **Select** and drag an object. Drag a size handle to resize it. Hold Shift while dragging to change elevation. Orbit on empty space, right-drag to pan, and use the wheel to zoom.
3. Pick a light model under **Build**. Select a structure, then use **Fit selected light**. To change the mounting line, select the light and choose a structure and edge under **Mount**, then **Fit**. Moving or resizing the structure updates its attached lights. **Detach** keeps the current shape and location and turns a generated light into a manual one.
4. For a custom run, choose **Draw lights**, place at least two points, and press Enter. Drag the points to reshape the wire. Escape cancels an unfinished run.
5. To light many objects together, choose a **Light package**, set its scope to **Whole site** or **Selected structure**, and press **Apply package**. The package replaces generated lights in that area and keeps manual runs. Check the pixel counts against the actual hardware. Changing the length of an existing run keeps its pixel count.
6. Choose **Fixture colors** to inspect the individual colors, or choose a holiday, library or music source. **Undo** restores the previous layout after an edit, import or template change.

**Playback** controls one light independently. Keep **Follow the show** for synchronized music and holiday cues. Use a steady, breathing or chasing base color for an accent, or **Reverse wiring** for a string that starts at the opposite end. Scene JSON preserves these optional settings as `light.playback` and `light.reverse`. Set 3D resolution to **Fast**, **Auto quality**, or **Detail** depending on the rig and your display.

## Save and reopen

Classic keeps the working scene in local browser storage. Use **Export** to download a portable `.scene.json` backup, especially if the storage indicator reports that the browser is full. Use **Import** to open a local JSON or GeoJSON file up to 32 MB. Import replaces the current canvas.

| Input | What appears in Designer |
| --- | --- |
| Classic scene | Geometry, positions, point paths, attachments, fixture settings, and patch notes |
| Classic backup or stage layout | The fixture list projected onto a flat stage. Original addresses, groups, targets and pixel counts carry over |
| Studio version 6 show | Venue dimensions and fixture positions, groups, aim, zoom and patch fields. Studio universe 1 becomes Classic universe 0 |
| GeoJSON | Editable building blocks from the outer rings of Polygon and MultiPolygon features |

Classic scene exports contain the design. Keep audio, cues, Studio fixture personalities and device configuration in their original projects. A flat Classic fixture layout cannot represent arbitrary 3D bends or mounting relationships. Keep the scene JSON to preserve those details.

## Local building footprints

Use longitude followed by latitude in degrees. Select a small area up to 4 km across and close each polygon by repeating its first coordinate. A single geometry, a Feature or a FeatureCollection works. A local OpenStreetMap export must be in GeoJSON format. Filter the file to buildings first, since Classic treats all polygons as building footprints. It skips non-polygon features and interior holes.

Classic centers the footprint bounds, converts distances to approximate metres, and puts north toward negative Z. Building names use the feature name when available. Heights use the height or building height tag in metres or feet. A level count gives 3.1 m per storey. Other buildings start at 5.8 m. Check these estimates before placing lights.

The scene stores local points and building labels. The importer discards original geographic coordinates and other tags. It works offline without an API key.

## Scene format

The [JSON Schema](../src/classic/model.schema.json) describes the fields and allowed values. The format identifier is `open-ambilight/scene-1`. Unknown versions require a compatible importer. The following minimal scene opens an empty site.

```json
{
  "format": "open-ambilight/scene-1",
  "name": "Front garden",
  "mode": "home",
  "width": 24,
  "height": 11,
  "depth": 18,
  "nodes": []
}
```

- Coordinates are metres from ground center. X increases to the right, Y goes up and Z points toward the viewer. Object positions are centers. A house's height covers the walls, and `roof` adds the gable rise.
- A node has a unique `id`. Its `parentId` links it to a structure. A named `edge` binds a run to that edge. A spot can use `anchor` from 0 to 1 along the edge. The `points` list uses absolute world coordinates. A closed light path repeats its first point and samples each LED once.
- Angles are degrees. Yaw rotates around Y. Pan 0 faces positive Z and pan 90 faces positive X. Tilt 0 points down, 90 is horizontal, and 180 points up. Zoom is the full beam angle. Roll turns a planar light clockwise when viewed from the front.
- Classic numbers universes from 0 and channels from 1. Automatic patching reserves disabled fixtures and keeps a pixel or moving head within one universe. Profiles are generic planning estimates. The primary strip receives the combined show when connected. Other targets are saved as patch notes.
- A scene can contain up to 8,192 nodes, 250,000 light pixels, 8,192 points per path and 150,000 points overall. The importer also checks for duplicate IDs, missing parents, circular links and attachment chains deeper than 32 levels.
