# Arrangement locator exchange with Ableton Live

Use a trusted copy of the original `.als` set. Keep its audio files, samples, plug-ins and library available in Live. The project is processed locally. No clips or scripts run in Studio. Saved copies retain the original set's private data, links and devices.

1. Check [Arrangement View](https://www.ableton.com/en/manual/arrangement-view/) against the song. Arrangement beat zero must coincide with the first second of audio. The conversion uses elapsed seconds from the start of the set at its original BPM. A count-in, pickup, displaced render or separate song start needs manual alignment.
2. Name a Live locator exactly like a unique Studio cue, including capitalization, or start its name with a cue number such as `[OA 2] Glass strings`. The bracketed number selects the current one-based cue position. Recheck those numbers after adding, deleting or reordering cues.
3. Review matching start times. The first cue stays at zero. A change must keep all cue starts in order and inside the song. Unmatched cues and unrelated locators keep their timing. Studio keeps its own audio, beat grid, effects, fades, and playback programming.
4. Saving a copy updates the time of matching locators and inserts numbered locators for missing cues. Existing names, IDs, annotations and unrelated XML remain in place. An unrelated locator occupying a destination time blocks the change. Resolve it in Live first. Review the result in an offline copy of Live.

## Review a returned set

In **File exchange → Native projects**, select the original ALS. Prepare and save a separate revision. Open the copy in Live, inspect the locator bar, save as a new file and reopen it. Use **Compare return** with the saved ALS. Keep the source, revision and return private. All three contain original project data even when a report hides its contents.

The comparison includes a row for the arrangement BPM and one row per locator ID showing beats and seconds. A reordered locator list can match. Changed IDs appear as additions and removals. Studio also checks locator names, annotations, other locator fields, each track in document order, the main track with automation and remaining set XML. Reports flag changed settings without quoting their contents. XML attribute order, indentation, comments and compression changes are ignored. A Live save can rewrite settings or reorder tracks, so inspect flagged differences in Live. A file comparison cannot verify linked audio, plug-in behavior or playback.

The return tests cover reordered and missing locators, changed timing, changed clip starts and paths, privacy, malformed records and a first revision of a locator-free set. File rehearsals with Live 11.3.35, Live 12.4.3 and the TouchDesigner TDAbleton Live 11 demo added 32 Studio cue locators each. All original track and settings checks matched, including the four existing demo locators. The Live 12 tempo automation example was rejected. These checks used existing files and did not launch Live.

## Limits and verification

The adapter handles single-member gzip sets with standard minimal headers, UTF-8 XML, Live 10–12 locator fields and one constant master tempo event that agrees with the manual control. [Automated tempo](https://help.ableton.com/hc/en-us/articles/209772085-Setting-exact-BPM-values-in-the-Arrangement-View), tempo-leading clips and ambiguous maps are rejected. Limits are 8 MiB compressed, 24 MiB expanded and 4,096 locators. This adapter does not convert an audio project, produce a standalone set, or control playback.

Tests added all 32 Nightfall cue starts to public examples saved by [Live 10.1.25](https://github.com/offlinemark/dawtool/blob/44f3e19ffc686477051e2d8a9049a838018d6256/tests/als/als0.als), [Live 11.3.35](https://github.com/live-daw-tools/als-parser/blob/94fe482d66e9492f840fc59cc95f9a82a8c2ab35/tests/test-data/projects/Bar%20Project/Bar.als) and [Live 12.4.3](https://github.com/kevinkirsten/ableton-als/blob/85ca581246d3833b996741a2a16b860f31361140/site/sample/Demo%20Set.als). Python gzip and ElementTree independently verified 42, 32 and 32 locators and identical XML outside the locator blocks. The first example retained all ten unrelated locators. [A Live 12 automation example](https://github.com/offlinemark/dawtool/blob/44f3e19ffc686477051e2d8a9049a838018d6256/tests/als/L12-automation.als) was rejected. No source project is redistributed. Native Ableton Live loading and playback remain unverified.

Run `npx vitest run ableton` to reproduce synthetic timing, collision, malformed input, XML preservation and gzip integrity checks.
