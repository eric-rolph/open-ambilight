# Open Ambilight Studio 6

[Watch the Nightfall showcase in 1080p](https://eric-rolph.github.io/open-ambilight/showcase.html) · 3 min 3 sec · English captions · Contains flashing lights

[![Watch Nightfall, a 400-fixture Open Ambilight lighting and video showcase](public/film/nightfall.jpg)](https://eric-rolph.github.io/open-ambilight/showcase.html)

**Production lighting design, WebGL 2 volumetric 3D pre-visualization, video wall direction, camera followspot tracking, and local show control — running in the browser and Node.js with no cloud account required.**

[![Build & Deploy](https://github.com/eric-rolph/open-ambilight/actions/workflows/deploy.yml/badge.svg)](https://github.com/eric-rolph/open-ambilight/actions/workflows/deploy.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![TypeScript](https://img.shields.io/badge/TypeScript-7.x-3178C6.svg)](https://www.typescriptlang.org/)
[![Vite](https://img.shields.io/badge/Vite-8.x-646CFF.svg)](https://vitejs.dev/)
[![WebGL 2](https://img.shields.io/badge/Renderer-WebGL%202-00c2ff.svg)](STUDIO.md#gpu-stage-and-frame-test)
[![Protocols](https://img.shields.io/badge/Control-DMX%20%C2%B7%20Art--Net%204%20%C2%B7%20sACN-10b981.svg)](docs/show-network.md)
[![Exchange](https://img.shields.io/badge/Exchange-GDTF%20%C2%B7%20MVR%20%C2%B7%20OTIO-a855f7.svg)](docs/production-exchange.md)

[Live Studio](https://eric-rolph.github.io/open-ambilight/) · [Wall Studio](https://eric-rolph.github.io/open-ambilight/walls.html) · [Followspot Desk](https://eric-rolph.github.io/open-ambilight/follow.html) · [Independent Player](https://eric-rolph.github.io/open-ambilight/Open-Ambilight-Player.zip) · [Looking for Classic? → open-ambilight-classic](https://github.com/eric-rolph/open-ambilight-classic)

---

[Find your way around Studio](docs/studio-navigation.md). Press **/** or open **Tools** to find a song input, pin a favorite editor, jump to `Cue 7` or `Fixture 400`, or look up an exchange format.

Press **Shift+W** on desktop to save a layout for an editing view. Search for **second screen** to open the read-only cue monitor, or type a project filename such as `festival.vwx` to see the files needed for a return from another application.

The homepage opens [Nightfall · Showcase](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=showcase) on a fresh visit. The main audio control identifies Showcase. If the homepage previously held an older Nightfall festival mix, **Resume saved show** opens that project and **Back to Studio** returns to Showcase. Use **Audio source → Nightfall · Showcase** for a separate copy. Play the full 3:02 recording from the front or switch to **Concert camera**. The four releases at 0:30, 1:00, 2:00 and 2:30 have different beam arrangements. Use **Highlights** for an eight-beat lead-in or **Inspect** to pause on a cue. Edit the paths and release keyframes in [Assistant → Motion & focus](docs/show-assistant.md#edit-a-motion-phrase-or-focus-path) and the apron in Pixel design. [Touring](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=touring) retains the previous arrangement.

[Inside Nightfall](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=showcase&panel=guide) compares four design choices on the same beat. Open it from the song title or **Practice shows**. Try **Compare 02:21 → Loop the wall** to see the video backdrop and programmed LED wall in motion. Pause and choose **Open B here** to edit the right-hand version. The [demo guide](docs/concert-demos.md#inside-nightfall) covers seat views, fixture modes and older saved versions.

Try [Nightfall](https://eric-rolph.github.io/open-ambilight/) with **Assistant** (Ctrl/Cmd+K). Type “Make the first drop glacier blue with 70% motion” and choose **Preview**. Follow up with “Make it 20% dimmer”. Compare the result with **Original** and edit each step. The local launcher also lets you [choose which controls AI can change](docs/show-assistant.md#direct-the-lights).

[Perform a gesture on Nightfall](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=redrocks&panel=signals&at=42). In **Signals**, arm **Record**, press **Play** and drag on the pad. Use **Keys** to overdub, punch in or compare an **AI refine** edit. **AI design** lets you lock existing routes and audition changes with simulated sensors. [Rehearse a design, morph between looks or wire a node graph](docs/signals.md). [Receive or publish local graphics](docs/gpu-sharing.md) in Wall Studio.

[Watch Nightfall from row 36 at Red Rocks](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=redrocks&row=36&seat=94&eye=standing&crowd=seated&at=32). Use **Seats** to compare views from 70 modeled rows, then open **Set** to move a touring truss with its lights. [Explore the six venue layouts and modeling assumptions](docs/venue-studies.md).

[Open Nightfall’s touring patch](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=touring&panel=modes). Switch between 101 and 93 universes, change an individual bank and download the channel audit. [Inspect the seven banks and repeat the offline rehearsal](docs/nightfall-touring.md). Saved projects keep their existing patch.

[Check what reaches the rig](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=redrocks&panel=coverage). Open **Live prep → Control coverage** for the simulated laser cues, actual fixture mappings and protocol support. [Read the production comparison and audience safety notes](docs/control-coverage.md).

[Inspect the uphill audience](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=redrocks&panel=audience). In **Live prep → Audience review**, compare the mix position with the estimated 70 rows, add crew and performer areas, and prepare a [specialist brief](docs/audience-review.md). Virtual geometry cannot determine exposure or authorize a show.

[Test clocks and cues](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=redrocks&panel=coverage&tab=protocols), inspect a [device inventory](docs/rig-discovery.md), or rehearse [synchronized Art-Net and sACN](docs/dmx-transport.md). The [console preview](docs/console-input.md) and [OSC and PosiStageNet monitor](docs/show-control.md) run locally. See [which protocols are implemented and how to verify them](docs/control-coverage.md#lighting-protocol-audit).

Play [Nightfall · Counterpoint](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=counterpoint) for the full song with an editable 8,192-LED wall. In **Assistant → Pixel design**, select a cue and try **Orbit** or **Reverse**. [Direct a wall or strip](docs/show-assistant.md#pixel-design) with the same controls used by the local AI.

[Nightfall · Three Voices](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=voices) adds 48 backline strips and 32 ambient strips to the wall score. In **Assistant → Pixel design**, select the backline at cue 7 and Shift-click cue 10. Try **Reverse** and compare the passage with **Original**. The wall and ambient lights keep their own settings.

[Move the show to another rig](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=voices&panel=transfer&at=31) opens cue 7 in **Rig transfer → Pixels**. Choose **Recover missing tracks** to put the wall score on the Arena’s center strips. Try **Single strip · 120 pixels** to audition one track at a time. [Read the routing guide](docs/rig-transfer.md#route-the-pixel-score).

[Check a proposed edit](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=voices&panel=output&at=32) opens **Assistant → Output check** with a warmer backline and an unintended change to the footlights. Inspect the 12 fixtures outside Backline, try without step 2 and check the fade into the next cue. [See what the comparison measures](docs/show-assistant.md#output-check).

## Workspaces at a Glance

| Workspace | Launch | What It Does |
| --- | --- | --- |
| **Show Studio** | [Open live](https://eric-rolph.github.io/open-ambilight/) | 3D stage pre-vis, layered cue programming, fixture patching, live playback desk, timecode sync & paperwork |
| **Wall Studio** | [Open live](https://eric-rolph.github.io/open-ambilight/walls.html) | 16 × 8 cabinet video wall, music-led local Director cuts, A/B audition, 6-slot source deck & 30 fps EDL exchange |
| **Followspot Desk** | [Web preview](https://eric-rolph.github.io/open-ambilight/follow.html) · [Python 3.11+ ZIP](https://eric-rolph.github.io/open-ambilight/Open-Ambilight-Followspot.zip) | On-device MediaPipe pose tracking, 4-corner deck calibration, Solo/Group/Split coverage, manual takeover & local OSC relay |
| **Independent Show Player** | [Node.js 22+ ZIP](https://eric-rolph.github.io/open-ambilight/Open-Ambilight-Player.zip) | Detached dual-renderer timeline and GO-stack playback (`.oap`) with ArtTimeCode chase that keeps running when the browser closes |
| **Operator kit** | [Python 3.11+ ZIP](https://eric-rolph.github.io/open-ambilight/Open-Ambilight-Operator.zip) | Extract, then run `python scripts/operator_view.py`. Includes Studio, a practice inventory for [RDM review](docs/rdm-management.md), [console observation](docs/console-session.md), [receive-only IDN preview](docs/idn-preview.md) and the independent player archive. |
| **Local AI Director** | `python scripts/launch_studio.py --director` | Optional loopback LM Studio / multi-provider assistant, Windows Spotify Desktop audio meter & local stem analysis |

> **Interactive rehearsals (zero install):** [Play Nightfall (400 fixtures)](https://eric-rolph.github.io/open-ambilight/) · [Who Else Did You Tell](https://eric-rolph.github.io/open-ambilight/?show=who-else) · [120-pixel strip](https://eric-rolph.github.io/open-ambilight/?show=strip&at=99) · [Wall Club Edit (62 shots)](https://eric-rolph.github.io/open-ambilight/walls.html?cut=club&view=stage&at=31) · [Red Rocks Studies](docs/red-rocks.md) · [400-Fixture Frame Test](https://eric-rolph.github.io/open-ambilight/?show=festival&at=100&bench=1) *(Note: concert and video-wall demos contain flashing lights and simulated lasers.)*

---

## Core Production Capabilities

### 3D Stage & WebGL 2 Volumetric Pre-Vis
- **Real-Time Volumetric Beams & Lasers:** Hybrid WebGL 2 rasterization and shader ray tracing intersects view rays with finite fixture cones through moving haze, renders continuous laser surfaces, bloom, single-bounce deck reflections, and targets 60 fps via **Adaptive** quality scaling (with automatic Canvas 2D fallback).
- **Large-scale and touring rigs** include 23 starter templates ranging from single 96/120-LED desk strips to a 400-fixture outdoor festival stage (`Nightfall`, 3:02.720, 32 editable cues, timed concert cameras) and a 200,000-pixel wall stress rig.
- **Red Rocks Production Studies:** Editable rigs translating real touring inventories — [Linear Waves](https://eric-rolph.github.io/open-ambilight/?show=waves&at=41) (120× GLP X4 Bar 20 + 12× JDC1), [Sandstone](https://eric-rolph.github.io/open-ambilight/?show=sandstone&at=44) (88× Ayrton Rivale), and [Profile Texture](https://eric-rolph.github.io/open-ambilight/?show=breakup&at=24) (32× Vari-Lite VL3600).
- **3D Set, Scenery & Multitrack FX:** Build stages, attach fixtures to movable trusses/positions, import OBJ, ASCII DXF, GLB, and embedded glTF meshes, and score a 10-effect multitrack visual timeline ([Sky bloom](https://eric-rolph.github.io/open-ambilight/?show=effects&at=41)).

### Programming, Cues & Musical Direction
- **[Playback monitor](docs/playback-monitor.md)** runs a detached show clock, stage preview and 512-slot DMX inspector. Try [400 fixtures](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=redrocks&panel=workerDesk) or [120 pixels](https://eric-rolph.github.io/open-ambilight/?show=strip&panel=workerDesk). See [offline setup](docs/offline-studio.md), [local files and recovery](docs/show-files.md) and [direct USB Pro](docs/usb-pro.md).
- **[Cue programmer](docs/programmer.md)** stores 3D fixture groups, scoped presets and step loops in linked cue lines. [Try Nightfall](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=redrocks&panel=programmer), compare your draft, then send an approved show revision to a [rehearsal station](docs/rehearsal-room.md).
- **[Equipment & score](docs/equipment-and-score.md)** connects enabled fixture controls to an editable [production score](https://eric-rolph.github.io/open-ambilight/?show=equipment&tab=score) for lighting, procedural pixels, tracked optics and virtual effects. [Direct by example](docs/equipment-and-score.md#direct-a-show-by-example), [teach a reusable artist profile](docs/equipment-and-score.md#reuse-a-look-across-songs), compare at the same musical instant and carry a direction file between rigs. Inspect [fixture modes](https://eric-rolph.github.io/open-ambilight/?show=equipment), draw [virtual laser paths](https://eric-rolph.github.io/open-ambilight/?show=projection&at=24), or [rehearse network interruptions](docs/show-network.md#rehearse-source-loss-and-inspect-a-capture).
- **[Programming sources](docs/programming-sources.md)** shows who last changed a cue, layer or playback step. Keep selected controls during regeneration and inspect conflicts before replacing a score.
- **[Cue tracking](docs/cue-tracking.md)** traces level, color, pan, tilt, zoom, preview gobos, mapped gobo wheels and individual emitters. Program one cue, protect a range from AI edits or hand off attributes between [independent playbacks](docs/live-playbacks.md#track-individual-attributes). Try the [Nightfall tracking rehearsal](https://eric-rolph.github.io/open-ambilight/?show=tracking&cue=2).
- **Show Director & Song Arc (`A`):** Scans local audio files in a browser worker (up to 2 hours / 90 section boundaries) or follows live PC/tab/mic/Spotify Desktop audio to draft layered cues. Draw brightness, width, and movement curves across the song and compare **Original** vs. **Draft** before applying ([Song arc demo](https://eric-rolph.github.io/open-ambilight/?show=arc&cue=9)).
- **Timecode Studio (`Y`):** Align cues, FX clips, and recorded playbacks to frame markers, inspect or export LTC WAV tracks, chase live forward/reverse LTC audio, follow forward MIDI Time Code (24 / 25 / 29.97 DF / 30 fps), or rehearse Art-Net 4 ArtTimeCode ([Timecode demo](https://eric-rolph.github.io/open-ambilight/?show=sync&cue=9)).
- **Split Cue Timing (`I`), Move-in-Black & Motor Rehearsal:** Program 5 shared timing lanes, 6 group windows, 12 individual fixture controls, and multipart cues; prepare fixtures silently with early, late, or referenced [Move in Black](https://eric-rolph.github.io/open-ambilight/?show=marks&cue=4) marks; audit simulated pan/tilt arrival times before downbeats ([Motor rehearsal](https://eric-rolph.github.io/open-ambilight/?show=motors)).
- **Cue Stacks, Live Playbacks & Set Lists (`L`):** Run manual GO, follow-after-fade, beat, or audio-hit triggers with a second-window Cue Monitor ([Curtain call](https://eric-rolph.github.io/open-ambilight/?show=stack)); busk 64 programmable playback slots across a 5-page live desk ([Live desk](https://eric-rolph.github.io/open-ambilight/?show=desk&at=41)); sequence multi-song sets with standby transitions ([Set list](https://eric-rolph.github.io/open-ambilight/?show=setlist&at=45.3)).
- **Shared Palettes (`P`), Cue Balance (`M`) & Rig Transfer:** Link color, movement, intensity, beam, framing, group, and focus palettes across cues and playbacks ([Palette study](https://eric-rolph.github.io/open-ambilight/?show=palettes&at=45.3)); rebalance looks by position or fixture family; clone shows across visiting rigs ([88 → 400 fixture transfer](https://eric-rolph.github.io/open-ambilight/?show=tour)).
- **Lyrics (`V`), Focus Paths & Reference Studio** support LRC, SRT, WebVTT and plain-text lyrics for phrase-linked cues. Draw [3D crossing paths](https://eric-rolph.github.io/open-ambilight/?show=paths) or turn local video into cue drafts with [Reference Studio](https://eric-rolph.github.io/open-ambilight/?show=reference&study=cabin) ([42-frame review](https://eric-rolph.github.io/open-ambilight/reference-review.html)).
- **[Explain output](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=showcase&panel=explain&at=31&fixture=1&attr=indexedGobo)** traces a cue, playback or individual emitter to its simulated channel values. [Inspect a peak](docs/show-assistant.md#explain-output) or try a cue-only correction before applying.
- **[Artist profiles](docs/show-assistant.md#artist-profiles)** lets you preview selected controls from a saved profile or the built-in Nightfall Orchid example. Compare the two stages at the same beat. In a paired session, [limit proposals to the reviewed changes](docs/studio-mcp.md#limit-a-paired-proposal).
- **[Local MCP server](docs/studio-mcp.md)** lets an assistant inspect the rig, [reuse approved artist preferences](docs/studio-mcp.md#reuse-artist-preferences), draft alternate looks, [edit pixels and optics together](docs/show-assistant.md#pixels-and-optics), [rehearse a recorded performance](docs/studio-mcp.md#rehearse-the-recorded-take), compare simulated channels and rendered frames, and return editable versions for your review. [Link an open Studio tab](docs/studio-mcp.md#link-an-open-studio-tab) to share your current work and compare incoming proposals without exchanging files. Use [Audition colors](docs/show-assistant.md#audition-colors) to test a warmer, cooler, richer or softer look on your cue. Use [Balance cues](docs/show-assistant.md#balance-cues) to adjust the results from multiple camera angles. [Compare modes](docs/show-assistant.md#compare-fixture-modes) checks a replacement against the patch and programming, then shows both versions of the stage. [Fixture optics](docs/show-assistant.md#fixture-optics) compares editable gobos, prisms and simulated wheel channels on a single fixture or a range.
- **Show Assistant (`Ctrl+K`)** lets you revise rigs, layers and timing with editable commands or local and cloud models. [Compare versions at the same beat](docs/show-assistant.md#compare-versions-at-the-same-beat), resume a draft after reload or transfer the versions to another computer.

### Video Wall Studio (`walls.html`)
- **Simulated 16 × 8 Cabinet Wall:** Preview a `1,792 × 896` video wall flat or inside the 3D concert stage alongside synchronized simulated lasers (preview-only; never drives physical equipment directly).
- **Music-Led Local Director:** Drafts video decision lists from local audio (or precomputed HTDemucs/Harmonix stem studies) using **Concert**, **Cinematic**, or **Club** briefs. Pin looks to protect them, redraft or retry unpinned shots, and flip between **A · Previous** and **B · Draft** at the exact same playhead.
- **Live Source Deck & Flash Cues:** Load up to 6 local images/videos, CORS-enabled HTTPS/HLS (`.m3u8`) streams, camera, or screen capture (plus embedded YouTube reference playback); audition silently and **Take** now, on the next beat, or next bar across **Script**, **Live**, and **Record** modes. Edit beat-synced wall flashes (*Photographers*, *Split banks*, *Iris*, *Shutter sweep*, *Strobe bars*, *Pixel burst*).
- **Portable Exchange:** Save native `open-ambilight/walls-2` JSON scores (keeping media paths and URLs out of exports) or export 30 fps non-drop CMX-style EDL cut lists (validated with OpenTimelineIO).

### Followspot & Camera Tracking (`follow.html`)
- **On-Device Vision Tracking:** Uses MediaPipe Pose Landmarker in a browser worker (up to 6 performers; video frames never leave the device) with 4-corner deck perspective calibration.
- **Operator-Guided Coverage:** Switch between **Solo**, **Group**, and **Split** pools, adjust beam diameter and height, **Take by hand** at any moment, record performer crossings into Studio Focus Paths, or output position data to external desks via the standalone Python 3.11+ OSC relay (`scripts/follow_osc.py`).

### Industry Standards, Patching & Hardware Output
- [**Review Nightfall intensities**](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=redrocks&panel=exchange&view=levels&at=61) compares three [Eos CSV looks](docs/eos-levels.md) on 400 fixtures, transfers selected channels to one cue and returns edits in a CSV copy. [Paired grandMA3 XML](docs/ma-objects.md) reviews sequence labels and Goto timing together. Both are offline exchange workflows.
- [**3D fixture plots**](docs/fixture-plot-3d.md) move mounts through Blender and return selected XYZ edits for review. [**FSEQ rehearsal**](docs/fseq-rehearsal.md) renders the lighting timeline, reopens xLights and Falcon Player data, compares channel values and captures editable cues.
- [**File exchange**](docs/file-exchange.md) reviews changes to patches, positions and cue timing across MVR, ETC Eos and Augment3d, QLC+, SVG, Ableton Live, [REAPER](docs/reaper-exchange.md) and xLights. The [fixture inspector](docs/fixture-inspection.md) previews GDTF geometry, saves posed models and drafts editable cue focus changes. [CAD revision](docs/mvr-interoperability.md#spotlight-return) keeps show programming when a verified plot returns. [USITT ASCII](docs/usitt-exchange.md) supports conventional dimmer patches and cues. [Try Nightfall with 400 fixtures](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=redrocks&panel=exchange&at=42). [Wall Studio](docs/wall-interchange.md) exchanges OTIO and CMX 3600 video edits.
- [**Rehearse a music edit**](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=redrocks&panel=exchange&view=timing&at=42). Review shifts across [cues and effects](docs/timing-review.md), edit them in Assistant and check [MIDI markers in Max 9](docs/midi-exchange.md). Return [grandMA3 object XML](docs/ma-objects.md) and [Eos cue metadata](docs/eos-targets.md) using copies of desk exports.
- [**Plan video calls on Nightfall**](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=redrocks&panel=exchange&video=plan&at=42). Match columns to cues, lock manual calls and exchange a CSV with a video operator. [Resolume deck labels](docs/resolume.md), [grandMA2 layer positions](docs/ma2-exchange.md) and [Max signal mappings](docs/max-exchange.md) each have a separate, bounded exchange workflow.
- **Patch Studio (`U`) and Show Exchange** support manufacturer **GDTF** and **Open Fixture Library** drafts, [MVR scenery previews and position updates](docs/production-exchange.md#mvr-import-checks), **OpenTimelineIO** effects timelines, fixture/cue/circuit CSV schedules and printable booth paperwork. See the [Vectorworks, grandMA3 and Augment3d comparison](docs/console-study.md) for measured results and limitations.
- **DMX, Art-Net 4, sACN & Strip Output:** Transmit reviewed multi-universe patches via `bridge.py --studio-dmx` over **Art-Net 4** (UDP 6454) and **sACN / E1.31** (UDP 5568) with multi-node universe routing and mirroring, preview an incoming external Art-Net/sACN console read-only (`scripts/console_input.py`), accept MIDI (Notes, CC, MTC, MSC) and OSC, or drive LED strips via WLED, DDP, Web Serial (`Adalight`/`TPM2` with [`firmware/open_ambilight_universal.ino`](./firmware/open_ambilight_universal.ino)), and WebHID (`MSI`/`ASUS`).
- **Independent Show Player (`.oap`):** Export a timeline or GO stack to a standalone Node.js 22+ dual-renderer player with explicit review hashing (`reviewSha256`), loopback ArtTimeCode practice kit (`?show=clock`), and local journal — keeping lighting running even if the browser closes.

> **Format ceilings & production scope:** Studio validates up to **8,192 fixtures**, **250,000 pixels**, **512 cues**, **24 layers/cue**, and **4,096 occupied universes**. Today, Studio is built for lighting design, music studies, cue programming, rig transfer, and rehearsal (and smaller verified installations); keep a commissioned console and proven failover path in primary control on touring or theatrical performances. See [WORKFLOWS.md](./WORKFLOWS.md) and [docs/production-readiness.md](./docs/production-readiness.md) for detailed limits and acceptance checks.

---

## Quick Start

### 1. Hosted Web App (Zero Install)
Open **[https://eric-rolph.github.io/open-ambilight/](https://eric-rolph.github.io/open-ambilight/)** in a modern Chromium browser (Chrome or Edge recommended for WebGL 2, WebMIDI, Web Serial, and WebHID). Studio starts safely in **Preview** mode with all hardware outputs disconnected.

### 2. Local Studio Launcher
Build once and run the loopback Studio workspace (`http://127.0.0.1:5191/`) with local instrument analysis and zero automatic lighting output:

```bash
git clone https://github.com/eric-rolph/open-ambilight.git
cd open-ambilight
npm ci
npm run build
python scripts/launch_studio.py
```

For source development with hot reload:

```bash
npm run dev -- --host 127.0.0.1
```

### 3. Local AI Director & Spotify Desktop (Windows)
Start Studio with the local AI Director companion (`127.0.0.1:5193`), optional LM Studio auto-start (`127.0.0.1:1234`), and on-demand Windows Spotify Desktop process audio capture:

```bash
python scripts/launch_studio.py --director
```

Configure local (LM Studio, Ollama) or cloud providers and fallback rules inside **AI Director → AI connections** ([setup guide](docs/ai-connections.md)).

### 4. Independent Player & DMX Bridge
Run a detached rehearsal or reviewed Art-Net/sACN output on Node.js 22+ and Python 3.11+:

```bash
# Start the local Independent Player desk (http://127.0.0.1:5194/)
npm run player -- --open

# Or start the local Art-Net / sACN DMX bridge for reviewed patches
python bridge.py --port 8091 --studio-dmx --artnet-ip CONTROLLER_IP
python bridge.py --port 8091 --studio-dmx --sacn-ip CONTROLLER_IP
```

---

## Documentation Map

Start with **[STUDIO.md](./STUDIO.md)** (complete operator handbook) and **[WORKFLOWS.md](./WORKFLOWS.md)** (production pipeline comparison & acceptance checks), or jump directly to a topic:

| Area | Guides |
| --- | --- |
| **Design, Stage & Fixtures** | [Stage Geometry & Positions](docs/stage-geometry.md) · [Patch Studio](docs/patch-studio.md) · [Touring Fixtures](docs/touring-fixtures.md) · [VL3600 Profile](docs/vl3600.md) · [Red Rocks Studies](docs/red-rocks.md) · [Rig Transfer](docs/rig-transfer.md) · [Circuit Schedule](docs/circuit-book.md) |
| **Programming & Music** | [Song Arc](docs/song-arc.md) · [Cue Timing & Parts](docs/cue-timing.md) · [Move in Black](docs/move-in-black.md) · [Choreography](docs/choreography.md) · [Cue Balance](docs/cue-balance.md) · [Shared Palettes](docs/shared-palettes.md) · [Focus Paths](docs/focus-paths.md) · [Effects Timeline](docs/effects-timeline.md) · [Lyrics](docs/lyrics.md) · [Reference Studio](docs/reference-studio.md) · [Music & Rehearsal](docs/music-and-rehearsal.md) |
| **AI & Assistants** | [Show Assistant (`Ctrl+K`)](docs/show-assistant.md) · [AI Connections & Privacy](docs/ai-connections.md) · [Concert Demos & MP4 Render](docs/concert-demos.md) |
| **Live Control & Timecode** | [Cue Stack](docs/cue-stack.md) · [Live Playbacks](docs/live-playbacks.md) · [Set Lists](docs/set-lists.md) · [Timecode Studio (LTC/MTC)](docs/timecode-studio.md) · [MIDI Input](docs/midi-input.md) · [Independent Player (.oap)](docs/independent-player.md) · [Rehearsal Diff](docs/rehearsal-diff.md) |
| **Video Wall & Followspot** | [Wall Studio](docs/wall-studio.md) · [Followspot Tracking](docs/followspot.md) · [Followspot OSC Relay](docs/follow-osc.md) |
| **Exchange, Network & Scope** | [Production Exchange (MVR/OTIO/ZIP)](docs/production-exchange.md) · [Show Network & Universe Routing](docs/show-network.md) · [Manual Atmosphere (Haze/Fog)](docs/manual-atmosphere.md) · [Production Readiness](docs/production-readiness.md) |

---

## Looking for the home LED strip controller?

The consumer desktop & home LED strip controller — featuring zero-install **WS2812B / SK6812 USB Adalight** control, **MSI (`JARGB_V2`) & ASUS Aura** motherboard WebHID ARGB, **screen edge lighting**, **multi-zone strip painter**, **3D holiday home designer**, and the **43-scene library** — now lives in its own dedicated repository:

- **Repository:** **[eric-rolph/open-ambilight-classic](https://github.com/eric-rolph/open-ambilight-classic)**
- **Live Web App:** **[https://eric-rolph.github.io/open-ambilight-classic/](https://eric-rolph.github.io/open-ambilight-classic/)**

Existing bookmarks to `classic.html` redirect automatically (preserving query parameters and hashes). You can also import saved Classic backups into Studio 6 via **Open show** or **Bring in Classic stage**.

---

## Testing & Verification

```bash
npm test                                   # Vitest unit & integration suites
node --test scripts/test_player_host.mjs   # Independent player continuity checks
npm run build                              # TypeScript check + Vite bundle + Player ZIP
python scripts/package_follow.py           # Package standalone Followspot ZIP
python -m unittest discover -s tests       # Python bridge, DMX, AI & plan tests
```

---

## License

Open Ambilight is independently developed. Names of external products identify workflows and interoperability limits. No affiliation, endorsement or certification is claimed.

Project code is distributed under the [MIT License](./LICENSE). See the [bundled software notices](https://eric-rolph.github.io/open-ambilight/third-party-notices.txt) and [independent design and interoperability guide](docs/independent-design.md). Check sharing rights separately for imported models, profiles, show data and media.

ETC · [Trademark and patent info: etcconnect.com/IP](https://www.etcconnect.com/IP/)
