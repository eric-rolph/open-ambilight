# Concert demos

Open the audio menu in Studio or choose a demo from the Show menu. Each link uses its own browser save. Export a production ZIP before you move your edits to another machine.

1. [Nightfall](https://eric-rolph.github.io/open-ambilight/?show=nightfall) plays the original two-minute instrumental. Click the speaker to hear it. The first build begins at 00:30, with drops at 00:45 and 01:45.
2. [Who Else Did You Tell](https://eric-rolph.github.io/open-ambilight/?show=who-else) by Eric Rolph has **flashing strobes and simulated lasers**. It opens paused in Preview. The score has 91 cues, 400 fixtures, 22 laser clips and two short fog clips. The recording stays on [SoundCloud](https://soundcloud.com/eric-rolph-420853742/who-else-did-you-tell).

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

```sh
python scripts/render_concert.py --output Nightfall.mp4 --wav Nightfall.wav --cameras scripts/nightfall.cameras.json --exposure 1
```

For Eric's show, export a production ZIP and extract `show.json`. Supply a local recording you have permission to use. The exporter reads local audio only.

```sh
python scripts/render_concert.py --show show.json --audio "song.wav" --cameras scripts/who-else.cameras.json --output "Show.mp4" --exposure 0.68
```

Check a short section with `--start 50 --length 6`. Choose a fresh output path for each pass. The default film is 1920 × 1080 at 60 fps with stereo AAC. The renderer checks frame count, rate, start time and duration after encoding. The separate Nightfall WAV preserves the original stereo mix at its native 24 kHz sample rate.
