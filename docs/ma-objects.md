# grandMA3 sequence and timecode exchange

Use this workflow when the lighting desk owns programming and a Studio rehearsal needs the same cue labels or musical timing. The original XML stays on disk. Studio edits a copy by replacing individual XML attribute values.

## Rehearse a revision

1. In grandMA3, [export an object](https://help.malighting.com/grandMA3/2.5/HTML/import-export.html). Use a single Sequence or Timecode in UTF-8 XML. Keep the source show and an unedited export.
2. Open the corresponding Studio production, then open the XML in File exchange. Check the chosen track, clock, match count and individual changes.
3. To bring desk changes into rehearsal, apply the comparison. To send the current Studio values back, write a copy and check that copy against the intended Studio revision.
4. Check any revised XML **offline** in an isolated duplicate of the original console show. Inspect pool references, commands, labels, destinations, offsets and timings before making production decisions. Studio never executes commands. A copied XML can still contain commands, macros, network references and automatic playback settings from its source. Use trusted files only.

### Sequence labels

A desk cue numbered 7 maps to the seventh Studio cue. Check that this numbering convention fits your production. Only named positive integer cue numbers participate. OffCue, cue zero, fractional inserts, unnamed cues and numbers beyond the Studio stack keep their original XML. Repeated numeric identifiers block exchange.

Saving updates the cue name and direct parts carrying exactly the same old name. Independent part labels, notes, timing, tracking, recipes, command strings, identifiers and fixture data stay in the file. Renaming a cue does **not** update external references, including a separate timecode export. Use the matching names when comparing timecode.

### Timecode

Choose **absolute** to use the file's event seconds. If the first command occurs after zero, an additional **first event = 0 s** choice subtracts that first command time for rehearsal and adds it back on save. For example, a track beginning at 1h00m00.000 reaches 1h04m00.033 at 240.033 rehearsal seconds. The first command can be a skipped event. Studio cue 1 stays at zero.

- Studio matches unique, case-sensitive cue names on explicit Goto key presses with an active status and a named destination. It does not resolve proprietary destination IDs. Check them on the desk. [Event tokens](https://help.malighting.com/grandMA3/2.5/HTML/timecode_events.html) matter. Go+ can advance a running sequence without uniquely identifying the intended cue. Go+, releases and unmatched commands stay unchanged.
- The supported layout has a sequence target, one [time range](https://help.malighting.com/grandMA3/2.5/HTML/timceode_time_ranges.html) beginning at zero, one command subtrack and an explicit object duration. Timecode slots and external clocks stay under console control. Unsupported offsets, ambiguous destinations or clocks, repeated ranges and invalid cue order prevent that exchange.
- The copy rewrites matched event times on the selected track to millisecond precision. Existing simultaneous command groups must stay together. Events cannot trade places, collide or move beyond the range. Other tracks, faders, media and programming remain in the XML.
- Studio compares against the nearest millisecond to avoid repeatedly nudging sub-millisecond cue times. The desk's display frame rate and external synchronization still need operator verification.

## Evidence and limits

The parser accepts the tested layouts of 1.x and 2.x object exports up to 16 MiB. Limits include 8,192 named integer cues or 512 tracks with 16,384 command events in supported tracks. For the patch, use MVR. Native `.show` restore, synthesizing a console show, emulating playback and physical output qualification are outside this workflow.

The automated suite uses original synthetic fixtures. Run `npm test -- src/studio/__tests__/maObjects.test.ts` to check the 400-fixture Nightfall rig, all 32 cue mappings, copied fields, event ordering, clock selection and rejected cases.

Additional manual file checks used these pinned external examples. No third-party show data is bundled here.

| File | What was checked |
| --- | --- |
| TrigIT [sequence](https://github.com/jrikner/TrigIT/blob/bf2c7b1dd9ebcb71e69be8b41b380169cb7a6acc/Tests/TrigITStorageTests/Fixtures/ma3/trigit_seq110.xml) and [timecode](https://github.com/jrikner/TrigIT/blob/bf2c7b1dd9ebcb71e69be8b41b380169cb7a6acc/Tests/TrigITStorageTests/Fixtures/ma3/trigit_tc110.xml) | Two cue labels, two matching part names, retained command strings and a one-hour clock with one revised event. |
| CueForge [onPC 2.5.1.1 export](https://github.com/Samu-Kiss/CueForge/blob/0978e910914ddebb04aaa2b9ad7d9945631ed18d/src/core/__tests__/fixtures/ma3-onpc-2.5.1/native_export_goto.xml) | One Goto time changed. All three Go+ events retained their original data. |
| [Older marker conversion](https://github.com/edendolev1/Reaper_Markers_GrandMA3/blob/4933ca3a1a23efa9691ca241b4ad7e8e9574ec2e/venv/Example_timecode.xml) | Five destinations matched, four times changed, first-event origin retained. |
| [Go+ example](https://github.com/bozi6/hello-world/blob/2ce55daa1b4f5f3ab8b72689527d05d9a9f8af7c/ma3_xmls_factory/orig/vivaldi_timecode.xml) | Declined timing edits because no explicit Goto destination qualified. |

An independent XML reader checked the four edited copies against the original elements and attributes. Reopening the copies in Studio returned zero pending edits against the intended revisions. These checks do not establish native onPC re-import, console playback or venue readiness.
