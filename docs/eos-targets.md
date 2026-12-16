# Eos cue lists in File exchange

Use an Eos CSV export to reconcile operator labels, notes and simple fades with an existing Studio show. Keep the original console file and a separate backup. [ETC warns that CSV import can replace active show data](https://support.etcconnect.com/ETC/Consoles/Eos_Family/Software_and_Programming/Importing_and_Exporting_CSV_Files_for_Eos). Verify a saved copy in a separate offline show before considering it for production.

1. In Eos, [export CSV show data](https://www.etcconnect.com/WebDocs/Controls/EosFamilyOnlineHelp/en/Content/05_Show_Files/Exporting_Show_Data.htm) including the cue targets. Choose UTF-8 where possible.
2. Open the matching Studio show. In **File exchange**, choose the CSV and select **Cue lists**. If the file includes a channel section, **Patch** offers an independent [address review](desk-exchange.md).
3. Select the list and check every pairing. The first column shows the Studio cue position. The second identifies the Eos list and cue. For example, **Eos 2/0.8** means cue 0.8 in list 2.
4. **Apply to Studio** uses the selected file fields. **Save Studio cue fields to copy** writes from the current Studio show into a new CSV. Blank source labels or notes leave the destination text in place in either direction.
5. To combine patch and cue edits, use [Native projects](native-projects.md) with the original ESF or ESF3D and its CSV. Choose the combined option for the desired list if available. Studio checks that both edit orders yield identical bytes. Otherwise reopen the saved copy and review the other section. Check the final file against the backup in Eos offline, including the selected list, timing, level changes, parts, patch and running order.

## Matching

**By cue number** uses one-based Studio positions. A list may touch a subset of the show. Duplicate, fractional or out-of-range IDs stop a numeric match. **By row order** is an explicit choice for differently numbered lists with the same count of parent cues as Studio. It uses the file's original sequence, even when cue IDs are out of order. Confirm preshow and insert cues first. Studio keeps its cue IDs and start times.

**Simple fades** is optional. It requires matching numeric `TIME_DATA` and `DURATION` on every parent in the list, with no parts, split timing, follows or other detected timing modifiers. A levels section disables the option to protect discrete timing. The adapter accepts 0 to 99.99 seconds at hundredth-second precision. Studio cues with detailed transitions, triggers or incompatible precision retain their timing in each application. Both simple fade fields update together in the copy. [Eos supports more timing categories and delay options](https://www.etcconnect.com/WebDocs/Controls/EosFamilyOnlineHelp/en/Content/12_Cues_and_Cue_Lists/03_Timing/Setting_Cue_Level_Timing.htm).

## File scope

The reader expects one `START_TARGETS` through `END_TARGETS` section. Type 1 with blank `PART_NUMBER` identifies a parent cue. The writer edits selected `LABEL` and, when present, `CUE_NOTES` cells. Other lists, parts, DCIDs, scene text, levels, links, commands, follows, effects and unselected fields remain in the file. Studio never runs the commands. The adapter cannot reconstruct console playback or create an Eos show from scratch.

Limits are 16 MiB, 1,024 columns, 1,000 lists, 16,384 parent cues and 512 Studio cues. Labels allow up to 256 characters and notes up to 4,000 in Studio. The writer refuses spreadsheet formula prefixes in new text. Review existing source data separately. UTF-8, UTF-16 with a byte order mark and legacy Latin-1 are supported. The reader tries UTF-8 first for unmarked files. If Latin-1 cannot represent changed text, [export again in a Unicode encoding](https://support.etcconnect.com/ETC/Consoles/Eos_Family/Software_and_Programming/Eos_Family_CSV_Options_for_UTF_Encoding).

## Validation

- Synthetic Nightfall rehearsal with 400 fixtures, 101 universes and 32 cue labels. Tests write both patch and cue changes in either order and verify that each order gives an identical copy.
- [Fractional cue template](https://github.com/duk242/getLitWithDuk/blob/ad61a5e793a570db121f5eab765ed58e4676d910/public/programming/EOSCSVImportTemplate.csv) and [multipart reference CSV](https://github.com/GThreeD/EosToQLab/blob/d6ab06a75da7579a30b04ac55bd14ff8a747cca2/samples/reference-eos.csv) checked separately. Unchanged copies were byte-identical. Python's CSV reader independently confirmed the expected edits, including quoted multiline notes, and the untouched follow and part.
- An Eos patch export containing only non-cue targets remained on the patch path. These checks cover files in software. Native Eos re-import and live equipment remain unverified.
