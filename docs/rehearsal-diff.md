# Rehearsal changes

Open the show name in Studio and choose **Run & exchange → Rehearsal changes**. You can also search the file menu for **diff**.

1. Before a rehearsal, click **Save snapshot**. Keep the timestamped `.show.json` file with your production notes. A whole-show [production ZIP](production-exchange.md) works too.
2. After editing, reopen **Rehearsal changes**. Drop the earlier file into the dialog or click **Choose file**. The left column shows the earlier version and the right column shows the project as it stood when the dialog opened.
3. Check how many fixture and cue IDs match. Start with **Patch** for DMX changes and expand any current patch warnings. Use **Rig** and **Set** to review physical changes, including fixture positions and attached scenery in metres. **Focus** lists recorded pan and tilt by cue and fixture.
4. Search for `cue 2 65%` or a fixture name. Choose **Layers** to see authored values and palette changes after Song arc processing. **Song arc** lists the cue’s own percentage, palette, lock and shape edits. **Playbacks** covers the executor stack and recorded actions.
5. **Export CSV** includes all matching pages with item IDs. Clear the filters to export the entire change list. Keep the complete snapshot for recovery.

Comparison runs in a browser worker. It never opens the earlier version for editing, connects to equipment or changes the current patch. Close the dialog and use Studio’s regular editing and Undo controls to make corrections.

## How to read the report

- Stable IDs survive renames. A different ID counts as removal and addition, even if both objects have the same name. Reorder checks compare the relative order of surviving IDs. An added or removed cue includes a summary of its layers.
- Take events, timecode markers, channel definitions and keyframes use their position within the parent record. Inserting an event can change several rows. Mesh edits show the count of changed coordinates or indices and the first difference.
- Fixture positions use the front-left deck corner as the origin, followed by elevation and depth upstage. Changing the venue dimensions can move a normalized fixture. Rig changes alone do not prove structural or electrical suitability.
- The comparison covers saved Studio data. It cannot detect physical focus drift or compare external console files, recordings or media assets. Use a complete Studio show or production archive. To compare a song in a set list, open that song in Studio first.
- Comparison accepts JSON up to 32 MiB and production ZIPs up to 64 MiB. Snapshot download follows Studio’s 16 MiB single-show limit. The report stops with an error above 100,000 rows or 24 million characters. Use a closer baseline if it exceeds those limits.
