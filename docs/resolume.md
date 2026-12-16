# Video calls and Resolume deck exchange

[Plan Nightfall’s 32 cues](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=redrocks&panel=exchange&video=plan&at=42) or choose **Show file → File exchange → Design & video**. Start with the eight editable Studio directions, or choose **Choose AVC** to use your own [Resolume decks](https://resolume.com/support/en/7/decks). The planner prepares human calls. The wall timeline, rendered video, media files and playback control are separate.

1. Choose a cue on the right and click a column on the left. **Hold** means continue the current picture. At the top of a show, agree on a starting picture if the first cue is a hold. Assigned calls and manual changes lock for this editing session. Unlock individual cues or a page to allow a new draft. Use **Undo** to step back.
2. **In order** pairs the rows by position. **Match to music** uses tempo, cue duration, chapter tags from cue notes, RMS of enabled layer levels, dominant saturated color and recognized words in column and clip labels. It uses the existing lighting design as the musical guide. It never opens the underlying footage or analyzes the song again.
3. **AI direction** is available through the local launcher with a configured model. Try “Keep it cool. Use column 6 on drops. Column 8 for the outro.” Only your brief, BPM, anonymous cue measurements, previous choices, column numbers, clip counts and a limited vocabulary of visual tags go to the model. A remote provider receives those fields if configured. Keep private details out of your brief.
4. The draft covers the current page of up to 32 unlocked cues and a bank of up to 32 columns. Gray shows the original AI choice. Cyan shows the draft to review. At 1, 4 or 8 bars, the planner balances the model’s picks with the cue boundaries and reuses a held picture through short passages. A new musical section can interrupt a hold. Simple explicit directions such as “cue 7 use column 3” or “column 6 on drops” take precedence in paced drafts. **Raw AI choices** preserves retriggers. Review all decisions, especially if the model repeats a single column. Invalid replies leave the draft alone.
5. Expand **Label & layers** for a column. Column edits update all its assigned cues, including locked calls. **Save AVC copy** writes changed labels and eligible generator fields to a new composition. Save this before leaving the planner. Verify in the original application offline with the original media. **Apply calls** updates the Studio show. Save a production ZIP to preserve the calls. Studio’s planning deck keeps only the labels used by saved calls. Holds do not persist as locks.
6. **Call sheet** downloads a CSV of the current draft, including nominal times for manually advanced cues. The cue stack also shows current and standby calls. To bring a sheet back, choose **Open call sheet** with its original show open. Keep all rows, headers, cue numbers, names and times. Treat all three ID columns as text to preserve long numbers and leading zeroes. Copy all six deck fields together for a Take, or clear them for a Hold. Check the comparison and confirm the cue changes. The sheet cannot prove that the video or an ID still exists. Reopen the original AVC to review moved, renamed and missing columns.

## Revise and compare a native AVC

For bulk labeling, open [File exchange → Native projects](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=redrocks&panel=exchange&view=native&at=42) and choose the original AVC. Keep the Studio show with the intended cue names open.

1. Choose **Edit columns and clips** to work one column at a time. For a bulk revision choose a deck and **Name … columns by cue number**. Cue 3 names column 3 even if column 2 is read-only. A writable column can receive a name without carrying any clips.
2. For a composition with multiple decks, **Across decks** walks decks in file order and columns in numeric order. It consumes the next cue only for a writable column with at least one clip record. A clip record can represent an empty cell. Inspect the actual footage before treating a column as playable.
3. Choose **Prepare revision**, review the differences, then **Save revision** or **Save handoff ZIP**. The handoff contains the original composition and the revision. Keep both beside the media and protect any private paths, labels and embedded data. A name change can affect external controls.
4. Open the revised file in Resolume with outputs disconnected. Use **Save As** to a fresh copy, close the composition, reopen it and save a second copy. Keep both native saves. Check media links, effect availability and clip start behavior in Resolume.
5. Under **Check a returned export**, choose the exact sent file if needed, then **Compare return** and select the reopened save. Inspect the notes as well as any differences. **Save full report** keeps a local record. See [Native projects](native-projects.md) for handoff details.

The Studio comparison checks deck order, names and IDs, column IDs and labels, whether each label remains writable, occupied clip addresses, clip settings, layers and supported composition settings. It reports changes to a running clip's saved position and phase separately. Check those changes even when the compared fields match. Save As titles, active-deck selection and viewer state are outside this comparison. A matching file alone cannot establish that it was reopened or that a clip played correctly.

## Which labels can change?

Studio accepts supported UTF-8 Arena and Avenue 6/7 XML compositions up to 32 MiB with up to 256 decks, 8,192 columns total and 32,768 clip records. It rejects custom entities, ambiguous identities and conflicting cell addresses. New labels must be nonblank, single-line text up to 256 characters.

| Stored column | Studio behavior |
|---|---|
| Explicit column with a Name parameter | Revises its value. When the column also has a matching name attribute, both change together. A conflicting attribute makes the column read-only. |
| Unnamed, self-closing version 7 `<Column …/>` | When there is no separate active-column list, Studio can add a name attribute and a string Name parameter to an identifiable empty element. Its existing ID, index and other attributes stay intact. |
| Legacy `ColumnAttributes` | Uses the column number as its ID and edits an existing name field. Recheck calls after any reorder. |
| Missing column record in a sparse legacy deck | Available by ordinal for planning only. Studio does not add a new column record or fabricate an ID for a modern clip. |
| Separate active-column list | Editing the active deck requires a matching Name value in the corresponding mirror. Studio updates both copies together. A missing or inconsistent mirror blocks that edit. |

Sparse handling applies when no deck contains modern column records and the file uses version 6 or has legacy column attributes. A modern clip without a corresponding explicit column stops import. Studio reparses the revised copy and checks each intended field. Footage, routing, linked patches and automation stay in the original composition. The Studio production ZIP includes the call sheet when there is at least one Take. It does not include the AVC or media.

## Clip names and generator controls

Under **Label & layers**, version 7 clips with an explicit string name can be relabeled by deck, column and layer. Names containing paths stay read-only. Newly assigned clip names update the local tag vocabulary for the next music or model draft. Applying calls to a Studio show does not store the clip edits. Keep the AVC copy.

For a known video generator Studio exposes selected direct, static decimal values such as Metaballs radius, Rings gap and SineWave amplitude. Check the limits shown beside each field. Studio leaves ambiguous, modulated, duplicate and unknown parameters alone. **Undo** restores a draft edit. When you enter from Native projects, **Save AVC copy** followed by **Native project** sets the saved revision as the sent file and clears any earlier comparison. For edits made separately, use **Choose sent file** to select the exact saved revision.

## Arena 7.29 native save and reload

In a second offline rehearsal, Studio renamed one generator clip to Nightfall Matter and set its Metaballs distance to 0.375, radius to 0.6875, fuzziness to 0.0625 and speed to 1.25. Arena 7.29 opened the revised AVC, saved a new composition, reopened a copy of that save and wrote another composition. Both saves retained the five exact edits with zero differences in the checked composition settings. The title and running transport cursor can change independently.

A Windows rehearsal used Arena 7.29.0 revision 33052. The Studio revision changed 21 labels across four decks, including 14 previously unnamed self-closing column records. All 21 survived the native save and reload. The independent file comparison found the same 35 column IDs, 59 clip cell IDs (47 populated), three layers, 52 video tracks, 23 audio tracks, 185 render pass records, two Wire render pass records and 23 audio effect chains.

On the active deck Arena retained nine new labels in their Name parameters, added the default `Column #`, removed the redundant name attributes and advanced the deck's content extent from five to nine columns. One clip's stored playhead moved from about 4.486 seconds to 1.441 seconds at save and 5.382 seconds at reload. Its phase followed the eight-second duration. The audit found no other changes in stored XML elements, attributes or content beyond the approved edits. This exercise did not establish media playback, rendering fidelity, plug-in behavior or live output.

For a comparable Arena 7 rehearsal with explicit column records, keep four separate files and run the independent Python check. Use **Source** for the original, **Sent** for the approved Studio revision, **Saved** for the first native save and **Reloaded** for the save after reopening.

```powershell
python scripts/check_arena_reload.py Source.avc Sent.avc Saved.avc Reloaded.avc --out arena-reload.json
```

Choose a new report filename. The report contains labels, IDs, file hashes and playhead changes. The verifier treats the Sent labels as approved and compares the parsed XML trees, preserving element order. It accepts the active-deck normalization described above and checks changed timeline positions against phase and duration. Changes outside that scope require review, including a changed project title. The script only reads the four files and never opens linked media.

## Other checks

- An [Arena 6 template](https://github.com/szymonplotkowski/Streamdeck-XL-profiles/blob/master/RESOLUME%20ARENA%206%20Template.avc) and [two Avenue 7 compositions](https://github.com/jbrick2070/resolume-cowork-helper-mcp-automation/tree/04a6c20b42fbab7c8ed5b0e4b7d93fd4c6de9ca0/beta) covered 18 decks, 205 explicit columns and 193 clips. Independent XML and byte checks verified 23 renamed columns, 14 mirrored labels and 2,237,349 untouched source bytes. The source projects stay outside this repository. These three older projects were checked offline.
- A local Qwen2.5 3B Instruct run in LM Studio suggested repetitive sequences. With the manual first cue locked, the paced Nightfall plan called column 6 on cues 7, 12 and 23, then held the last picture after cue 30. Chrome reopened the production ZIP and recovered the same CSV. The model itself did not reliably pace the transitions.
- Run `python scripts/check_resolume_copy.py original.avc copy.avc --deck 1` for one deck with existing label fields and `python scripts/smoke_video_calls.py http://127.0.0.1:5284/` for an offline Chrome rehearsal against a local preview. The browser test creates its own project and requires no model or vendor files.
