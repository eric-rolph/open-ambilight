# Music Director in Classic

Choose **LED strip** to use the configured strip length. Choose **Designer** to animate your current fixture layout. In Designer, select **Music director** as the lighting source. Only fixtures assigned to **Primary strip** feed the strip preview and output. Classic still controls power, brightness and hardware connections.

## Play a seven-cue study

In **Designer**, choose **Play studies** beside **New layout**. Select **Linear waves**, **Sandstone** or **Profile texture**. Each opens a new tab with its matching Red Rocks layout, seven cues and a silent beat. The original tab keeps your project and any unsaved cue changes. Use the transport to pause or seek, then choose **Edit cues** to change the score or attach a song.

Each new rehearsal keeps layout edits in that tab. Before closing, choose **Export** in Designer for the layout and **Save show** in Music Director for the cue sheet. If **Reopen saved layout** appears, it opens a previously saved study workspace with the original seven cues. Use **Import** in Music Director to restore an edited score. **New layout** only changes geometry.

## Score a song

1. Select **Open song** for a local audio file, or **Demo** for a two-minute rehearsal. The demo starts muted. Use the speaker button to hear it.
2. Wait for the scan. The browser looks for changes in rhythm, bass, brightness and repeated phrases and creates a first set of lighting cues. Review the colored sections below the waveform.
3. Choose a style and color harmony. **Generate show** makes another version. Save edits you want to keep before generating again.
4. Click or drag on the waveform to seek. Select a cue, then **Edit** to pause and change its start time, fade, layers, colors or motion. To add a cue, move the playhead between cues and choose **Add here**. The first cue always starts at zero.

## Refine a generated look

Choose a cue, press **Edit**, and pick a **Layer**. For a single change, edit the controls directly. You can name the layer, mute it, switch its fixture group, choose a signal and blend, or select a moving-head path and lens angle. **Studio pattern** saves the projected pattern for Studio playback. The Classic 3D preview uses the fixture’s own breakup setting. In Designer, a layer with a named fixture selection keeps its selection. Classic combines the layers when you switch to the LED strip.

Open **Refine this look or a section** to review a batch of changes before applying it.

1. Under **Cues**, choose the current cue, all returns of this musical section, a range ending at a cue number, or the whole show. Returns match Director chapters such as Drop. For cues without a recognized chapter, they match the cue name.
2. Under **Layers**, choose the selected name, the lead of each cue, all layers, or a group. Group edits affect only layers assigned directly to that group. Named fixture selections stay intact.
3. Choose a base hue and harmony, copy the selected palette, or leave **From direction** selected. Type a direction such as “20% dimmer, half speed, teal and amber” or “opening fan, zoom 6, 2 s fade.” **Review** recognizes common colors and lighting terms in the browser. The shortcut buttons each preview one adjustment. The updated Windows launcher also offers **Ask local AI** for free-form directions.
4. Check the affected cue and layer counts. Step through the before and after values with the arrows. **Apply changes** commits the batch in one step. **Discard** leaves the current cues untouched. Editing the request cancels the old proposal.

**Hold focus** stops movement. Effects can still animate. **Duration** moves only the next cue boundary, and the last cue ends with the track. A **Fade** belongs to the entire cue. Use **Undo** and **Redo** for up to 32 edits in this session. Save a copy before generating, attaching another song or switching sources.

For a local AI adjustment, the launcher receives your direction, the number of matching layers and the creative settings of one matching layer. The editor applies only validated creative changes after review. Fixture assignments and addresses stay unchanged.

## Listen live

In desktop Chrome or Edge, use **PC / tab audio**. Share a music tab with tab audio enabled. For sound from other apps, choose **Entire Screen** with system audio if your browser offers it. **Mic** uses microphone permission. Pause to release a live source.

Play music and check the input meter under **Fine-tune music & motion**. Adjust input gain or tap the tempo if the beat drifts. **Hold look** freezes scene selection while the effects keep moving. **Mark scene now** records a manual transition. Live detection reacts as the music arrives. It cannot know an unheard drop in advance.

## Save and reopen

**Save show** downloads Studio JSON with the lighting layout and cues. Audio is separate. **Import** reads the cues into your current Classic layout. With a song already open, the cue times scale to its duration. Otherwise, use silent replay with a simulated beat or **Attach song**. Editing a live performance stops capture and opens its recorded cues in silent replay. Save before leaving Classic.

## Privacy and limits

The browser composer runs locally without an AI model. It does not upload audio. The Windows launcher can also offer Spotify Desktop and an optional local AI composer. Local AI receives a track label, direction, tempo and measured musical changes through the local launcher. These instructions apply to Music Director. Separate legacy AI tools have their own provider settings.

Use files between one second and 24 hours long that your browser can decode. Large files require memory for decoded audio. Detailed analysis supports up to two hours. For longer files or when workers are unavailable, the browser uses a simpler volume-based score. Check the resulting cues before performance. Studio show files support up to 512 cues and 250,000 pixels. Actual playback speed depends on your computer, layout and hardware output.
