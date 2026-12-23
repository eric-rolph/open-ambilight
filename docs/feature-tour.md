# Feature tour

Guided things to try in Open Ambilight Studio, followed by what each part can do. Every example opens in the hosted app, with nothing to install. For the operator handbook, read [STUDIO.md](../STUDIO.md). For a short overview, go back to the [README](../README.md).

> **The concert and video-wall demos contain flashing lights and simulated lasers.**

- [Start with Nightfall](#start-with-nightfall)
- [Guided rehearsals](#guided-rehearsals)
- [Stage and fixtures](#stage-and-fixtures)
- [Cues and music](#cues-and-music)
- [Playing the show](#playing-the-show)
- [Assistants](#assistants)
- [Video wall](#video-wall)
- [Followspot](#followspot)
- [Patching, file exchange and output](#patching-file-exchange-and-output)

## Start with Nightfall

The homepage opens [Nightfall · Showcase](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=showcase) on a fresh visit. The main audio control identifies Showcase.

- **Play it.** Play the full 3:02 recording from the front or switch to **Concert camera**. The four releases at 0:30, 1:00, 2:00 and 2:30 have different beam arrangements.
- **Study a moment.** Use **Highlights** for an eight-beat lead-in or **Inspect** to pause on a cue.
- **Edit it.** Change the paths and release keyframes in [Assistant → Motion & focus](show-assistant.md#edit-a-motion-phrase-or-focus-path) and the apron in Pixel design.
- **Keep your work.** If the homepage previously held an older Nightfall festival mix, **Resume saved show** opens that project and **Back to Studio** returns to Showcase. Use **Audio source → Nightfall · Showcase** for a separate copy.
- **Compare the earlier version.** [Touring](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=touring) retains the previous arrangement.

[Inside Nightfall](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=showcase&panel=guide) compares four design choices on the same beat. Open it from the song title or **Practice shows**. Try **Compare 02:21 → Loop the wall** to see the video backdrop and programmed LED wall in motion. Pause and choose **Open B here** to edit the right-hand version. The [demo guide](concert-demos.md#inside-nightfall) covers seat views, fixture modes and older saved versions.

### Change it in plain words

Open [Nightfall](https://eric-rolph.github.io/open-ambilight/) and press Ctrl/Cmd+K for **Assistant**. Type “Make the first drop glacier blue with 70% motion” and choose **Preview**. Follow up with “Make it 20% dimmer”. Compare the result with **Original** and edit each step. The local launcher also lets you [choose which controls AI can change](show-assistant.md#direct-the-lights).

### Find your way around

Press **/** or open **Tools** to find a song input, pin a favorite editor, jump to `Cue 7` or `Fixture 400`, or look up an exchange format. Press **Shift+W** on desktop to save a layout for an editing view. Search for **second screen** to open the read-only cue monitor, or type a project filename such as `festival.vwx` to see the files needed for a return from another application. The [navigation guide](studio-navigation.md) has more.

## Guided rehearsals

### Perform and design

- **[Perform a gesture on Nightfall](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=redrocks&panel=signals&at=42).** In **Signals**, arm **Record**, press **Play** and drag on the pad. Use **Keys** to overdub, punch in or compare an **AI refine** edit. **AI design** lets you lock existing routes and audition changes with simulated sensors. [Rehearse a design, morph between looks or wire a node graph](signals.md). [Receive or publish local graphics](gpu-sharing.md) in Wall Studio.
- **[Watch from row 36 at Red Rocks](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=redrocks&row=36&seat=94&eye=standing&crowd=seated&at=32).** Use **Seats** to compare views from 70 modeled rows, then open **Set** to move a touring truss with its lights. [Explore the six venue layouts and modeling assumptions](venue-studies.md).
- **[Play Counterpoint](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=counterpoint).** The full song with an editable 8,192-LED wall. In **Assistant → Pixel design**, select a cue and try **Orbit** or **Reverse**. [Direct a wall or strip](show-assistant.md#pixel-design) with the same controls used by the local AI.
- **[Play Three Voices](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=voices).** It adds 48 backline strips and 32 ambient strips to the wall score. In **Assistant → Pixel design**, select the backline at cue 7 and Shift-click cue 10. Try **Reverse** and compare the passage with **Original**. The wall and ambient lights keep their own settings.

### Check a show before it leaves your desk

- **[Open Nightfall’s touring patch](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=touring&panel=modes).** Switch between 101 and 93 universes, change an individual bank and download the channel audit. [Inspect the seven banks and repeat the offline rehearsal](nightfall-touring.md). Saved projects keep their existing patch.
- **[Check what reaches the rig](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=redrocks&panel=coverage).** Open **Live prep → Control coverage** for the simulated laser cues, actual fixture mappings and protocol support. [Read the production comparison and audience safety notes](control-coverage.md).
- **[Inspect the uphill audience](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=redrocks&panel=audience).** In **Live prep → Audience review**, compare the mix position with the estimated 70 rows, add crew and performer areas, and prepare a [specialist brief](audience-review.md). **Virtual geometry cannot determine exposure or authorize a show.**
- **[Test clocks and cues](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=redrocks&panel=coverage&tab=protocols).** Inspect a [device inventory](rig-discovery.md), or rehearse [synchronized Art-Net and sACN](dmx-transport.md). The [console preview](console-input.md) and [OSC and PosiStageNet monitor](show-control.md) run locally. See [which protocols are implemented and how to verify them](control-coverage.md#lighting-protocol-audit).
- **[Move the show to another rig](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=voices&panel=transfer&at=31).** Opens cue 7 in **Rig transfer → Pixels**. Choose **Recover missing tracks** to put the wall score on the Arena’s center strips. Try **Single strip · 120 pixels** to audition one track at a time. [Read the routing guide](rig-transfer.md#route-the-pixel-score).
- **[Check a proposed edit](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=voices&panel=output&at=32).** Opens **Assistant → Output check** with a warmer backline and an unintended change to the footlights. Inspect the 12 fixtures outside Backline, try without step 2 and check the fade into the next cue. [See what the comparison measures](show-assistant.md#output-check).

### Other shows to open

- [Who Else Did You Tell](https://eric-rolph.github.io/open-ambilight/?show=who-else), a second full performance
- [120-pixel strip](https://eric-rolph.github.io/open-ambilight/?show=strip&at=99), a small rig
- [Wall Club Edit (62 shots)](https://eric-rolph.github.io/open-ambilight/walls.html?cut=club&view=stage&at=31), in Wall Studio
- [Red Rocks Studies](red-rocks.md), rigs based on touring inventories
- [400-Fixture Frame Test](https://eric-rolph.github.io/open-ambilight/?show=festival&at=100&bench=1), to see how your computer copes

## Stage and fixtures

- **Volumetric beams and lasers.** Hybrid WebGL 2 rasterization and shader ray tracing intersects view rays with finite fixture cones through moving haze. It renders continuous laser surfaces, bloom and single-bounce deck reflections. It targets 60 fps via **Adaptive** quality scaling, with automatic Canvas 2D fallback.
- **Large-scale and touring rigs.** There are 28 starter templates, counting the empty venue. They range from single 96/120-LED desk strips to a 400-fixture outdoor festival stage (`Nightfall`, 3:02.720, 32 editable cues, timed concert cameras) and a 200,000-pixel wall stress rig.
- **Red Rocks production studies.** Editable rigs translate real touring inventories: [Linear Waves](https://eric-rolph.github.io/open-ambilight/?show=waves&at=41) (120× GLP X4 Bar 20 + 12× JDC1), [Sandstone](https://eric-rolph.github.io/open-ambilight/?show=sandstone&at=44) (88× Ayrton Rivale), and [Profile Texture](https://eric-rolph.github.io/open-ambilight/?show=breakup&at=24) (32× Vari-Lite VL3600).
- **3D set, scenery and effects.** Build stages, attach fixtures to movable trusses and positions, import OBJ, ASCII DXF, GLB and embedded glTF meshes, and score a 10-effect multitrack visual timeline ([Sky bloom](https://eric-rolph.github.io/open-ambilight/?show=effects&at=41)).

## Cues and music

- **Show Director and Song Arc (`A`).** Scans local audio files in a browser worker (up to 2 hours / 90 section boundaries) or follows live PC, tab, microphone or Spotify Desktop audio to draft layered cues. Draw brightness, width and movement curves across the song and compare **Original** with **Draft** before applying ([Song arc demo](https://eric-rolph.github.io/open-ambilight/?show=arc&cue=9)).
- **[Cue programmer](programmer.md).** Stores 3D fixture groups, scoped presets and step loops in linked cue lines. [Try Nightfall](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=redrocks&panel=programmer), compare your draft, then send an approved show revision to a [rehearsal station](rehearsal-room.md).
- **[Equipment and score](equipment-and-score.md).** Connects enabled fixture controls to an editable [production score](https://eric-rolph.github.io/open-ambilight/?show=equipment&tab=score) for lighting, procedural pixels, tracked optics and virtual effects. [Direct by example](equipment-and-score.md#direct-a-show-by-example), [teach a reusable artist profile](equipment-and-score.md#reuse-a-look-across-songs), compare at the same musical instant and carry a direction file between rigs. Inspect [fixture modes](https://eric-rolph.github.io/open-ambilight/?show=equipment), draw [virtual laser paths](https://eric-rolph.github.io/open-ambilight/?show=projection&at=24), or [rehearse network interruptions](show-network.md#rehearse-source-loss-and-inspect-a-capture).
- **[Programming sources](programming-sources.md).** Shows who last changed a cue, layer or playback step. Keep selected controls during regeneration and inspect conflicts before replacing a score.
- **[Cue tracking](cue-tracking.md).** Traces level, color, pan, tilt, zoom, preview gobos, mapped gobo wheels and individual emitters. Program one cue, protect a range from AI edits or hand off attributes between [independent playbacks](live-playbacks.md#track-individual-attributes). Try the [Nightfall tracking rehearsal](https://eric-rolph.github.io/open-ambilight/?show=tracking&cue=2).
- **Split cue timing (`I`), move in black and motor rehearsal.** Program 5 shared timing lanes, 6 group windows, 12 individual fixture controls and multipart cues. Prepare fixtures silently with early, late or referenced [Move in Black](https://eric-rolph.github.io/open-ambilight/?show=marks&cue=4) marks. Audit simulated pan/tilt arrival times before downbeats ([Motor rehearsal](https://eric-rolph.github.io/open-ambilight/?show=motors)).
- **Shared palettes (`P`), cue balance (`M`) and rig transfer.** Link color, movement, intensity, beam, framing, group and focus palettes across cues and playbacks ([Palette study](https://eric-rolph.github.io/open-ambilight/?show=palettes&at=45.3)). Rebalance looks by position or fixture family. Clone shows across visiting rigs ([88 → 400 fixture transfer](https://eric-rolph.github.io/open-ambilight/?show=tour)).
- **Lyrics (`V`), focus paths and Reference Studio.** Use LRC, SRT, WebVTT and plain-text lyrics for phrase-linked cues. Draw [3D crossing paths](https://eric-rolph.github.io/open-ambilight/?show=paths) or turn local video into cue drafts with [Reference Studio](https://eric-rolph.github.io/open-ambilight/?show=reference&study=cabin) ([42-frame review](https://eric-rolph.github.io/open-ambilight/reference-review.html)).

## Playing the show

- **[Playback monitor](playback-monitor.md).** Runs a detached show clock, stage preview and 512-slot DMX inspector. Try [400 fixtures](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=redrocks&panel=workerDesk) or [120 pixels](https://eric-rolph.github.io/open-ambilight/?show=strip&panel=workerDesk). See [offline setup](offline-studio.md), [local files and recovery](show-files.md) and [direct USB Pro](usb-pro.md).
- **Cue stacks, live playbacks and set lists (`L`).** Run manual GO, follow-after-fade, beat or audio-hit triggers with a second-window Cue Monitor ([Curtain call](https://eric-rolph.github.io/open-ambilight/?show=stack)). Use 64 programmable playback slots across an eight-page live desk ([Live desk](https://eric-rolph.github.io/open-ambilight/?show=desk&at=41)). Sequence multi-song sets with standby transitions ([Set list](https://eric-rolph.github.io/open-ambilight/?show=setlist&at=45.3)).
- **Timecode Studio (`Y`).** Align cues, FX clips and recorded playbacks to frame markers. Inspect or export LTC WAV tracks, chase live forward/reverse LTC audio, follow forward MIDI Time Code (24 / 25 / 29.97 DF / 30 fps), or rehearse Art-Net 4 ArtTimeCode ([Timecode demo](https://eric-rolph.github.io/open-ambilight/?show=sync&cue=9)).
- **Independent Show Player (`.oap`).** Export a timeline or GO stack to a standalone Node.js 22+ dual-renderer player with explicit review hashing (`reviewSha256`), a loopback ArtTimeCode practice kit (`?show=clock`) and a local journal. Lighting keeps running even if the browser closes. See the [player guide](independent-player.md).

## Assistants

- **Show Assistant (`Ctrl+K`).** Revise rigs, layers and timing with editable commands or local and cloud models. [Compare versions at the same beat](show-assistant.md#compare-versions-at-the-same-beat), resume a draft after reload or transfer the versions to another computer.
- **[Explain output](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=showcase&panel=explain&at=31&fixture=1&attr=indexedGobo).** Traces a cue, playback or individual emitter to its simulated channel values. [Inspect a peak](show-assistant.md#explain-output) or try a cue-only correction before applying.
- **[Artist profiles](show-assistant.md#artist-profiles).** Preview selected controls from a saved profile or the built-in Nightfall Orchid example. Compare the two stages at the same beat. In a paired session, [limit proposals to the reviewed changes](studio-mcp.md#limit-a-paired-proposal).
- **[Local MCP server](studio-mcp.md).** Lets an assistant inspect the rig, [reuse approved artist preferences](studio-mcp.md#reuse-artist-preferences), draft alternate looks, [edit pixels and optics together](show-assistant.md#pixels-and-optics), [rehearse a recorded performance](studio-mcp.md#rehearse-the-recorded-take), compare simulated channels and rendered frames, and return editable versions for your review. [Link an open Studio tab](studio-mcp.md#link-an-open-studio-tab) to share your current work and compare incoming proposals without exchanging files.
- **Test a change on your cue.** [Audition colors](show-assistant.md#audition-colors) tries a warmer, cooler, richer or softer look. [Balance cues](show-assistant.md#balance-cues) adjusts the results from multiple camera angles. [Compare modes](show-assistant.md#compare-fixture-modes) checks a replacement against the patch and programming, then shows both versions of the stage. [Fixture optics](show-assistant.md#fixture-optics) compares editable gobos, prisms and simulated wheel channels on a single fixture or a range.

## Video wall

[Wall Studio](https://eric-rolph.github.io/open-ambilight/walls.html) is a preview only. It never drives physical equipment directly. Read the [guide](wall-studio.md).

- **Simulated 16 × 8 cabinet wall.** Preview a `1,792 × 896` video wall flat or inside the 3D concert stage alongside synchronized simulated lasers.
- **Music-led local Director.** Drafts video decision lists from local audio (or precomputed HTDemucs/Harmonix stem studies) using **Concert**, **Cinematic** or **Club** briefs. Pin looks to protect them, redraft or retry unpinned shots, and flip between **A · Previous** and **B · Draft** at the exact same playhead.
- **Live source deck and flash cues.** Load up to 6 local images/videos, CORS-enabled HTTPS/HLS (`.m3u8`) streams, camera or screen capture (plus embedded YouTube reference playback). Audition silently and **Take** now, on the next beat or next bar across **Script**, **Live** and **Record** modes. Edit beat-synced wall flashes (*Photographers*, *Split banks*, *Iris*, *Shutter sweep*, *Strobe bars*, *Pixel burst*).
- **Portable exchange.** Save native `open-ambilight/walls-2` JSON scores (keeping media paths and URLs out of exports) or export 30 fps non-drop CMX-style EDL cut lists (validated with OpenTimelineIO).

## Followspot

The [Followspot Desk](https://eric-rolph.github.io/open-ambilight/follow.html) keeps a light on performers. Read the [guide](followspot.md).

- **On-device vision tracking.** Uses MediaPipe Pose Landmarker in a browser worker (up to 6 performers; video frames never leave the device) with 4-corner deck perspective calibration.
- **Operator-guided coverage.** Switch between **Solo**, **Group** and **Split** pools, adjust beam diameter and height, and **Take by hand** at any moment. Record performer crossings into Studio Focus Paths, or output position data to external desks via the standalone Python 3.11+ OSC relay (`scripts/follow_osc.py`).

## Patching, file exchange and output

### Patch and paperwork

**Patch Studio (`U`) and Show Exchange** support manufacturer **GDTF** and **Open Fixture Library** drafts, [MVR scenery previews and position updates](production-exchange.md#mvr-import-checks), **OpenTimelineIO** effects timelines, fixture/cue/circuit CSV schedules and printable booth paperwork. See the [Vectorworks, grandMA3 and Augment3d comparison](console-study.md) for measured results and limitations.

### Exchange with other software

- **[File exchange](file-exchange.md).** Reviews changes to patches, positions and cue timing across MVR, ETC Eos and Augment3d, QLC+, SVG, Ableton Live, [REAPER](reaper-exchange.md) and xLights. [Try Nightfall with 400 fixtures](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=redrocks&panel=exchange&at=42).
- **Fixtures and drawings.** The [fixture inspector](fixture-inspection.md) previews GDTF geometry, saves posed models and drafts editable cue focus changes. [CAD revision](mvr-interoperability.md#spotlight-return) keeps show programming when a verified plot returns. [3D fixture plots](fixture-plot-3d.md) move mounts through Blender and return selected XYZ edits for review. [USITT ASCII](usitt-exchange.md) supports conventional dimmer patches and cues.
- **[Review Nightfall intensities](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=redrocks&panel=exchange&view=levels&at=61).** Compares three [Eos CSV looks](eos-levels.md) on 400 fixtures, transfers selected channels to one cue and returns edits in a CSV copy. [Paired grandMA3 XML](ma-objects.md) reviews sequence labels and Goto timing together. Both are offline exchange workflows.
- **[Rehearse a music edit](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=redrocks&panel=exchange&view=timing&at=42).** Review shifts across [cues and effects](timing-review.md), edit them in Assistant and check [MIDI markers in Max 9](midi-exchange.md). Return [grandMA3 object XML](ma-objects.md) and [Eos cue metadata](eos-targets.md) using copies of desk exports.
- **[Plan video calls on Nightfall](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=redrocks&panel=exchange&video=plan&at=42).** Match columns to cues, lock manual calls and exchange a CSV with a video operator. [Resolume deck labels](resolume.md), [grandMA2 layer positions](ma2-exchange.md) and [Max signal mappings](max-exchange.md) each have a separate, bounded exchange workflow.
- **[FSEQ rehearsal](fseq-rehearsal.md).** Renders the lighting timeline, reopens xLights and Falcon Player data, compares channel values and captures editable cues.
- **Video edits.** [Wall Studio](wall-interchange.md) exchanges OTIO and CMX 3600 video edits.

### Real equipment

Read [production readiness](production-readiness.md) before you connect anything.

- **DMX over the network.** Transmit reviewed multi-universe patches via `bridge.py --studio-dmx` over **Art-Net 4** (UDP 6454) and **sACN / E1.31** (UDP 5568) with multi-node universe routing and mirroring.
- **Input.** Preview an incoming external Art-Net/sACN console read-only (`scripts/console_input.py`), or accept MIDI (Notes, CC, MTC, MSC) and OSC.
- **LED strips.** Drive them via WLED, DDP, Web Serial (`Adalight`/`TPM2` with [`firmware/open_ambilight_universal.ino`](../firmware/open_ambilight_universal.ino)) and WebHID (`MSI`/`ASUS`).
