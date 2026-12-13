# Building a set in Studio

Choose **Set** above the stage to open **Set designer**. Pick a 3D camera to check the view from the audience. The small drawing in the inspector is where you edit. The large stage previews the result. Clear **Show stock stage** to hide the built-in rig, booth and audience while keeping your own scenery. A rock backdrop stays in place.

## A quick build

1. Add a **Platform**. Set its width, height and depth in metres. Use **Rest on deck** to put its lowest point on the floor.
2. Add **Steps**. Choose **Plan** and drag them towards the front of the platform. In **Front**, set their height to match the platform.
3. Add a **Truss**. To build an upright, give it 90° of roll, rest it on the deck, then duplicate it to make the other support.
4. For a home installation, start with **House**. Its ridge runs upstage. **Wall** adds a thin panel. Choose **Column** for a round post.
5. Review the 3D preview and choose **Apply set**. Until then, edits live in a draft. Undo and redo affect piece edits inside the inspector. Cancel or Escape discards the draft.

Select a piece from the list if several overlap. Drag the shape to move it. Pull a colored square to resize the piece about its center. Width is teal, height is orange and depth is violet. A handle that faces straight into the drawing is hidden. Change views to see the third axis. **Fit selection** magnifies the drawing without changing the piece. **Center on deck and shrink to fit venue** changes its actual placement and, if necessary, its size.

The snap menu affects drags. Choose Free to move continuously, or enter exact values in the fields. The drawing grid adjusts with the view. Small violet points mark the fixture positions.

## Coordinates and attachment

X runs from left to right as seen from the audience. Y measures elevation above the deck. Z starts at the front edge and increases towards the rear. All three coordinates refer to the piece center. A 1 m high platform at Y = 0.5 m rests on the deck. Front shows X and Y, Plan shows X and Z, and Side shows Z and Y. Rotation applies roll about Z, then pitch about X, then yaw about Y.

To use your own fixture housing, import it or create a piece and change **Anchor** from Venue to a fixture. Its center snaps to the fixture. X, Y and Z now specify offsets in metres. The body follows the fixture's position via its stable ID. It stays fixed during pan and tilt. Position it clear of the built-in lens and hardware. This is visual geometry only. It does not change light output, addressing, control modes, collision limits or structural loads.

Choose Venue to detach at the current position. If the fixture is deleted, the piece remains in the list with a missing anchor. It stays hidden until you relink or detach it. Resolve missing anchors before exporting.

## Build walls from a DXF ground plan

1. In **Set designer → CAD import & export**, choose **Ground plan · DXF**. Export an ASCII DXF from the venue drawing, using model space and a separate layer for each group of walls or guides.
2. Set wall **Height** and **Thickness** in metres. For floor guides try 0.01 m high and 0.05 m thick. Enter one exact layer name to isolate it, or leave the field empty. Matching ignores case.
3. Choose the file’s source units. **DXF units or metres** reads [Autodesk’s $INSUNITS header](https://help.autodesk.com/cloudhelp/2026/ENU/AutoCAD-DXF/files/GUID-A85E8E67-27CD-4C59-BE61-4DC9FADBE74A.htm) for inches, feet, millimetres, centimetres or metres. A missing or unitless header defaults to metres. Use a manual override when drawing units differ from the header or the file uses another scale.
4. Choose **Keep coordinates** to preserve the origin and elevation. Use this for each import when layering several drawings in the same coordinate system. Otherwise Studio centers the imported walls together and places the lowest base on the deck. File X goes right, Y goes upstage and Z is elevation.
5. Click **Import**. Check the **Plan** view and the count of skipped objects. Each segment becomes an editable wall named after its layer, such as `Venue · 2`. Undo removes the entire import together. After **Apply set**, try “Move \"Venue · 2\" up 0.5 m” in [Show assistant → Set directions](show-assistant.md#build-a-set).

The importer follows horizontal [LINE endpoints](https://help.autodesk.com/cloudhelp/2023/ENU/AutoCAD-DXF/files/GUID-FCEF5726-53AE-4C43-B4EA-C84EB8686A66.htm) and open or closed [LWPOLYLINE centerlines](https://help.autodesk.com/cloudhelp/2024/ENU/AutoCAD-DXF/files/GUID-748FC305-F3F2-4F74-825A-61F04D757A50.htm). It uses your chosen thickness regardless of source line width. It reads [entity layer, visibility and space flags](https://help.autodesk.com/cloudhelp/2024/ENU/AutoCAD-DXF/files/GUID-3610039E-27D1-4E23-B6D3-7E60B22BB5BD.htm). Export only relevant layers because CAD layer-table settings such as freeze are ignored.

Blocks, arcs, circles, sloped lines, paper space, extruded geometry and polylines with any curved segment are skipped. Explode blocks and approximate curves with short straight segments in CAD first. Segments under 1 mm are skipped. A single imported plan may span up to 1,000 m along each axis, including wall thickness. The existing set and incoming walls must fit the piece and triangle limits below. Save the Studio show to retain the individual walls.

## Sharing geometry

Expand **CAD import & export**. Choose source units for OBJ or DXF, then select **Import**. By default a file becomes a single editable mesh centered on the deck. Check **Keep coordinates** to preserve a survey origin or to reimport one of Studio's exports in place. Use metres for Studio exports. glTF and GLB already use metres.

| File | Reads | Writes |
| --- | --- | --- |
| [Wavefront OBJ](https://www.loc.gov/preservation/digital/formats/fdd/fdd000507.shtml) | Y-up vertices and convex polygon faces with positive or relative indices. Triangulate concave faces first. | Y-up triangle faces |
| [ASCII DXF](https://help.autodesk.com/cloudhelp/2024/ENU/AutoCAD-DXF/files/GUID-747865D5-51F0-45F2-BEFE-9572DBC5B151.htm) | **3D mesh** reads Z-up 3DFACE triangles or quads in ENTITIES. Convert solids and blocks to faces in CAD first. **Ground plan** reads straight lines and lightweight polylines as separate walls. | Z-up R12 3DFACE triangles |
| [glTF 2.0](https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html) | Static triangle meshes in a GLB with a binary chunk, or JSON glTF with embedded base64 buffers. Supports nested node transforms, float positions and optional unsigned indices. | Binary GLB with Y-up triangle positions |

For OBJ and glTF, positive file Z points towards the audience. DXF uses positive Y towards the back of the stage. Import reads the chosen file locally. It never requests sidecar files, textures or external URLs. Bake animation and triangulate the model first. Use uncompressed geometry and ordinary, non-sparse accessors.

**Export set** writes the draft's custom pieces in world coordinates, including linked bodies. It omits stock scenery, lighting fixtures, textures, materials, cue data and control information. Reimporting merges the surfaces into one mesh with one editable color. Save the Studio show to preserve individual pieces, transformations, colors and fixture links.

Files are limited to 12 MiB. A set supports 256 pieces and a combined 24,000 triangles, including generated primitives. Dimensions range from 0.001 to 1,000 m. If a large building exceeds the budget, export a simplified exterior shell and check source units before import.
