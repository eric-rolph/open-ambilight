# Reference studio

[Open the Red Rocks practice rig](https://eric-rolph.github.io/open-ambilight/?show=reference&study=cabin) · [Open the theatre](https://eric-rolph.github.io/open-ambilight/?show=reference&study=play) · [Inspect all 42 samples](https://eric-rolph.github.io/open-ambilight/reference-review.html)

## Try a passage

1. Open **Program → Create → Reference studio** on a patched show. Choose a study or open a local video or still. The list of studies changes the reference and keeps your rig. The practice links above open separate projects with 400 and 36 fixtures.
2. For video, choose **Source**, enter in and out times in seconds, crop to the stage and press **Scan**. Short clips from a fixed camera work best. Each scan can read up to 900 samples and keep 1–16 moments. A scan starts a fresh score. Scrub and **Pin frame** to add a missed moment. The video plays muted. The original footage stays in this browser.
3. Pick the closest camera. **Venue ambient light** changes the WebGL background for every cue, including the original. This device preference also appears under **Rendering**. Set it once before comparing. **Measure** reads the actual preview after each render. See **Score** for source, original and draft light maps, then **Save comparison** for detailed results.
4. Select a frame to edit its name, three colors, gesture, intensity, zoom, movement, fade or map contrast. Zero map contrast evens the bank weights. Higher values deepen shadows in areas where the reference is dark. Flag an edit into a frame as a camera cut to omit the incoming pair from the change score. Use **Lock** to protect an intentional choice from automated revisions.
5. Choose **Direct** on the web or **AI** in the [Windows launcher](../STUDIO.md). Use **Current**, **All** or **From** and **Through** to choose looks. Locked looks keep their original numbers and stay out of the request. **Light & motion** adjusts gesture, intensity, zoom, fade and travel. **Color** changes the three swatches independently of those settings.
6. Play the **Proposal** on stage and switch to **Draft** to compare. **Original** shows the project before this editing session. Uncheck rows to exclude them. Choose **Keep** to put the checked suggestions in the draft and continue editing. Undo reverses the batch. The × beside Keep discards the suggestions. If you apply or download the show while **Proposal** is selected, the checked changes are included.
7. **Fit draft** tests bounded changes to gain, zoom and map contrast. It chooses the lowest combined frame and transition error across each continuous shot. A change must improve its frame and preserve or improve the draft’s transition scores on both sides. A cut starts a separate optimization. Individual aspects can regress. Amber values flag a worse result than the original. The complete edit is one undo step. **Stop** cancels the operation.
8. **Score** places the passage at the selected cue by default. Change start and length to fit your song. The first look cuts in. Subsequent fades finish at the sampled instants when possible. Timed concert triggers measure seconds from the previous GO. Theatre cues wait for manual GO. Timeline playback always follows the show clock. Inspect transitions, playback triggers and marks outside the passage.
9. Save a portable **.reference.json** to adapt the measurements and decisions to a different patch. The score omits show placement and media. Imported scores ignore external URLs. The top download button saves the complete **.show.json** with placement. **Apply** replaces the main cues in the stated interval after confirmation. The prior look resumes on a fresh cue clock when the passage ends inside a cue. FX and executors remain independent. Studio Undo restores the previous project.

## Land a look on the music

1. Load a recording in Studio, or use the built-in demo. In **Score**, position the passage on the song. Open **Music → Scan song**. The shaded region shows the passage. Click an event bar or choose a song event to see its time, confidence and the reason it was detected. Use **Listen** to monitor a decoded track or the demo privately. A recorded spectrum supplies events without playback audio.
2. Choose a **Look to land here**. **Align look** moves its arrival to the selected time. The fade starts earlier so the look reaches full strength at the marker. Use **Play around** for up to two seconds either side. To set your own marker, enter show seconds, choose the type or snap to the beat. Your manually set tempo grid takes precedence.
3. **Auto align** starts with strong bass returns, then fits other high-confidence changes near unlocked looks. Check the results by ear. Existing markers and locked looks stay fixed. Unmarked looks stretch between them. Click a saved marker to locate it. Use **Remove marker** to free the arrival or **Undo** to reverse an edit. The source samples keep their timestamps. The video preview follows the adjusted show clock.
4. Try **Direct → Color → Gold on the drop** and keep the proposed palette. In **Light & motion**, choose **Stage the drop** to preview crossing beams and mirrored pixels, a rolling response on the next return, and adjustments to nearby looks where available. Theatre uses a still wash and manual GO. The movement pass leaves isolated specials, dark cues and locked looks alone. Uncheck any row to keep your version. Audition reports the visual difference without deselecting these musical choices.
5. In the Windows launcher use **AI → Color** and try “Open in midnight blue, build to gold on the drop, then return to blue.” Try “On the drop use a fan, zoom 8” under **Light & motion**. Review the look numbers and gestures before applying. The model receives selected music markers including the type, time and confidence. A score saves the marker and relative timing. Moving or resizing the whole passage also moves those markers.

These are musical estimates. Verify drops, camera changes and physical head travel before performance. A live PC feed needs a recording or manual markers to plan future events. The Reference monitor stops when you close the editor.

## Rehearse motor arrivals

[Try the Nightfall motor rehearsal](https://eric-rolph.github.io/open-ambilight/?show=travel). This example has its own browser autosave. Studio checks the main timeline on the 400-fixture rig and opens look 04 at the 45-second drop. Compare **Draft** and **Proposal**. Enable the speaker beside **Motor rehearsal**, then choose **Play move** to hear the difference. No physical output is needed.

### Check a design

1. In **Design**, select a head or motorized bar and choose **Motor timing**. Enter measured pan and tilt speeds in degrees per second and settling time in seconds. Apply to one fixture or matching fixtures. Blanks keep existing data. **Clear measurements** removes it. Check the model and operating mode before applying to a group. Changing a measured mode requires clearing its measurements first.
2. In **Reference studio → Travel**, choose **Check travel**. Select a look on the graph. The opening sets the initial pose. For each subsequent arrival the panel shows the largest axis error, the timing shortfall and up to 30 fixture details. **CSV** includes every checked fixture and both versions when a proposal is available.
3. **Fit moves** checks an individual look, the marked drops, or all eligible looks. After a motion proposal in **AI** or **Direct**, enable **After Keep, fit motors on these looks** for the same check on your selection. Keeping the design and keeping the motor timing are separate edits. Locked looks, clipped destinations, explicit motor timings, marks, groups, individual overrides and existing cue parts are excluded from automatic fitting.
4. Review the light path while comparing the two versions. **Keep moves** commits the proposal to the draft. To adjust a single arrival, set **Move** and **Settle** in seconds. **Use fade** returns position to the light fade. Run the check again after a change. As with AI proposals, downloading or applying with **Proposal** active includes the proposed changes.

Studio moves GO earlier when needed and writes a native position part. The incoming path aims at its arrival phase through the fade, then continues moving. The light lanes retain their original timing, including stagger and easing. Pan and tilt can move while lit. Use [Move in black](move-in-black.md) to plan a dark move. Verify theatre calls separately. A manual GO remains manual.

### What the numbers mean

- **Worst axis miss** is the largest pan or tilt difference in degrees between Studio’s requested physical target and its simulated drive at the arrival. The graph uses a common scale. With a proposal, the left bar is the draft and the right bar is the proposed result.
- **Time short** compares the requested displacement to the available axis windows and time before arrival. Pan and tilt can move concurrently. Missing values use 155°/s pan, 115°/s tilt and zero extra measured settle. The fitter reserves at least 0.4 s for the simulated drive. Entered rates inform timing estimates. They do not reconfigure the output driver.
- A fixture is flagged for a short move, a clipped axis or a simulated miss above 2°. This is a rehearsal threshold. The audit samples the main timeline with up to 3.5 s of history and a 60 Hz step in the final 1.5 s. The house preview stays separate from physical requests. A paused stage view shows the requested pose.
- The audit cannot measure actual motor position, controller latency, encoder quantization, beam clearance, live overrides or unplanned cue calls. Verify these with the venue operator. The 400-fixture example uses default estimates throughout.

## Direct color across a passage

Try **Color → Rainbow sweep → Review colors** on a strip or a stage. The spectrum follows the original look numbers, so locking a look leaves the rest in phase. **Midnight to gold** and **Ember to ice** use the brightest unlocked picture in the selected interval as a visual peak. Studio labels that look **Brightest**. It compares mean brightness rounded to a percentage, then lit area, then source order. A musical drop can occur at a different time. Use **Music** to align the drop before asking for a color there.

- Use **Build from a hue** to explore eight color harmonies. Choose **Custom palette** to set all three colors directly. **Restore source** brings back the measured color zones. Theatre key lights retain a warm face light. Dark cues remain dark.
- In the launcher, try **Look 2 blue, look 4 amber, look 5 gold** or **Build from teal to red, then bring the teal back**. Exact requests use the numbers in the key frame list. For a build with a precise visual peak, try **Open in midnight blue, build to gold at the brightest look, then return to blue**. Studio reserves the peak color for that look and asks the model to plan the intervening colors. Open-ended briefs depend on the model. Inspect the proposed order and edit any swatch before keeping it. The launcher sends the brief, selected look numbers, times, reduced measurements and relevant settings to the chosen provider. It omits footage, audio, paths and fixture names.
- **Audition** compares rendered frames to the source. For color, it reports the distance without changing your selections. For light and motion, an improvement greater than 0.003 preselects a suggestion. Play the transitions before accepting.
- If the model cannot process a written brief, the draft stays intact. The built-in palettes and motion tools remain available offline.

## Reopen and revise an applied passage

Leave **Score → Keep editable score in show** checked. **Apply** and **Download draft show** keep the frame measurements, locks, camera annotations, edited looks and timing with the cues. Save the project after applying. The file contains titles and labels that you should review before sharing. There is no embedded video, audio, API configuration or chat history in the score.

1. Open the saved show, select a cue from the passage and choose **Program → Reference**. The corresponding look opens. Use **Saved in this show** in the Reference menu to switch passages. The original file is only needed for fresh measurements.
2. Revise a look manually or audition AI changes, then apply. Unchanged Studio values stay in place. Moving a fade preserves the cue ID. If both editors changed the same property, or someone removed or retimed cues in Studio, the editor reports a conflict. Cancel to keep the current show or choose **Score → Make a copy** to place a rebuilt version.
3. Check the copy's range before applying. It replaces main cues and removes saved scores that overlap the new passage. To remove just this score from a copy of the show, clear **Keep editable score in show** and download the draft. Other passages stay editable.

Full production ZIPs and set lists retain the scores. Individual modules omit them. Older shows with only compiled cues still play. Use **Open score** with a previously saved **.reference.json** to restore the original measurements for those projects.

## Check the lighting between cues

Open [Of The Trees 2024](https://eric-rolph.github.io/open-ambilight/?show=reference&study=cabin) and choose **Fades**. Click the brightness strip or move the sample slider. The vertical cursor shows the current observation. White ticks mark key frames. Amber ticks show the first observed frame after a camera change. The sampling intervals can vary, so use the source timestamp for exact placement.

- **Check fades** compares the previous show and draft at up to 60 evenly distributed intervening moments. **Largest miss** locates the biggest remaining error, including changes of viewpoint. Choose **Score → Save comparison** to export the checked samples, exclusions and results.
- Mark an incoming camera change or classify the view as stage, close-up, audience or aerial. A camera change anywhere between two looks prevents automatic timing changes across that gap, even after removing a key frame. For local files the scanner proposes possible boundaries from the image structure. View labels default to stage, so check cutaways before fitting.
- **Fit fades** tries earlier or later starts, a cut and different fade curves on continuous stage views. Both endpoint looks must be unlocked. Each accepted change must improve the mean error by more than 0.002, avoid worsening any checked intervening sample by more than 0.010, and keep arrival error within 0.002. Review the movement and use Undo to reverse the pass. A single still, a score without intervening samples or a sequence of separate shots cannot establish how the original fade happened.
- Use **Make key frame** to program a missed accent. In **Look**, set the duration, curve, direction and stagger, then **Play fade** to stop at the arrival. Direction follows physical position or fixture order and carries into the show as native transition settings. Increasing stagger leaves less travel time for the last fixture.
- Local scores retain reduced measurements for the complete scan, including skipped frames. They carry no video. Scores from the first release can still be opened. Rescan the source to add intermediate observations to a legacy score.

### Comparing continuous shots

On the five included studies in Chrome 159 on an RTX 5090, Reference Studio measured a 916 × 586 WebGL 2 preview from the front. All 42 frame distances improved relative to the original project. Of 37 adjacent pairs, 17 crossed camera cuts, including all eight Broadway pairs. Lower distance is closer. The averages weight each observed frame or eligible pair equally.

| Measurement | Original | Initial draft | Independent frame fit | Continuous shot fit |
| --- | ---: | ---: | ---: | ---: |
| Mean frame distance | 0.22146 | 0.14649 | 0.12297 | 0.12663 |
| Mean change distance | 0.06170 | 0.04797 | 0.03964 | 0.03475 |
| Pairs worse than the original | — | 5 | 5 | 3 |

The sequence fit trades some still-frame accuracy for movement between endpoints. All 20 eligible pair distances matched or improved on the initial draft. One 2024 Of The Trees pair and two LSZEE pairs remained worse than the original. Spatial distribution was still worse in 18 of 42 frames. These observations also guided fitting. They cannot establish artistic preference on unfamiliar shows, performance between samples, or the quality of an AI model.

### Independent replay at other times

The first release's auditioned show was also measured at 37 times between its programmed looks. These observations came from the same recordings and were excluded from fitting that version. Mean visual distance fell from 0.272 to 0.234, with 25 of 37 moments closer. Results were 12/16 for the 2024 cabin, 1/9 for the 2023 towers and 12/12 for LSZEE. The 2023 edit cuts away to the performer and audience repeatedly. The new camera annotations keep all nine in the comparison and exclude those intervals from automatic fade fitting. The first release comparison remains available above. Subsequent fitting on these samples makes them training examples for that edit.

On the development recordings the automatic cut detector identified 8 of 9 marked concert intervals and 1 of 8 trailer intervals. These are interval checks against manually selected edits, with no test of the exact edit frame. Fast edits, darkness, sparse samples and camera motion make manual review important. Built-in studies use reviewed annotations.

## What the recordings show

The concert players delivered 3,840-pixel-wide streams. The observations use selected displayed frames and a reduced image for measurement. Source times identify the published edit. They cannot establish original cue numbers, fixture addresses or the director's GO times.

| Passage and production context | Displayed dimensions | What to inspect |
| --- | --- | --- |
| [Of The Trees, 2024](https://www.youtube.com/watch?v=S6m-bfg7GP0&t=3222s) · [video direction](https://www.allofuscreative.com/ofthetrees2024) · [fabrication](https://www.darkmoondesigns.org/ofthetrees) | 3840 × 1634 | From 53m42s to 54m07s a blue and lavender field falls away around the cabin. A warm center survives. The scenic frame and independently driven images matter as much as the beam color. |
| [Of The Trees, 2023](https://www.youtube.com/watch?v=49Lg-wYi49Q&t=555s) | 3840 × 2160 | Sparse columns, a bright haze peak near 9m31s, then green outlines. Compare the [later fans](https://www.youtube.com/watch?v=49Lg-wYi49Q&t=2840s) to the first passage. The later view is contextual and outside the score. |
| [LSZEE, Night 1, 2024](https://www.youtube.com/watch?v=FsLkAyYJYps&t=842s) | 3840 × 2160 | At 14m06s side light occupies little of the frame. A pin glows near the center. By 14m20s the video surface carries a radial pattern while the outer rig remains legible. |
| [Bob Moses, Inner Light](https://www.youtube.com/watch?v=au_1JiE-XM0&t=159s) · [capture workflow](https://creativecow.net/bob-moses-concert-at-red-rocks-captured-with-ursa-cine-12k-lf/) | 3840 × 1636 | Near 2m39s, cool rear light cuts the band into silhouette. Warm edges and face light reappear across camera changes. Different exposures can suggest false intensity changes. |
| [The Outsiders](https://outsidersmusical.com/) · [edited promotional reel](https://cdn.sitch.co/outsiders/2.mp4#t=20.9) · [lighting design](https://blog.etcconnect.com/halcyon-fixtures-illuminate-the-outsiders-on-broadway) · [plot](https://www.livedesignonline.com/lighting/plot-luck-outsiders-broadway) | 1920 × 1080 | At 20.9 s, a left special separates from the ensemble. Twin lights at 30.8 s give way to cold rain and a hard key. The reel includes lettering. Each of the nine selected shots is treated separately. |

## Rehearsal results and limits

The December 2026 run used muted Chrome on integrated AMD Radeon Graphics with Vulkan, WebGL 2 and a 916 × 586 front-view preview. The starting shows were an unrelated Studio concert and a theatre example. All passes used the same 42 selected frames and default settings. Each run re-rendered its baseline, so small differences are expected. Open the [interactive results](https://eric-rolph.github.io/open-ambilight/reference-review.html) to examine each metric and filter out likely camera cuts.

| Programming pass | Original | Draft | After Fit | Closer than original |
| --- | ---: | ---: | ---: | ---: |
| Built-in | 0.223 | 0.141 | 0.119 | 42/42 |
| Local Qwen 2.5 3B Instruct, all proposals | 0.222 | 0.143 | 0.122 | 41/42 |
| Same responses, auditioned before fitting | 0.222 | 0.134 | 0.117 | 42/42 |

These are mean visual distances. Lower is closer. Tuning and evaluation use the same observations. The differences between the three fitted results are small. This does not measure generalization or percent accuracy. In the auditioned run 18 suggestions passed the initial check. After fitting, brightness improved over the original on 39 frames, color on 40, lit area on 38 and distribution on just 24. Mean color and distribution errors both increased slightly during fitting as brightness and area improved.

The comparison uses the [measurement code](../src/studio/referenceMetrics.ts) on a surface up to 192 pixels across. It measures display luma, the fraction with any eight-bit RGB channel at least 46, color relationships and spatial structure. The latter includes a 6 × 4 distribution, centroid, spread and dominant edge orientation. Weights are 25%, 22%, 27% and 26%, with a visibility adjustment near black. A separate comparison measures changes in luma, lit area, light center and color distance across consecutive endpoints. Twenty pairs remained after excluding 17 marked edits. The auditioned sequence went from 0.066 to 0.041 on that measure. The exact path between samples, beat alignment and movement speed remain unverified.

The largest miss was LSZEE at 14m06s. About 2.8% of the reference crossed the coverage threshold. At default ambient the auditioned preview covered 15.7%. In a separate built-in trial, refitting the 11 LSZEE frames at 65% venue ambient reduced this frame from 16.2% to 3.7% and mean sequence loss from 0.133 to 0.100. This is a calibration example on one recording. Lowering the background alone can erase sparse cues, and that setting may be wrong for another camera.

### What would establish a faithful reconstruction

- Obtain the authorized show archive, fixture modes and patch, venue survey and scenic models. Align console timecode with uninterrupted camera and music recordings. Identify manual overrides and GO calls.
- Match camera pose, lens, exposure, color transform and reference black level. Calibrate beam profiles, focus, motor response and haze against the actual rig. Check occlusion and face light from several seats.
- Restore synchronized media, scenic animation and performer blocking as independent tracks. A video surface and a bank of moving heads can produce similar colors while doing completely different jobs. Reference studio creates lighting layers only.
- Compare withheld passages from fixed cameras and record actual output against the reference desk during a supervised offline rehearsal. Validate recovery and manual takeover before any live deployment. No physical fixtures or special effects were driven in these tests.

For a browser check with Playwright and installed Chrome, run `python scripts/smoke_reference.py http://localhost:5191/` against a built preview. Add `--amd` on Windows for the integrated AMD Vulkan check and `--offline` to reload from the service worker. On the local launcher at `http://127.0.0.1:5191/`, use `--model` with a loaded default model to test numbered color direction. Run that check separately from the offline check. Set `REFERENCE_RESULTS` to save measurements and screenshots. The optional `REFERENCE_TEST_CLIP` fixture is a four-second 3840 × 2160 synthetic color sequence.

Run `python scripts/smoke_reference_travel.py http://localhost:5191/ --amd` for the large rig. To exercise an imported song, set `REFERENCE_RESULTS`, run `scripts/smoke_reference_music.py` and pass the generated `Landing.show.json` to the travel check with `--show`. Leave the WAV beside it.
