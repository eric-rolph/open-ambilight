# ILDA artwork exchange

Open **Laser design → Artwork** in Studio. This is an offline illustration workflow. Never send an exported schematic to a projector. An ILDA file says nothing about audience exposure, equipment calibration or venue approval.

1. Choose **Open ILDA** and select a local `.ild` or `.ilda` file. Parsing happens in the browser.
2. Scrub or play the source frames. The source preview uses original sample data. The selected preview speed is local. Choose **XY**, **XZ** or **YZ** on 3D frames. A mint preview marks unavailable palette colors.
3. **Save original** keeps every file byte. **Export range** keeps the inclusive first and last frames, every projector present in the range, active palettes, point colors and indices, blanking, depth and repeated positions. It renumbers the selected frames in file order and writes a new end marker. Neither download incorporates subsequent stage edits. Keep your source separately.
4. To create editable stage artwork, select one continuous XY stroke and choose **Use stroke**. The smaller preview shows the simplified outline using the first available color. Transfer keeps timeline colors, projector placement, animation, zones and selected effects. **Undo draft** restores the prior outline. **Cancel import** leaves it untouched. The full sequence is held only during review.
5. Edit points and check **Join last to first**. A matching start and end point in the imported stroke sets this automatically. Review all modeled areas before **Apply design**.
6. **Save ILDA** downloads the current draft outline as `Artwork.schematic.ild` in one 2D true-color frame using the first selected timeline clip's color. For the complete editable simulation, use **Review JSON** or save the Studio show.

## File scope

The parser follows [ILDA Image Data Transfer Format revision 011](https://www.ilda.com/resources/StandardsDocs/ILDA_IDTF14_rev011.pdf), sections 3–5. Formats 0 and 1 supply indexed 3D and 2D coordinates, format 2 updates a projector's palette, and formats 4 and 5 supply true-color 3D and 2D coordinates. The reader validates section lengths and last-point flags. It accepts sector-aligned legacy files with zero padding. If at least 32 trailing zeros follow a complete frame with no end header, Studio marks an inferred end. It cannot recover truncated records or LAZR data. Range exports preserve the original point format and write the zero-record end header. New schematic outlines use format 5.

The stage outline tool projects 3D geometry onto XY and treats blank records and known black samples as stroke breaks. It omits isolated points and consecutive duplicate locations. The editor holds a single outline of up to 24 nodes. For denser strokes it retains the endpoints and repeatedly adds the vertex farthest from its current segment until the node budget is reached or the remaining segments are straight. Fine features can change. Only the selected geometry transfers. Use range export for full point data. IDTF carries no playback timing.

Limits are 4 MB, 250,000 records, 4,096 frames, 4,096 strokes per frame and 65,536 strokes overall. Split longer sequences before importing. Tests cover coordinate extremes, byte order, projector-specific palettes, blanking, closed paths, reduction, invalid data and reopen after export.

```powershell
npm test -- ilda projection
```

The [ILDA sample archive](https://www.ilda.com/technical.htm) exercised nine readable files, including a 916-frame animation. Point records in all nine matched after full-range export and reread. Three examples use padding before EOF and one uses zero padding with no EOF. Two other archive entries were rejected. EARTH.ILD starts with LAZR and PIG.ILD is one byte shorter than its declared point section. No third-party artwork is bundled.

See [IDN-Hello identification](idn-monitor.md) for the separate read-only unit inventory tool. Neither workflow emits laser control commands.
