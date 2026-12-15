# ILDA artwork exchange

Open **Laser design → Artwork** in Studio. This is an offline illustration workflow. Never send an exported schematic to a projector. An ILDA file says nothing about audience exposure, equipment calibration or venue approval.

1. Choose **Open ILDA** and select a local `.ild` or `.ilda` file. Parsing happens in the browser.
2. Choose the frame and then one continuous visible stroke. The small preview shows the simplified outline using the first available sample color. If an indexed frame lacks the corresponding palette, it uses a preview color and displays a warning. The frame selector includes projector numbers.
3. Check any warning about 3D flattening, isolated points or reduced detail. **Use stroke** replaces the draft outline only. It keeps the timeline colors, projector placement, animation, zones and selected effects. **Undo draft** restores the prior outline. **Cancel import** leaves it untouched.
4. Edit points and check **Join last to first**. A matching start and end point in the imported stroke sets this automatically. Review all modeled areas before **Apply design**.
5. **Save ILDA** downloads the current draft outline as `Artwork.schematic.ild` in one 2D true-color frame using the first selected timeline clip's color. For the complete editable simulation, use **Review JSON** or save the Studio show.

## File scope

The parser follows [ILDA Image Data Transfer Format revision 011](https://www.ilda.com/resources/StandardsDocs/ILDA_IDTF14_rev011.pdf), sections 3–5. Formats 0 and 1 supply indexed 3D and 2D coordinates, format 2 updates a projector's palette, and formats 4 and 5 supply true-color 3D and 2D coordinates. The reader validates section lengths, last-point flags and the zero-record end header. The writer uses format 5.

The importer projects 3D geometry onto XY and treats blank records and known black samples as stroke breaks. It omits isolated points and consecutive duplicate locations. The editor holds a single outline of up to 24 nodes. For denser strokes it retains the endpoints and repeatedly adds the vertex farthest from its current segment until the node budget is reached or the remaining segments are straight. Fine features can change. Only the selected geometry transfers. Per-point colors, frame timing, other strokes and depth do not round-trip.

Limits are 4 MB, 250,000 records, 4,096 frames, 1,024 strokes per frame and 8,192 strokes overall. Split longer sequences before importing. Tests cover coordinate extremes, byte order, projector-specific palettes, blanking, closed paths, reduction, invalid data and reopen after export.

```powershell
npm test -- ilda projection
```

See [IDN-Hello identification](idn-monitor.md) for the separate read-only unit inventory tool. Neither workflow emits laser control commands.
