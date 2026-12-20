# Show assistant

Use **Ctrl+K** or **Cmd+K** in Studio, or choose **Show file > Show assistant**. Disconnect output, stop timecode chase and let any pending Director score finish first.

For an external assistant, use the [local MCP server](studio-mcp.md). With [Studio link](studio-mcp.md#link-an-open-studio-tab), choose **MCP → Share snapshot** to include your current preview and musical sections. Compare incoming alternatives on stage, save the batch or preview one to edit it. **Share latest** sends your revisions for another pass. The **Open** folder accepts a saved steps file or a matching `.versions.json` review bundle. Choose a version to preview it before applying.

## Direct the lights

For a fixture-level change, choose **Examples → Tracking** or enter `cue 2 fixture 2 level 70% only`. Check the source and any protection under **Cues → Tracking**. The [tracking guide](cue-tracking.md) covers carry, restore, block and release.

On [Nightfall](https://eric-rolph.github.io/open-ambilight/), open **Assistant**. Choose **First drop** or name the target in your first direction. Select **Preview** or press **Ctrl/Cmd+Enter** after each line.

```text
Make the first drop glacier blue with 70% motion
Make it 20% dimmer
Give it less motion
```

The first drop is cue 7, **Open water**. The second direction reduces its light from 98% to 78%. The third reduces motion from 70% to 55%. A relative change uses percentage points, defaults to 15 and stays between 0 and 100. **Revise** restores the previous draft and puts the last request back in the text box. Undo and Redo move between drafts.

- **Target** shows which cues the next direction will affect. A leading cue number, range or musical section takes precedence. Follow-ups keep the target until you choose another one. Clicking a cue on the preview ribbon or choosing a preview cue retargets your next edit. Following playback alone never expands the selection.
- **This drop** refers to the current passage. **Drops & finales** includes all releases. The ribbon underlines targeted cues in teal and locked cues in amber. Use Song arc to change locks. Try `Cues 2–4 amber with 60% light` or `Make the builds narrower`.
- **Preview** uses a browser parser for colors, shapes, light, motion and width. Submit one direction at a time. Color shortcuts and **Less motion** preview immediately. **Review** shows the proposed steps and differences. The change counts reflect the validated fields.
- **Original** and **Proposed** compare the same song position. If you view the original or move away from an edit, **View proposal** brings the change back before you apply it. Choose **Apply changes** to commit one undoable edit. **Cancel** discards the working draft. **Esc** keeps the last preview in this tab.

The [local launcher](ai-connections.md) adds **Draft with AI** for open-ended lighting directions. Check **AI settings** for the selected provider, choose an art direction and uncheck any fields to protect. For example, allow only **Motion** and **Width** to keep your colors and intensity. This limits the resulting edit. The model still receives your brief, musical measurements or estimates, existing cue settings and timing. It receives no audio from this control. A connected cloud provider receives the request if selected. Cancel a request with **Stop drafting**.

AI requests use up to 16 unlocked targets per batch. The assistant previews a result only after all batches pass validation. On long drafts, a numbered range may contain a separate look for each cue. For example, `cue 3-5 arc gold | moon | prism` sets three looks in order. Edit each one by hand. A locked cue retains its position in that list. If 24 steps cannot hold the result, use a smaller target or the Song arc editor.

## Direct the video wall

Open [Nightfall](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=showcase&at=31.05&paused=1). In **Assistant → Direct the lights**, type `Make the video wall at the first drop teal and amber`. Choose **Preview**, then **Review**. Choose **Preview wall shot** to revisit the change. The first drop arrives at 30.205 seconds. It is lighting cue 7 and wall shot 3. A single shot can span several cues.

Use **Examples → Video wall** or enter these editable steps together. They change the wall at the first drop, hold that image against later drafts, then slow the next two shots. The lighting stays on its own cue clock.

```text
wall 3 look crown colors #465b87 #f4f9ff gain 80 speed 125 transition hit pin
wall 4-5 speed 45 response 20
```

| Control | What it edits |
| --- | --- |
| `wall 3`, `wall 4-5`, `wall current` | A shot number, inclusive range or the shot playing at the selected lighting cue's start. Numbers start at 1. |
| `look`, `colors` | Use a generator name such as `vault`, `umbra` or `gold-dust`. Follow `colors` with two color names or six-digit hex colors. |
| `speed`, `forward`, `reverse` | Motion from 0 to 200 percent and source direction. At 100 percent the image follows the musical clock. |
| `gain`, `detail`, `response` | Brightness, pattern detail and music response from 0 to 100 percent. Set speed and response to zero for a still generator. |
| `transition` | `cut` switches immediately. `hit` fades the previous image and opens this one immediately. `dip` also fades this image in. `auto` restores the score default. A transition can change the preceding shot's ending. |
| `pin` | Protect the shot, including its exit. Release a pin by hand in **Video wall**. An explicit range containing a pinned shot rejects the entire step. |

On the first wall edit Nightfall starts with its nine built-in shots. For a different recording, first save a score in **Video wall**. A mismatched recording or duration leaves that score offline. Programmed matrix images take priority. A media slot uses the generator behind it until you relink media in [Wall Studio](wall-studio.md). These are edits to the saved 3D rehearsal. They send no video or lighting output to devices.

With the [launcher](ai-connections.md), try **Draft with AI** on `Make the video wall at the first drop a silver Crown with 125% speed and 80% gain`. The model can propose a generator, palette, gain, motion speed and transition. Studio selects the shots and compiles editable steps. You can revise any step before applying. The shot list, timings, media, flash and simulated laser selections stay in place. The model cannot unpin anything. Broad model passes skip pinned shots and preserve their outgoing fades.

For the full edit, try `Direct the video wall for the whole song. Open with a warm horizon. Blue Vault on the drops. Finish with gold.` Studio enforces simple affirmative opening, ending and section choices like those examples on eligible shots. More complex instructions depend on the model. Check the actual colors and motion before accepting. A partial phrase can begin between wall cuts. To separate it, split the shot first.

Studio sends the brief and a compact list of timings, musical sections, current generator settings, pin context and lead lighting colors to the selected model. Nightfall also includes kick, bass, vocal and other stem peaks. Custom recordings use cue-based section estimates here. No media, recording fingerprint, device addresses or clip names accompany this request. The Assistant accepts up to 24 steps. The **Video wall** editor accepts up to 512 shots, drafts up to 24 unpinned shots per request and carries the previous treatment into the next group. A failed or canceled request discards the entire proposal.

For a local model rehearsal with project dependencies installed, run `python scripts/check_wall_direction.py --model qwen2.5-3b-instruct` with your installed LM Studio model ID. It checks targeted and whole-song suggestions, a protected shot, a manual override and saved-show reload on a 400-fixture virtual rig. Review the printed commands for artistic quality.

## Score by section

Try this on [Nightfall](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=showcase&at=31.3&paused=1). Choose **Score by section** in the Assistant. Select **Keep all**, click the first drop at 00:30.20 and choose **Chrome**. Choose **Compare stage** to inspect both versions at one instant, loop the passage or inspect the simulated DMX channels. Return to the editor and choose **Add to preview**. Reopen **Edit sections** to change the proposed step before you approve it.

- The strip represents time. Select a passage in the list or on the strip. **Through cue** shifts the boundary with its neighbor. **Join next** keeps the first style. **Split** divides a passage at the indicated cue. Join first if all 16 slots are occupied.
- **Suggest styles** works locally without a model. The editor shows measured peaks when analysis matches and labels estimates when it only has cue names and levels. Swatches represent the starting palette. Fixture capabilities, music, protected edits and other layers affect the rendered result.
- With the local launcher, **Draft with AI** sends the brief, section labels, timing, available musical features, pinned styles, lock counts and rig capability summaries to the displayed connection. It accepts one style or Keep per section. Try “Warm opening, cinematic builds, metallic techno drops. Keep the breakdown and give the finale a rainbow.” Review those choices before applying. The model does not choose equipment or control output.
- **Pin for suggestions** holds a passage through local and AI drafts. Choosing by hand pins the passage automatically. Unpin the following passage before moving its start or joining it. **Keep all** clears draft styles and pins. **Reset** restores the choices from when you opened the editor.
- **Match LEDs** adds editable tracks to eligible cues in the selected passage. Select a style first. Inspect the count below the checkbox. A locked cue, existing pixel tracks, reserved video or protected paint can prevent a new track. Review the pixel results on stage and in the output preview. During playback these tracks can drive mapped LEDs.
- Reopening starts at **Keep** with the last applied direction visible. **Reuse style** copies that style into a new handpicked draft. New lighting uses the current music and rig. Applying a style saves its pin for the next round. A pin on Keep belongs to the draft and its saved versions. Use [Programming sources](programming-sources.md) for lasting protection of specific fields.
- **Keep** leaves the cue's layers intact. Earlier changes can still affect tracked values or the time available for a dark move. Rehearse the transitions as well as the cue itself.

### Direct the wall and the lights together

On Nightfall, select **Drop** at 00:30.20. Choose **Chrome** for the lights and **Crown** for the wall. The pin keeps this pairing during suggestions. Use **Suggest for → Pick sections…** to select the opening, the next two drops and the ending. Turn on **Suggest video too**. Use **Suggest styles** in the browser or **Draft with AI** in the updated local launcher. Try “Open in Velvet with Silk on the wall. Use Embers and Vault on the drops. Return to the opening look at the end.” The editor enforces your selection even if the model returns extra choices. You can edit either column before approving the result.

Use **Keep** for lighting to change just the wall. Choose a generator directly, follow or complement the stage colors, or use **Rest** to lower generator gain to zero. Existing timed events still play during Rest. **Compare stage** shows both versions at the same song time. Scrub across the boundary into the next passage to check that the original shot resumes. Open **Video wall** after applying to adjust individual shots.

- On a custom show, enable a matrix and create a linked track in **Video wall** first. Editing a generator changes the Stage picture. To program LED channels, use **Match LEDs** separately.
- A pinned shot, media slot, active laser override, matrix track or crossfade, tracked matrix, dark cue or reserved video cue can protect part or all of a section. Check the reason beside the preview. Releasing a suggestion pin does not release a saved shot in Video wall.
- In **CAD revision**, keeping the original cue also restores its picture, while retaining your equipment and framing changes. Apply the production once to group these changes for undo.
- For a manual command, `rescore sections 6 keep 7 chrome/crown 32 keep @040` changes and pins only cue 7 in a 32-cue project. Use `7 keep/crown` for a wall-only edit. Dense commands encode both choices and their sources. Reopen **Edit sections** to read them.

### Transfer a score

Use a versions file to return to the same score. Studio checks the analyzed recording and section timing, including the musical hits and stem levels used by the score. If the analysis changes, review the steps against the new music before approving another version. [Studio link](studio-mcp.md) can send custom analysis to a local MCP session with your permission. Plain steps files replay on the current show and contain no analysis check.

For a quick manual instruction, try `rescore sections 2 velvet 5 keep 8 prism` on an eight-cue show. Each number is the last cue position of a passage. Saved commands can end in `@` and one hexadecimal digit per passage. The low two bits record a handpicked (0), local (1) or model (2) choice. Add 4 for a pin and 8 for LED accompaniment. Keep accepts only 0 or 4. Long commands may omit the space between the position and style. Use **Edit sections** to change these options visually.

## Edit a motion phrase or focus path

On [Nightfall · Showcase](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=showcase), choose **Highlights** next to the stage camera controls. The cue name plays with sound and up to eight beats of lead-in. **Inspect** pauses inside the opening beat. **Play full song** returns to the beginning. The front camera stays put unless you select a different view.

1. Inspect **Open water** and press **Ctrl+K** or **Cmd+K**. Select one cue and expand **Motion & focus**. Choose **Release · middle**.
2. Choose **Zoom** and select key 3. Click a point on the graph or use Left and Right with the graph focused. The graph shows the effective values in this layer, before competing layers and fixture overrides. Use the indicated range to compare curves.
3. Set zoom to 10 degrees and choose **Preview edit**. Choose **Key beat** and move the same key to 0.75 beats. Timing must stay between its neighbors. Duration stretches all keys together. Use **Easing** to change the segment leaving a point.
4. Compare **Original** and **Proposed** at the same instant. **Review** lists each changed value. **Undo draft** backs up one step. **Apply changes** commits the entire draft in one undoable operation.

For the opening, select **First light → Strings · right → Focus path**. Across, height and upstage distance use metres. Path timing uses seconds. **Whole path** can mirror, reverse or resize the movement. Use Design to create missing tracks and Cues → Sources to review protections.

Editable steps also accept direct requests such as

```text
cue 1 layer 2 path mark 2 left 1 m
cue 7 layer "Release · middle" phrase key 3 at 0.75
cue 7 layer 2 phrase key 3 zoom 10
cue 7 layer 2 phrase key 3 level 85%
```

The local launcher also offers **Draft with AI** on this track. Try `a little wider` on the path, or select key 3 in the phrase and try `softer`. An explicit key number can target a different key. This control requests one step at a time. The selected provider gets the direction, track summary, cue and rig measurements, timing and supported control counts. The summary excludes audio, raw stage positions and fixture names. A connected cloud provider can see any text you type. The model chooses among bounded options for relative edits. Studio validates the result, including mark placement and available optics, before adding it to the draft.

## Design an editable spatial loop

Start an empty draft. Use one or more lines for new loops on cues that have no recipes yet. For example, try this pair on eight compatible moving heads.

```text
cue 1 recipe fixtures 1-8 level 10,80,50 bpm 120 axis x wings 2 phase 270
cue 1 recipe fixtures 1-8 pan -20,20 bpm 30 axis x wings 2 phase 180
```

On a strip, try `cue 2 recipe fixtures 1.2-1.6 color #ff2200,#0022ff bpm 110 axis x wings 1 phase -90`. Use `cue @1.5` for a custom call number. Choose **level** in percent, **color** as nonblack RGB hex, or **pan**, **tilt** and **zoom** in degrees. Write 2–16 comma-separated steps without spaces. BPM is cycles per minute. Phase distributes from zero to the specified degrees on axis **x**, **y**, **z** or **order**.

With a model connected, ask “On cue 1, design a bold level loop for fixtures 1-8 at 120 bpm across x with 2 wings and 270 degrees phase.” Or replace the step list with **auto** in a request to the model. The assistant can choose the step values within the requested lane. The selected fixtures, cue and timing stay fixed.

Review the group, preset, step values and timing in the proposal. Applying adds a fresh selection and a selective preset for each line. Adjust the new objects in the programmer. Existing recipes, protected layers, locked song sections, tracked values and incompatible fixture assignments can block a proposal. Keep other edits in a separate draft.

## Artist profiles

Try a different look in [Nightfall Showcase](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=showcase). Press **Ctrl+K** or **Cmd+K** and choose **Artist profiles**. If there are unfinished steps, preview them first. This works locally, including with the MCP server disconnected.

1. Select **Nightfall Orchid (example)**. These four synthetic examples cover two musical roles and both matrix and strip programming. **Open profile** accepts an exported artist JSON file up to 64 KB for this dialog. Your saved library is available here too.
2. Choose **Clear cues**, then **23 · Firebreak**. **Similar cues** uses musical role, sound and energy. A suggested cue may be away from the playhead. Hand-picked targets stay selected when you switch profiles.
3. Choose **Clear fields**. Select **Palette**, **Matrix**, **Pattern** and **Optics**. Leave replacement off. Check the palette followers, pattern, compatible heads and the cue where the prism restores. Individual pixel bank overrides stay in place.
4. Use **Compare stage** and select **Pair**. Scrub across the transition to cue 24. Return to **Artist profiles**, then choose **Preview draft**. Inspect the steps, refine them with [Pixels and optics](#pixels-and-optics), or undo the draft. **Apply changes** commits one reversible show edit.

A draft can include 24 steps total. Try fewer cues when a passage needs several steps per cue. Locked cues, blackouts, already personalized cues and protected changes can limit the result. A missing or conflicting musical example can leave a cue unchanged. Check the stage even when the palette name changes, as some layers keep their own colors.

Use [Studio link](studio-mcp.md#limit-a-paired-proposal) to have an assistant explain and rehearse a restricted draft.

## Pixels and optics

Open **Show assistant → Pixels & optics** to put a pattern and a wheel change on the same cue. For a proposal from a [local assistant](studio-mcp.md#direct-pixels-and-optics-together), choose **Edit pixels & optics** under the numbered design step. Choose the cue within the step to adjust that cue alone.

1. Select **Matrix** or **Strip**. The six thumbnails show the pattern at full level. Choose **Keep pixels** to work on optics alone. Existing shared patterns require explicit permission to change. Fixture bank overrides keep priority.
2. Choose a backing and level. **Follow lights** changes with the cue. **Contrast** picks a swatch from the cue palette at programming time. **Keep color**, **Keep pattern** and **Keep level** leave individual controls out of the command.
3. Choose a gobo texture, linear or circular prism, or open wheels. Check how many fixtures will change and where tracking returns. A locked cue, blackout, protected selection or unavailable fixture can prevent the edit. Use **Fixture optics** to pick a specific wheel and insert on individual heads.
4. Choose **Compare stage**. Editing an existing draft compares that draft with your revision. For a matrix, the comparison starts in Patch view so a video layer cannot hide the pixel changes. Switch back to the show wall to check the complete composition.
5. **Update preview** or **Add to preview** rebuilds the entire draft. You can still edit other steps. **Apply changes** commits the reviewed draft as one undoable edit.

For example, on Nightfall Showcase try `cue 7 design matrix pattern orbit backing jade pixels 61 optic fan`. The original profile selects 168 compatible fixtures at cue 7. Try **Ripple** with **Gobo texture**, then compare at the same instant. Use **Pixel design** below for speed, detail, musical response and per-bank changes.

## Pixel design

Open [Nightfall · Counterpoint](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=counterpoint), then **Assistant → Pixel design**. The full song has a fixed 32-cue draft prepared with a local model. It plays without calling a provider. Use the audio menu to compare Nightfall mixes at the current song time. Each mix saves separately.

1. Click cue 22, **Hold the breath**, in the ribbon. The wall is down to 6%. Click cue 23, **Firebreak**, for the release. On a small screen use the cue selector.
2. In **Pixel design**, choose **Orbit**, change **Detail** and click **Reverse**. The preview changes when you release a slider. **Original** and **Proposed** let you compare the same moment. **Use layers** removes the pixel override. The original layers stay in the project.
3. Choose a color scheme to give the wall its own palette. **Follow lights** takes the cue palette or its enabled color layers. To design lights and pixels together, enable **Add matching pixels to lighting drafts** before a lighting request. Existing pixel settings are kept. **Match music** deliberately rescores the selected cues using section, motion and phrase shape.
4. Choose **Apply changes** to make one undoable edit, or save a version before testing another idea. The website also supports direct requests such as `First drop wall orbit ember speed -50` and `Pixels level 40`. On a [120-LED strip](https://eric-rolph.github.io/open-ambilight/?show=strip), try `Pixels ripple prism speed 60`.

In the local launcher, **Direct the pixels** can keep exact numbers while the model chooses the other settings. Try `Set the pattern to Blades at exactly 92 speed.` A checked **Keep exact · Speed 92** means Studio will enforce that value after validating the model response. Uncheck it to give the model discretion. For a range of cues, write `All selected cues, speed=-50, detail=4, level=70%, response=25%`. Only displayed values are enforced. Protected controls and locked cues stay protected. You can still adjust the sliders or reverse the motion after generation.

### Edit several surfaces together

Open [Three Voices](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=voices). The three rows under the stage show what the matrix wall, backline and ambient strips do at each cue. Each column represents one cue regardless of duration. A short white bar shows level. Empty cells use the existing lighting layers.

* Select the backline at cue 7. The wall opens into chevrons while the rails turn in reverse. Click **Copy look**, click the ambient row at cue 8, then Shift-click cue 11. **Paste look** previews all six copied settings across those four cues. The source surface stays in place. A copied look lasts until you clear it or close the assistant.
* Arrow keys move between cues and tracks. Hold Shift to extend the range. In a compact window, pick the surface beside the stage and use the cue selector, the target menu or a numbered prompt such as `Cues 8-11 ambient strips silk speed 25`. **Track timeline** switches the desktop view back to the time-scaled cue ribbon.
* In Counterpoint, select **Whole song** and press **Fill 64 empty tracks**. This uses the existing lead pattern, its colors and speed to build supporting looks. Backline sweeps run in counter-motion. Ambient patterns move more slowly. The generated settings are independent and editable. Existing tracks and locked cues are preserved.
* **Strip base** sets the shared image for strips without an override. A programmed group takes priority over that image. Select a group and use **Use base** to return to the shared look or **Use layers** if there is no base. The same rules apply to grouped matrix panels.

In the [local launcher](ai-connections.md), choose the cue range and describe a change in **Direct the pixels**. For example, ask for “Hold slow ripples through the breakdown. Tighten the blades during the build and open the last hit into a spiral.” Uncheck controls to protect them. Color is protected by default. The provider receives your brief, surface type, timing, section, numeric musical features and current settings, including other tracks as read-only context. Only the selected surface is editable. This feature sends no audio. Locked cues are skipped. A cancelled or rejected batch leaves the previous draft intact.

| Editable step | Result |
| --- | --- |
| `cue 7 pixels matrix orbit ember level 72 speed -50 detail 4 response 40` | Set a reverse spiral on the matrix. |
| `cue 7-10 pixels matrix level 48` | Change intensity on the matrix. Leave strips alone. |
| `cue 1-32 pixels ensemble` | Fill empty surfaces with complementary looks. |
| `cue 7 pixels strip-rim orbit speed -50` | Apply a reverse spiral to the backline strips. |
| `cue 8-11 pixels strip-ambient clear` | Remove only the ambient overrides. |
| `cue 1-4 pixels link strip` | Add a musical pattern to cues without a pixel look. |
| `cue 7 pixels matrix clear` | Remove the shared matrix look. |

Surface names use `matrix` or `strip`. Add the patch group suffix `-truss`, `-wings`, `-center`, `-floor`, `-rim` or `-ambient` for a group override. Groups follow patch membership. An unqualified command is rejected on a cue with several tracks. Use an up-to-date player for multi-track shows. The first look stays in `cue.pixels` and additional looks are stored in `cue.pixelTracks`. A target can occur only once.

Speed ranges from −200 to 200. At 100 the motion clock advances a cycle in four beats. At zero the spatial phase holds, and music response can still animate it. Set response to zero for a still frame. Detail runs from 1 to 8. Level and music response run from 0 to 100%.

The pattern replaces the selected surface's base RGB before fades, gains, master and blackout. Programmed matrix cues take priority over the [saved video wall](#direct-the-video-wall). A pattern is a light cue at the rig's LED resolution. It does not export an HD media file.

## Explain output

[Open the first Nightfall moving head at 31 seconds](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=showcase&panel=explain&at=31&fixture=1&attr=indexedGobo). From a project, search Tools for **Explain output**, or open **Show assistant → Explain output**. Select a fixture, emitter and attribute. Enter a time in seconds or move the stage and select **Use playhead**. The report stays at the sampled instant while you explore the timeline.

- Read the simulated universe and channel values at the top. A 16-bit value combines the coarse and fine bytes. LED strips can continue on a different universe. An attribute with no direct mapping can still change the picture.
- Look for an inherited instruction, recipe, motion key, fixture default or pixel feed. Check **Playback mix** for recorded steps that compete for the same control. An intensity bid can lose but still contribute to the fade. **Signal path** shows the sampled fade and gain or motor movement.
- To try a correction, choose the cue or a contributing playback step where offered. The selected step changes every time it runs. **Preview edit** appends a single cue or step command and returns to the editable draft. Protection checks still apply. You can compare the proposal before applying it. One Undo restores the previous show.

On the unmodified Showcase, try `3@forward35` for **Indexed gobo**. Preview it, then choose **Output check → At cursor → Explain**. Compare **Original** with **Proposed**. On universe 1, channels 32–34 should change from zero to 34, 168 and 180. Cue 8 restores the prior setting.

A direct lookup starts the simulated motors at the requested time. **Explain** next to a peak replays the comparison from its actual start, with the same music and recorded take. The check follows the physical address even if a different fixture owns it after a repatch. The stage temporarily suspends isolation. **Replay matches** confirms that one channel value. Press Escape to return to the filtered report.

**Save trace JSON** saves the current explanation. It can include show labels and patch details. The report excludes live input, external media and equipment feedback. The simulator keeps preview-only movements separate from the encoded drive. The [MCP tool](studio-mcp.md#explain-a-simulated-channel) supports the same point lookup.

## Output check

After previewing a draft, select **Output check**. The two versions play in a background worker using Studio’s playback engine and DMX encoder. The check sends no commands to devices.

1. [Start with the Nightfall exercise](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=voices&panel=output&at=32). The brief is a warmer backline. Cue 7 has two edits. Select **12 fixtures outside Backline** and **Isolate**. Choose a fixture’s time to inspect its largest channel change. Use **Original** and **Proposed** to compare that moment. Isolating fixtures only affects the stage preview.
2. Open **Try without a step** and choose step 2. Studio rebuilds the draft and reruns the check. The affected count falls from 60 fixtures to 48, all on the backline. **Undo** restores the omitted step. If an edit depends on an earlier command, review the remaining steps together.
3. With just the backline edit, choose **Whole show**. Look at cue 8 in the list of changed cues. Its opening fade still contains the previous look. Check the next entrance before applying. **CSV** exports all affected fixtures and patch changes, including rows hidden by the current filter.
4. Press Escape to return to editing. Try `cue 7 layer 1 level 0%` by itself. That layer is covered by the backline pixel feed. A changed cue can produce zero changed DMX values.

**At cursor** takes one sample. **This cue** starts on the proposed cue and samples at 40 Hz. Both begin with a seek. **Whole show** starts both timelines at zero and includes earlier movement, fades and recorded playback actions. The graph shows the largest sum of absolute byte differences in each interval. A high bar may reflect movement, intensity or color. Selecting it jumps to that sample.

The comparison counts each shared universe and channel once if its encoded byte differs at any sample. Unused padding is excluded. Added, released and reassigned channels are reported separately. A released channel has no new value. Confirm its actual behavior on the receiving system. If the owner changes, both affected fixtures can appear for the same channel.

**Fixtures by control** separates position, dimmer, color, beam, shutter and fixed channels. Choose a control to filter the fixtures and jump to each fixture’s largest difference for that control. A fixture can appear under several controls. On an RGB strip, lowering brightness changes the color channels. Shutter and fixed channel changes get a separate warning. Check them against the fixture mode.

Check the signal label. A matching recording uses its analysis. Without a matching source, a beat clock cannot reproduce live input. Manual GO timing, unrecorded fader moves, media, simulated effects, network delivery and physical output are outside the comparison. A head moving on the visualizer is an illustration of the cue. Use the channel evidence to check encoded values.

## Compare versions at the same beat

1. In Nightfall, preview `Make the first drop glacier blue with 70% motion`. Open **Versions** under the stage, name the look **Ice strike** and choose **Save version**.
2. Try `Make it ember with 34% motion and 72% width`. Save this as **Ember sweep**. You can also save a version after editing steps by hand or drafting with the local launcher.
3. Scrub to pause on the beat you want to compare. Use the selector beside **Proposed** to switch versions at that time. Select **Original** to see the starting point. Choosing a name inside **Versions** jumps to the edit instead. If the new show ends before the comparison time, the preview jumps to its edit.
4. Refine the result with another request or edit its steps. **Undo** and **Redo** inside the assistant move through drafts. **Apply changes** makes one edit to the Studio show. Removals and replacements require fresh confirmation each time.

**Esc** and **×** keep the last successful preview in this tab. After reopening the assistant or reloading the page, choose **Resume** to review it again. This includes up to 24 previous drafts and any redo steps. Unpreviewed text, request history, audio, AI settings and approval checks stay out of recovery. Use **Save** at the top to download unfinished steps before closing the tab. **Cancel** discards the working draft and keeps named versions.

Named versions live in this browser’s IndexedDB. Each one remembers the original cue, layer and fixture selection for commands like `current`. A saved lighting direction also keeps the target cues for your next instruction. A changed show makes earlier versions export-only. You can download their steps, check their targets and preview them manually against the new show.

### Move versions to another computer

Open **Versions → Transfer versions** and choose **Export versions**. The `.versions.json` file contains names, creation times, editable commands, target positions and a fingerprint of the source. Check the steps before sharing them, since notes and names can contain private details. Transfer the source separately with **Save source show**.

Open the same original show on the second computer, then choose **Import versions**. The original IDs, patch, cues and any active Director analysis must match. The transfer check tolerates tiny differences in calculated motion curves across platforms by comparing fractional values to 12 significant digits. The show and steps retain full precision.

Studio validates each version in a copy of the show before saving the group. An invalid step or a conflicting name stops the import. Matching copies are skipped. Imports support up to 128 versions and 2 MiB per file. Choose a version to preview it. Importing never applies changes or requests another model response. After applying a choice, you can [test the timeline without equipment](music-and-rehearsal.md#test-a-timeline-without-equipment).

Use a single editing tab for each show. If the autosave changes elsewhere while you rehearse, **Apply** stops. Download the steps, reload the current project and check the differences before applying.

## Shape a song with an editable draft

Press **A** in Studio for [Song arc](song-arc.md). Choose a range or **Whole song**. Use **Direct** on the website for short cue directions or **AI → Draft with AI** in the local launcher for a written brief. Review the result on the graph, adjust individual cues and lock the ones you want to keep.

## Change rigs

For a second venue open **Show → Rig transfer**. Under **Compare**, ask the local model to choose from measured options using a brief such as “Preserve the moving heads and use the full stage.” The comparison works without a model as well. Under **AI mapping**, request specific changes such as “Match by capability then fill all from backline.” Read the commands and choose **Try edits** to update the draft. [Rig transfer](rig-transfer.md) documents numeric assignments, group routing and reusing a map across songs.

## Rehearse an edit

1. Select a cue and layer before opening the assistant. Check the selection shown above the editor. With Director running, you start from a snapshot of its score at the current song position.
2. Type one command per line or choose **Examples**. The **Looks**, **Timing**, **Rig**, **FX**, **Desk**, **Set** and **Show** tabs add editable steps. Clear the editor before choosing a replacement show.
3. Choose **Preview steps** or press **Ctrl/Cmd+Enter** in the steps box. Switch between **Original** and **Proposed**. Pick a cue on the ribbon to loop it. Use **Follow** to track the song’s relative position, **Top plot** to check placement or **Pixels** to inspect a strip.
4. Read **Review changes**. Check the field values, muted count, universe count and any **Show check** warnings. Use the pencil to correct a step and preview again. Each preview runs the full draft against the original show.
5. For removals, a replacement show or a rescore, use **Save original** beside the confirmation to download the starting show if you want a separate copy. Review the plan and tick the box. **Apply changes** commits the plan as one edit and holds the previewed cue in Design. **Apply & keep** keeps the edited Director snapshot. **Undo** restores the previous saved show. **Cancel** discards the draft.

Use **Save** to download a text file or **Open** to review saved steps against the current show. **Undo** and **Redo** beside **Editable steps** move between drafts during this session. Fixture and cue numbers depend on the open show.

On a large screen, drag the slider beside the cue name to inspect a moment with the preview paused. The demo uses the energy of the selected musical moment. Files and live sources use the current audio input. **Follow** synchronizes the preview with the playing track. Looping a cue leaves the audio transport alone.

For [FX steps](effects-timeline.md), use `fx add laser drop 4` and `fx last color teal`. **Preview clip** jumps to its active interval. Use `fx score festival` to replace the effects draft. AI can request changes to the preview only. The local model sees summaries of up to 16 visual clips in addition to the cue context.

## Four plans to try

Paste one block at a time. Try the first and last examples on the Arena stage. The middle two **replace the show** if applied.

### Put the selected layer on the kick

The two-beat fade applies to the whole cue.

```text
cue current layer current amber, gold, effect pulse, signal kick, level 85%
cue current fade 2 beats
```

### Build a 120-pixel strip show

The new cue copies the look playing at eight seconds. Its first layer changes to slow teal, blue and violet veils.

```text
start strip120
show name Pocket Aurora
bpm 120
rescore candy
insert cue at 0:08 Night tide
cue "Night tide" layer 1 teal, blue, violet, effect aurora, half speed
cue "Night tide" fade 2 beats
```

### Lay out eight moving heads and two strips

The new tracer layer goes to the top of cue 1. Each strip has 120 pixels.

```text
start blank
venue 24 10 14 stage
add 8 moving_head truss
add 2 strip wings 120
fixtures truss spread 12 88
fixtures wings spread 5 95
group wings 70%
rescore prism
cue 1 add layer truss Twin tracers
cue 1 layer 1 effect tracer, cyan, pink, signal kick, blend add
```

### Follow the song through a change of rig

Try `rescore velvet` on Nightfall. With matching hit analysis a single style now uses the same phrase timing, accents and lead-ins as **Score by section**. A pickup borrows a color from an upcoming cue. In the production review, choose **Keep original lighting for this cue** on a drop to update the generated pickups leading into it. Protected colors stay fixed.

The review says **Four stems** when separated instrument data is available. The bundled Nightfall analysis requires a matching recording ID, duration and cue positions. Moving a cue can invalidate the alignment. Check the evidence shown in the review before judging timing, then rehearse the revised show in the [touring rig lab](touring-lab.md).

### Make room for a larger touring mode

Move the selected addresses past the rest of the patch before increasing the channel count. **Check the new addresses.** These eight fixtures start muted after the swap.

```text
fixtures 1-8 patch auto
fixtures 1-8 swap vl3600-54
fixtures 1-8 name Downstage
fixtures 1-8 zoom 12
```

## Fixture optics

Open **Assistant → Fixture optics**. For a first rehearsal on [Nightfall Showcase](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=showcase), select cue 7 and fixtures 1 through 4.

1. Choose **Indexed gobo → 3 · Nested triangle**, **Forward** and **35%**. Try adding **Fixed gobo → 9** on top. A dot on a wheel means you have edited it. **Revert wheel** leaves the other wheels alone.
2. Inspect a single member of the range. The cyan diagram shows the current draft. Lavender shows the proposed intersection of patterns and prism facets. Their colors distinguish the two views. **Compare stage** shows both complete stages in equipment preview at the same time.
3. Check **Simulated DMX**. Compare the target and decoded position for the active wheel. The total counts all changed wheels on this fixture. Move through the cue, including **Next cue**. **This cue only** restores the original setting at the boundary. **Track forward** carries until the next instruction on each fixture and wheel.
4. **Add to draft** returns to the ordinary editable steps. Inspect the whole draft, then choose **Apply changes**. Undo reverses the entire edit.

The local launcher also offers **Suggest**. Try “Keep the pattern stationary, with nested rings on the break.” Only the chosen wheel can change. The model receives the brief, section, tempo, duration, musical summary, current position and available inserts. A suggestion cannot choose a manufacturer macro or replace an operator hold, an active recipe or a locked cue. Revising the range or duration repeats those checks. Type a specific speed if it matters.

The desk accepts up to 256 consecutive fixtures of one verified mode. Unsupported rigs still have generic preview effects. Indexed angles and speeds are normalized percentages. Artwork, transmission, rotation rates, prism angles and the mark in a moving beam are estimates. Macros can be selected manually where listed. Their movement is omitted from the diagrams. No equipment receives output from this view.

## Balance cues

Open **Assistant → Direct the lights → Balance cues**. Start with one cue or choose **Song moments** on [Nightfall Showcase](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=showcase) to compare the first drop, the break and the return. Use **Add cue**, change a cue number or remove a row to pick a different passage. The desk holds up to four cues. **Selection** resets it to the first four from the Assistant selection.

1. Choose a camera. Optionally **Cross-check** the same adjustment from a second angle. **Fixture pixels** shows rows of LED values. **Row 69** approximates an upper seat in the Red Rocks scene.
2. Set **Change (pt)** and the palette for each cue. If the current screen average is 32, a change of −5 targets 27. Set 0 to try a different palette at similar brightness. The resulting percentage controls the Song arc level. The wall, layers and other lights can limit the available change.
3. Choose **Measure targets**, or use **Suggest with AI** in the local launcher. A sample brief is “Keep the first drop six points under its existing brightness, hold the breakdown steady. Save gold for the return.” The selected model receives the brief, rig counts, cue settings, musical features and numeric readings. Images stay local. Music features can include estimates. Use **AI settings** in the Assistant to restrict color or disable light changes. Protected levels and locked cues stay intact.
4. Check **On target** or **Closest fit** against the camera readings. Studio tries up to six looks using the start, middle and end thirds of each cue. A match requires every camera mean to be within half a point, with tighter limits for small nonzero changes. **Closest fit** is an edit with a remaining error. **Out of reach** leaves the control alone. Another cue can still affect its incoming fade.
5. Click a camera or timestamp to see an individual frame. Click a pair for [Compare frames](#compare-frames). Change a target or remove a row and measure again to revise the proposal.
6. **Add to draft** brings the editable steps into the Assistant. Review the transitions and **Output check** before using **Apply changes**. This makes a single undoable edit. Closing the desk or stopping a run leaves the working draft intact.

These are screen estimates. They cannot measure physical lighting or verify audience safety. For an external assistant, the [MCP rehearsal guide](studio-mcp.md#balance-a-passage-by-its-appearance) describes per-camera errors, individual samples and draft handoff.

## Compare fixture modes

Open [Nightfall Showcase](https://eric-rolph.github.io/open-ambilight/). Press **Ctrl+K** or **Cmd+K** and choose **Direct the lights → Compare modes**. To see how a wheel assignment carries over, preview this step first.

```text
cue 7 fixture 1-4 indexedgobo 2@reverse25 only
```

1. Enter `1-4` under **Fixtures**, press Enter and choose **Ayrton Rivale Profile · Standard 42 ch**. You can also choose a bank, filter the factory catalog or select a different fixture number. **Slot limit** caps the total occupied slots in the selection. **Keep fine controls** rejects a loss of mapped fine resolution. A candidate is a preliminary match. The full check runs after you select a mode.
2. Read the patch diagram. The two rows show the selected slots and other occupied addresses in one universe. Red marks overlap. Changing these four heads from 65 channels to 42 frees 92 slots without moving the next fixture. The selection total can span multiple universes.
3. Check **Capabilities** for changes in precision, controls, lens ranges, cell count and wheel positions. **Programming** lists stored references and examples of how wheel moves carry into later cues. An existing factory key keeps its saved channel map, including older revisions.
4. Choose cue 7. **Channels** compares the simulated DMX at the selected time from cue start. The address is universe.channel. Each selector, rotation drive and fine byte has its own value. Use the fixture menu to inspect a single changed unit.
5. **Compare stage** uses the previous enabled states for both pictures. **Preview muted draft** returns a single editable substitution to the Assistant. Choose **Review mode** on a final numbered substitution to revisit or replace that step. You can also [receive it from an MCP assistant](studio-mcp.md#rehearse-a-fixture-substitution).
6. Review the muted result, confirm and apply. Use Undo to restore the preceding project. A conflict stops the whole substitution. Check the actual equipment and patch separately before enabling any output.

The equivalent command is `fixtures 1-4 substitute rivale-42`. Append `slots 168` for a 168-slot limit and `fine` to require all fine controls. Together those limits rule out this particular replacement. Supplied limits stay in the editable step and are rechecked on replay. It preserves addresses and requires compatible programming, including exact wheel translations. The separate manual `swap` command resets profile settings to factory defaults and can repack the selected addresses. It requires confirmation.

### Keep a stop or a steady light through a fixture change

In **Movement & optics**, use **Stop** for each axis you want to stop spinning. Choose **Open** under **Strobe / Shutter** to hold the light steady. A new shutter setting starts with the hybrid tube at zero. Raise **Hybrid strobe tube** separately if the fixture has that emitter. **Inherit** gives the control back to lower layers or the fixture default. These are layer instructions. Check the active playback and its fader in the channel comparison.

When changing modes, compare the shutter rate, duration, tube and each spin axis. Studio blocks a change that would drop a programmed output, start driving a previously unmapped control or clip a flash rate. This also applies to manual swaps. Read the named cue or playback in the error and review that instruction or select another mode. A muted fixture can still have programming.

For example, the COLOR STRIKE M 30-channel mode and the JDC1 Normal 23-channel mode both have a duration slot. One names the beam, the other the plates. Check the intended emitter and pulse shape in rehearsal even when the percentages match. The channel review shows the mapped bytes, which cannot establish physical equivalence.

## Audition colors

Try this on the first drop of [Nightfall Showcase](https://eric-rolph.github.io/open-ambilight/). Press **Ctrl+K** or **Cmd+K**, open **Direct the lights** and choose **Audition colors**. Preview any unfinished steps first. Your working draft becomes the left picture.

1. Choose **7** and **Warmer**. Pick up to six palettes. **Suggested** restores the shortlist for that direction. **Source** uses the underlying layer colors.
2. Choose **Front view** and **Wide view**. You can check up to three views together. For a strip, start with **Fixture pixels**. To isolate programmed pixels from the demo wall, choose **Patch pixels**.
3. Set **Max luma shift**. A limit of 12 lets a picture with 40% mean screen brightness move between 28% and 52%. Select **Test palettes**. The player advances from cue start with recorded actions and motor travel, sampling up to three distinct moments per view.
4. Click any result to see both pictures at the same moment. Switch cameras, pick a different time or use **Compare frames** to inspect a transition. A **Miss** explains which view or limit failed. Locked cues and protected colors stay unchanged.
5. Select any passing row and choose **Preview**. This adds one editable palette command to the draft. Change it, compare the results or use draft **Undo**. Only **Apply changes** edits the project.

With the [local launcher](ai-connections.md) and AI palette editing enabled, **Ask AI for a palette** sends a brief and cue data to your selected model. It can add one suggestion to the shortlist. The images stay local. From a linked MCP client, ask for the [same comparison](studio-mcp.md#audition-a-color-direction).

**How to read the results.** Warmth ranges from -100 (blue) to +100 (orange). A change from -70 to +75 scores +145 points. Colorfulness ranges from 0 to 100. Scores describe the rendered picture, including the background, and cannot predict lamp temperature, exposure or venue appearance. Each camera needs support at a majority of its sampled moments. An uncertain or opposite direction or a single brightness violation rules out a palette. The best fit has the strongest average change in its weakest view. Inspect the rest of the cue before committing.

## Compare frames

Preview a set of steps or open a saved version. Choose **Compare frames** beside the camera. On narrow screens look for the split rectangle. The editor pauses. Choose **Original** or a saved look for A. B is the current proposal. Both follow the same song time, even when a cue boundary moves.

- **Play** runs both designs from the cursor. Set **In** and **Out** to repeat a passage or **Cue** to loop the current B cue. In and Out must be at least 25 ms apart. Playback wraps before Out. The repeat button keeps your marks when you switch looping off. Reset clears them. Select **½×** or **¼×** to examine a transition, then press Play again.
- The comparison starts muted. If the same decoded recording is available and Studio is paused or muted, enable the speaker and press Play. This private monitor follows the loop and speed. Hiding the tab pauses comparison. Closing it stops its worker and monitor.
- **Split** lets you drag the divider or focus it and use the arrow keys. **Pair** shows the complete views together. **Changes** displays the absolute RGB difference amplified three times. Black means equal pixels. The percentage counts pixels where any component differs by at least 8 of 255.
- Select a draft cue, drag the time bar or use the inner arrows to step 25 ms. The outer buttons step a beat at the draft tempo. **Save pair** downloads the two complete frames with cue numbers and time. **Go to frame** moves the Assistant to that time in the proposal. Escape closes the comparison and leaves the paused cursor where it was.
- **Show wall** keeps supported built-in visuals until a cue explicitly programs the matrix. **Patch pixels** reveals the underlying matrix where available. **Fixture pixels** works without WebGL and aligns samples by fixture ID. For two Red Rocks stages, **Red Rocks seat** lets you compare both versions from the same estimated row, seat, eye height and crowd posture.
- Pause and choose **DMX** to inspect the simulated patches at that instant. Search by address or fixture, inspect the channel changes and export a CSV. The motor values represent programmed targets. Simulated aim, haze and video may change an image independently of the DMX values.

**Choose a playback mode.** Use **Cue stack** to isolate programmed targets. When either side has recorded actions the default becomes **Take · seek**. The teal marks above the timeline show actions. Choose **Jump to action** to inspect a GO, release or level change on either side. The letter identifies the version. A+B means the same action appears on both.

Choose **Take · from cue** to reconstruct movement from the proposed cue’s GO or **Take · from start** to include earlier travel. The cursor snaps to 25 ms steps relative to that start. The footer shows the frame count. Moving the cursor cancels an unfinished replay. Use **Compare frames** inside **Explain output** to retain a checked peak’s time, analysis and replay origin. **From report** keeps that origin until you move before it or switch modes. **Go to frame** shows the paused proposal in the Assistant. Resuming preview returns control to the regular transport.

Replay from an origin computes intervening player ticks at 40 Hz. Playback can skip display updates and may pause to rebuild history after a loop. **Take · seek** reconstructs each position independently. Pause for a 640 × 360 image of each side with measurements. The footer identifies music analysis and wall source. Studio can use the loaded recording and current sensitivity. The [local MCP assistant](studio-mcp.md#rehearse-the-recorded-take) can use the same analysis when shared. Comparison omits external media, live controls and added photo flashes. Recent seeks reuse exact pictures. New GPU draws can differ slightly. Screen luma describes the rendered picture. Physical exposure, audience safety and equipment behavior require separate specialist assessment.

## Command reference

Replace uppercase placeholders with your values. `C`, `L` and `F` stand for a cue, layer and fixture selection. Numbers start at **1**. Each line sees the results of earlier lines. Inserting a cue or adding a layer can change later numbers. `current` follows the original selection. After `start` the selection resets to the first cue and layer. Use explicit layer numbers after a rescore.

| Selection | Accepted forms |
| --- | --- |
| Cue | A number, `2-4`, `current`, `all`, a section such as `drop`, a passage such as `first-drop` or a name such as `"Night tide"`. Names and sections may match several cues. |
| Layer | A number, range, `current`, `all`, quoted name, group or `lead`. Lead falls back to layer 1. Group matching skips layers with individual fixture masks. |
| Fixtures | A number, `1,3-5`, a group or `all`. Use numbers only for a layer mask. |
| Groups | `truss`, `wings`, `center`, `floor`, `rim`, `ambient`. |

### Whole show

| Command | Result |
| --- | --- |
| `start TEMPLATE` | First line only. Try `arena`, `strip120`, `theatre`, `amphitheatre`, `winter` or `blank`. Add fixtures to a blank show. The Show tab includes [Red Rocks studies](red-rocks.md) with fixture packages. |
| `rescore sections 6 keep 7 chrome 32 keep` | Changes only cue 7 in a 32-cue show. Each pair gives the inclusive end position in the cue list and a style or `keep`. Use increasing positions, counting from 1, through the last cue. Up to 16 sections. The editor shows the production's call numbers. |
| `rescore STYLE` | Regenerates unlocked looks around [protected programming](programming-sources.md), including kept colors. Returns unprotected arc palettes to Source. Preserves light, envelope, motion, width, cue starts, fades, tracking and focus. Uses matching song analysis when available, otherwise the cue arrangement. Requires an enabled fixture group. |
| `show name TEXT`, `bpm N`, `master N%`, `group GROUP N%` | Set the show name, tempo from 40 to 240 BPM or levels from 0 to 100%. |
| `duration SECONDS`, `retime SECONDS` | Duration changes only the end. Retime scales cue starts and fades together. Use 1 to 86,400 seconds. |
| `venue WIDTH HEIGHT DEPTH BACKDROP`, `scenic on` | Dimensions in metres from 1 to 1,000. Optional backdrop is `stage`, `rock` or `black`. Scenery accepts `on` or `off`. |

Score styles are `prism`, `nocturne`, `inferno`, `chrome`, `lagoon`, `candy`, `velvet` and `ice`.

### Song arc and layer colors

Use `arc` to shape programmed layers in place. Try this on a song with two drops. Choose **Preview steps**, then check the first entrance and the final return under **Review changes**.

```text
cue first-drop arc glacier strike level 96 motion 85 width 72
cue first-drop layer lead keep color
cue last-drop arc gold strike width 100
cue last-drop arc lock
```

`first-drop`, `second-drop` and `last-drop` count contiguous passages of drops and finales. On a song with just one passage, first and last select the same cues. Use `drop` or `finale` to target those sections separately.

| Command | Result |
| --- | --- |
| `cue C arc glacier strike level 96 motion 85 width 72` | Set any combination of palette, envelope, light, motion and width. Use whole percentages from 0 to 100. Omitted controls keep their values. |
| `cue C arc lock`, `cue C arc unlock` | Protect or release the arc. Arc adjustments, reset and rescoring skip locked cues. Direct layer commands remain available. |
| `cue C arc source`, `cue C arc reset` | Source reveals the layers’ programmed colors. Reset removes the whole arc. Both preserve each layer’s color choice. |
| `cue C layer L keep color`, `cue C layer L follow arc` | Keep the layer’s own swatches or linked palette, or let the arc palette recolor it. Both retain its palette link and the cue’s light, motion and width controls. |

Choose a palette from `source`, `ember`, `glacier`, `orchid`, `citrus`, `lagoon`, `rose`, `gold`, `prism`, `moon`, `jade`, `ultraviolet` and `rainbow`. Envelopes are `steady`, `rise`, `fall`, `strike`, `swell`, `echo` and `breathe`.

Changing a layer color directly while an arc palette is active automatically keeps that layer’s color. Check **Color source** in the review. For a stored playback, try `executor 4 step 2 arc motion 35` or `executor 4 step all layer lead follow arc`. For a [set list](set-lists.md#score-existing-songs-and-refine-the-draft), prefix the cue command with a song selector, such as `song 1 cue first-drop arc glacier`.

With **Ask AI**, try “Protect the lead color on cue 9” or “Let the lead layer follow the song arc on the drops.” To adjust a single pending arc edit, choose **Revise these steps** and ask “Change the width to 45% instead.” The other controls and target carry over.

### Cues and layers

Use seconds, `0:14.5`, `2 beats` or `8 bars`. A bar has four beats. Set BPM before entering musical times.

| Command | Behavior |
| --- | --- |
| `insert cue at TIME NAME`, `insert cues every TIME` | Copy the active look at each new boundary. Existing starts stay in place. |
| `cue C move TIME`, `cue C shift -2 beats` | Move one cue to an absolute time or shift a selection by an offset. Keep the first cue at zero and starts in order before the end. |
| `cue C hold TIME`, `cue C fade TIME` | Hold moves the next start. Fade sets the incoming transition from 0 to 120 seconds. |
| `cue C duplicate TIME`, `cue C rename TEXT`, `cue C note TEXT`, `cue C remove` | Duplicate one cue at a free time, label, annotate or remove cues. |
| `cue C focus fixtures F pan X tilt Y`, `cue C clear focus` | Record angles in degrees for a fixture selection or clear cue overrides. |
| `cue C add layer GROUP NAME`, `cue C layer L ACTION` | Add at layer 1 or use `rename TEXT`, `up`, `down`, `duplicate`, `mute`, `unmute` or `remove`. |
| `cue C layer L fixtures 1,3-5`, `cue C layer L target GROUP` | Limit a layer to a mask. Targeting a group or `all` clears the mask. |

For a look, replace `ACTION` with comma-separated changes such as `cyan, violet, effect aurora, movement wave, travel 70%, signal bass, blend screen`. Use each control once. Choose up to three named or hex colors, or one base color and a harmony. Put structural changes on separate lines.

### Balance a cue or playback step

Choose **Examples → Balance** to adjust brightness or color across a group of fixtures. The available examples follow your rig. Adjustments stay with the cue or playback step and leave its layers, linked palettes and patch intact.

On a festival stage, try reducing the video wall while keeping the moving heads vivid. The last two lines copy three cues into slot 5 and soften the opening step of that playback.

```text
balance cue 1-3 matrix gain 65 saturation 90
balance cue 1-3 moving saturation 115 hue -12
executor 5 stack 1-3
balance playback 5 step 1 all gain 80
```

| Target | Choices |
| --- | --- |
| Cue | A number, range, `current`, `all` or a section such as `drop` or `finale`. |
| Playback | An occupied slot followed by `step` and a number, range or `all`. |
| Zone | `all`, a group from the selection table, `heads`, `pixels`, `moving`, `spots`, `matrix`, `strip` or `other`. The zone must contain fixtures. |

Use whole percentages from 0 to 200 for `gain` and `saturation`, and whole degrees from −180 to 180 for `hue`. Specify each setting once in any order. Omitted settings stay unchanged. For example, `balance cue drop heads gain 75` leaves hue and saturation alone.

Overlapping zones combine. A moving head on the overhead truss receives adjustments for `all`, `truss`, `heads` and `moving`. Gains and saturations multiply, and hue offsets add. Use `balance cue 2 truss reset` to clear only the overhead adjustment on cue 2. Resetting the `all` zone leaves the other zones intact.

When transferring a show, these zones follow the destination fixture groups and types, even when layers follow individual fixture matches. Check the transfer warnings and compare the same cue on both plots.

### Move in black

A mark prepares a head for the cue where its beam returns. Try this on the Arena stage. The first line takes the overhead group out for cue 3. The second line prepares that group for the reveal in cue 4.

```text
balance cue 3 truss gain 0
cue 4 mark truss early 0.2 1.5 0.3 pan,tilt,iris
```

Choose **Preview steps**. In **Review changes**, look for the fixtures, source cue and time left before the reveal. **Preview cue** on the mark row shows the move during the preceding dark interval. The three numbers are delay, travel and settling time in seconds, each from 0 to 120. Use `all` for the full attribute set or choose from `pan,tilt,zoom,iris,frost,framing,gobo`. Check each head’s supported channels and physical speed in rehearsal.

| Step | Effect |
| --- | --- |
| `cue all mark all auto` | Fill available dark intervals with tempo-based moves. Preserve existing marks and levels. |
| `cue 4 mark 1-6 late 0 2 0.25 all` | Start as late as possible while leaving 0.25 seconds to settle. |
| `cue 4 mark 1,3-5 from 2 0.2 2 0.3 pan,tilt` | Wait for cue 2 and darkness before the delay. |
| `cue 4 mark truss time 0 2 0.5` | Change the three times on existing overhead marks. |
| `cue 4 mark truss stretch 125` | Lengthen travel by 25% while keeping delay and settling time. |
| `cue 4 mark truss mode early` | Use the first dark cue and preserve timings and attributes. |
| `cue 4 mark truss earlier` | Start at the first available dark moment and remove any delay. |
| `cue 4 mark truss lanes zoom,iris` | Prepare only zoom and iris on existing marks. |
| `cue 4 mark 1 clear` | Remove fixture 1’s mark from cue 4. |

For an existing dark interval, try “Move fixtures 1-6 in black for cue 4 over 2 seconds” in the steps box or in **Draft with AI**. To revise an AI draft, enable **Revise these steps** and ask “Make the mark slower”. The assistant keeps the target and proposes an editable duration percentage. Use a separate AI request for mark edits. Typed plans can combine marks with other commands.

**Short** and **Blocked** marks stay editable and are skipped. Correct the source, timings or programmed lighting before rehearsal. Also check [Live stack timing](cue-stack.md#prepare-a-dark-rig-for-the-next-entrance) for automatic calls that could arrive early.

### Call a live sequence

Each incoming cue has one [Live stack trigger](cue-stack.md). The same commands work in **Cue stack** and **Show assistant**. In a set list, specify the song first with the usual song prefix.

```text
cue 2-5 trigger follow 1.5
cue 6 trigger time 3.75
cue 7 trigger beats 8
cue 8 trigger hit kick 60%
cue 9 trigger go
```

The first cue always needs a manual call. **Time** counts from the previous start. **Follow** waits until that fade ends, then counts the extra seconds. Beat counts track tempo. A hit needs an active input to cross the threshold from below. Use **kick**, **snare**, **hat** or **bass**. Changing a trigger leaves the normal song timeline intact.

In the local stack editor try “Use a follow of 1.5 seconds for cues 2 through 5” or “Wait for the next kick at 60% before cue 5”. Choose **Draft with AI**, inspect the text and use **Preview edits**. This editor accepts changes to triggers, fades, transition timing, marks, names and notes. For a rig, look, playback or scene edit use the full Show assistant.

### Share palettes across cues and playbacks

Choose **Examples → Palettes** for a working starting point. A palette holds one family of settings. Link it to any number of cue layers and playback steps. Changing the palette updates those layers together. All other settings stay local.

Try this on Arena. It captures two cues in slot 4, stores colors from the selected layer, links four lead layers and both playback steps, then updates them together.

```text
executor 4 stack 1-2
palette color store Arctic
palette last link cue 1-4 layer lead
palette last link executor 4 step all layer 1
palette last color teal and amber
```

You can target a unique name in double quotes. In the [palette study](https://eric-rolph.github.io/open-ambilight/?show=palettes&at=45.3), try `palette "Vocal mark" point downstage 1.5` or `palette "Electric horizon" color teal, triadic`. [Shared palettes](shared-palettes.md) also has an editor for single-palette AI suggestions.

Use the displayed palette number or `last`, which means the final entry in the list after the preceding command. A show holds 256 entries. Names are unique within a family, ignore letter case, and can have up to 96 characters. Storing makes a separate copy. Link the source too if it should follow later changes.

| Command | Behavior |
| --- | --- |
| `palette color store Arctic` | Capture the current layer. Substitute `move`, `beam`, `level`, `group` or `point` for a different family. |
| `palette beam store Key from cue 2 layer lead` | Store settings from exactly one layer. A source such as `from executor 4 step 2 layer 1` also works. |
| `palette 1 update from cue 3 layer 1` | Recapture that family and propagate the values to all linked layers. |
| `palette 1 link cue drop layer lead` | Apply to every matching section. Use a number, range, `current`, `all`, or a name in double quotes for cues. Use the same layer selectors as ordinary cue edits. |
| `palette 1 link executor 4 step all layer 1` | Apply to all steps, a numbered step or an ascending range. A new link replaces the previous link for that family. |
| `palette 1 unlink cue 2 layer 1`, `palette 1 unlink` | Freeze current settings on just the selected layers or on all uses of this palette. |
| `palette 1 name Glacier`, `palette 1 duplicate Twilight` | Rename the original or create an independent, unlinked copy. A duplicate name is optional. |
| `palette 1 remove` | Remove the palette, leaving current values on its layers. Review and confirm before applying. |

Match the command to the family of the numbered palette. These examples assume six separate entries.

| Example | Shared controls |
| --- | --- |
| `palette 1 color teal and amber` | Up to three colors or a color harmony. |
| `palette 2 move opening fan, half speed, travel 80%` | Movement, speed, travel and phase. |
| `palette 3 beam zoom 12, gobo bars` | Beam angle and gobo. |
| `palette 4 level 85%, signal kick, amount 60%` | Level, audio signal and response amount. |
| `palette 5 group fixtures 1-4,7` | Explicit fixture selection. Storing a role captures its current members. |
| `palette 6 point 12 0 6` | X, Y, Z in metres inside the venue, from front left. Y measures height above the deck and Z increases toward the back. A layer without a point starts at deck center. |

For a local variation, edit the layer directly. For example, `cue 2 layer lead violet` detaches its color link when the color changes. Its beam, movement and other links stay intact. The review lists the changed links and the affected cues and playback steps. Select a preview to check the result before applying.

### Rig and patch

Use `add COUNT KIND GROUP`. Choose `moving_head`, `spot`, `strip`, `matrix`, `ring`, `arch`, `gable`, `window`, `tree` or `pathway`. Append a pixel count for generic pixel fixtures. A [touring profile](touring-fixtures.md) ID can replace the kind and supplies its own count.

Start each edit with `fixtures F` and one action.

| Action | Meaning |
| --- | --- |
| `position X Y DEPTH`, `size W H`, `spread LEFT RIGHT`, `distribute AXIS START END`, `grid COLUMNS LEFT TOP RIGHT BOTTOM` | Percentages increase right, down and upstage. Spread runs horizontally. Distribute accepts `x`, `y` or `depth`. |
| `rotation N`, `pan N`, `tilt N`, `zoom N`, `focus N%` | Rotation and pan allow ±180°, tilt ±90° and zoom 2–60°. Focus sets lens distance where supported. |
| `pattern NAME`, `optic TYPE` | Preview a pattern or assign a generic strip a `batten`, `hybrid` or `none` optic. |
| `wheel NAME`, `gobo SLOT`, `indexed-gobo SLOT`, `cto VALUE`, `iris VALUE`, `frost VALUE` | Use supported chart choices only. Gobo numbers refer to slots. |
| `group GROUP`, `name TEXT`, `circuit TEXT`, `watts N`, `cable N`, `remove` | Assign groups, labels and power details or remove fixtures. Cable length is in metres. Retarget any layer whose mask would become empty first. |
| `patch UNIVERSE CHANNEL`, `patch auto`, `swap PROFILE` | Start the selection at universe 1–32,768 and channel 1–512, append it after unselected fixtures or change mode. A swap can repack the selection. Unselected addresses stay fixed. |

### Program a playback desk

Use **Examples → Desk** to program a page of eight playbacks. Each playback occupies an executor slot. The assistant stores independent copies of timeline cues. Editing the timeline later leaves those stored looks intact. To capture a revised look, copy it into a slot again.

Try these steps on the Arena template. They put a festival page in slots 9–16 and program a loop on slot 17. The color change belongs to step 2 of that playback.

```text
desk festival page 2
executor 17 stack 1-4
executor 17 name Four corners
executor 17 mode loop
executor 17 beat 2
executor 17 level 75%
executor 17 blend htp
executor 17 step 2 layer lead teal and amber, half speed
```

Choose **Preview executor** in a change or use the review dropdowns to compare a stored step with the timeline. Choose **Sequence** to see the programmed mode or **Cue only** to remove the overlay. **Apply** saves the programming. It does not launch playbacks, connect outputs or trigger equipment.

To design playbacks for the current song, enter `desk song page 5` or ask the local assistant “Design a playback page for this song on page 5.” Studio drafts eight playbacks in slots 33–40 and a timed series of gestures for those new playbacks. The assistant can preview the full take or a single stored step. See [Live playbacks](live-playbacks.md) for rehearsal controls.

**A song page replaces the entire saved take**, including events for playbacks on other pages. Those other playbacks stay in place. Review the counts of discarded and new events. Studio asks for confirmation if any recorded events exist or any slot on the chosen page is occupied. Undo restores both the previous page and the previous take.

| Command | Behavior |
| --- | --- |
| `desk festival`, `desk club page 3` | Program page 1 by default. Choose `festival`, `club`, `theatre` or `winter` and page 1–8. |
| `desk song page 5` | Design eight song playbacks on page 1–8 and replace the whole saved take. Defaults to page 1. |
| `executor N cue current`, `executor N cue 3` | Copy a single cue into absolute slot N from 1 to 64. |
| `executor N stack 2-5`, `executor N stack 2,5,2` | Copy an ascending range or ordered list. Repeated cues become independent steps. Limit 32 steps per playback and 256 across the desk. |
| `executor N name TEXT`, `executor N mode loop` | Modes are `manual`, `loop` and `once`. |
| `executor N beat 0.5`, `executor N level 65%` | Set 0.125–64 beats per step and a level from 0% to 100%. |
| `executor N attack 0.2`, `executor N release 1` | Both times are in seconds, 0–30. |
| `executor N blend add`, `executor N motion on`, `executor N exclusive 2` | Blend accepts `htp`, `add`, `replace` or `multiply`. Motion accepts `on` or `off`. Exclusive groups are 1–8, with 0 for none. |
| `executor N step 2 layer lead cyan, slower` | Use a step number or `all`. Layer edits use the same controls as cue layers. Select by number, group, `lead`, `all` or name. |
| `executor N step 1 add layer wings Accent`, `executor N step all fade 0.2` | Edit the stored steps. Step names and focus edits also work. |
| `executor N remove` | Delete the stored playback and any recorded events linked to it. |

Replacing a populated page or recapturing an occupied slot also discards its recorded events. Check **Recorded events** before confirming. Changes to levels, settings or existing steps preserve playback identity and recordings. Removing a fixture trims its links from stored playbacks. A fully emptied mask remains empty.

### Build a set

Open **Set directions** in the assistant. Choose a suggestion or type a short direction and use **Preview edit** or **Ctrl/Cmd+Enter**. Try these four requests in order, previewing each one.

1. “Add an 8 m truss named Front”
2. “Move that truss up another 0.5 m”
3. “Make it 1 m wider and paint it violet”
4. “Duplicate it then rotate it 90 degrees around Z and ground it”

The selection follows the latest edit. Select another piece from the menu, use a piece number or quote a unique name. Try “Raise piece 2 by 30 cm” or “Move \"Front\" downstage 2 feet”. Left and right follow the front view. **Center** lines up the horizontal and depth extents. “Align it to the back” uses the stage edge. “Align its top with piece 2” matches the highest rendered points, including rotations and fixture offsets. For imported scenery, load the mesh in [Set designer](stage-geometry.md) first.

“Resize it to 4 by 0.5 by 3 m” sets width, height and depth. Grounded pieces stay on the deck when resized. Unmarked measurements are metres. The local parser also accepts mm, cm, feet and inches. Use **Undo & revise** to replace a whole request, or type “undo” or “redo” with **Preview edit**. You can edit the generated steps directly. Use **Preview steps** after manual changes before continuing. The draft holds up to 24 steps, including earlier cue or fixture edits.

With the Windows launcher, **Ask AI** in **Set directions** works on one selected piece. Try “Make it violet and widen by one metre for a dance track”. This request shares your text, the stage dimensions and the selected piece’s type, position, dimensions, rotation and color. Mesh names and vertices stay local. Studio calculates recognized measurements locally and checks the model’s proposed changes against the selected controls. For creation, use **Preview edit** or close **Set directions** to use the general AI brief.

Choose **Review**, inspect **Original** and **Proposed**, and check dimensions and clearances before applying. The preview includes attached fixtures. Verify actual rigging, structural loads and clearances separately.

For [lighting positions](stage-geometry.md#move-a-lighting-position), try “Build a 10 m truss then hang fixtures 1-8 on it” with eight unassigned heads in an arena. Follow up with “Raise truss 1 by 0.5 m” on piece 1 or “Move fixture 2 left 30 cm”. The latter uses the position's local axes. In the launcher, ask “Hang all on it for a solo piano interlude”. Studio calculates candidate spacing and drops on this piece. Where more than one option fits, the configured model receives the style request, width, fixture count and candidate distances and selects a layout. Review and edit the proposed measurements. **All** means the lights attached to the selected piece.

Use **Examples → Set → Overhead truss** for a starting point scaled to the current stage. Choose **Preview set** to see the result in 3D. For an exact center, try “Place it at 4, 5, 6 m” in **Set directions**. These coordinates are in **metres** from the front left, with Y increasing upward from the deck and Z increasing towards the back. Studio converts this stage position to fixture offsets for attached pieces.

```text
scenic off
set add house Main building
set last size 8 5 4
set last position 7 2.5 5
set last color #afa095
set add truss Tower
set last size 6 0.3 0.3
set last rotation 0 0 90
set last position 15 3 5
set last deck
```

Use the piece number shown in [Set designer](stage-geometry.md) or `last` for P. Numbers update after each step. `set add KIND [NAME]` accepts `house`, `panel`, `box`, `truss`, `cylinder` or `stairs`. Import custom meshes in Set designer first.

| Command | Behavior |
| --- | --- |
| `set P position X Y Z`, `set P size WIDTH HEIGHT DEPTH` | Place or resize the piece. Each dimension accepts 0.001–1,000 m. |
| `set P rotation YAW PITCH ROLL`, `set P color teal` | Enter angles in degrees from −360 to 360. Use a color name or `#RRGGBB`. |
| `set P anchor fixture 2`, `set P anchor venue` | Attach at a fixture center, resetting offsets to zero. Subsequent positions are offsets. Detach with `venue` to retain the world position. |
| `set P deck`, `set P fit` | Rest on the deck, or center an unattached piece and shrink it to fit. |
| `set P link 3,1-2`, `set P detach all` | Attach or release lights in place. |
| `set P hang 1-8 inset 0.5 drop 0.3` | Distribute the numbered fixtures in order using metres. |
| `set P member 2 -1 -0.3 0` | Set local X, Y, Z for fixture 2 on this piece. |
| `set P name TEXT`, `set P duplicate` | Rename or append a separate offset copy. |
| `set P remove`, `set clear` | Remove a piece or clear custom scenery. Review the confirmation before applying. |

## Local AI and offline use

Manual steps and examples run in Studio without a model. For broader changes to rigs, layers, effects and timing, open **Full show AI** in the Windows launcher and choose [AI connections](ai-connections.md). The default model is `qwen2.5-3b-instruct`. Describe the target and change in up to 1,600 characters, then choose **Draft with AI**. **Ctrl/Cmd+Enter** in this brief drafts a plan. **Revise these steps** includes your previous draft. The returned list replaces the editor contents and opens a preview. Save a draft first if you want to keep it.

The local service receives the brief and a summary of up to 6,000 characters including any requested draft. This can include cue and fixture names, timing, levels, colors, up to 16 shared palette names and types, up to eight playback summaries and up to ten set pieces with dimensions. The summary omits recorded gestures, internal IDs, mesh filenames and vertex data. Audio stays in Studio. AI drafting supports a subset of the commands. Studio validates both kinds of draft with the same planner. If a suggestion misses a detail or the model is unavailable, edit the lines directly.

For shared edits, specify the palette number and the target. Try “Store a color palette named Arctic from cue 2 layer 1”, “Link palette 1 to executor 4 step all layer 1” or “Set palette 1 to teal and amber”.

## Limits and output checks

- Use 1–24 nonblank lines of up to 240 characters each. Keep 1–512 cues, 1–24 layers per cue, up to 8,192 fixtures and up to 250,000 pixels.
- An invalid step, a patch collision or an unchanged result prevents application. If the project changes during review, reopen the assistant.
- There are no commands to connect output or unmute fixtures. Factory profiles added with `add` or `swap` start muted. Templates can include enabled fixtures for preview. Muted fixtures reserve addresses and muted movers block DMX startup.
- House movement paths animate the preview while DMX holds the programmed focus.
- Before connecting output, review the actual fixture modes, addresses, orientation, movement limits, power and routing. The preview and show checks cannot verify physical equipment.
