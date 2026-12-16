# grandMA3 sequence and timecode exchange

Use this workflow when the lighting desk owns programming and a Studio rehearsal needs the same cue labels or musical timing. The original XML stays on disk. Studio edits a copy by replacing individual XML attribute values or filling omitted cue labels.

## Rehearse a revision

1. In grandMA3, [export an object](https://help.malighting.com/grandMA3/2.5/HTML/import-export.html). Use a single Sequence or Timecode in UTF-8 XML. Keep the source show and an unedited export.
2. Open the corresponding Studio production, then open the XML in File exchange. Check the chosen track, clock, match count and individual changes.
3. To bring desk changes into rehearsal, apply the comparison. To send the current Studio values back, write a copy and check that copy against the intended Studio revision.
4. Check any revised XML **offline** in an isolated duplicate of the original console show. Inspect pool references, commands, labels, destinations, offsets and timings before making production decisions. Studio never executes commands. A copied XML can still contain commands, macros, network references and automatic playback settings from its source. Use trusted files only.

### Sequence labels

A desk cue numbered 7 maps to the seventh Studio cue. Check that this numbering convention fits your production. Only positive integer cue numbers participate. OffCue, cue zero, fractional inserts and numbers beyond the Studio stack keep their original XML. Repeated numeric identifiers block exchange.

For a blank sequence exported by onPC, Studio retains its own names on import. A single-sequence copy fills blank cue names and the sole unnamed default part. Existing independent part names remain intact. The [native reload test](native-projects.md#recorded-checks) exercised both pre-labelled cues and 32 empty Nightfall slots in onPC 2.5.1.1.

Saving a Sequence alone updates the cue name and direct parts carrying exactly the same old name. Independent part labels, notes, timing, tracking, recipes, command strings, identifiers and fixture data stay in the file. This single-file operation does **not** update a separate timecode export. Use paired exchange when both files need to follow the same edits.

### Check programming after a native reload

In the native project review, compare the XML sent to the desk with an export from the saved and reopened show. A linked Sequence and Timecode pair uses the same Sequence check. The row total counts positive integer cue slots. The checker also compares the following records without inflating the cue count. One cue can produce several differences.

| Record | Comparison |
| --- | --- |
| Sequence and special cues | Playback and tracking properties, OffCue, cue zero, fractional inserts and unnumbered cues. The pool name is reported separately because importing into another slot can rename it. |
| Cue and part | Labels, trigger and release settings, assert, timings, command text and other exported properties. Numbered parts match by number. Parts without numbers retain their source order. |
| Stored fixture values | For direct Phaser records and those in an immediate PresetData block, compare the identity, settings, ordered steps, absolute and relative values, individual timing and shape fields. Step order and owning block remain significant. |
| Dependencies and extensions | Compare recipe data, external references, additional document records, unassigned elements, unknown attributes and significant text structurally. Unresolved or duplicate fixture keys retain their XML order. A structural change warrants desk review even when its playback effect is unknown. |

The desk can regenerate sequence, cue and part GUIDs. The comparison matches those owners by their roles and numbers, resolves known local reference fields against them, and rejects ambiguous local links. It preserves unknown GUIDs. XML indentation, attribute order and equivalent decimal spelling in recognized timing and value fields do not affect the result. Comments and the export version are outside the comparison.

With explicit tracking enabled, the report estimates how far a stored value can carry in a single forward pass. It keys direct moves by ID type, ID, attribute, selection and subfixture, then stops before the next matching move or cue release. A changed value includes the projected end cue in the detail. Fractional inserts participate. This estimate excludes wraparound, recipe evaluation, other playbacks, command execution and fixture personality interpretation. Review [sequence settings](https://help.malighting.com/grandMA3/2.5/HTML/cue_sequence_settings.html), [cue timing](https://help.malighting.com/grandMA3/2.3/HTML/cue_timing.html) and [stored cue parts](https://help.malighting.com/grandMA3/2.0/HTML/cue_store.html) on the desk.

### Paired sequence and timecode

Start with two trusted exports from the same production, data pool and console version. Use the Sequence and Timecode together to review each cue’s label and seconds in one row. Choose the first-event clock if the console has a lead-in before cue 1. A cue with both fields revised counts once. Studio cues outside the pair remain in place.

Studio joins the two sources before looking at the current Studio names. This lets the director rename cues and change their timing in the same pass. Saving updates the sequence labels and matching part names, the timecode destination labels and the corresponding event times. Both copies are checked together before delivery. Keep the files together and check all other references in the originating show.

The first checkbox column selects **times**. The **File names** checkbox selects all revised labels. Each new label also has its own checkbox below the current name, including cue 1. A protected tracking span blocks timing edits that would change it. Keep the labels selected and clear the affected time checkboxes to review a names-only revision. Assistant timing commands are available when all name changes are deselected.

Save both XML files together in a ZIP. Reopen the ZIP directly in Studio, or extract `paired-sequence.xml` and `paired-timecode.xml` for offline checks. The return archive requires exactly those two files at its root. Studio checks their sizes and CRCs before opening them.

Pairing supports a narrower layout than opening files separately.

- The track must identify the sequence by name. Every numbered cue must be a named whole number within the Studio stack with a unique label. Cue 7 maps to Studio position 7, even if IDs 2 through 6 are missing in the export.
- The chosen track must contain one explicit Goto per numbered cue in increasing order, with distinct times, a single unshifted range and no Go+ or mixed commands.
- Each destination name must agree with the sequence label. The reader also checks the numeric destination pattern seen in the examples below. It expects a shared three- or five-component numeric prefix and a final number equal to the whole cue number times 1,000. Any explicit numeric object field must agree with that prefix. Studio never constructs new identifiers.
- Repeated or unresolved track targets, overlapping references to that sequence, absent destinations, mismatched versions and unsupported clocks block paired edits. Use single-file review for the supported parts of those exports. Matching these fields cannot prove that two independent exports came from the same show. Confirm the pool and the intended sequence on the console.

### Timecode

Choose **absolute** to use the file's event seconds. If the first command occurs after zero, an additional **first event = 0 s** choice subtracts that first command time for rehearsal and adds it back on save. For example, a track beginning at 1h00m00.000 reaches 1h04m00.033 at 240.033 rehearsal seconds. The first command can be a skipped event. Studio cue 1 stays at zero.

- Studio matches unique, case-sensitive cue names on explicit Goto key presses with an active status and a named destination. It does not resolve proprietary destination IDs. Check them on the desk. [Event tokens](https://help.malighting.com/grandMA3/2.5/HTML/timecode_events.html) matter. Go+ can advance a running sequence without uniquely identifying the intended cue. Go+, releases and unmatched commands stay unchanged.
- The supported layout has a sequence target, one [time range](https://help.malighting.com/grandMA3/2.5/HTML/timceode_time_ranges.html) beginning at zero, one command subtrack and an explicit object duration. Timecode slots and external clocks stay under console control. Unsupported offsets, ambiguous destinations or clocks, repeated ranges and invalid cue order prevent that exchange.
- The copy rewrites matched event times on the selected track to millisecond precision. Existing simultaneous command groups must stay together. Events cannot trade places, collide or move beyond the range. Other tracks, faders, media and programming remain in the XML.
- Studio compares against the nearest millisecond to avoid repeatedly nudging sub-millisecond cue times. The desk's display frame rate and external synchronization still need operator verification.

## Evidence and limits

Run `npm test -- src/studio/__tests__/maProgramming.test.ts` for the programming comparison. The three-cue and 32-cue onPC reload examples matched 12 and 70 additional records respectively, including sequence settings, special cues and part attributes. The 32-cue import changed the pool label while preserving the cue and part programming. These native files had an empty patch. Populated value records, tracking spans, opaque extensions and deliberate changes are covered by synthetic tests. A comparison cannot establish that a console produced the files or that the show played correctly.

The parser accepts the tested layouts of 1.x and 2.x object exports up to 16 MiB. Limits include 8,192 named integer cues or 512 tracks with 16,384 command events in supported tracks. For the patch, use MVR. Native `.show` restore, synthesizing a console show, emulating playback and physical output qualification are outside this workflow.

The automated suite uses original synthetic fixtures. Run `npm test -- src/studio/__tests__/maObjects.test.ts src/studio/__tests__/maPair.test.ts` to check the 400-fixture Nightfall rig, all 32 cue mappings, copied fields, event ordering, clock selection and rejected cases.

Additional manual file checks used these pinned external examples. No third-party show data is bundled here.

| File | What was checked |
| --- | --- |
| TrigIT [sequence](https://github.com/jrikner/TrigIT/blob/bf2c7b1dd9ebcb71e69be8b41b380169cb7a6acc/Tests/TrigITStorageTests/Fixtures/ma3/trigit_seq110.xml) and [timecode](https://github.com/jrikner/TrigIT/blob/bf2c7b1dd9ebcb71e69be8b41b380169cb7a6acc/Tests/TrigITStorageTests/Fixtures/ma3/trigit_tc110.xml) | Two cue labels, two matching part names, retained command strings and a one-hour clock with one revised event. |
| CueForge [onPC 2.5.1.1 export](https://github.com/Samu-Kiss/CueForge/blob/0978e910914ddebb04aaa2b9ad7d9945631ed18d/src/core/__tests__/fixtures/ma3-onpc-2.5.1/native_export_goto.xml) | One Goto time changed. All three Go+ events retained their original data. |
| [Older marker conversion](https://github.com/edendolev1/Reaper_Markers_GrandMA3/blob/4933ca3a1a23efa9691ca241b4ad7e8e9574ec2e/venv/Example_timecode.xml) | Five destinations matched, four times changed, first-event origin retained. |
| [Go+ example](https://github.com/bozi6/hello-world/blob/2ce55daa1b4f5f3ab8b72689527d05d9a9f8af7c/ma3_xmls_factory/orig/vivaldi_timecode.xml) | Declined timing edits because no explicit Goto destination qualified. |

An independent XML reader checked the four single-object copies against the original elements and attributes. A second test paired the TrigIT files. Both labels and both corresponding Goto names changed together. One Goto moved and the one-hour origin stayed fixed. A synthetic 400-fixture Nightfall exercise changed six cue labels and corresponding part and destination names alongside 31 revised times. The independent reader verified those fields and found all remaining element names and attributes unchanged. Reopening each pair in Studio returned zero pending edits against the intended revision. Native timecode imports and console playback remain unverified.

In a separate Windows test, onPC 2.5.1.1 exported three named cues and a second sequence of 32 empty cues. After Studio wrote the labels, onPC [imported each sequence into a spare slot](https://help.malighting.com/grandMA3/2.1/HTML/ok_nodependencies.html), exported that slot and saved a new backup. We switched to the original blank show, reloaded the revised backup and exported the new slot again. The first and second exports of each imported sequence were byte-identical, including all cue and default part labels. The import allocated new GUIDs relative to the Studio copy. This test used an empty patch with no fixture playback.
