# Wall Studio · From a stage drawing to a performed show

Use [Signals](signals.md) to rehearse touch, musical, MIDI and local OSC control over the wall.

## Edit video against the lighting cues

[Open the first drop](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=showcase&panel=wallTrack&at=31.15) or choose **Wall** beside **FX** in Design. The upper lane shows lighting cues. The lower lane shows shots. The waveform scrubs both. Choose **Loop this shot** and turn on monitoring to hear the music. Start with the master muted if you need a silent rehearsal.

1. Choose **Wall only** and try `Crown, teal and amber` under **Direct the wall**. The arrow runs a local command. The launcher also offers an AI draft. It asks before sending multiple batches.
2. At the same playhead position, switch between **Original** and **Draft**. Check the result from the front and an audience angle. A generator can look very different behind the beams.
3. Set **Brightness** to 75%. Hand adjustments pin the shot. Choose **Cinematic**, then **Redraft all**. The first-drop shot stays put. The status counts this pass separately from all changes since opening the editor.
4. **Split here** keeps source time continuous. **Snap to beat** moves a start to the nearest project beat. A pin protects both edges, including its exit into the next shot. Release it before moving that boundary. **Cut** is instant, **Dip** fades out and back in, and **Fade to hit** fades out then enters at full level.
5. Choose **Apply track**. Select a shot in the new ribbon to edit it again. One project undo rolls back the whole approval. Use **Import & export** for [wall files and editorial timelines](wall-interchange.md).

For patched RGB cabinets, choose **Import & export → Review LED channels** to [render and inspect the actual FSEQ bytes](fseq-rehearsal.md#render-the-wall-to-led-channels). A changed track offers **Apply & review LED channels**. Save an editable project alongside the rendered file.

A matching file drives custom visuals from the kick, low and upper bands. Nightfall uses its aligned stem analysis. Without matching audio, the editor can still show the saved cuts. The wall monitor mutes flashes. The stage respects blackouts and programmed matrix content. Source slots use fallback generators until relinked in Wall Studio.

For editable output to patched LEDs, use [Studio → Assistant → Pixel design](show-assistant.md#pixel-design). [Nightfall · Counterpoint](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=counterpoint) maps a local AI draft to 128 tiles. These cues override demo video for the selected passage. **Use layers** restores the prior rendering. Saved video cuts affect the stage visualization. They do not create physical LED output.

[Open the Nightfall experiment](https://eric-rolph.github.io/open-ambilight/walls.html) · [Existing Red Rocks studies](red-rocks.md) · [Edit the rig](stage-geometry.md) · [Release limits](production-readiness.md)

**The first design test** is a wide shot from halfway up the hill. During the first half minute, see the rocks through a thin band of amber light. Let the image expand just before the kick and open into a deep blue space on the hit. On the second drop, change the apparent scale and direction. In the break, bring the performer and skyline back. Now pause, turn off every emitter and orbit. Can you still tell what made each part of that image, where it was mounted and which cue controlled it?

Start with one complete rehearsal. A visual artist, lighting director and camera operator should be able to review the same frame, make different edits and recall it tomorrow. A home user should be able to drag a photo onto a surface, press play and change the look without opening a patch sheet.

## Take a video wall to a new rig

**CAD revision** can compare an MVR return against the current show and the original drawing. Finish pairing fixtures and resolve position conflicts first. **Video wall** appears when the drawing affects the artwork or the project carries cabinet locks.

1. Choose a shot. A pin protects the creative edit. Each rectangle on the two images shows the part of that shot sampled by one active cabinet. The coverage estimate counts overlapping regions once on a 960 × 480 mask. It cannot tell you whether an audience can see that part of the image. For the physical spacing, use **Compare in 3D**.
2. **Fit to new wall** stretches the projection across the new installation, including gaps. **Keep original crops** attaches the old picture coordinates to matching active cabinet IDs. New cabinets use the new fit. On the stock Nightfall rig, choosing either saves the demo shots with your revision. Leaving the demo unlinked can remove the scenic screen on a different rig.
3. Click a cabinet in the image or choose its patch number. **Use picture from** can copy any original crop or refit this one panel. These choices take priority over the wall setting. **Reset** drops the proposed framing changes. Assign muted cabinets individually. Their crops stay offline until the fixtures are enabled. Neither a crop nor an assignment enables equipment.
4. **Compare in 3D** jumps both stages to the same moment inside the shot. **Prioritize artwork** rehearses the show even when the underlying fixture data differs. Clear it to inspect differences in the pixel program. Blackouts and dedicated pixel content take precedence. The generator still omits external media and custom recording response.
5. **Save CAD review** keeps the decisions for the same show and drawings. Reopen those files to resume the comparison. **Apply production** combines the rig, score and framing edits in one undo step. Save the native show to keep the mapping through later edits. A wall-only JSON, OTIO or EDL file describes the shots independently of the rig.

These choices are for visual rehearsal. Crops do not drive a video processor or alter DMX output. Changing fixture positions can independently change a spatial pixel effect. Inspect both the stage and the channel comparison.

## Play the pattern score

**Playback includes flashing lights.** [Start just before the drop](https://eric-rolph.github.io/open-ambilight/walls.html?view=stage&at=27&panel=looks) and press Play. [Compare the scenic version](https://eric-rolph.github.io/open-ambilight/walls.html?view=stage&at=27&panel=looks&cut=scenic) at the same point. The main Nightfall demo uses the same pattern score. In Studio, switch between **Patterns**, **Scenery** and **Club cut** under GPU settings.

| Nightfall | What to watch |
| --- | --- |
| Opening and first build | Umbra lifts a crescent above a rippling horizon. Battens chase across eight pairs of columns. |
| [30.28 s](https://eric-rolph.github.io/open-ambilight/walls.html?view=stage&panel=flashes&at=30.28) | Strobe bars hit on the downbeat. Vault opens a passage through rotating facets of blue glass. |
| [60.28 s](https://eric-rolph.github.io/open-ambilight/walls.html?view=stage&at=60.28) | Pixel burst scatters the attack across clusters. Rotor turns through the following phrases. |
| [90.8 s](https://eric-rolph.github.io/open-ambilight/walls.html?view=stage&at=90.8) | The opening figure returns in cool tones. The wall flashes pause through the breakdown. |
| [122.4 s](https://eric-rolph.github.io/open-ambilight/walls.html?view=stage&panel=looks&at=122.4) | Photographers give way to crossing amber and red Blades. Crown opens into spectral petals on the last release. The horizon returns as the music fades. |

**Who Else Did You Tell** uses a separate score. Duplex trades pulses between the two halves of the wall, with the bass answering on the offbeat. Vault opens and closes on the door lyrics. Crown spans both sides on “Us”. Change the first two colors or the level of a **Screen ·** layer to direct that shot in Studio. The matrix keeps control of the cursor, question mark, spoken interlude and white screen.

Pattern motion uses elapsed source beats, including the source in point, playback rate and reverse setting. **Motion** controls travel. **Music response** controls modulation by the incoming audio features. For a static pattern set both to zero and turn off wall flashes. **Concert** and **Club** draw from patterns and **Cinematic** draws from scenery. Pin a look to teach the Director a different choice for similar music.

## Direct an edit

**Playback includes flashing lights.** [Compare two Nightfall edits at the first drop](https://eric-rolph.github.io/open-ambilight/walls.html?cut=club&view=stage&at=31). Switch between **A · Previous** and **B · Draft 1** without changing the playhead. A has nine sections. B pins the opening, then takes 62 shots through the same music. Select the version to edit or save. The next manual edit ends the comparison. Use Undo and Redo to revisit earlier edits.

1. Start with Nightfall or **Load music**. Choose browser-decodable audio from 5 seconds to 15 minutes, up to 256 MB. Save edits before changing music. The browser analyzes the recording locally, draws the waveform, drafts cues and prepares the 3D preview. Nightfall includes a precomputed HTDemucs and Harmonix analysis. Other files use measured sections and band attacks. To add isolated instruments, load the matching analysis JSON made by [the Studio music tool](../scripts/music_study.py) under Director, then redraft. The audio file hash and duration must match.
2. Pick **Concert**, **Cinematic** or **Club**. **Keep cuts** preserves the existing timing. **Follow phrases** and **Fast cuts** can replace earlier automatic subdivisions with new boundaries on musical changes and strong attacks. Select **Redraft** for the whole arrangement or **Retry** to change one unpinned cue. These choices apply in Script mode.
3. Select a decision or a colored strip. The musical readout describes the section and relative signal levels. Zoom from Fit to 32× to inspect short cuts. Use **Split here**, edit the start or source in point in seconds, rename the cue, choose a cut or dip, and check laser patterns in **3D stage**. Delete extends the preceding shot. The first shot starts at zero. Manual changes to a look pin it. Select **Pinned** to release it. The list holds 512 cues and the history holds 50 edits.
4. For media, load sources first. **Use deck clips** lets the Director use images and looping video. It samples a small frame locally, ranks brightness, color and motion type against the music, and avoids repeating the same slot when possible. Live feeds require a manual choice. Use **Wall source** to assign the current shot yourself. Each clip loops from its source in point relative to the cut. The generator stays available beneath the media.
5. [Rehearse in Studio](https://eric-rolph.github.io/open-ambilight/?show=nightfall&cut=club&at=31). Open the GPU rendering panel and select **Club cut**, **Open edit**, **Scenery** or **Patterns**. This Nightfall preview uses generators, masks, flash decisions and simulated lasers. Media slots fall back to their generator. Choose **Review & save this preview** to take the temporary cut into the editor. Only **Apply track** stores it with the project. Keep the native score for further editing.

### Script, live operation and recording

[grandMA3 timecode](https://help.malighting.com/grandMA3/2.3/HTML/timecode.html) illustrates clock-driven playback. The [Glass Animals tour crew](https://www.disguise.one/sites/default/files/2024-12/Case%20Study_Live%20Events_Glass%20Animals%20World%20Tour.pdf#page=5) divided visuals into short manually triggered segments to follow a variable performance. Wall Studio combines these approaches with [beat-aligned source changes](https://resolume.com/support/en/7/clips).

| Mode | What the operator does | What happens |
| --- | --- | --- |
| Script | Press Play, scrub, or select a cue | The song clock selects the edit and the corresponding source time. GO or a source Take enters Live. |
| Live | Hold the current look, press GO, choose a row or take a source | The wall follows the operator while the song and stage cues continue. Script cancels the pending take and rejoins at the current song position. |
| Record | Arm Record and use GO, select a row, or take a source now, on a beat or on a bar | A take writes a pinned cut at its scheduled time. GO follows the order at arm time. Successive takes can shorten the preceding take in that pass. Existing pins are protected. Return to Script to disarm. |

Record captures decisions. It does not capture camera frames, stream content, manual flash taps or every fader movement. This page uses the song as its clock. External LTC/MTC chase, redundant media servers and equipment output remain outside this rehearsal.

### What the Director decides

The browser uses a small nearest-neighbor model. Its initial examples are nine designed Nightfall shots. It compares section roles, measured rhythm, bass, tonal content, energy and position in the song, including upcoming releases. Pinned cues become stronger examples when the musical context is similar. The Studio song-arc planner shapes palettes, motion and brightness. Rules select subdivisions, laser gestures and flash accents. There is no remote inference or image generation in this pass. The result is a concrete list that can play without running a model on every frame. A pin protects a cue from redrafting and recording. Explicit edits still work.

### Save and exchange

- **Save score** writes `open-ambilight/walls-2` JSON. It includes the song hash, cue times, logical slots, generator settings, motion, colors, pins, flash timing, simulated laser choices and compositing settings. To reopen a custom score, load the exact audio first, then open its score. Reattach a separated study for the same instrument response. Older Nightfall scores still open.
- The score excludes source media, deck paths and live links. Imported clip names can become cue names. Review them before sharing. Reopen files in slot order and explicitly link each used slot under **Wall source**. One link restores all references to that slot. Reopening a score releases active feeds. Undo restores edits only.
- **OTIO** writes an editable OpenTimelineIO video track with Wall Studio metadata. Preserve the metadata and logical media references to restore colors, movement, flash timing, compositing and other wall settings. Flatten third-party edits to one continuous video track. The review shows which sources need relinking.
- **EDL** writes a [CMX 3600](https://github.com/OpenTimelineIO/otio-cmx3600-adapter) cut list. Choose 23.976, 24, 25, 29.97, 29.97 drop-frame or 30 fps. Record times round to frames. The list excludes effects and palettes. Other editors need corresponding rendered media for the logical reels.
- See [Video interchange](wall-interchange.md) for the supported subset, review workflow and independent checks. The OpenTimelineIO CMX adapter read all 62 Club cuts at each rate. A separate 120-cut OTIO edit used six offline sources and a one-hour origin.

### Reproduce the edit checks

Build and serve as below. With Chrome, FFmpeg and Python Playwright installed, run `python scripts/smoke_wall_director.py http://127.0.0.1:5191/`. This covers A/B switching at a fixed time, protected shots, manual GO, record, history, zoom, clip seeks, explicit relinking, custom audio, both files and Studio preview. Eight three-second Club samples in headless Windows Chrome on AMD Radeon Graphics via Vulkan at 1,472 × 679 returned 95th-percentile animation callback intervals from 6.1 to 12.2 ms. No measured interval exceeded 25 ms. These are short browser measurements. They do not verify displayed frame rate on an M1, end-to-end sync or a physical venue.

## Rehearse a video cue

**Playback includes flashing lights.** [Open the source deck](https://eric-rolph.github.io/open-ambilight/walls.html?panel=sources) or [pause at the first drop](https://eric-rolph.github.io/open-ambilight/walls.html?panel=flashes&at=30.28). The flat feed and 3D stage share the same image. The 16 × 8 wall is a visualization. Nothing in this page controls equipment.

1. Pick a section under the waveform. In **Looks**, open **Patterns** or **Scenery** and pick a thumbnail. Tune its colors, motion, detail, music response and brightness. The palette and parameters apply to that section.
2. Open **Sources**. Add up to six files or feeds. Select a slot to preview it silently. PGM marks sources currently on the wall. Use **Preview** to arrange several sources together. **Take** changes the media layer immediately or on the next beat or bar of the recording. A queued take waits for playback. Cancel it with the same button or seek to another time.
3. Choose Normal, Screen, Add or Duotone. **Fill** crops, **Fit** keeps the entire picture with the generator visible in unused space, and **Mirror** reflects one half across the center. The mix applies across sections. File clips loop against song time, including after a seek. Live inputs keep their own time. **Follow script** returns to the current scripted cue. Remove a feed with × to stop it.
4. In **Flashes**, use **Next flash** to audition a marked point. Pick Photographers, Split banks, Iris, Shutter sweep, Strobe bars or Pixel burst to override the pattern for the section. **Fire once** previews a hit. To edit timing, pause and drag the playhead, then **Add at playhead**. Choose a cue from the list to jump to it, then **Remove here**. The flash reset restores that section’s suggested timing, pattern and power where spacing permits. The transport switch mutes the added wall flashes across the song. Other stage effects and source media can still flash.
5. Save to JSON. Reopen the score and reconnect media explicitly. The file holds scene settings, framing, blend, mask, mix, mesh and flash edits. Files, feed names, addresses, permissions, player state and unrecorded live takes stay out of it. The original score format is accepted with additional flashes disabled for older scenes. The original scenic generator IDs are unchanged.

### Return Program to the main stage

In Design, click the clapperboard beside Layers and choose **Connect Wall Studio**. Keep both windows visible. In Sources, choose the inputs, arrange the shot, press **Take** and then **Send to stage**. Preview changes stay local until a take. Use **Stop stage preview** or close the mixer to restore the stage's own picture. The stage also has **Disconnect** in Pixel mapping. If pop-ups are blocked, allow the separate Wall Studio window.

This is a silent local rehearsal return with independent transport clocks. It transfers at most 30 frames per second and limits the queue to one frame. A background tab can update more slowly. On the demos the stage uses the full wall during video cues. Blackouts, programmed matrix images and dedicated lyric glyphs retain priority. On a custom plot the image spans the enabled matrix fixtures, cropped to the plot aspect, with a 640-pixel maximum sampling edge. For an unobstructed preview, deselect fixtures and leave solo, comparison, output and console control. Local file mapping replaces a return. The program never enters a show file, live output frame or hardware endpoint through this connection.

Run `python scripts/smoke_wall_return.py http://127.0.0.1:5264/` against a local preview to exercise both windows. It uses a synthetic changing camera, compares the rendered stage, checks exported project bytes and verifies recovery after stop and window close.

### Inputs and playback

Use the [source deck](https://eric-rolph.github.io/open-ambilight/walls.html?panel=sources) to rehearse a switch without interrupting the current wall.

1. Load two to six sources. For a multi-camera rehearsal, choose a camera from the device menu, press **Camera** and approve access. Repeat with a second camera. Some browsers only list named devices once permission has been granted. The slot displays the source name, status and dimensions at connection.
2. Under **Preview**, choose **Side by side**, **Picture in picture**, **Three columns**, **Four windows** or **Six windows**. Choose a source for each window. Choosing the source already in another window swaps the pair. Select a slot to preview it alone. The small monitor shows the raw layout. Blend, mirror, masks, brightness and flashes affect the final wall.
3. Choose an unused slot under **On loss** as a backup, or keep **Generator**. **Take mix** sends the layout to the wall now, at the next beat or at the next bar. A queued take retains its own layout if you change the preview. Multiple mixed cameras keep their own clocks. Looped clips follow a common take time. **Follow script** ends the override.
4. When a feed ends, the backup fills the affected window once. Without a remaining backup the generator replaces the entire composition. A lost member or backup of a queued mix cancels that take. An error message identifies the slot. Reusing its number never takes a replacement live. To stop one feed, select its slot and use **×**. **Remove all & stop feeds** releases the entire deck.

The mix combines sources at the wall raster of 1,792 × 896 before the generator blend and flash pass. **Fill** crops within each window. **Fit** leaves transparent margins. **Mirror** applies to the full composition. The six slots are shared by primary sources and the optional backup. Layouts and backup assignments stay in this live session. Record, Director, score, EDL and OTIO retain one media slot per cue. Select a single source and **Generator** under **On loss** for Record.

The browser detects ended tracks, decoding errors, sustained track mute and stalled HLS playback. A still image, frozen upstream encoder or camera still delivering blank frames may remain undetected. Device limits, decoder load and network latency can constrain concurrent inputs. Test the actual sources together before a rehearsal. The switcher has no frame lock between cameras and no independent output redundancy.

**Reproduce.** Run `python scripts/smoke_wall_switcher.py http://127.0.0.1:5191/` for simultaneous synthetic cameras and visible GPU pixels, then `python scripts/smoke_wall_streams.py http://127.0.0.1:5191/` for a local FFmpeg HLS stream with a virtual camera. These checks use simulated feeds.

| Source | Operation |
| --- | --- |
| Images and video | Add JPEG, PNG, WebP, AVIF or browser-decodable video such as MP4 and WebM. The device texture limit, 8,192 px edge and 16,777,216 pixel total apply. |
| Web media | Use a direct HTTPS URL. Remote images need a recognized extension. Streams ending in .m3u8 use native HLS or [hls.js](https://github.com/video-dev/hls.js). The origin must allow [cross-origin video](https://developer.mozilla.org/en-US/docs/Web/API/HTMLMediaElement/crossOrigin), including playlist and segment requests. A failed load leaves the current source in place. A live mix can use a designated backup on signal loss. |
| Camera and screen | Grant video permission for a camera or [choose a window or display](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getDisplayMedia). Only share content you have permission to use. Live capture continues until the source is removed, sharing ends or you leave the page. |
| YouTube | Open a video, live link or playlist in the [standard embedded player](https://developers.google.com/youtube/player_parameters) for reference. Channel links open a route to choose a video or playlist. The [player stays intact](https://developers.google.com/youtube/terms/required-minimum-functionality). Only direct media with pixel access goes to the GPU mixer. |

### What chooses the flashes

Nightfall combines authored sections with precomputed HTDemucs instrument separation and measured transients. A deterministic planner ranks attacks by band and musical role. It leaves space in breakdowns and gives the release priority over preceding notes. The default wall score has 20 hits over 182.72 seconds, starting at the first drop. **Shutter sweep** is available for manual cues only. Manual score edits require at least 1.3 seconds of separation. This interval covers only these cues. Screen content, manual operation and other lights require separate review.

In Studio, select **Musical accents → Camera flashes** on a song with detected hits to generate editable fixture layers. Check the masks and levels before using any output. This option uses normal intensity keyframes and retains the underlying motion. It needs eligible pixels, rings, arches or spots. The regular concert direction remains available.

**Verification.** Run `npm test`, `npm run build` and `npm run preview -- --port 5191`. Run `python scripts/smoke_walls.py` for scene, media, timing and persistence checks. Run `python scripts/smoke_wall_streams.py` with FFmpeg, Chrome and Playwright to serve a synthetic HLS test pattern on loopback and test a simulated camera. Five short Windows Chrome runs on AMD Radeon Graphics with Vulkan at a 1,510 × 730 stage drawing buffer produced approximately 150–165 wall draws per second. This measures submissions. Displayed frame pacing, M1 performance, live signal chains, venue output and lighting safety have not been certified.

## How the show compares with Red Rocks

| Production | Design lesson for the demos | Still to demonstrate |
| --- | --- | --- |
| [Wooli, ACT Entertainment](https://actentertainment.com/news/ayrton-lighting-fixtures-and-grandma3-consoles-help-wooli-go-big-for-red-rocks-debut/) | Beams behind a permeable LED wall make a reveal possible. Use dark areas and keep the center clear between hits. | Calibrated transmission and occlusion through the installed cabinet and real beam profiles |
| [Black Coffee, USITT](https://www.usitt.org/news/brown-note-productions-and-high-scream-join-forces-red-rocks-amphitheater) | Rows of pixel bars and strobes can move together as a graphic shape. Showcase uses separately scored apron and beam groups. | Compare cell ordering, intensity curves, strobe response and position timing on the actual touring modes |
| [Eye Garden, Disguise](https://www.disguise.one/en/insights/case-study/making-triple-headline-history-red-rocks-help-disguise) | Live camera images and animation were distributed over five screens. A preview bus helps prepare the next shot away from Program. | The mixer produces one composition. Five independently addressed, frame-locked destinations, separate processors and backup hosts still need engineering and qualification. |

The procedural looks and song-specific cue choices are editable examples. They do not establish that the AI can direct an unfamiliar concert on its own. Laser and pyro cues remain simulations.

## 1. What the evidence supports

| Evidence | Consequence for this product |
| --- | --- |
| Denver’s [2019 venue guide, p. 16](https://d36mrdjqgt2aup.cloudfront.net/wp-content/uploads/2019/11/Red-Rocks-Venue-Guide-2019.pdf#page=16) describes a stage-left 12 ft high by 20 ft wide Daktronics 10 mm screen for image magnification (IMAG). [Page 29](https://d36mrdjqgt2aup.cloudfront.net/wp-content/uploads/2019/11/Red-Rocks-Venue-Guide-2019.pdf#page=29) shows the **old** grid. | Keep a dated house inventory separate from touring walls. Give a camera close-up its own bus and protect it from generative treatments. Never label the old grid current. |
| Denver’s [2020 roof section A302, p. 102](https://www.denvergov.org/content/dam/denvergov/Portals/743/documents/Addendum/202054285-addendum3.pdf#page=102) places the upper stage at 100 ft and the rigging level at 142 ft 2 in. [T111, p. 109](https://www.denvergov.org/content/dam/denvergov/Portals/743/documents/Addendum/202054285-addendum3.pdf#page=109) shows centerline, stage sides and the curved downstage edge. [Page 100](https://www.denvergov.org/content/dam/denvergov/Portals/743/documents/Addendum/202054285-addendum3.pdf#page=100) describes deployed sun screens. | The **12.8524 m** difference is a useful vertical reference for visualization. Sun screens are architectural shading. They tell us nothing about LED dimensions. These are design sheets, with no verified current touring pick coordinates. |
| [Martin/Martin](https://www.martinmartin.com/projects/city-and-county-of-denver-red-rocks-amphitheater-stage-roof-replacement/) describes the replacement rolling grid and tension walking surface. [ESTA’s 2021 report](https://etcp.esta.org/news/documents/PSummer2021_ETCPNews.pdf#page=3) documents the change. | Version the venue. Model movable members separately. Before offering a production plot obtain a current, authorized drawing, coordinate checks and venue review. Keep original drawings outside the repository. |
| [Brown Note’s interview](https://brownnote.com/martin-garrix-at-red-rocks/) and [Set Design Magazine’s 2025 account](https://www.setdesignmagazine.com/articles/martin-garrixs-red-rocks-shows) describe a transparent ROE Vanish V8T installation for Martin Garrix, a rotated central structure, performer at the center and three layers of echo frames. | Judge silhouette and negative space from the top rows. The rig can disappear into the image while remaining inspectable in work light. Design a new layout with an open center and echoes across light bars. |
| [ROE’s V8T table, p. 6](https://www.roevisual.com/uploads/files/Product%20File/Vanish/v8t-brochure-june-19-2024.pdf#page=6) lists a full cabinet at 1000 × 1000 × 95 mm, 112 × 112 pixels, 8.9 mm pitch and 50% transparency. Half-size variants differ. | A **proposed** 16 × 8 study gives 16 × 8 m, 1,792 × 896 pixels and 1,605,632 addresses. This is our test pattern. The Garrix cabinet count, signal patch and support layout remain unknown. Physical openness, black level and media alpha need distinct controls. |
| [LMG’s Gracie Abrams tour report](https://www.lightingandsoundamerica.com/news/story.asp?ID=-3S002Z) identifies CB5 and Vanish 8T and a Red Rocks broadcast. [GLP’s Black Coffee account](https://glp.de/en/news/news-stories/glp-impression-x4-bars-and-jdc1-project-black-coffee-to-dance-music-enthusiasts-at-red-rocks-amphitheatre) describes a sculptural bar and strobe rig. | Test mixed densities, lens close-ups and a no-wall show. A supplier’s tour list does not establish the exact equipment on a given night. |
| [Robe on ABC’s Dancing with the Stars, season 29](https://cdn.aws.robe.cz/print/en_news_4105.pdf#page=1) describes a tracking upstage wall, a light wall behind it and angled side screens. [Lighting designer Tom Sutherland](https://www.livedesignonline.com/news/elation-helps-fill-void-and-more-new-season-dancing-stars) describes the moving camera and extending screen content with battens. | Animate scenery in preview, protect faces across multiple cameras, sample edges on battens, test entrances and reflections. Do not assume a video floor from these references. |
| [Epic and Moment Factory on Phish at Sphere](https://www.unrealengine.com/spotlights/moment-factory-redefines-live-concerts-with-real-time-visuals-for-phish-at-sphere) discuss improvisation, Unreal and virtual venue review. [7thSense](https://7thsense.one/showcase/sphere) describes playback servers, ST 2110 distribution and pixel processors combining sources. | Treat Unreal as one possible live scene source. Keep rendering, performance controls, synchronized playback, processing and distribution independent. A browser preview cannot certify a multi-server installation. |

## 2. Build one document with three views

**Arrange.** Drop a photo, movie or procedural generator onto a wall in the stage view. The first controls are Fit, Focal point, Palette, Motion, Music response and Protect performer. Drag a seam to divide the canvas. Show the result from the house, from a camera, and as the exact flat feed. A corner-numbered test card reveals flipped or duplicated cabinets. Any missing media stays visible in the bin with a Relink action.

**Perform.** On the left, a crate of loop thumbnails and cue variations. In the center, Preview and Program with an explicit Take, transition time, quantization, hold and return. On the right, the selected layer and up to eight named performance controls. A shared scrubber shows musical sections, timecode, lights, video, tracking and effects. Operators can pin the camera or wall, solo a layer, tap a tempo, extend a vamp, override a parameter, release back to the cue and record the override as editable automation. Separate wall cut, global blackout and audio transport. Never change Program on file selection or AI preview.

**Inspect.** Click any visible emitter or dark cabinet. Follow its physical parent, device profile, mapping, active cue, parameter drivers and downstream route. Move a truss once and the 3D view, plot, focus, occlusion and report change together. Show only explicit, reversible edits, with a before/after outline and the scope (this cue, selected range, entire show). Keep a searchable command palette, keyboard focus, reduced motion, high-contrast state labels and touch-sized transport. A novice never needs a node editor.

Useful patterns include [Resolume’s per-control clocks and FFT](https://resolume.com/support/en/7/parameter-animation), [TouchDesigner’s GPU texture operators](https://derivative.ca/UserGuide/TOP), [Notch’s exposed parameters](https://manual.notch.one/2026.1/en/docs/workflows/working-with-media-servers/exposed-parameters/) and Disguise’s separate [mapping](https://help.disguise.one/designer/mapping/content-mapping-overview) and [feed output](https://help.disguise.one/designer/feed-outputs/feed-outputs-overview) workflows. The same underlying parameter should be editable from a slider, a cue, a controller or a graph.

## 3. Engineering contracts and current gaps

At baseline `21d2e9b`, [media.ts](../src/studio/media.ts) samples a single local source at up to 640 pixels on the long side. Its RGB values can reach lighting outputs. The [festival template](../src/studio/presets.ts) has 128 matrix fixtures of 64 samples each. Treat those 8,192 samples as a lighting proxy. Preserve that path and the old file format. [Scenery](../src/studio/gpu/scenery.ts) infers some supports and draws real set geometry. [FX](../src/studio/fx.ts) describes timed groups of emitters. Effects lack persistent physical parents. A decoration drawn near a beam cannot answer which unit made it.

1. **Physical graph.** Venue revision → grid/deck → support → mount → device → moving parts → apertures. Each has a stable ID, local metre transform, bounds, model asset, sockets, source revision and provenance (verified, drawing, estimated, unknown). Distinguish deck stands, overhead mounts, built-ins, ground stacks and free scenic elements. Define one change of basis at import. Use the existing deck coordinate system with elevation up and depth upstage. Convert to renderer Y only at the boundary. Store original units and IDs. Compare two independent known dimensions and a third control point after import. Preserve the original on re-export and flag unsupported data.
2. **Equipment coverage.** Build reusable geometry and levels of detail for profiles, washes, multi-cell heads, bars, strips, blinders, strobes, cabinets, projectors and effects machines. Give each identifiable light source, nozzle or outlet a socket. A fog volume can linger after its source turns off. An aerial effect needs its own visual origin semantics. An ambient sky belongs to the environment. Never infer a real mount from a light’s output position. Report unresolved parents, unsupported profiles, orphan clips and model substitutions. Make every missing body visible even while dark. Rigging here is visual documentation. Structural decisions remain outside the simulator.
3. **Signal graph.** Local asset / camera / generator → crop and color decode → layers, transforms, mattes and effects → canvas → surface UV and mask → processor feed → cabinet and port address. Keep control routes distinct. An opt-in, rate-limited, downsampled edge tap may drive a named lighting group after preview and approval. No implicit feed-to-DMX connection. Produce a patch manifest, feed test card, route inspection and virtual receiver before enabling any external adapter.
4. **Effects engine.** Versioned, bounded graph of typed texture, mask, depth, vector, color and scalar ports. Start with analytic terrain, tunnels, spectral ribbons and geometric fields. Add Voronoi cells, reaction diffusion, particles, flow fields, lens distortion, kaleidoscope, optical flow, depth mattes, typography, camera trails and 3D scenes. Compose in linear light with premultiplied alpha, explicit input transfer functions, working space, tone map and output calibration. Only explicit delay nodes may feed back. Budget pixels, passes, history and memory before compiling. Reset history on seek or restore a deterministic checkpoint. Precompile variants and warm decoders away from Program.
5. **Timing.** Use one presentation timestamp, rational frame rates and a measured latency per destination. Recorded shows can anticipate a section by eight bars. Live audio gets causal onset, tempo and confidence with operator-confirmed returns. Bind one parameter to a range, units, curve, attack, release and priority. Keep phase continuous across speed changes. Give a held manual change priority over cues, follow with a bounded release and preserve emergency controls. Test seek, reverse, loop, pause and clock loss. Keep presentation timestamps in exports.
6. **AI direction.** Separate precomputed instrument analysis, creative suggestions and offline generative assets. Send a bounded cue digest and allowed controls to the existing local/API Director only on request. Default to local processing of user media. A remote image or video job needs a deliberate per-asset action and provenance. Cache results with content hashes and proxies. Models propose typed edits referencing existing IDs. Reject arbitrary code, invented routes, missing assets, out-of-budget graphs, locked edits and unauthorized output changes. Compare two previews, explain the musical evidence, accept by cue, undo atomically. Freeze the approved graph, seeds and asset versions. Playback must survive complete model loss.

### A concrete direction to test

> Keep the singer readable. Carry the amber horizon through the intro, let the bass bend it, then send the first drop into blue depth. Leave my side screens alone.

Resolve “first drop” against the song map and return the time and confidence. Ask for a mark if ambiguous. A candidate would contain the following data, **illustrative only**.

```json
{
  "version": 1,
  "baseRevision": 42,
  "surface": "tour.upstage",
  "rangeSeconds": [0, 60.201],
  "locks": ["camera.left", "camera.right", "performer.mask"],
  "edits": [
    {"at": 0, "look": "strata", "palette": ["#ffc47a", "#622775"], "seed": 18},
    {"at": 15.207, "bind": "bass", "parameter": "bend", "range": [0.08, 0.42]},
    {"at": 29.971, "parameter": "gain", "to": 0.08, "seconds": 0.18},
    {"at": 30.205, "look": "tunnel", "palette": ["#46e7ff", "#4141e1"], "seed": 18}
  ]
}
```

Replay that change with the same seed after restart. Compare protected regions, timing, contrast, repetition and rendered cost. Give the darker alternative equal consideration. A quieter wall can make a lighting hit much more effective.

## 4. Delivery sequence

These are dependency gates. Advance only after the evidence exists. A failed gate narrows the release claim and produces a reproducible test case.

| Stage | Deliverable | Evidence to advance |
| --- | --- | --- |
| P0 • experiment | A desktop and touch rehearsal of Nightfall with local media, measured music, editable looks, wall and 3D views. Keep it isolated from output. | Browser test, recorded limitations, screenshots before and after a critique pass. This proves the interaction only. |
| P1 • physical inventory | Start with a 16 × 8 wall, one head, one bar and one fog outlet. Add an operator work light, explode view, searchable inventory and an orphan report. Extend to every built-in show. | Move a support, delete a parent, rebind and undo. Zero unexplained floating devices. Every source resolves to a socket or a documented non-device class. Preserve distinct fixtures at identical coordinates. |
| P2 • surfaces and assets | Add project schema migration, cabinet mapping, local bins, proxy generation, relink, two simultaneous videos, masks, protected IMAG and test cards. Import authorized MVR/GDTF and glTF through capability reports. | Save/reopen on a second machine, missing asset recovery, portrait/rotated panels, gaps, mixed pitch and four uniquely numbered corners. No silent remapping or path leakage. |
| P3 • composition | Share graph compilation, transport and deterministic randomness between Studio, Player and offline concert export. Implement previews, parameter keyframes, transitions, cue capture and MIDI/OSC control. | Compare ten fixed timestamps after seeks and from continuous playback, then compare exported frames. Verify a warm switch between two graphs and no interruption when a third fails. |
| P4 • direction | Add typed wall edits to Director, locks, A/B review, asset consent and section-specific overrides. Add tracking masks and a live low-confidence mode. | Run the prompts and blinded review below. Reject stale revisions and invalid references. Unplug the model mid-show. No approved output changes. |
| P5 • virtual venue | Build independent receivers for mapped media feeds alongside the existing virtual lighting rig. Start with local frame capture and timing overlays. Evaluate native GPU sharing, NDI, SDI and ST 2110 adapters independently. | Check frame IDs, black levels, orientation, stale frames, timing drift and duplicates across a simulated primary/backup pair. Run all fault drills. Report measured host limits. |
| P6 • controlled integration | Compare a small physical display and camera, then the exact server, processors and venue package with qualified operators. Review genlock, scan artifacts, lens behavior, photometry and failover separately. | Preserve a tested hardware matrix with dates, settings, signed review and rollback. Without that access the release remains **previsualization and virtual rehearsal**. Effects and scenic motion stay simulated. |

## 5. Rehearsal and critique protocol

- **Fixtures.** Test a 120-pixel roofline, a school musical with a held entrance, an unbroken wall, the transparent hillside study, an angled dance set, a camera-only show and a 400-fixture festival. Maintain a blackout orbit, ID pass, depth pass and lit pass from pit, upper seats, wings and a close lens. Include a performer crossing in front of the wall.
- **Musical decisions.** Review Nightfall at 0:30.205, 1:00.201, the exposed break around 1:30, 2:00.194 and 2:30.190. Record anticipation, intentional rests, collision with lighting, distinctive returns and whether the final motif recalls the opening. Evaluate unseen acoustic, vocal, improvised and uneven-tempo material separately. Score timing against human marks, not the same detector that generated the cues.
- **Visual review.** Compare the old mapper, a manually programmed reference and two unfamiliar candidates in random order at matched brightness. Ask a lighting director, VJ and camera operator to score musical fit, legibility, spatial depth, restraint, originality and editability from 1–5. Record timestamped exceptions. Target median ≥4 in each category and no unresolved severe issue. Log disagreements. Run the same passage again after a single change, then test a held-out song.
- **Usability.** Have a first-time operator import a clip and isolate a wall within two minutes. Ask a touring operator to replace a cabinet, protect IMAG, revise one drop and roll back without touching Program. Log time, errors, assistance and undo steps. Any unexpected Program change blocks release.
- **Performance targets.** Use a 60 Hz, 1920 × 1080 preview with one native study canvas and the complete show. Record GPU, browser, power state, resolution, quality tier, pass times, decoded and presented frames, p50/p95/p99, dropped frames and peak memory. Budget 16.67 ms per frame. Measure at least 10 minutes after warmup and run a two-hour drift and memory soak. Flag over 0.1% missed presentations or over one frame of A/V drift. Test M1 separately from AMD and high-end desktop. Reduce preview resolution before sacrificing cue timing. Do not silently lower an output feed.
- **Faults.** Try disconnected media, bad aspect metadata, variable frame rate, unsupported codec, context loss, late decode, unavailable clock, duplicated packets, backup lag and rejected AI edits. Assert a visible status, predictable hold or fallback, intact local controls and recovery without stale frames. Validate exported positions, IDs and samples against independent expected values.
- **Evidence ledger.** Save commit, project and asset hashes, seed, host, clock, camera, reference frames, timing CSV, reviewer scores, defect, fix and rerun in each report. Track the worst regression as well as the average. No software-only result verifies load capacity, physical light output, processor latency or venue readiness.

## 6. First rehearsal report

### Laser rehearsal

Compare the [amber cones](https://eric-rolph.github.io/open-ambilight/walls.html?view=stage&at=27), [cyan fans](https://eric-rolph.github.io/open-ambilight/walls.html?view=stage&at=32.5), [jade sheets](https://eric-rolph.github.io/open-ambilight/walls.html?view=stage&at=46.8) and [last wave](https://eric-rolph.github.io/open-ambilight/walls.html?view=stage&at=153.4). Links open paused. Playback includes flashing lights. Switch between Front and Upper seats to see the sheet change with viewing angle. Cut the wall to isolate the beam shapes, or select Work lights to inspect the simulated projector positions.

The [Cloonee](https://www.laserlightcompany.com/red-rocks-comes-alive-with-cloonee-lasers-and-the-hellbent-showcase/) and [Rebelution](https://www.laserlightcompany.com/under-the-colorado-sky-rebelution-and-lasers-take-on-red-rocks/) production photos at Red Rocks informed the fan spacing and contrast at the source. The shared WebGL preview models an apparent scan over time. Its brightness and atmospheric scattering are artistic approximations. It does not simulate individual scanner mirrors or produce laser hardware signals.

Studio's effects timeline controls the pattern, tint, source positions and speed. At speed 1 the main sweep runs over 16 beats. At speed 0 it holds its shape while the air moves. Reducing global haze to zero leaves the aperture and any light scattered by local fog or haze cues. Run `python scripts/smoke_lasers.py` to check these shaders in an isolated Chrome canvas.

### Original experiment

**Scope of the experiment at `6312e2a`.** [Edit the feed](https://eric-rolph.github.io/open-ambilight/walls.html), [see the stage](https://eric-rolph.github.io/open-ambilight/walls.html?view=stage) or [inspect the rig](https://eric-rolph.github.io/open-ambilight/walls.html?view=rig). Playback includes flashing lights. Start paused, select **Open water**, then compare **Firebreak**. Drag in the stage view or change cameras. **Work lights** isolates the hardware. **Cut wall** leaves the conventional show running.

The experiment replaces the 128 proxy matrices with 128 instanced 3D cabinets in a separate rehearsal. The other 272 lights use the Studio engine. The wall has a native 1,792 × 896 flat view and a camera-dependent render in the stage’s depth pass. The open mesh option approximates transmission with a screen-space pattern. Truss, cabinet and machine bodies are schematic. The same position calculation drives Nightfall’s virtual effects and the outlet placement. Some supports are inferred. No certified rig, physical feed or automatic hardware control is included.

The original nine passages remain available under Scenery alongside the editable Director workflow above. The rehearsal uses one generated background, a single media layer and a flash pass. Set the mix to 100% for an untreated source before brightness and masks.

**First critique.** Cabinet seams broke into dashes in wide shots. Screen-space filtering reduced the artifact. Selecting a scene at rest could land on black, so paused jumps now preview the settled fade. A work-light view exposes bodies that vanished during playback. The next review should measure visibility from the upper seats and test an angled surface and a performer crossing.

**Reproduce.** Run `npm test` and `npm run build`. Start `npm run preview -- --port 5191`, then run `python scripts/smoke_walls.py http://127.0.0.1:5191/` with Chrome, Playwright and Pillow. The initial run passed 2,391 unit tests, 19 player-host tests and browser checks for all nine scenes, all four generators, both media types, orientation, blackout, file validation and mobile layout. The synthetic media test observed no outbound uploads. Existing demo, saved-show and offline checks also passed.

**Short timing sample.** Windows, headless Chrome 159, NVIDIA RTX 5090 via ANGLE, adaptive quality, 1,920 × 1,080 browser viewport, 1,510 × 730 stage canvas. Across 12.00 seconds of Open water, 1,978 animation-frame intervals had a median of 6.1 ms, p95 of 6.2 ms and none over 25 ms. The audio element advanced 12.006 seconds. This measures browser callbacks on one desktop. It cannot establish displayed frames, M1 performance, end-to-end latency or physical sync. The full soak, camera review, blinded critique and all P1–P6 gates remain open.
