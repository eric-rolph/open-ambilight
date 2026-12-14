# Light a lyric

[Open Who Else Did You Tell at the first chorus](https://eric-rolph.github.io/open-ambilight/?show=who-else&at=50.9). The demo contains flashing lights and simulated lasers. Choose **Play with SoundCloud**, a matching local file or **Lights only**. Press **V** or open **Lyrics** from the audio menu. This example contains 28 selected vocal landmarks. Their times are editable estimates. The original show remains intact until you apply an edit.

## Give a repeated phrase an arc

1. Select “Who else did you tell?” at 00:50.90. Choose **Apply to → Repeats**. Eight lines should be highlighted. The last chorus changes the pronoun, so those four lines stay separate.
2. Type `blue to pink sweep over 2 beats at 80%` and press **Direct**. Check the swatches in reading order. **Loop** plays from one second before the selected line. **Original** lets you compare against the starting show.
3. Find `did we tell` and choose **Search results**. Type `gold bloom over 3 beats at 65%`. Click **Direct**, then try `last stronger`.
4. Select one occurrence. Change **Apply to** to **This line** and set **Fixtures** to **Side towers**. The other accents keep their colors and destinations.
5. Use **Undo** or **Redo** inside the editor. **Apply** saves the draft as a single Studio edit. **Cancel** returns to the previous playhead and show.

## Time your own track

Load a music file and wait for Director to finish scoring. Use **Keep cues** if working from a live recording. Use a seekable recording or a show clock for the editor. Stop external chase, the GO stack and output before opening it.

**Import** accepts LRC, SRT, WebVTT and text. Paste one phrase per line or choose a file. Review the count and warnings before replacing or appending. The editor combines simultaneous entries in a timed file. Enhanced LRC uses the line start. Subtitles supply their start time. Envelopes control how long a color lasts. Scripts can hold 1,024 lines of up to 240 characters each.

For untimed text, select the first line and press Play. Tap **T** on each entrance. It records the current time and advances to the next visible line. Use **Set here** to time one line without advancing. Clear its time field to leave the line untimed. Untimed lines keep their lighting settings and stay inactive until you give them a time.

Click a timed line to seek. **8 s** magnifies the waveform. Drag the mint marker to retime the selected line. Shift snaps to the beat grid. The arrows next to the time move it 50 milliseconds. The number field accepts seconds with millisecond precision. Measured playback precision depends on the source. For final timing use your local file and check the result by ear.

## Direct a passage

**Score** runs in the browser. It reads English color words, imagery, repetition and punctuation. **Direct** understands short edits. Try `teal hit 0.5s`, `line 2 echo`, `weaker`, `75%`, `first ice` or `clear`. Lines are numbered within the highlighted selection in script order. **Clear** removes accent settings and keeps the text. Repeats ignore case and punctuation.

**Ask AI** in the local launcher accepts a free-form request for up to 12 selected lines. Try “Let the first question glow gold, answer it with a colder blue echo and sweep pink across the stage on the third.” The model can propose different colors, placement and strength than you intended. Read the returned directions, loop individual lines and adjust before applying. The browser rejects unsupported or out-of-range edits. See [AI connections](ai-connections.md) for model selection.

The local editor checks before sending a request. A free-form request includes the selected text, times, accent settings, tempo and brief. It can reach a remote model or fallback if configured. Audio and unselected lines stay out of that request. **Direct** and **Score** need no model. An older running local launcher may need a restart after updating.

## What an accent changes

A **Hit** starts at its strongest and decays. **Bloom** peaks halfway through. **Echo** adds a softer second hit. **Sweep** travels left to right across the rig or from the first LED to the last on a single strip. **Strength** is color blend. Duration runs from 0.1 to 12 seconds.

The accent colors fixtures already illuminated by the show, respecting blackout, solo, group and master levels. It cannot turn on a dark lamp or change a mover's aim. If accents overlap, the most recently started active one wins for each affected fixture group. Rendered colors can reach lighting hardware when you later connect normal show output. Rehearse with output disconnected and review the result first.

A full show, set list, snapshot or production ZIP includes the text, even untimed lines. Remove private text before sharing. **LRC** exports timed text alone. Production ZIPs also include `music/lyrics.lrc` when there are timed lines. Restore the complete project for editable lighting. Use [Rehearsal changes](rehearsal-diff.md) to review timing, text and accent revisions.
