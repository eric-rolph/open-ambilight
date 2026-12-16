# TouchDesigner cue tables

A visualist can use the lighting cue list to choose media or coordinate a transition. A Studio TSV is a tab-separated table with one row per cue, authored by Studio. This workflow uses the [TouchDesigner Table DAT](https://docs.derivative.ca/Table_DAT) file interface. Keep the original project, media, operator network and live signals in TouchDesigner.

## Rehearse a return

1. Open [Nightfall in File exchange](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=redrocks&panel=exchange&at=61). In **Music & timing** choose **Save cue TSV**. Production ZIP also includes `video/cues.tsv` for eligible shows.
2. Load the table in a Table DAT. Keep a backup and choose a new filename for the revision. Keep a header, a literal tab between cells and a single line per row. Preserve empty trailing cells. The [File Out DAT](https://docs.derivative.ca/File_Out_DAT) supports TSV output. Check your export settings and use the `.tsv` extension.
3. Keep the two identity columns. Edit `cue_name` or `start_s`. Add columns for your own scene names or media keys. Keep the lighting desk's programmed fades and the VJ's video calls in their respective workflows.
4. Choose **Open TSV or .table** in Studio. Review the checked names and times. Names need separate approval from timing. Use the linked lane controls to audition timing changes for visual effects and other supported lanes. Deselect label changes to send a timing-only proposal to the Assistant.
5. **Save proposed copy** writes the reviewed cue names and start times to a new TSV. **Save current cue table** writes the current Studio names and times into the returned file. Both preserve row order, custom columns and the other source fields. **Apply to Studio** changes the open show. Save before leaving the review.
6. Reopen the result against the same show. Review fades, references, operator timing and media separately. Generate a fresh TSV to refresh those references. Keep the previous copy for any custom columns.

## Table contract

For a binary `.table` from a native project, follow the [local Windows project guide](touch-native.md). A proposed copy keeps its input format. Use **Compare return** to compare binary and TSV cells directly.

| Column | Meaning |
| --- | --- |
| `cue_id` | Stable Studio identity. Each must match the open show at the given ordinal. |
| `cue` | One-based cue number. Each ordinal must occur once, in any row order. |
| `cue_name` | Editable, 1–256 characters. Repeated labels are allowed because the IDs disambiguate them. |
| `start_s` | Editable decimal seconds with up to nine fractional digits. The first cue starts at zero. Subsequent times must increase and remain inside the song. |
| `fade_s` | Reference to the nominal Studio fade. |
| `video_call`, `video_deck`, `video_column`, `video_label` | Optional operator reference. Holds have empty media fields. Update assignments in [the video planner](resolume.md). |

The first four columns are required. UTF-8 with or without a BOM, LF or CRLF, up to 128 columns and 4 MiB. The table uses literal text cells. Quotes are part of a label. Unsupported control characters, embedded line breaks, mismatched IDs, missing rows and colliding cue starts stop transfer. Studio prefixes a single apostrophe to newly exported strings starting with an apostrophe or a formula-like prefix. Keep the prefix. Other columns in returned files remain untrusted text. Inspect files before using them in software that evaluates expressions.

## Verification

Run `python scripts/smoke_td_table.py http://127.0.0.1:5191/` against a built copy of Studio. The Chrome rehearsal checks all 32 cues on a 400-fixture rig, 31 retimed starts, an independent multilingual label, custom columns, returned bytes, invalid identities, Apply and Undo. The companion Nightfall exercise carries 22 video calls across the edit. These checks cover Studio and independent TSV parsing. A native TouchDesigner reload and playback still need verification. For real-time control see [Signals](signals.md).
