# Find your way around Studio

Start in [Nightfall](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=redrocks&at=42) in **Preview**. Choose **Tools** at the top or press **/** outside a text field. On small screens, tap the magnifying glass. The show name opens the same menu. Pin frequently used tools to the top of **All tools**. Pins stay in this browser and are independent of the show file.

## Create your first look

1. Choose **New show** and pick a rig such as the 120-pixel strip. Export any existing work before loading another show.
2. Choose **Audio source** to use a song, a shared tab with audio or a microphone. **Open file** also accepts common music files such as WAV and MP3. Codec support depends on the browser.
3. In **Show Director**, listen through the first change in the music. Adjust the draft, keep the cues or export a separate draft copy. The editable draft is temporary until kept or exported. Keep your media separately.
4. Open **Cues** and select **Edit look** for a cue. In **Design**, pick a layer to change its colors. Use **Motion** to shape a phrase. **Hold** keeps the look active as the song plays. Click it to return to **Follow**.
5. Use **Assistant** with Ctrl+K or Cmd+K for a proposed edit. Compare the original with the proposal and select the changes you want. Press **/** and search for **Programming sources** to review authorship and protect edits.

## Navigate a production

| Type in Tools | Where it leads |
| --- | --- |
| `cue 7` | Cue call 7, including a custom call number. In Preview, choosing it pauses the song and holds the look in Design. |
| `fixture 400` | The 400th fixture in the complete patch, even with a filter applied. |
| `dmx 1.001` | Fixtures with that starting universe and channel. Duplicate starts can yield several matches. |
| `mvr id LX3` | Fixtures with a matching imported plot ID, if available. |
| `tracking` | Cue tracking. Use **Programming** for timing, palettes, motion and linked steps. |
| `REAPER` | Supported exchange routes for markers and project handoff. |
| `tour.vwx` | Native projects. Pair an original with a supported companion export for review. |

Use the up and down arrows to move through results. Press Enter to choose a focused item. Escape clears the search, then closes the menu. **Practice shows** opens other productions. Keep a copy of your work before switching.

Patch and Cues remember separate scroll positions during the session. Choose a fixture number in Patch to inspect it in Design. Open Patch again to return to that row. Use **Live prep** for show checks, timing, rehearsal and handoff. In Live or while running outputs, cue and fixture search results are read-only.

## Move work between applications

Use **Files & exchange** to find what each format can carry. For example, choose **Compare a returned MVR** to inspect a drawing against the current rig. A vendor project may require a companion export and a reload in the original application. Opening a file by extension alone cannot establish fidelity.

In **Native projects**, switching exchange tabs retains the current review. If a replacement fails, use the recovery option to return to the previous review. Save the handoff or review ZIP before closing the dialog. Retain the production ZIP and original media for recovery. See [formats and limits](file-exchange.md).

## Repeat the browser rehearsal

With Chrome and Python Playwright installed, build with `npm run build`, then run `npm run preview -- --host 127.0.0.1 --port 5252 --strictPort`. In another terminal run the checks below one at a time. They use temporary browser profiles and test media. They do not enroll consoles or qualify physical outputs.

```sh
python scripts/smoke_navigation.py http://127.0.0.1:5252/
python scripts/smoke_director_draft.py http://127.0.0.1:5252/
python scripts/smoke_file_exchange.py http://127.0.0.1:5252/
python scripts/smoke_native_projects.py http://127.0.0.1:5252/
python scripts/smoke_reaper.py http://127.0.0.1:5252/
python scripts/smoke_ma_pair.py http://127.0.0.1:5252/
python scripts/smoke_mvr_reconcile.py http://127.0.0.1:5252/
python scripts/smoke_offline_studio.py dist
```
