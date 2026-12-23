# Open Ambilight Studio 6

Design a concert or theatre lighting show in your browser. Place the lights, program them to music and watch the result on a 3D stage. No cloud account is required.

**Only want to light an LED strip at home, behind a monitor or inside a PC?** Use [Open Ambilight Classic](https://github.com/eric-rolph/open-ambilight-classic) instead ([open Classic](https://eric-rolph.github.io/open-ambilight-classic/)).

> [!WARNING]
> The film and the concert and video-wall demos contain flashing lights and simulated lasers. Studio opens on one of them. If your system is set to reduced motion, it starts paused.

**[Open Studio](https://eric-rolph.github.io/open-ambilight/)** · **[Watch the film](https://eric-rolph.github.io/open-ambilight/showcase.html)** (3 min 3 sec, 1080p, English captions)

[![Title frame of the Nightfall film: a simulated concert stage between red rock walls, with amber and blue beams crossing in front of a video screen](public/film/nightfall.jpg)](https://eric-rolph.github.io/open-ambilight/showcase.html)

*Nightfall, the demo show: 400 simulated fixtures and 32 cues.*

## Try it

1. [Open Studio](https://eric-rolph.github.io/open-ambilight/) in a modern Chromium browser. Chrome or Edge is recommended for the 3D stage, MIDI and USB devices. Studio starts in **Preview**, with all hardware outputs disconnected.
2. Choose **Play from start** to hear the song and watch the show.
3. Press **Ctrl+K** (or **Cmd+K**) to open **Assistant**. Type “Make the first drop glacier blue with 70% motion” and choose **Preview**.
4. Switch between **Original** and **Proposed**. Then try “Make it 20% dimmer”.

Press **/** at any time to find a tool. The [navigation guide](docs/studio-navigation.md) shows how to build your first look.

Other places to start:

| Try this | What you get |
| --- | --- |
| [Red Rocks, row 36](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=redrocks&row=36&seat=94&eye=standing&crowd=seated&at=32) | The show from a seat in the audience |
| [One LED strip](https://eric-rolph.github.io/open-ambilight/?show=strip&at=99) | A small rig with 120 pixels |
| [Inside Nightfall](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=showcase&panel=guide) | Four design choices compared on the same beat |
| [Who Else Did You Tell](https://eric-rolph.github.io/open-ambilight/?show=who-else) | A second full performance |
| [Frame test](https://eric-rolph.github.io/open-ambilight/?show=festival&at=100&bench=1) | How your computer copes with 400 fixtures |

The [feature tour](docs/feature-tour.md) has many more, with steps to follow.

## Workspaces at a glance

| Workspace | What it does |
| --- | --- |
| **[Show Studio](https://eric-rolph.github.io/open-ambilight/)** | 3D stage preview, cue programming, fixture patching, live playback desk, timecode sync and paperwork |
| **[Wall Studio](https://eric-rolph.github.io/open-ambilight/walls.html)** | Cut pictures to music for a simulated 16 × 8 cabinet video wall. Six sources and 30 fps EDL exchange |
| **[Followspot Desk](https://eric-rolph.github.io/open-ambilight/follow.html)** | Follow performers with a camera. Tracking runs on your device, and you can take over by hand. Also as a [download for Python 3.11+](https://eric-rolph.github.io/open-ambilight/Open-Ambilight-Followspot.zip) |
| **[Independent Show Player](https://eric-rolph.github.io/open-ambilight/Open-Ambilight-Player.zip)** (ZIP) | Play a saved show (`.oap`) that keeps running when the browser closes. Needs Node.js 22+ |
| **[Operator kit](https://eric-rolph.github.io/open-ambilight/Open-Ambilight-Operator.zip)** (ZIP) | Studio, a practice inventory for [RDM review](docs/rdm-management.md), [console observation](docs/console-session.md), [receive-only IDN preview](docs/idn-preview.md) and the player archive. Needs Python 3.11+. Extract, then run `python scripts/operator_view.py` |
| **[Local AI Director](#add-the-ai-director-and-spotify-desktop-windows)** | Optional AI drafting with local or cloud models, a Windows Spotify Desktop audio meter and local stem analysis. Runs from your own copy |

## What it can do

| Job | In Studio | Read |
| --- | --- | --- |
| **Build a stage** | 28 starter templates, from one LED strip to a 400-fixture festival. Import scenery and fixture data | [Stage geometry](docs/stage-geometry.md), [Patch Studio](docs/patch-studio.md) |
| **Light a song** | Scan a music file or follow live audio, get a draft, then shape it by hand | [Song arc](docs/song-arc.md) |
| **Program cues** | Timing, tracking, palettes, movement and effects | [Cue timing](docs/cue-timing.md), [Cue programmer](docs/programmer.md) |
| **Ask an assistant** | Preview each proposal against the original before you apply it | [Show assistant](docs/show-assistant.md), [MCP server](docs/studio-mcp.md) |
| **Call a show** | Cue stacks, 64 playback slots, set lists and LTC, MTC or ArtTimeCode sync | [Cue stack](docs/cue-stack.md), [Timecode Studio](docs/timecode-studio.md) |
| **Swap files** | GDTF, MVR, OpenTimelineIO, ETC Eos, grandMA, QLC+, REAPER, xLights and more, each with its own limits | [File exchange](docs/file-exchange.md) |
| **Send light** | Art-Net 4, sACN, WLED, DDP, USB serial and motherboard LED headers | [Show network](docs/show-network.md), [Output paths](STUDIO.md#output-paths) |

## Before you use real equipment

> [!CAUTION]
> Studio is for lighting design, music studies, cue programming, rig transfer and rehearsal, and for smaller verified installations. On touring or theatrical performances, keep a commissioned console and a proven failover path in primary control.

- **Blackout is not guaranteed.** No browser process can guarantee a physical blackout if hardware, software or the link fails. Keep an independent way to cut the output.
- **Laser, flame and fog clips on the timeline are simulated.** They never activate equipment. Virtual geometry cannot determine laser exposure or authorize a show. See [audience review](docs/audience-review.md). [Manual haze and fog](docs/manual-atmosphere.md) is a separate function that needs an operator to hold it on.
- **Check every fixture first.** Compare its mode, address and movement with the real device before you connect.
- **The size limits are not performance promises.** Studio accepts up to 8,192 fixtures, 250,000 pixels, 512 cues, 24 layers per cue and 4,096 occupied universes.

[Production readiness](docs/production-readiness.md) and [WORKFLOWS.md](WORKFLOWS.md) list detailed limits and acceptance checks.

## Run it on your own computer

The hosted app needs no installation. Run a local copy for AI models, Spotify Desktop capture and network lighting output. You need Git, Node.js 22+ and Python 3.11+.

```bash
git clone https://github.com/eric-rolph/open-ambilight.git
cd open-ambilight
npm ci
npm run build
python scripts/launch_studio.py
```

Studio opens at `http://127.0.0.1:5191/` with local instrument analysis and no automatic lighting output. The hosted site loads Cloudflare Web Analytics. Local copies don't.

### Add the AI Director and Spotify Desktop (Windows)

```bash
python scripts/launch_studio.py --director
```

This starts the AI companion (`127.0.0.1:5193`) and can capture Spotify Desktop audio on demand, once you have [built the Windows helper](STUDIO.md#spotify-desktop-on-windows). If LM Studio is installed, it can start that too (`127.0.0.1:1234`). Choose LM Studio, Ollama or a cloud provider, and set fallback rules, in **AI Director → AI connections**. A cloud provider receives the requests you send to it. See the [setup guide](docs/ai-connections.md).

### Run the player or the DMX bridge

```bash
# Independent Player desk at http://127.0.0.1:5194/
npm run player -- --open

# Art-Net or sACN bridge, for patches you have reviewed
python bridge.py --port 8091 --studio-dmx --artnet-ip CONTROLLER_IP
python bridge.py --port 8091 --studio-dmx --sacn-ip CONTROLLER_IP
```

## Documentation

Start with **[STUDIO.md](STUDIO.md)**, the operator handbook, or the **[feature tour](docs/feature-tour.md)**. [WORKFLOWS.md](WORKFLOWS.md) compares production workflows.

| Area | Guides |
| --- | --- |
| **Design, stage and fixtures** | [Stage geometry and positions](docs/stage-geometry.md) · [Patch Studio](docs/patch-studio.md) · [Touring fixtures](docs/touring-fixtures.md) · [VL3600 profile](docs/vl3600.md) · [Red Rocks studies](docs/red-rocks.md) · [Rig transfer](docs/rig-transfer.md) · [Circuit schedule](docs/circuit-book.md) |
| **Programming and music** | [Song arc](docs/song-arc.md) · [Cue timing and parts](docs/cue-timing.md) · [Move in black](docs/move-in-black.md) · [Choreography](docs/choreography.md) · [Cue balance](docs/cue-balance.md) · [Shared palettes](docs/shared-palettes.md) · [Focus paths](docs/focus-paths.md) · [Effects timeline](docs/effects-timeline.md) · [Lyrics](docs/lyrics.md) · [Reference Studio](docs/reference-studio.md) · [Music and rehearsal](docs/music-and-rehearsal.md) |
| **AI and assistants** | [Show assistant](docs/show-assistant.md) · [AI connections and privacy](docs/ai-connections.md) · [Concert demos and MP4 render](docs/concert-demos.md) |
| **Live control and timecode** | [Cue stack](docs/cue-stack.md) · [Live playbacks](docs/live-playbacks.md) · [Set lists](docs/set-lists.md) · [Timecode Studio (LTC/MTC)](docs/timecode-studio.md) · [MIDI input](docs/midi-input.md) · [Independent player (.oap)](docs/independent-player.md) · [Rehearsal diff](docs/rehearsal-diff.md) |
| **Video wall and followspot** | [Wall Studio](docs/wall-studio.md) · [Followspot tracking](docs/followspot.md) · [Followspot OSC relay](docs/follow-osc.md) |
| **Exchange, network and scope** | [Production exchange (MVR/OTIO/ZIP)](docs/production-exchange.md) · [Show network and universe routing](docs/show-network.md) · [Manual atmosphere (haze/fog)](docs/manual-atmosphere.md) · [Production readiness](docs/production-readiness.md) |

## Looking for the home LED strip controller?

It now has its own repository: **[Open Ambilight Classic](https://github.com/eric-rolph/open-ambilight-classic)** ([open the app](https://eric-rolph.github.io/open-ambilight-classic/)). Classic controls WS2812B and SK6812 strips over USB (Adalight), MSI (`JARGB_V2`) and ASUS Aura motherboard LEDs, and screen edge lighting. It also has a multi-zone strip painter, a 3D home designer and 43 scenes.

Existing bookmarks to `classic.html` redirect automatically (preserving query parameters and hashes). You can also import saved Classic backups into Studio 6 via **Open show** or **Bring in Classic stage**.

## Development

[![Build & Deploy](https://github.com/eric-rolph/open-ambilight/actions/workflows/deploy.yml/badge.svg)](https://github.com/eric-rolph/open-ambilight/actions/workflows/deploy.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![TypeScript](https://img.shields.io/badge/TypeScript-7.x-3178C6.svg)](https://www.typescriptlang.org/)
[![Vite](https://img.shields.io/badge/Vite-8.x-646CFF.svg)](https://vitejs.dev/)
[![WebGL 2](https://img.shields.io/badge/Renderer-WebGL%202-00c2ff.svg)](STUDIO.md#gpu-stage-and-frame-test)
[![Protocols](https://img.shields.io/badge/Control-DMX%20%C2%B7%20Art--Net%204%20%C2%B7%20sACN-10b981.svg)](docs/show-network.md)
[![Exchange](https://img.shields.io/badge/Exchange-GDTF%20%C2%B7%20MVR%20%C2%B7%20OTIO-a855f7.svg)](docs/production-exchange.md)

```bash
npm run dev -- --host 127.0.0.1            # Work on the source with hot reload
npm test                                   # Vitest unit and integration suites
node --test scripts/test_player_host.mjs   # Independent player continuity checks
npm run build                              # TypeScript check + Vite bundle + Player ZIP
python scripts/package_follow.py           # Package standalone Followspot ZIP
python -m unittest discover -s tests       # Python bridge, DMX, AI & plan tests
```

## License

Project code is distributed under the [MIT License](./LICENSE). See the [bundled software notices](https://eric-rolph.github.io/open-ambilight/third-party-notices.txt) and [independent design and interoperability guide](docs/independent-design.md). Check sharing rights separately for imported models, profiles, show data and media.

Open Ambilight is independently developed. Names of external products identify workflows and interoperability limits. No affiliation, endorsement or certification is claimed.

ETC · [Trademark and patent info: etcconnect.com/IP](https://www.etcconnect.com/IP/)
