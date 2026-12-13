# Building a set in Studio

[Festival rig](https://eric-rolph.github.io/open-ambilight/?show=positions) · [Theatre rig](https://eric-rolph.github.io/open-ambilight/?show=positions&rig=theatre)

Choose **Set** above the stage to open **Set designer**. You can work directly in 3D, in the scaled drawing and in the inspector. The examples save independently of your own show. Clear **Show stock stage** to hide the built-in rig, booth and audience while keeping your own scenery. A rock backdrop stays in place.

## A quick build

1. Add a **Platform**. Set its width, height and depth in metres. Use **Rest on deck** to put its lowest point on the floor.
2. Add **Steps**. Choose **Plan** and drag them towards the front of the platform. In **Front**, set their height to match the platform.
3. Add a **Truss**. To build an upright, give it 90° of roll, rest it on the deck, then duplicate it to make the other support.
4. For a home installation, start with **House**. Its ridge runs upstage. **Wall** adds a thin panel. Choose **Column** for a round post.
5. Review the 3D preview and choose **Apply set**. Until then, edits live in a draft. Undo and redo affect piece edits inside the inspector. Cancel or Escape discards the draft.

Select a piece from the list if several overlap. Drag the shape to move it. Pull a colored square to resize the piece about its center. Width is teal, height is orange and depth is violet. A handle that faces straight into the drawing is hidden. Change views to see the third axis. **Fit selection** magnifies the drawing without changing the piece. **Center on deck and shrink to fit venue** changes its actual placement and, if necessary, its size.

The snap menu affects drags. Choose Free to move continuously, or enter exact values in the fields. The drawing grid adjusts with the view. Small violet points mark the fixture positions.

## Move a lighting position

1. Open the festival rig. **Truss 1** carries 24 of the 400 fixtures. The four overhead rows and six side towers have 144 attached fixtures altogether. The other 256 remain independent. In the theatre, 28 lights hang on three bars. These are example plots.
2. Choose **Balcony**. Drag the cross at the center of the selected truss to change its height and horizontal position. **Shift-drag** to move along the deck. Use Plan or Balcony whenever a low camera is level with the truss.
3. Drag a single dot along the bar. For a closer look, use **Fit selection**. Select **Fixtures** to enter offsets from the piece center along its own width, height and depth. A rotated tower uses the same local axes.
4. Under **Object**, change the width, angles or trim. Lights move with their support. A resize scales the offsets in proportion to each changed dimension. Sizes of the fixtures, addresses and recorded pan and tilt values are preserved. A move that takes a fixture center outside the venue fails as a group.
5. Choose **Check focus**. Click empty space in **Plan** to move the mark, then use **Front** or **Side** to set its height. The counter shows how many attached fixtures can aim at that point in the simulation. Unavailable heads stay dark. The temporary look never goes into the cue list.
6. Recheck individual focus, stage marks, [focus paths](focus-paths.md) and cable lengths after a move. **Position sheet** downloads all attachments, patch, local and world coordinates, circuits and entered watts. Choose **Apply set** to keep the changes together.

The focus check uses the mount and travel model in Studio. It cannot establish unobstructed sightlines, photometric coverage, physical clearances or truss capacity. Entered watts are electrical planning data. Cable lengths remain as entered.

## Attach lights to a piece

Choose **Fixtures** on any venue-anchored piece, including a wall, house or imported mesh. Select **Pick** and click the dots in the lower drawing or type fixture numbers such as `3, 1-2, 7`. Input order sets the spacing order. **Attached** recalls the current list.

- **Link in place** keeps the current locations. Use this for an existing plot.
- **Space evenly** lays the selected lights along the piece's local width. **End inset** sets the margin at each end. **Drop** measures downward from the center line. One fixture goes in the middle. On complex geometry, position lights individually or link an existing layout in place.
- **Detach** frees the entered fixtures without moving them. Each fixture can belong to one piece. A copy starts without fixtures, and removing a piece leaves its lights in place.

For a house, use a wall or a narrow piece for each run. Link the surveyed positions, or space the fixtures and adjust their offsets. A strip counts as one fixture. Its individual pixels follow its existing pixel mapping.

Try “Raise truss 1 by 0.5 m” or “Move fixture 2 left 30 cm” in the direction field. The [Show assistant](show-assistant.md#build-a-set) exposes the editable commands. In the Windows launcher, try “Hang all on it for a solo piano interlude” with **Direct with AI**. Compare the spacing with “Hang all on it for an arena dance finale”. You can change individual positions or undo a whole direction.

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
