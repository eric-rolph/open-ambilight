# Open Ambilight Studio 6

[Study a Red Rocks show](https://eric-rolph.github.io/open-ambilight/?show=reference&study=cabin) · [Try a Broadway scene](https://eric-rolph.github.io/open-ambilight/?show=reference&study=play) · [Compare the 42 measured frames](https://eric-rolph.github.io/open-ambilight/reference-review.html)

Open **Program → Create → [Reference studio](docs/reference-studio.md)** to turn a local clip into editable cues. Measure the rendered stage, audition proposals and refine the draft. The [study notes](docs/reference-studio.md#rehearsal-results-and-limits) explain the AI comparison and where the results still differ from the recordings.

[Studio](https://eric-rolph.github.io/open-ambilight/) · [120-pixel strip](https://eric-rolph.github.io/open-ambilight/?show=strip&at=99) · [400-fixture festival](https://eric-rolph.github.io/open-ambilight/?show=festival&at=39) · [Classic](https://eric-rolph.github.io/open-ambilight-classic/) · [Professional workflows and limits](https://github.com/eric-rolph/open-ambilight/blob/main/WORKFLOWS.md)

## Choose a workflow

Click the show name for **All tools**, **Design**, **Program** or **Live prep**. Search by task across the entire menu. Use the [circuit schedule](docs/circuit-book.md) to edit planning data and [Rehearsal changes](docs/rehearsal-diff.md) to review the current show against an earlier snapshot. Review [production scope and acceptance checks](docs/production-readiness.md) before choosing which system runs the performance.

## Run a rehearsal outside the editor

For an offline equipment check, open **All tools → Touring rig lab**. [Compare a show with a baseline](docs/touring-lab.md), inject a fault or replay recorded network traffic without connecting to a device.

Choose **Live prep → Independent player**. Save the timeline or GO stack as a `.oap` file, then load it in the [local player](docs/independent-player.md). Link the original song for monitor audio during rehearsal. Reopen the player file with **Open show** in Studio to revise the design or try another Director pass.

[Rehearse Nightfall against a separate clock](https://eric-rolph.github.io/open-ambilight/?show=clock). Choose **Save clock kit** for a local ArtTimeCode source, the independent player, a 400-fixture show and a cue sheet. [Follow an external clock](docs/independent-player.md#follow-arttimecode) for one timeline with explicit rejoin after a jump or loss of signal.

## Create your first show

1. Choose **New show**, pick a template and name the show. The six cards are shortcuts. **All templates** also includes Halloween, a DJ booth, a 200,000-pixel wall and other rigs. **Start with** offers editable cues, a file, live sound or manual playback. Export your current project first to keep a separate copy.
2. On the web use [Show Director](https://eric-rolph.github.io/open-ambilight/#director). **Music file** scans the track and creates a timed show. **PC audio** listens live. In the [browser sharing dialog](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getDisplayMedia), choose a music tab with tab audio enabled or, where available, the entire screen with system audio enabled. For Spotify Desktop, use the latter or the local Windows input below. Studio analyzes audio only. Return to Studio after sharing and keep it visible during playback. If the meter is flat, check the sharing source and input gain.
3. Try **Art direction → Prism**, **Spectrum → Finale only**, then **Generate show** to audition a variation. The browser composer uses measured musical features and rules. Local AI also accepts a creative brief. **Hit drop** marks a missed accent. A local file allows advance timing. A live source can react only to sound already heard.
4. Choose **Keep these cues** before leaving Director. Use **Cues** to check names, times and fades. Use **Design** to shape color, movement and focus. Save a portable copy from the show menu with **Export show**. The web and local sites have separate browser storage.
5. Stay in Preview while rehearsing. Use the local launcher for model inference, Spotify process capture and network DMX. WebHID and Web Serial require a supported browser, a matching device and permission. Browser restrictions can prevent a hosted page from reaching a local Wi-Fi endpoint.

The festival, strip and Storm examples each have a separate autosave. The web composer does not require an account, an API key or a server on your PC. Classic retains its previous device and optional provider settings.

## Shape the song

Press **A** to open [Song arc](docs/song-arc.md). Try **Whole song → Direct → Full spectrum → Score** on the website, then compare **Original** and **Draft**. Adjust a cue by hand or draw across the graph. The local launcher adds editable AI drafts.

## Align the show with the music

Press **Y** with outputs disconnected to open [Timecode Studio](docs/timecode-studio.md). Try the [festival](https://eric-rolph.github.io/open-ambilight/?show=sync&cue=9) or [strip](https://eric-rolph.github.io/open-ambilight/?show=sync&rig=strip&cue=9) rehearsal. In **Clock**, choose **Mark sections**. Select a cue, nudge it two frames early and loop **Around hit**. Use **Edit → To marker** to return to the nearest reference. Compare **Original** with **Draft** before applying. The clock map, positions and markers travel with the complete show and set list.

## Land moving heads on a beat

[Rehearse the Nightfall drop](https://eric-rolph.github.io/open-ambilight/?show=travel) with 192 motors. Choose **Draft** or **Proposal** and press **Play move**. The speaker enables song monitoring. In your own project use **Reference studio → Travel** to check how far the simulated drive is from its target, fit separate position timing or export a fixture report. See [motor arrivals](docs/reference-studio.md#rehearse-motor-arrivals) for measured fixture settings and limits.

## Time a transition

[Rehearse a move in black](https://eric-rolph.github.io/open-ambilight/?show=marks&cue=4) on 400 fixtures or [try the smaller stage](https://eric-rolph.github.io/open-ambilight/?show=marks&cue=4&rig=theatre). Use [Move in black](docs/move-in-black.md) to prepare focus and beam settings under a solo, then bring up the heads together. Drag a bank or ask “Make the mark slower”.

[After the downbeat](https://eric-rolph.github.io/open-ambilight/?show=parts&cue=4) and [Color tide](https://eric-rolph.github.io/open-ambilight/?show=parts&cue=4&rig=strip) let you [program multipart cues](docs/cue-timing.md#program-multipart-cues). Choose **Parts** in Cue timing. Drag an iris opening later while leaving a color hit in place. Try “Make part 3 slower” with Direct or the local model. Follow waits for the last part and the base fade to finish.

In [Crossing beams](https://eric-rolph.github.io/open-ambilight/?show=individual&cue=4), compare the pan, tilt and iris of 96 overhead heads. Choose **Fixtures**, select a row and try **Score row** to regenerate just that control. **Fan row** sets the delay spread across a bank. **Inspect** and the stage readout let you check what changes. In Design, open **Time these fixtures** on a layer or **Fixture timing** on a single light. See [individual timing, inheritance and Assistant commands](docs/cue-timing.md#time-one-fixture-or-an-entire-bank).

Press **I** in an unlocked show, or choose the bars beside a fade in **Cues**. Select an incoming cue, choose **4 beats** and try **Sweep** or **Bloom**. Drag a bar to move a change, then use **Inspect** for the time on an individual fixture or pixel. Use **Direct** on the website or **AI** with the local launcher for an editable draft. [Cue timing](docs/cue-timing.md) covers controls, score decisions, file exchange, crew sheets and limitations.

## Frame a performer or scenery

Open [Nightfall · Cut light](https://eric-rolph.github.io/open-ambilight/?show=framing&at=18&edit=1) to edit 96 overhead beams in a 400-fixture rehearsal. The example has its own save. Its framing is simulated. Use **Design → Movement & optics → Frame beam** on a moving head, spot or cue layer in your own show.

1. Pick a shape or drag a numbered blade. The projection runs clockwise from the top. Type the insertion percentage and angle for each blade or rotate the entire opening. The displayed percentage measures the open area of the lens before iris and frost.
2. Play or scrub the current cue. **Original** switches the stage back to the saved cut for comparison. **Reset** restores the starting edit. **Open** explicitly retracts all blades. **Use rig** lets the fixtures provide their individual settings.
3. **Apply** records one change. Undo restores the earlier cut. A local change to a linked beam detaches that layer. Use **Palettes** to edit every linked use instead. Other active layers later in the stack can override the cut.

In **Show Director → Framing**, **Theatre** alternates isolated portraits and wider reveals. **Concert** angles opposing banks and opens the overhead beams on the drop. Both write ordinary cue values and use the beam fade. Director keeps existing fixture settings unless you choose a framing style.

In **Assistant**, try `cue current layer 1 frame portrait, blade top 18%, frame rotate -8` on a layer targeting spots. In **Refine**, try `frame cuts 10 25 10 25` and `frame angles 0 -8 0 8`. Values follow top, right, bottom, left. Review the changes before applying them. See [profile limits and orientation](docs/patch-studio.md#framing-shutters).

## Shape a beam on the beat

Open [Nightfall · Open sky](https://eric-rolph.github.io/open-ambilight/?show=beams&at=38) for a 400-fixture rehearsal. Start at 38 seconds. The overhead beams contract through the build, the rig pulls back at 44.77 seconds, then the beams open on the 45-second downbeat. This example has its own browser save.

In **Show Director → Iris and frost**, choose **Follow song sections** to set editable values for each lighting group, **Draw phrase curves** to add beat-based keyframes, or **Keep fixture settings** to skip automated beam shaping. The score uses the song’s energy, brightness, bass and section changes. Section values are the default for new Director scores. The same scoring works with the browser composer or a connected model’s design.

In **Design → Movement & optics**, choose a layer. **Iris diameter** changes the clear opening. **Frost** softens the edge and projected texture. Each control reports how many targeted heads have physical mappings. The small curve shows the requested value. The stage and output follow the available range or nearest reviewed stop. **Preview only** means that control sends no DMX for those fixtures.

- Choose **Edit curve** to open the matching lane. Drag a key or type `curve iris 85 70 55 40 30` and `curve frost 50 30 15 5 0` on separate lines in Choreography.
- **Use slider** replaces only the selected lane with a fixed value. The reset arrow returns to the rig value. Undo restores the previous edit.
- In **Assistant**, try `cue drop layer lead iris 100%, frost 0%`. Review the change list before applying. A fixed edit removes keys for that parameter only. `gobo iris` selects the separate ring pattern.
- For a reusable look, store a Beam palette. A keyed lane takes precedence over the palette until you return to a fixed setting.

See [fixture mapping and limits](docs/patch-studio.md#review-beam-controls) before using a hardware profile.

## Choreograph a song

Press **J** or click **Motion** beside Layers. Choose **Compose** to score a section, **Keys** to draw curves, **Trim** to adjust your hand edits and **AI** to draft commands. Switch to **Transition** to hear a build land on the drop. The [choreography guide](docs/choreography.md) covers repeated hooks, timing, local AI, exchange and the six automation lanes.

## Build and exchange a production

Start with [Sky bloom](https://eric-rolph.github.io/open-ambilight/?show=effects&at=41) or choose **Watch Sky bloom** in the show menu. The effects demo has a separate autosave.

- **FX** opens the [visual effects timeline](docs/effects-timeline.md). Generate an arrangement from the current cue structure or song analysis, adjust a clip with the assistant, move sources on stage and drag the clip edges to trim.
- **Set** opens the [3D set designer](docs/stage-geometry.md) for house and stage primitives, fixture-linked meshes, OBJ, ASCII DXF faces, GLB and embedded glTF input.
- **Production exchange** opens the [package manager](docs/production-exchange.md) for ZIP recovery, reusable JSON modules, FX timeline interchange with OpenTimelineIO, CSV reports and advisory markers. **Open show** reads native Studio show JSON and Classic profiles.

The single-strip magnifier switches to a GPU stage when the show includes effects or custom objects. FX and set meshes require WebGL 2 and will be absent from the Canvas 2D fallback.

## Watch Storm Prism Release

[Start six seconds before the coral drop](https://eric-rolph.github.io/open-ambilight/?show=storm&at=39) or [jump to the final build](https://eric-rolph.github.io/open-ambilight/?show=storm&at=99). The speaker beside **Demo track** turns on the original Nightfall soundtrack. This 11-cue show came from the Detailed model with **Finale only** selected. It opens in Design so you can examine the movements and edit the layers without generating a different score.

The two links share a separate example autosave. Return to the [main workspace](https://eric-rolph.github.io/open-ambilight/) for your usual project. To reset the example, use **Open show** within the example and choose a clean copy of [storm.show.json](https://github.com/eric-rolph/open-ambilight/blob/main/src/studio/storm.show.json). Opening the same file in the main workspace replaces its current cue list and rig, so export that show first if you want a separate copy.

## Take a first pass through Nightfall

1. Open [Studio on this PC](http://127.0.0.1:5191/). The first show is **Nightfall**, a two-minute rehearsal with 48 fixtures and seven cues. It starts in Preview with the sound muted. Click the speaker beside **Demo track** to hear the score.
2. Click **Beam sweep**. Try **Color palette**, then drag **Response** and switch **Source** from Bass to Kick. A layer edit holds the current cue. Use **Follow** to return to timed changes.
3. Click **Plot** and drag a fixture. Shift snaps to the grid. Toggle **Front elevation** at the lower left of the viewport to place the fixture in depth. Drag in **3D stage** to orbit and use the wheel to zoom.
4. For a desk setup, open the show name and choose **New show**. The two desktop templates have four or five strips of 24 pixels each. Other templates include a DJ booth, house, living room, 200,000-pixel wall and empty venue.
5. Open **Preview** to see output options. **Connect & send** is the action that starts a physical output. Stay in Preview to try the software offline.

## Direct a song with AI

Open [AI Director](http://127.0.0.1:5191/#director) or run `python scripts/launch_studio.py --director` after building the app. This command starts the local services and opens the music workspace. The show starts in Preview. Leave the launcher window open. The ordinary Studio launcher still opens Design.

1. Start with Nightfall, choose **Demo track → Spotify Desktop**, or load a local file from the music row. For Nightfall, listen at 00:30, 00:45, 01:15 and 01:45. Watch how the stage contracts before the kick returns. The indicator above the stage counts down the last 16 beats to a mapped change.
2. With the default connection, pick **Quick** for a first pass with Qwen 2.5, **Detailed** for a slower pass with Inkling, or **Browser · no model** for local rules alone. The status under **Generate show** identifies the model that actually wrote the score. A built-in design plays while the first model response is pending. Changes of style or model automatically start a new interpretation.
3. Try this creative brief, then press **Generate show**. “Make a single violet thread climb the towers. Cut to almost nothing before the kick. Flood the floor with coral at the first drop. Save the rainbow for the final release.”
4. Use **Harmony** to audition a whole-show color relationship. **Original** restores the generated choices. **Spectrum** can follow the story, force rainbow releases at both peaks, save the rainbow for a climax, or keep the design inside the palette. A track with no detected climax can finish without a rainbow. **Contrast** controls how far the quiet passages pull back. **Motion** adjusts speed.
5. The story on the left shows eight possible looks. A song only uses those supported by the section map. Click a look to hold it. Click **Held** to follow the song again. Click the colored timeline blocks to seek within a file or Nightfall. **Hit drop** inserts a downbeat accent at the playhead. The Listening panel explains the current change and identifies the leading group.
6. **Keep these cues** copies the performance into Cues for editing, with colors, fades, groups, layers and notes. If necessary, disconnect physical output before replacing the cue list. Undo restores the prior list. Export a show JSON from the project menu for a separate copy. Leaving AI Director without keeping the score returns to the normal cue list. The live session history and creative brief are temporary.

### What the director knows

A local song gets a full scan in a browser worker. The scanner examines the opening pickup, tempo, attacks, bass, upper-frequency activity and recurring musical patterns. It can mark the rise and moment of quiet before a bass return. A second strong return can become the climax. The scan uses up to two hours of decoded audio and up to 90 section boundaries. Nightfall has a prepared musical map. Drop calls are estimates. Review them by ear, particularly for syncopation, tempo changes and sparse music.

Spotify Desktop and other live sources arrive in real time. On a first listen, the director needs to hear the change before it can react. It compares the current attack with the last several bars and listens for tension, loss of bass and release. When Windows supplies a Spotify title and transport position, the session can remember detected or marked drops and pull back just before those hits on a repeat. The ruler identifies the Spotify clock or elapsed input clock. A source without track metadata cannot identify repeats reliably. After a substantial build or drop, a live performance can receive another model pass based on the recent music. The active look keeps playing during the rewrite.

Timing runs separately from inference. The selected model writes a title, a story, and eight lighting instructions with palette, movement, focus group, level and speed. The stage engine gives the other groups answering patterns, negative space and separate responses to kick, snare, bass and high frequencies. Model requests contain the track label, artist brief, selected style, group names, tempo and compact measurements. Raw audio stays outside the prompt. Director does not read lyrics or access Spotify credentials. A hosted model receives show data only after you choose a cloud connection.

### Edit the color and motion

In **Design**, press the layer's **Color palette** control. Drag the hue slider and audition the eight generated relationships, or filter the 126 palettes in the library. The layer editor offers nine additional motions including rainbow ribbons, aurora veils, beam fans, comets, mirrored chases, spirals, constellations, tunnels and an impact wave. To follow a recurring musical idea, retain one hue across cues and change which side of the rig responds.

### Local model setup

**AI Director → AI connections** lets you choose a local model, a cloud account and an optional fallback. [Configure model discovery, keys and privacy](docs/ai-connections.md). A selected connection applies to both Quick and Detailed. It also handles the other Studio assistants in this tab.

The Windows AI shortcut runs the equivalent of `python scripts/launch_studio.py --director`. It checks for an existing LM Studio server and can start one bound to `127.0.0.1:1234`. The model server may remain running after you close Studio. Use LM Studio's server controls to stop it. Studio serves the Director companion at `127.0.0.1:5193` and accepts requests from `http://127.0.0.1:5191`. Use this address for model and Spotify access. The other Studio features work independently.

By default Quick uses `qwen2.5-3b-instruct` and Detailed uses `thinkingmachines/inkling-2-mini` on this PC. If a model is unloaded and automatic loading is disabled, load it in LM Studio with an 8192-token context. If the server is unavailable, the status displays the problem. The built-in score, section detection and editing remain available. The model text is checked against a limited set of lighting controls before use. Review the results in Preview with the intended rig before sending.

## Bring in your Antigravity work

Open the show name and choose **Bring in Classic stage** for a saved stage from the same browser, host and port. If your previous work is on a different local address, use the profile export in Classic there, then open its JSON backup via **Open show** in Studio.

Studio reads the active stage, master brightness, concert motion and palette. It generates a new sequential patch. Check the addresses before sending. Credentials and bridge endpoints stay out of the migrated show. A Classic profile backup may contain private settings, so keep the original file local. The **Open Classic** menu item retains access to the strip painter, screen mirroring, AI director, Spotify features, scheduling, holiday designs, telemetry and device calibration. Classic retains its own auto-reconnect preference.

Studio keeps one current show in browser storage. Export a show JSON to keep separate versions. Undo and redo are in memory for the current session. Audio files, MIDI permissions and connections are session-only. Reload the same music file to restore its waveform. The demo plays across the saved timeline until then.

## Spotify Desktop on Windows

Start Spotify Desktop on this PC, play music here, and launch Studio with the Windows launcher. Choose **Demo track → Spotify Desktop**. The lower status line reads **Spotify Desktop · Listening** when it receives music. The Music mapping bars show the incoming bands. Bass drives the overhead beams, kick attacks drive the rings and treble drives the pixel chase in Nightfall. Use the source menu to adjust input gain. The tempo display is a live estimate. Tap **T** on the beat if needed.

The Windows helper processes only Spotify’s application audio using [Windows process loopback](https://learn.microsoft.com/en-us/samples/microsoft/windows-classic-samples/applicationloopbackaudio-sample/). It passes 256 frequency levels to Studio locally. It never selects the microphone, saves the track or changes speaker volume. The normal cue list runs on Studio’s own clock. AI Director can use Spotify’s position while that workspace is active. Hold a look to stay on it while its layers keep reacting. Pausing in Studio stops its requests. The helper exits within about three seconds after the last listening tab pauses, closes or changes sources. Spotify continues playing.

For a fresh build on Windows, install Python with `psutil`, Visual Studio 2022 C++ build tools and Windows SDK 10.0.26100.0. Run `.\scripts\build_spotify.ps1` and `python scripts/launch_studio.py` from the project after the web build. Studio uses `127.0.0.1:5191`, with the optional local spectrum endpoint at `127.0.0.1:5192`. The lighting bridge is separate.

## Compose to music

- **Demo track** opens the source menu. Select a local song, mic, tab or system audio, or companion bridge input. The local track starts audibly. Select audio sharing in the browser picker for tab capture. If using the bridge input, the PC default input can remain active until the companion process exits.
- The bottom layer draws first. Drag layers to reorder. Use **Target** for all fixtures, a group or specific fixture numbers such as `1, 4-8`. A selection follows the fixture IDs when you repatch. The eye toggles a layer or fixture without removing it.
- **Music mapping** changes effect strength with the chosen signal. **Off** keeps the selected intensity. **Response** controls how far that intensity can fall between hits. The concert effect exposes motions from the existing concert engine.
- Drag the waveform to seek. Select a cue block to recall its start. Drag its left edge to retime it. Shift snaps to beats. **Record cue** copies the current look at the playhead. Edit times, fades and operator notes under **Cues**.
- **Auto arrange** can keep your existing looks or replace them with an offline style. Music timing scores sustained changes in the waveform and suggests positions on a steady beat grid starting at zero. Check pickups, changing tempos and fades by ear. Use the tempo button or tap **T** to adjust the grid.
- To store a focus override, select a moving head, click **Store in** for the current cue and adjust pan and tilt. **Use rig focus** removes that override. Active sweeps can add movement on top of the stored aim.

## Patch and exchange

**Patch** is an editable worksheet. It shares data with the plot, renderer and reports. Click the power total for the circuit breakdown. Ratings and cable lengths are entered estimates. Replace example values before using the packet for planning.

Addresses use one-based universe and channel numbers. All fixture types share a single patch. **Auto patch** preserves order, reserves muted fixtures and skips a universe tail when a pixel or head cannot fit. Red rows are conflicting or invalid. Addressed transmission requires a valid patch. Disconnect before changing profiles, counts, addresses or the rig structure.

**Paperwork** imports and exports fixture CSV and an [MVR 1.6](https://github.com/mvrdevelopment/spec/blob/main/mvr-spec.md) fixture subset. It also exports a cue and focus CSV and prints a numbered plot, patch, circuit and cue packet. Preserve IDs for round trips. MVR handles fixture positions, nested transforms and primary addresses. Studio adds its own metadata. Other tools may drop it. External fixtures need a matching supported mode in an embedded GDTF and start muted for review. Invalid addresses, unresolved modes and broken transforms block the operation. Use **Update MVR plot** to review edits to names, primary addresses, positions and roll against the original file. Studio keeps the original layers, models and embedded profiles in the resulting copy. See the [MVR handoff guide](docs/production-exchange.md#return-edits-to-the-original-plot) for limits on modes, identity and scene editing. Use show JSON to keep the whole Studio project.

### Route a selection or a whole set

Press **U** or open **Patch → Patch studio**. Select a group, choose **Select all**, then set a start address, order and spacing. Check the map, inspect simulated **DMX** values and review changes before applying. **Set list → Check → Patch Studio** shares a revision across compatible enabled songs. The [Patch Studio guide](docs/patch-studio.md) covers local AI, profile swaps, worksheets and address conflicts.

### Switch to a commercial fixture mode

Open **Patch → Fixture profiles** or use the settings button on a fixture row. Choose a generic mode, import a manufacturer's GDTF file, import an Open Fixture Library JSON file or reload a Studio mode. Pick the exact mode and check all slots. Use **Set slots** to change the footprint. A profile covers one DMX break within a single 512-slot universe. Generic strip and matrix fixtures can span universes.

Apply the mode to existing numbers such as `1-12, 15` to keep their IDs, group memberships, positions and cue references. Check whether the new footprint needs a repatch. Save a reviewed mode separately for reuse. Imported modes are drafts. Supported roles include intensity, RGBW, CMY, individual cells, coarse and fine pan and tilt, zoom and focus. Color wheels, gobo wheels and other fixed slots require explicit values. Preview patterns are illustrative. Real fixture families can have several incompatible modes and channel functions. No automatic shutter, reset, effects macro or lamp-control sequencing is assumed.

In **Design**, select a head and choose **Aim at point**. Enter coordinates in metres and store the point on one head, its group or the rig. Use a layer's **Movement & optics** controls for paths, travel, phase and beam shape. The simulation approximates pan and tilt acceleration. Check real orientation, available travel and optics separately.

## Balance a look and score its colors

Use **Show file → Cue balance** or **M**. Compare a cue with the previous draft, measure individual fixtures and adjust the entire rig, a position, or a fixture family. Select a playback to edit an isolated step. **Color story** creates a progression across a song or range and leaves every adjustment editable. **Follow** auditions the fades. The Windows AI launcher can suggest zone changes from the measured signal. See the [cue balance guide](docs/cue-balance.md) for examples and the 88-to-400 fixture comparison.

## Revise a show with shared palettes

Press **P** for [Shared palettes](docs/shared-palettes.md). Choose **Collect repeats** to link matching settings, or store a single layer's color, movement, intensity, beam, group or focus. Compare the draft with the original at a paused frame. Applying the draft saves one undo step. Editing a linked layer in Design makes an exception for the changed settings.

In the [Nightfall palette study](https://eric-rolph.github.io/open-ambilight/?show=palettes&at=45.3), select **Vocal mark** and jump to **Q01** under **Linked layers**. Drag the mark to a new position and inspect **Q08**. You can also type `downstage 1.5` in **Quick edit**. The Windows launcher adds **Draft with AI**. Review each suggestion before choosing **Try edit**.

## Transfer a show to a visiting rig

Open **Show → Rig transfer** or **Patch → Transfer rig** while disconnected. Choose **Open rig** to bring in a new destination. Try the [88-to-400 demo](https://eric-rolph.github.io/open-ambilight/?show=tour) first. Compare the matching methods, listen to a loop and review levels across cues and playback steps. The selected model can rank measured alternatives against your brief. Each assignment remains editable. **Save map** creates a reusable file for **Set list → Rig map**. See [Rig transfer](docs/rig-transfer.md) for the guided rehearsal.

## Call a live show

Try [Nightfall · Curtain call](https://eric-rolph.github.io/open-ambilight/?show=stack). Choose **GO + play** and watch the countdown. Call **Piano solo** at 1:15 and **Bows** at 1:58. The two kick cues wait for a fresh audio hit. **G** takes the standby cue and **H** pauses the stack. **Space** controls the soundtrack independently. Use **Track** to exit the stack and follow the timeline.

In **Cues**, open **Cue stack**. Choose a timing recipe, edit individual links and preview the transitions. The local model can draft timing, names and notes. **Save & rehearse** stages the selected cue in Live. For a rehearsal with a backing track, use **Rec calls** to compare the planned and actual times and apply an ordered take to the timeline. See the [operator guide](docs/cue-stack.md) for trigger behavior, recovery and exports.

## Rehearse a set list

Press **L** for **Show → Set list**. To rehearse with the [Nightfall · Live set demo](https://eric-rolph.github.io/open-ambilight/?show=setlist&at=45.3), select **Copper sky** and choose **Load in Live**. Open **Cue monitor** in a second window and press Play in Studio. On the last cue, the monitor shows the standby song.

Once **Interlude** is ready under **Up next**, press **Shift+Enter** for **GO song**. The silent changeover lasts 18 seconds before **Auto next** starts **Glacial bloom**. Choose **Exit set** to return to the previous project, paused. The [set list guide](docs/set-lists.md) covers scoring music, relinking audio and checking rig compatibility.

## Operate the show

[Try the five-page live desk](https://eric-rolph.github.io/open-ambilight/?show=desk&at=41) and press **Replay**. Scrub to `00:45` and `01:45` to compare the two peaks. Follow the [Live playbacks guide](docs/live-playbacks.md) to copy cues into stacks, program faders, design a song pass and edit individual events. Programming and recording require disconnected outputs. Rehearse recorded actions separately in Timecode Studio or opt into replay for the current [set list](docs/set-lists.md) session.

With the built app running, `python scripts/smoke_playbacks.py` checks the desk, step and song previews, both rig sizes, event editing, snapshots, undo, reload and the production archive in an isolated browser.

Use **Live looks** under the cue pads to change colors, pattern, movement, speed and intensity for one group or the full rig. Group looks can be layered over a full-rig change. **Clear** releases one group. **Release** removes every temporary look. **Store** copies the active layers into the current cue. Leaving Live clears unrecorded looks. A cue can hold up to 24 layers.

Use **Pixel mapping** in the project menu or Live to choose an image or silent video. The image fills the plot. Select all fixtures or a group and adjust opacity. Videos loop on the show clock. Clear the mapping to return to the programmed cues. Media is local to the session and must be reloaded separately.

**Live** has cue pads, GO, group faders, solo and a second-window cue monitor. Immediate, next beat and next bar are available for manual launches. Tap a queued pad again to cancel. Manual launches hold the look without seeking the track. **Follow** returns to the timeline. MIDI is opt-in while the Live view is open. Notes starting at 36 select cues. CC 7 controls master. CC 20–25 follow the six group roles in fixture tree order.

### Follow an external clock

For an audio timecode line, choose **Live → LTC input**. Match the device, channel, frame rate and show start, then choose **Follow LTC**. Studio reads forward and reverse linear timecode. Closing the panel leaves it running. **Stop LTC** releases the input. The [Timecode Studio guide](docs/timecode-studio.md) covers WAV inspection, export, trim and signal loss.

For [MIDI Time Code](https://midi.org/midi-time-code), choose **Live → MIDI input**, select the port and check the show start in elapsed seconds. **Follow timecode** reads complete forward quarter-frame sequences at 24, 25, 29.97 drop-frame or 30 fps. Position updates arrive once every two frames. The [MIDI guide](docs/midi-input.md) covers optional Full Frame locate and the separate lighting GO preview.

Both clocks drive cue changes, fades and effects. Local music pauses. Choose a separate live music input beforehand for audio response. Losing the clock holds the last confirmed position, but live sound can still change levels. **GO** holds a manual cue. **Follow** resumes at the incoming position. Leaving Live releases the input. Test the show start, signal loss and manual overrides in Preview before connecting hardware.

### Keyboard shortcuts

| Key | Action |
| --- | --- |
| Space | Play or pause |
| Left / right | Previous or next cue |
| B | Blackout or restore outside text editing |
| T | Tap tempo |
| A | Open Song arc |
| E | Open effects timeline |
| P | Open shared palettes |
| L | Open set list |
| Shift+Enter | GO song in a live set. Starts the ready standby song immediately. |
| F | Expand or restore viewport |
| Ctrl+Z / Ctrl+Y | Undo / redo while disconnected |
| Ctrl+S | Export show |
| ? | Quick guide |

Blackout keeps the clock running. Disconnect explicitly before closing the tab. Keep the desk visible during playback because browsers may throttle background animation.

### Preview an external desk

Run the local launcher at `http://127.0.0.1:5191`. With lighting outputs disconnected, match the desk patch and start the optional receiver in another terminal. Substitute the receiving computer's lighting-network address and the desk's address.

```text
python scripts/console_input.py --protocol artnet --interface PC_IPV4 --source DESK_IPV4
python scripts/console_input.py --protocol sacn --interface PC_IPV4 --source DESK_IPV4
```

Choose one protocol. **Preview → Preview an external console → Start preview** opens a read-only view. The receiver accepts unicast from one configured IPv4 sender. Use `--start-universe` to remap the first incoming universe. The default is 0 for Art-Net or 1 for sACN. Up to 4,096 mapped universes are accepted. The browser polls a local endpoint on port 5194. Missing or expired data goes dark after at most 2.5 seconds of recorded age. Fixture mute, master, group levels and solo still apply. The visual blackout affects Studio alone. Press **Esc** to exit and stop the receiver separately with **Ctrl+C**.

The commands above accept ordinary ArtDmx and unsynchronized, non-preview sACN data with start code zero. See [console input](docs/console-input.md) for multicast joins, per-address priority, source merging, sync and direct USB Pro input. Incoming frames stay in preview. Use [Protocol checks](docs/control-coverage.md#lighting-protocol-audit) to inspect discovery reports and clock labels, or start the [OSC and PosiStageNet monitor](docs/show-control.md) separately.

## Output paths

To split or mirror a patch across controllers, open **Live prep → Universe routing**. The [festival network study](https://eric-rolph.github.io/open-ambilight/?show=routes) maps 58 occupied universes to five example nodes. [Review and export the routes](docs/show-network.md) separately from your show. Use `--studio-routes routes.json` with `--studio-dmx` in place of the single-target flags below.

Use the optional [DMX source address](docs/show-network.md) to bind Art-Net and sACN sender sockets to a chosen local IPv4 address. Check actual routing on the rehearsal network.

[Manual haze and fog](docs/manual-atmosphere.md) is an optional local bridge function for one supported machine on an exclusive universe. It requires a separate operator hold. Atmospheric clips, lasers, plumes, flame and other effects on the visual timeline never activate equipment.

- **Strip output** samples the rig in sheet order across the physical count. Studio uses the existing MSI and ASUS HID drivers (up to 240 pixels), direct WLED (up to 256 with matching controller count), serial and strip bridge (up to 1,000). It uses available Classic calibration defaults on the same origin. The estimated strip current limit is separate from the patch's rated watts.
- **Patched DMX** uses a local bridge with a single writer. Select an unused port if another companion is running. The original companion process must be restarted with the updated code or left alone while a separate process uses a different port. Use the appropriate controller destination only after reviewing the patch. Example command shapes follow.

```text
python bridge.py --port 8091 --studio-dmx --artnet-ip CONTROLLER_IP
python bridge.py --port 8091 --studio-dmx --sacn-ip CONTROLLER_IP
```

Set the Studio bridge address to `http://127.0.0.1:8091` for these examples. The addressed route accepts local clients only. The bridge's existing companion surfaces retain their existing network behavior. The [Art-Net](https://art-net.org.uk/art-net-specification/) and [sACN](https://tsp.esta.org/tsp/documents/docs/ANSI_E1-31-2018.pdf) routes map U1 to their configured start universe, defaulting to 0 and 1 respectively. If both protocols are configured, they carry the same patch. No per-fixture destination routing is implied by imported target labels.

| Generic profile | Channels |
| --- | --- |
| RGB | Red, green, blue |
| RGBW | Red, green, blue, extracted white |
| Dimmer | Maximum RGB component |
| Head | Pan coarse/fine, tilt coarse/fine, dimmer, red, green, blue |

The generic head maps pan over ±180° and tilt over ±90°. Verify personality and travel against the real device. Custom modes require explicit channel review before each connection. Confirm every fixed value and the behavior of each slot at zero. A blackout requests zero light levels while retaining the last transmitted position. The bridge also sends dark frames on explicit disconnection or about 2.5 seconds without desk input. No browser process can guarantee a physical blackout if hardware, software or the link fails.

## GPU stage and frame test

Open the [festival finale](https://eric-rolph.github.io/open-ambilight/?show=festival&at=101). Drag on **3D stage** to orbit, use **Front view** to pick a camera and press **F** to expand the stage. The badge at lower right opens rendering controls and shows the frame rate during playback. Exposure, haze density, bloom, floor reflection strength and render quality are local preview settings. They leave cue values, mapping and hardware output unchanged.

**Adaptive · 60 fps** adjusts the resolution and the number of samples inside each beam as frame times change. It can reduce quality under sustained load and retry higher quality after stable playback. **Performance** skips the floor reflection pass. **High** and **Cinema** hold a fixed quality budget for judging looks. The panel reports the actual scene and light buffer sizes. Select **Canvas 2D** for compatibility or use **Reset** to retry GPU rendering. Plot, Pixels and the single-strip magnifier stay in 2D.

The GPU path combines WebGL 2 rasterization and shader ray tracing. It intersects view rays with finite cones and integrates light through moving haze up to the nearest visible surface. Wide washes feather into one another. The surface finish affects the reflected colour, while the air in front keeps the beam colour. Spots, battens and simulated lasers share the same moving haze. Returning to the same timeline position restores its drift.

Compare [Sydney's quiet wash](https://eric-rolph.github.io/open-ambilight/?show=sydney-house&at=89.03) with [the aerial look](https://eric-rolph.github.io/open-ambilight/?show=sydney-house&at=57). To check just the focus on the deck, turn off atmospheric haze and reduce reflections. Restore haze to judge the shafts. The new Sydney house and touring templates focus the pods on staggered marks across the playing area. Existing saved projects retain their programmed angles and cue levels.

Light paths check the deck and up to six simplified solid shadow casters. The stock booth and two speaker arrays occupy three slots only on sets that contain them. Remaining slots use the largest unrotated boxes and panels above the deck by volume. Other objects still occlude the camera but do not cast these shadows. The reflective deck traces a single bounce through the on-screen depth buffer. Off-camera objects can be missing from reflections. Fixtures use illustrative lens geometry and gobo masks. This preview cannot predict measured lux, glare limits or long-throw performance. It does not simulate full global illumination. Large rigs use sampled diodes with a maximum of 65,536 visible samples across the patch.

### Check a computer before rehearsal

1. Open the [400-fixture frame test](https://eric-rolph.github.io/open-ambilight/?show=festival&at=100&bench=1) in a foreground tab. It uses a separate example autosave and starts in Preview. Keep the window size steady. With reduced motion enabled, press **Play**, then open the rendering badge and choose **Test 10 seconds**.
2. Allow about five seconds of warmup and ten seconds of playback. Check the reported backend and quality. The frame rate measures browser stage submissions. The 95th percentile shows the frame interval that 95% of samples met or beat. A 60 Hz display gives roughly 16.7 ms per frame. Check for slower frames even if the average looks good.
3. Choose **Save result** to download JSON with the window size, pixel ratio, sampled render sizes, frame counts, median, 95th and 99th percentile, and worst interval in milliseconds. The file counts frames over 16.8 ms in `overBudget` and over 20 ms in `late`. Repeat with your show, screen size, cameras and audio source. The test cannot measure display scanout or device latency. Performance on a physical M1 MacBook Pro still needs verification.
4. For a repeatable Chrome check after building, run `python scripts/smoke_gpu.py --viewport 1280x800 --dpr 2 --min-fps 60`. The script checks two shows, two cues per show and repeated venue loads on a temporary loopback server. It requires Chrome and Python Playwright. Optionally run `python -m playwright install webkit` and use `--browser webkit` to test that browser engine on the current machine. Use `--screenshots work/stage` for comparison images. A simulated pixel ratio does not reproduce another computer's GPU.

On a Windows PC with two graphics adapters and an AMD Vulkan driver, add `--amd-vulkan` to the Chrome check to filter drivers in the test process. Confirm the printed device ID belongs to the intended GPU. The check fails if the renderer does not identify itself as AMD Vulkan. This leaves normal browser profiles and system graphics preferences unchanged.

For visual regression checks, run `python scripts/smoke_illumination.py` to exercise the GPU effects, filters, fog, blackout and replay in isolation. Run `python scripts/smoke_stage_light.py http://127.0.0.1:5284/` with a Studio preview at that address to measure striping and false shadows in the Sydney frame at 1:29.03. Both checks need Chrome and Python Playwright. The second also needs Pillow.

## Scope and checks

With the production build on port 5191, use `python scripts/smoke_tour.py` and `python scripts/smoke_tour_set.py` to test saved maps, mobile layouts, set-wide edits, file analysis and undo. These scripts use muted, isolated Chrome.

With the production build served locally on port 5191, run `python scripts/smoke_library.py` for the palette editor. This checks both rig sizes, named commands, independent previews, linked focus, override and undo, playback stacks, phone layout and ZIP recovery. It uses a fresh Chrome session without hardware.

Run `python scripts/smoke_production.py` against the local production build at port 5191 to exercise package recovery, FX placement, clip edits and CAD exchange in an isolated Chrome session.

The show format permits 8,192 fixtures, 250,000 pixels, 512 cues and 24 layers per cue. Addressed output allows 4,096 occupied universes subject to the protocol's address range. The preview uses projected geometry and sampled LEDs. The engine computes spatial indices for all pixels and uses 512-sample effect tables. The desk is a single-writer system with a read-only operator window. It does not provide calibrated photometry, redundant consoles, multi-user editing, video genlock or reverse MIDI quarter-frame chase. Measure timing on the target hardware.

Use `npm run build` to build Studio, `npm test` for TypeScript tests, `python -m unittest discover -s tests` for bridge and local companion checks, and `npm run bench:studio` for the CPU-only benchmark. With the built app running locally, Chrome and Python Playwright installed, `python scripts/smoke_desk.py http://127.0.0.1:5191/` exercises a browser and a temporary loopback bridge with both UDP sockets replaced by in-memory sinks. It also checks simulated MIDI notes and timecode. The benchmark includes music analysis, rendering and DMX packing. It excludes browser painting and hardware transmission.

For a music regression test, run `python scripts/smoke_music.py` with Chrome and Python Playwright installed. It creates a temporary 128 BPM signal and plays it in a separate headless tab, checks the live bass return, then scans the entire file and verifies both drops. It uses an isolated browser and a local copy of the production build.

Run `python scripts/launch_studio.py` to serve the built app locally or `npm run dev -- --host 127.0.0.1` to work on the TypeScript sources.
