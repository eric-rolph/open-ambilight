# Find your way around Studio

Start in [Nightfall](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=redrocks&at=42) in **Preview**. Choose **Tools** at the top or press **/** outside a text field. On small screens, tap the magnifying glass. The show name opens the same menu. Pin frequently used tools to the top of **All tools**. Pins stay in this browser and are independent of the show file.

## Find tools by task

In Preview, open **Tools → Choose a task**. On desktop, shortcuts above the tool list change with the selected category. **Files & exchange** opens routes to other apps and returned venue drawings. You can also search by intent, such as “sync lights to music”, “round trip” or “test without hardware”. Select any step. Reopen Tools to return to the list with your last selection marked. Use the checkboxes for your own progress. Opening a tool only marks it as **Last selected**. Select **First unchecked** to focus the next unfinished item, then press Enter to open it. With a partial checklist and an empty search, Down Arrow also resumes from that item. **Clear marks** resets only that guide. Marks stay separate for each task and clear when you reload or replace the show. They never approve edits, enable outputs or certify readiness. Search across the full tool list at any time. Clear the search with Escape to return to your task. **All tools** leaves the guide. The selection lasts in the current tab and stays out of the show file. Live hides the guides.

| Task | What to try |
| --- | --- |
| Light a song | Choose audio, generate a draft and refine one passage. A single strip gets a pixel mapping step. |
| Build a rig | Set the space, place equipment and check its patch. Use **New show** for a template. |
| Program a cue stack | Record a look, trace carried values, time the transition and rehearse GO. Rigs without moving heads or saved marks offer cue balance in place of motion preparation. |
| Review a venue drawing | Inspect a return, reconcile changes, check programming and export a new plot. |
| Direct with AI | Protect edits, review the rig, try a prompt and refine the result by hand. |
| Work with another app | Check what transfers, save a copy, pair native and exchange files, then verify the return. |
| Rehearse offline | Check the show, inspect virtual output and prepare a handoff. |

An empty plot starts with the rig guide. After adding lights, reopen Tools to see the other tasks. All tools and search remain available.

## Create your first look

1. Choose **New show** and pick a rig such as the 120-pixel strip. Export any existing work before loading another show.
2. Choose **Audio source** to use a song, a shared tab with audio or a microphone. **Open file** also accepts common music files such as WAV and MP3. Codec support depends on the browser.
3. In **Show Director**, listen through the first change in the music. In **Direction**, compare **Original** and **Color arc** at the same passage. These two buttons change Harmony across the draft without another AI request. The strips summarize eight section palettes. Individual cues, protected colors and the Spectrum setting can change the result on stage. **Original** restores the draft harmony and keeps your other settings. Use **Hold a look** to try one section, then **Follow** to return to the song. Adjust the draft, keep the cues or export a separate draft copy. The editable draft is temporary until kept or exported. Keep your media separately.
4. Open **Cues** and select **Edit look** for a cue. In **Design**, pick a layer to change its colors. Use **Motion** to shape a phrase. **Hold** keeps the look active as the song plays. Click it to return to **Follow**.
5. Use **Assistant** with Ctrl+K or Cmd+K for a proposed edit. Compare the original with the proposal and select the changes you want. Press **/** and search for **Programming sources** to review authorship and protect edits.

## Refine a movement

Press **J** to open Choreography. Start with one cue and one layer. **Compose** supplies shapes and **Looks** changes the pattern and palette. In **Keys**, drag a point or type a value. **Original** and **Draft** let you compare before applying. The source beside the layer tells you who last changed its motion.

**Protect motion** keeps an AI proposal from replacing that layer’s choreography. Manual changes turn protection on automatically. Click **Protected** to allow a new proposal, then preview the commands again. If a multi-layer proposal would change protected motion, the entire proposal is blocked. Narrow the selection or release the affected layers individually. You can still make manual edits. The setting covers the motion curve as a whole.

In the local launcher, **AI → Draft with AI** creates editable commands. Preview a model response unchanged to retain AI authorship. Typing your own commands or editing the model’s commands records the change as yours. The browser version accepts commands and built-in examples without a model. **Download draft show** keeps the authorship and protection settings in the show file. **Save shape** exports only the motion curve for reuse.

## Set up your screens

On a desktop, choose **Layout** in the bottom bar or press **Shift+W**. Each editing view remembers its own arrangement. In Design, start with **Balanced**, **Stage focus**, **Programming** or **Timing**. Drag a side divider or the edge just above the transport. A focused divider accepts arrow keys, Shift for larger steps, Home and End for its limits, and Enter to reset. Double-click resets one size. Escape cancels a drag.

Choose **Swap sides** to move the inspector to the left. Use the buttons at the stage edges to restore hidden panels. **F** expands the stage temporarily. Show Director keeps **Show story** available for reviewing a draft. Patch and Cues remember separate timeline heights. Live keeps its own controls. Compact screens return to the standard controls automatically.

To keep a reusable layout, enter a name, choose **Save as**, then **Apply layout**. To recall it, select the name, choose **Load**, then **Apply layout**. Cancel discards pending changes to the layout library. Each view can keep up to 12 named layouts in this browser. A show export contains none of these preferences.

For a second display, choose **Cue monitor** under Layout or type **second screen** in Tools. Allow the popup and move it to the other display. It shows current and upcoming cues, notes, clock source, countdowns, hold and blackout. The monitor is read-only. If updates stop, the window hides stale readings after two seconds and warns of disconnection after six seconds. This depends on the browser continuing to run. A computer or browser freeze can stop both displays.

## Navigate a production

| Type in Tools | Where it leads |
| --- | --- |
| `cue 7` | Cue call 7, including a custom call number. In Preview, choosing it pauses the song and holds the look in Design. |
| `fixture 400` | The 400th fixture in the complete patch, even with a filter applied. |
| `dmx 1.001` | Fixtures with that starting universe and channel. Duplicate starts can yield several matches. |
| `U1.035` or `DMX U26.086` | Any assigned slot inside a fixture. In Nightfall these find a fixed gobo and the red channel of cell 20. Check the local slot and function before opening the fixture. |
| `compare DMX channels` | The drawing guide. Use **CAD revision → Preview impact → Inspect DMX channels** to [trace revised programming](mvr-comparison.md#trace-a-channel-through-the-revision). |
| `mvr id LX3` | Fixtures with a matching imported plot ID, if available. |
| `tracking` | Cue tracking. Use **Programming** for timing, palettes, motion and linked steps. |
| `REAPER` | Supported exchange routes for markers and project handoff. |
| `tour.vwx` | Native projects. Pair an original with a supported companion export for review. |
| `compare MVR` | A read-only inventory. **Review CAD revision** continues with the same file. |
| `CAD revision` | [Match fixtures, check cue changes or resume a saved review](mvr-comparison.md#three-way-cad-revision). |
| `update MVR` | Write a revised copy of a source plot with its original assets where supported. |
| `workspace` | Panel sizes and saved arrangements for the current editing view. |
| `second screen` | The read-only cue monitor. |

Use the up and down arrows to move through results. Press Enter to choose a focused item. Escape clears the search, then closes the menu. **Practice shows** opens other productions. Keep a copy of your work before switching.

Patch and Cues remember separate scroll positions during the session. Choose a fixture number in Patch to inspect it in Design. Open Patch again to return to that row. Use **Live prep** for show checks, timing, rehearsal and handoff. In Live or while running outputs, cue and fixture search results are read-only.

## Compare two stages without preparing files

Press **/** and search **Stage comparison practice**. Or ask “How do I compare stages?” and choose **Review a venue drawing → Try a 3D comparison with sample files**. The [Nightfall practice window](https://eric-rolph.github.io/open-ambilight/?show=strip&panel=cadPractice) runs beside your project. Toggle **Lower 24 lights**, try **Split view** and choose **Inspect mounts**. **Done** closes the example. **Practice files** downloads a small ZIP for the full exercise.

For your own MVR return, search **CAD revision**, compare the delivered original, resolve conflicts and choose **Preview in 3D**. For a quick visual check, use **Save pair**. For a fixture-level check, trace the channel before approving the change. See [the paired stage guide](mvr-comparison.md#see-the-same-moment-from-both-rigs).

## Move work between applications

Use **Files & exchange** to find what each format can carry. For example, choose **Compare a returned MVR** to inspect a drawing against the current rig. A vendor project may require a companion export and a reload in the original application. Opening a file by extension alone cannot establish fidelity.

In **Native projects**, select the originating application to see which files to bring and what can change. Searching for a project filename preselects its guide. For a Spotlight drawing, select the VWX and its MVR export together. To work with only the MVR, choose **Rig & patch**. Switching exchange tabs retains the current review. If a replacement fails, use the recovery option to return to the previous review. Save the handoff or review ZIP before closing the dialog. Retain the production ZIP and original media for recovery. See [formats and limits](file-exchange.md).

## Repeat the browser rehearsal

With Chrome and Python Playwright installed, build with `npm run build`, then run `npm run preview -- --host 127.0.0.1 --port 5252 --strictPort`. In another terminal run the checks below one at a time. They use temporary browser profiles and test media. They do not enroll consoles or qualify physical outputs.

```sh
python scripts/smoke_navigation.py http://127.0.0.1:5252/
python scripts/smoke_workspace.py http://127.0.0.1:5252/
python scripts/smoke_operator_monitor.py http://127.0.0.1:5252/
python scripts/smoke_handoff_guide.py http://127.0.0.1:5252/
python scripts/smoke_director_draft.py http://127.0.0.1:5252/
python scripts/smoke_file_exchange.py http://127.0.0.1:5252/
python scripts/smoke_native_projects.py http://127.0.0.1:5252/
python scripts/smoke_reaper.py http://127.0.0.1:5252/
python scripts/smoke_ma_pair.py http://127.0.0.1:5252/
python scripts/smoke_mvr_reconcile.py http://127.0.0.1:5252/
python scripts/smoke_cad_pairing.py http://127.0.0.1:5252/
python scripts/smoke_offline_studio.py dist
python scripts/smoke_choreography.py http://127.0.0.1:5252/
python scripts/smoke_show_looks.py http://127.0.0.1:5252/
python scripts/smoke_timing_authors.py dist
python scripts/smoke_motion_authorship.py
```

The motion check starts a temporary loopback Studio on port 5191. Its default response is scripted. To use an already loaded local model, run `python scripts/smoke_motion_authorship.py --local-model` with LM Studio listening on loopback port 1234 and ports 5191 and 5193 available. Only the test brief and synthetic selection summary go to the local model.
