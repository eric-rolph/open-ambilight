# Concert demos

Open the audio menu in Studio or choose a demo from the Show menu. Each link uses its own browser save. Export a production ZIP before you move your edits to another machine.

1. [Nightfall](https://eric-rolph.github.io/open-ambilight/?show=nightfall) plays the extended 3:02.720 recording on the 400-fixture concert rig. Click the speaker to join the show at its current position. With reduced motion enabled, also press Play.
2. [Who Else Did You Tell](https://eric-rolph.github.io/open-ambilight/?show=who-else) by Eric Rolph has **flashing strobes and simulated lasers**. It opens paused in Preview. The score has 91 cues, 400 fixtures, 22 laser clips and two short fog clips. The recording stays on [SoundCloud](https://soundcloud.com/eric-rolph-420853742/who-else-did-you-tell).

## Nightfall

The homepage opens the extended score on 48 fixtures. On the first visit after the upgrade, **Resume saved show** brings back an earlier project and its set list. **Back to Studio** returns to the new homepage. The two autosaves stay separate. Click the song title and choose **Nightfall** for the 400-fixture concert. **Use Nightfall on this rig** keeps your fixtures and fits your existing cue times to the recording. Open **Show Director** for a new score based on the 32 musical passages.

| Listen for | Follow the lights |
| --- | --- |
| [0:30.20 · First drop](https://eric-rolph.github.io/open-ambilight/?show=nightfall&at=27) | A brief cut separates the amber build from the cyan fan. |
| [1:00.20 · Bass returns](https://eric-rolph.github.io/open-ambilight/?show=nightfall&at=57) | The overhead banks cross in violet. |
| [1:30.20 · Piano break](https://eric-rolph.github.io/open-ambilight/?show=nightfall&at=88) | The beams close to a warm pair over low mist. |
| [2:00.19 · Second drop](https://eric-rolph.github.io/open-ambilight/?show=nightfall&at=116) | A roll contracts into darkness, then the fans fly out. |
| [2:30.19 · Final return](https://eric-rolph.github.io/open-ambilight/?show=nightfall&at=147) | The full spectrum opens above the audience. |
| [3:00.19 · Last pluck](https://eric-rolph.github.io/open-ambilight/?show=nightfall&at=177) | Center stage follows the echo to black. |

The web player uses a compressed stereo MP3. Stereo measurements, the beat grid and cue times are available before the monitor starts. The audio joins at the current position when decoding finishes. The first successful offline installation caches the MP3 with the application. The production ZIP contains the editable score and recording identity. It omits the audio itself.

Use [Nightfall · Original show](https://eric-rolph.github.io/open-ambilight/?show=nightfall-original) to return to the two-minute synth arrangement and any edits saved under the old concert link. The programming studies retain their original timing and adjustable synth tempo.

## Play and edit the second show

**Play with SoundCloud** connects to the embedded player. Studio follows player position updates and uses a display waveform and a score written to the recording. The widget does not supply decoded audio to Studio. Network stalls, browser playback restrictions and seeking can affect timing. Open **SoundCloud** above the stage to access the player.

**Use local audio** loads your own 3:27.160 copy for playback and analysis in the browser. A different intro or edit can misalign cue times. **Lights only** runs the same timeline silently. The public project and the exported show contain no copy of the recording.

| Time | In the show | Try an edit |
| --- | --- | --- |
| 00:39.74 | A green indicator isolates four video tiles | Select *Little green light* in Design and change the first layer color. |
| 00:50.69 | The first question opens a cyan laser fan over the audience | Press **E** and drag *First question* on the FX timeline. |
| 01:36 | Low fog catches the warm buildup on the word “smoke” | Change volume and fade on *Smoke · on the lyric*. |
| 01:56.88 | The dialogue moves between cool and warm pools | Change the voice special's focus in *Question* and *Rebuttal*. |
| 02:23.82 | Quarter-note kicks replace the syncopated hits | Compare the rail intensity keys in *Bare kick* and *Door opens*. |
| 02:45.31 | “We” widens the frame to include the house | Try another movement on the crown in *We · open the house*. |

FX clips and audience-facing moves are visualization features. Review the generic fixture patch, positions and routing separately before any physical rehearsal.

Press **V** for [Lyrics](lyrics.md). The second show has 28 editable vocal landmarks. Loop a line and compare new accents with the original.

## Make a local movie

Use the repository checkout with its npm dependencies installed, Python with Playwright, Chrome, and FFmpeg with ffprobe. These examples use offline WebGL 2 and WebCodecs. Each shot in the camera JSON lists a start time in seconds, yaw and elevation in degrees, zoom, and optional end values.

Render the extended concert with its 32 camera shots. You can substitute a matching full-length 182.720-second WAV for the web mix.

```sh
python scripts/render_concert.py --template nightfall-extended --audio src/studio/nightfall-extended.mp3 --exposure 0.75 --output Extended.mp4
```

Render the original two-minute study and export its synthesized WAV with the following command.

```sh
python scripts/render_concert.py --output Nightfall.mp4 --wav Nightfall.wav --cameras scripts/nightfall.cameras.json --exposure 1
```

For Eric's show, export a production ZIP and extract `show.json`. Supply a local recording you have permission to use. The exporter reads local audio only.

```sh
python scripts/render_concert.py --show show.json --audio "song.wav" --cameras scripts/who-else.cameras.json --output "Show.mp4" --exposure 0.68
```

Check a short section with `--start 50 --length 6`. Choose a fresh output path for each pass. The default film is 1920 × 1080 at 60 fps with stereo AAC. The renderer checks frame count, rate, start time and duration after encoding. The separate Nightfall WAV preserves the original stereo mix at its native 24 kHz sample rate.
