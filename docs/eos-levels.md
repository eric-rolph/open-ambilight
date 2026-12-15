# Eos intensity looks

Use a CSV exported by Eos to review a submaster, preset or fully recorded cue. Retain a backup of the original show. [ETC explains that a CSV import can replace active show data](https://support.etcconnect.com/ETC/Consoles/Eos_Family/Software_and_Programming/Importing_and_Exporting_CSV_Files_for_Eos). Check revisions in a separate offline copy before considering them for console use.

## Preparing the file

1. [Export CSV show data in Eos](https://www.etcconnect.com/WebDocs/Controls/EosFamilyOnlineHelp/en/Content/05_Show_Files/Exporting_Show_Data.htm), including levels and targets. Include the complete channel patch when reviewing cue levels. Use UTF-8 when possible.
2. In File exchange choose the original CSV. Review the target kind and number as well as its label. Sub 1, Preset 1 and Cue 1/1 are independent records.
3. Verify channel identities against the [patch](desk-exchange.md). A zero is a recorded intensity. Missing channels supply no instruction. Changing a submaster's recorded values does not model its physical fader, priorities or merge rules.
4. Save edits to a separate copy. Reopen the copy to check the exact target and intensity values. Verify related presets, effects and downstream cue states offline. Eos [tracking can propagate changes](https://www.etcconnect.com/WebDocs/Controls/EosFamilyOnlineHelp/en/Content/04_System_Basics/Important_Concepts.htm).

## Compare the show and edit a copy

[Open the Nightfall exercise](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=redrocks&panel=exchange&view=levels&at=61), or choose **File exchange → Consoles → Practice levels**. The three practice looks are original CSV exercises generated from the current rig's positions and groups. Keep these exercises in Studio.

- Compare **Center pool**, **Wing silhouettes** and **Broken skyline** against a cue. The two plots sample the brightest pixel at direct cue entry with group and master levels applied. They exclude live audio, fades and optics.
- Verify the channel list. Studio uses numeric MVR fixture IDs if present and otherwise uses fixture order. Duplicated identities stop transfer. Supplied footprint mismatches, protected moves, individual cell overrides and incomplete intensity mappings appear under **Needs review**. **Layer** indicates procedural intensity, which is different from an explicit zero. Disabled fixtures stay disabled.
- Select individual channels or filter by group. The header checkbox changes all matches across pages. **Use tracked values** copies the selected recorded Studio intensities into the draft, skipping procedural layers. **Scale** applies after individual changes. Use 100% to return the exact recorded values.
- **Save edited CSV** writes the selected levels into one source look, leaving the other rows intact. **Apply to cue** holds a cue with editable moves and restores the previous tracking at the next cue when needed. The cue-only behavior belongs to Studio. Eos may track changes forward.
- **Edit in Assistant** opens an editable local draft such as `cue 12 levels 1-5=65 6=25.1234`. The numbers here are Studio fixture ordinals. No CSV labels or notes enter these commands. Drafts exceeding the 24-step limit require a smaller selection. Inspect the draft before applying.
- **Study all looks** uses the source CSV to open a [separate rehearsal show](eos-study.md). Save any edits and reopen the revised CSV first to study your changes.

## Scope

Each editable target must have one matching parent and one literal intensity per recorded channel. The current reader expects the 18-column levels schema with reference, timing, mark, track and effect columns. Columns may be reordered. Percentages range from 0 to 100, with up to four decimal places. The reader accepts sparse subs and presets. A cue requires a unique intensity for every channel in the exported patch. Include every channel even if its level is zero. The file cannot establish whether the exported patch covers the entire venue.

An effect on a single channel holds the whole look for desk review. The reader also excludes mixed parameter looks, multipart targets, individual cells, duplicate channels, palette references, nonliteral levels, discrete timing, marks and explicit tracking. Review separate [cue metadata](eos-targets.md) and patch changes independently. Eos programming stays in the source file.

Saving requires the exact set of channels for the selected look. The writer changes only the numeric spans of modified LEVEL cells, rounds to four decimal places in percentage units and checks the decoded copy and each channel by reopening it. It leaves all other fields and sections in place, including their original quotes, line endings and encoding. Keep copies private. Limits are 16 MiB, 16,384 target identities, 200,000 supported target rows and 8,192 channels per look.

## File checks

- The public [ETC Resources example](https://github.com/J1XT3R/ETC-Resources/blob/3439045a5071700106a03c1e0e7704343146590f/Blank%20Template%20v4.csv) contains 512 channels and 400 level records. Twelve subs and seven presets qualified. Subs 30–32 had effect references on nine rows in total, so all 126 records in those three subs stayed untouched. Unchanged saves were byte-identical. Python's CSV reader separately checked 274 inverted intensity values and every unrelated field.
- A synthetic Nightfall rehearsal used 400 fixtures on 101 universes. Two editable looks provided 800 independently checked intensities. A third look containing an effect stayed untouched. The automated test also validates a full 400-fixture copy against the original patch.
- A [public mixed-parameter cue example](https://github.com/kennytheeggman/oscs/blob/2216e97c6d3ccbda74ef22238c6d165917e6f706/src/show.csv) had target rows outside the declared section. The reader refused it. The complete literal cue case has synthetic test coverage only. Native Eos re-import, console playback and physical equipment remain unverified.
