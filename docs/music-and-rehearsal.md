# Music analysis and virtual rig rehearsal

## Compare performances

[Open the Nightfall stem mix](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=stems&at=15.2) and enable the speaker. The first release lands near 0:30.2. Watch the perimeter bring in the future color while the backing layers withdraw. The bass line and drum accents have separate controls. **Audio source** switches lighting versions at the current position. Each version has its own save. The demo includes flashing light effects.

The packaged study is derived from the public stereo MP3. Studio uses HTDemucs estimates of drums, bass, vocals and other instruments. All-In-One analyzes meter and section labels. Nightfall keeps its fitted downbeats and authored cues. For other files Studio retains the browser's cue times, uses the isolated drum and accompaniment attacks, and looks for a rhythm return near a learned chorus boundary. A chorus label alone does not trigger a release. The estimates can include bleed, inaccurate section labels or missed entrances.

## Analyze a file

1. Choose **Music file**. The browser can generate an initial score without a model connection.
2. In the local launcher, select **Separate instruments** for a recording from 5 seconds to 15 minutes, mono or stereo, up to 160 MiB. A WAV works well. The first run downloads model weights. Local inference can take several minutes. **Stop scoring** abandons a result. The local process may continue until it finishes or times out.
3. Choose **Concert** and set **Look ahead** to four or eight bars. **Off** disables anticipation while keeping the separated parts. Choosing **Musical accents → Off** disables both. **Subtle** keeps lighter upper accents. Follow **Pickup** and **Space** layers across cues. **Keep cues** makes the generated choreography editable.
4. **Save analysis** downloads a portable `.music.json`. On GitHub Pages, open the same music file and choose **Open analysis**. Studio verifies the recording hash and duration, so an edited or re-encoded song needs new analysis. Keep this file separately to regenerate a score. Saved cues can play without the neural models.

Separation only runs on a recording the user selects. The launcher sends its bytes to the dedicated loopback process on port 5197. Temporary audio, stems and spectra are removed after processing. The study contains a recording hash, time series, beat positions and labels. Treat it as private metadata. An optional text-model request can include a short section summary with the brief. The audio is never sent to the language model. A live microphone or desktop feed cannot reveal future sections of an unknown recording.

## Install optional music components

The main app and virtual rig run without Python music dependencies. For local separation, use Python 3.11–3.13 and install a suitable [PyTorch build](https://pytorch.org/get-started/locally/) inside `.music-env`. A GPU is optional. In PowerShell, from the repository root, a basic installation uses

```powershell
python -m venv .music-env
.music-env\Scripts\python.exe -m pip install -r scripts/music-requirements.txt
npm run build
python scripts/launch_studio.py --director
```

For command-line use, run `.music-env\Scripts\python.exe scripts/music_study.py song.wav`. The output defaults to `song.music.json` and an existing file is never replaced. The launcher can also use an interpreter with the dependencies already installed.

The analysis uses [All-In-One inference](https://github.com/openmirlab/all-in-one-infer), [Demucs inference](https://github.com/openmirlab/demucs-infer) and the [Harmonix checkpoints](https://huggingface.co/taejunkim/allinone). These are separate downloads. See the [All-In-One research](https://arxiv.org/abs/2307.16425) for how the structural model combines separated audio and long-range context.

## Test a timeline without equipment

Open the project menu, search for **Show check**, then choose **Rehearse virtual rig**. Close the dialog to cancel. The worker plays a copy of the timeline, including recorded executor takes, through the independent player and the DMX encoder at 40 samples per second. It compares the returned color and motor positions with the player's physical output map. It avoids the visualizer's audience-only positions. It does not open an output session.

- **Signal** identifies measured Nightfall data, an attached recording spectrum, the original Nightfall synth or clock-only operation. A clock-only test cannot evaluate responses to live audio.
- **Differences** report the first affected time and largest discrepancy per fixture. The color tolerance is two 8-bit steps. Pan, tilt and zoom checks allow the precision of the assigned channels. The receiver also compares stationary tracked wheel slots. See [tracking verification](tracking-verification.md). Intensity-only devices reproduce brightness in neutral white. Check the manufacturer profile and physical mode separately.
- **Blackout** probes each cue, repeating a dark-start probe once the cue emits light. Review residual light and changed motor slots. The burst-loss scenario holds the previous look for the first three frames at a change and counts differing slot samples. This is one receiver behavior assumption.
- **Timing** measures local render, encode and comparison cycles. Inspect the 99th percentile and cycles above the 25 ms budget. A low result cannot establish real network or device latency.

### Repeat the wire test

Use new output names. The optional binary file contains one length-prefixed Studio frame per tick and can be large. The ten-second stress test cycles through the installed touring modes across 399 devices plus a 100,000-pixel strip. The report gives the resulting universe count. An arbitrary `show.json` uses a clock unless it matches the packaged recording. For receiver faults, musical markers and packet comparisons, see the [touring rig lab](touring-lab.md).

```powershell
npx jiti scripts/rehearse_rig.ts nightfall report.json nightfall.oad
python scripts/check_wire.py nightfall.oad --output wire.json
npx jiti scripts/rehearse_rig.ts stress stress.json stress.oad
python scripts/check_wire.py stress.oad --output stress-wire.json
```

The Python test runs the real bridge with in-memory destinations and a simulated clock. It parses ArtDmx and sACN independently, compares all 512 slots, checks sequence wrap, tests delayed and incomplete input, forces session expiry, and verifies dark and termination packets. No packets go onto the network.

Physical motors, device firmware, measured light output, actual network congestion, safety equipment, operator-triggered GO sequences and special effects need separate validation. These reports document the rehearsal only.
