# Video interchange in Wall Studio

[Open Wall Studio](https://eric-rolph.github.io/open-ambilight/walls.html?panel=direct) and load the song. Choose **Director** to find the frame rate and two export buttons below the decision list. The top **Open** button accepts all three formats. Each score covers one full song.

| File | What travels | What stays local |
| --- | --- | --- |
| **Save score** · `.walls.json` | Full wall edit, song hash and duration. Use this as the master. | Media, live connections and operator settings |
| **OTIO** · `.otio` | Video edits, clip names and source trims. Wall metadata preserves the generated look, colors, pins, speed, dip, simulation settings, media slots, mask, composite, flash timeline and song identity. | Rendered pixels, audio, source paths, URLs and live inputs |
| **EDL** · `.edl` | Frame-rounded CMX 3600 cut list with reel IDs and source trims | Colors, transitions, generator edits, flashes, custom names, song identity and media |

## Share a wall with the lighting production

Save the wall edit in Studio to carry its cuts, pins, simulated laser choices and flash schedule with the lighting cues. Each native show, full production package and set list entry keeps an independent copy. The wall is linked to the recording’s SHA-256 fingerprint and the show's exact duration. A different recording or an extended timeline leaves the edit offline. Restoring both values reattaches the original cuts at their original times. Revising the rig through MVR preserves the local edit. The drawing contains no video timeline.

In a production ZIP open **production.json** to recover the entire show. For the video editor, look under **video/** for **wall.json**, **wall.otio** and **wall.edl**. The latter two use 30 fps. Wall JSON and OTIO retain the procedural settings. The EDL carries only frame-rounded cuts, source trims and reel IDs. If a cut rounds to zero frames or an exchange copy exceeds a format limit, **README.txt** lists the missing file and the reason. The master keeps the edit.

Wall JSON and native OTIO imports allow 62.5 microseconds of duration difference between decoders of the same recording. Cut times and source trims stay in seconds. Older Wall Studio JSON may lack a duration. Check the timeline end when opening these files.

The package carries logical source slots. Relink footage in Wall Studio. Previewing or saving wall cuts does not program DMX channels, connect a media feed or enable physical effects.

## Handoff and return

1. Save the native master. Select the editor’s frame rate. Export OTIO for subframe decisions or EDL for frame-based video editing.
2. In an external editor keep one continuous video track of straight cuts. When returning OTIO, preserve the `org.openambilight.walls` metadata and the logical references. Changing a clip name, order, source in or duration updates the edit. Preserve overall duration. The flash schedule remains tied to the song. Other editors see offline references and cannot render the procedural visuals from this file.
3. Choose **Open**. A review shows the cut count, duration, frame rate, any source slots and what will be discarded. For a third-party non-drop EDL choose its actual rate. Frame rate cannot always be inferred from labels. A logical 30 fps EDL from Wall Studio opens directly if the media deck is empty.
4. Choose **Replace wall score**. Playback pauses. Imported OTIO and EDL start with the wall flashes switch off. Footage and other lighting may still flash. Replacing unloads the existing deck. Undo restores the previous score only. Use **Sources** to add media in slot order, then **Director → Wall source** to link each slot. Missing media uses a generator fallback. No URL from a timeline is fetched.
5. Check the first cut, the drop at 30 seconds and the final cut before saving a new native score. Review names before sharing a file.

## Supported subset

- [OpenTimelineIO](https://opentimelineio.readthedocs.io/en/v0.18.1/tutorials/otio-serialized-schema.html) JSON uses Timeline.1, Stack.1, Track.1, Clip.1 or Clip.2, RationalTime and TimeRange. Wall Studio writes Clip.2. Clean third-party timelines without Wall Studio metadata import as pinned cuts. Missing and external references can map to six offline sources. The source trim accounts for a declared media start time. If there is no available range, the source trim is measured from zero. Extra audio tracks and markers are ignored. An external timeline must match the song to within half a final clip frame. A native return needs the same music hash and full duration. Partial metadata, disabled items, extra video tracks, nested sequences, gaps, track trims, retimes and editorial effects are rejected. Flatten or render those elements first.
- [CMX 3600](https://github.com/OpenTimelineIO/otio-cmx3600-adapter) supports 23.976, 24, 25, 29.97, 29.97 drop-frame and 30 fps. Fractional rates use 24000/1001 or 30000/1001. The first record time becomes zero. Reel IDs LOOK0001 through LOOK0016 and SLOT0001 through SLOT0006 identify generators and deck slots. Ordinary named reels or file references map to available slots. AX needs a clip name or file reference. BL, BLK and BLACK become dark wall cues. Source and record spans must match. No midnight wrap, audio rows, wipes, dissolves or speed changes. The main Show Studio GPU panel still reads the original zero-origin logical 30 fps cut list.
- **Limits** include 512 cuts, at least 0.1 seconds between cue starts, six deck slots and 4 MiB per interchange file. Save a native score for the exact song and design. A video timeline does not transfer a lighting rig or the full project of another application.

## Reproduce the independent check

Run `npx vitest run src/walls` for the routing and data checks including the 512-cut stress case. Build and serve the app locally. With Chrome, Playwright, OpenTimelineIO 0.18.1 and otio-cmx3600-adapter 1.0.0 installed in a test environment, run `python scripts/smoke_wall_interchange.py http://127.0.0.1:5191/` using the actual server address.

On Nightfall the independent CMX reader checked all 62 Club cuts, their reel identifiers, record starts, source starts and full sequence duration at all six rates. The OTIO library renamed the opening cut and rewrote the timeline. Reimport matched the score with the new name to a numeric tolerance of 10⁻⁹. A separate timeline generated in the library supplied 120 cuts across six external references at 25 fps with a one-hour start. The browser check also covered review, cancel, undo, mobile width, offline media and rejection of an extra video track. These checks cover the interchange library and browser, not a particular commercial editor or physical video processor.

## Test a production handoff

Run `npx vitest run src/studio/__tests__/projectWall.test.ts` for native files, set lists, recovery, protected transitions, CAD and virtual output. With the same Python readers listed above, run `python scripts/check_project_wall.py` from the repository root. The test builds a 400-fixture Nightfall ZIP, compares all 62 video cuts and six logical slots in both formats and edits a shot name using OpenTimelineIO. After reimport and native reload it checks the remaining wall decisions to a numerical tolerance of 10⁻⁹. It also compares encoded lighting packets at 40 Hz across the full song with and without the wall. Both runs use the same offline playback implementation. The test sends no packets to equipment.
