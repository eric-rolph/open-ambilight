# REAPER project markers

Use **File exchange → Music & timing** with a copy of your REAPER project. Start with [Nightfall](https://eric-rolph.github.io/open-ambilight/?show=nightfall&mix=redrocks&panel=exchange&at=42) to rehearse 32 cues across a 400-fixture rig.

1. **From Studio to a new arrangement** — export the RPP. This sparse project has one numbered point marker per lighting cue, the Studio tempo, a 4/4 ruler and no media or plug-ins. REAPER also offers RPP import in the [Region/Marker Manager](https://dlz.reaper.fm/userguide/ReaperUserGuide770.pdf#page=176). Use a rehearsal copy and check its existing markers before merging.
2. **From REAPER to Studio** — name a project marker exactly like a unique Studio cue, or use a label such as `[OA 2] Glass strings`. The bracketed number identifies the cue by position, starting at 1. Recheck numbering after rearranging cues. Open the RPP in Studio, compare the two sets of times and apply the incoming changes. Unmatched cues retain their starts. The first cue must remain at zero. Every start must precede the next cue and the end of the song.
3. **From Studio back to a session** — reopen the original RPP with the revised lighting show. Save a project copy before applying incoming changes. Studio replaces only the time tokens of matching point markers and inserts numbered markers for missing cues. Keep the copy alongside the original media. Open trusted copies offline in REAPER and confirm project timing and marker order.

Times are elapsed **seconds from project start**. Align the song start to project zero. A ruler offset changes what you see on the ruler. It does not move the exported markers. Tempo changes and meter maps remain in the project. Studio keeps its existing beat grid, cue fades, effects and programming. No automation, action or playback commands run during exchange.

## Compare a native return

In **File exchange → Native projects**, compare the Studio copy with the RPP saved after reopening in REAPER. Marker and region totals still count only timeline records. Additional checks under **Settings** identify arrangement differences by track and item number. Private names and paths are compared in memory and omitted from arrangement issue labels. A handoff ZIP contains the actual project files and should remain private.

- Check the base tempo and meter, ruler offset in seconds and tempo envelope point times, BPM, curve shape and packed meter.
- Check top-level track order, saved identifiers, names, level and pan, mute and solo, main sends and receive records. A send appears on its destination track.
- Check direct item and take IDs, positions, lengths, offsets, rates, names, volume, pan, mute and direct WAVE file references. A relink changes a reference even if both files contain identical audio.

These checks compare stored values, rounding numeric fields to nine decimal places. Inserting or moving a track or item can affect subsequent numbered entries. REAPER can add defaults to sparse files. Review those differences with an unedited control save. The comparison excludes audio contents, file existence, MIDI events, plug-in internals, nested sources, arbitrary automation, additional tempo-point fields and the hardware signal path. Open the returned project in REAPER to check these.

## Supported layouts

- UTF-8 `REAPER_PROJECT 0.1` text up to 16 MiB. The reader accepts up to 8,192 top-level `MARKER` lines including both ends of each region, 128 levels of nesting, 600,000 lines and 16 KiB per marker line. It leaves nested track and take markers alone.
- Project markers carry seconds, text, flags and optional metadata. Regions use paired endpoints and may share numbers with point markers. Regions, action markers beginning with `!`, opaque chunks, unrelated point markers, GUIDs, track data and plug-in state remain in the original project. Copies may contain private data, local paths, scripts or devices. Review before sharing or loading.
- Conflicting point IDs, duplicate cue matches, out-of-range cue numbers, unpaired regions and unsupported play rates stop the affected operation. Master play-rate envelope points require a separate alignment workflow. An unrelated point marker at a new destination blocks the write. Global marker locking and nonzero point flags prevent changes to protected times. Resolve conflicts in REAPER first. Studio does not interpret extra marker-lane metadata, item automation or region render mappings.
- Studio reads the three [RPP string delimiters](https://fileformats.org/audio/music-project/rpp/syntax/) and rejects new cue labels containing all three at once. The [project record reference](https://fileformats.org/audio/music-project/rpp/project/) describes marker flags and the lock mask. This adapter relies on observed text layouts and checks every edited copy by parsing it again.

### Relink a moved WAV

Open the RPP from **File exchange → Music & timing**. The review lists tracks and receives. A warning calls out tempo and meter points because changing those in REAPER can shift musical accents against Studio's fixed beat grid.

Expand **Relink WAV files** to choose a source and enter its new location relative to the project, such as `Media/New harmony.wav`. Changes cover every direct WAVE take that uses that exact path. Select another source to continue, clear a field to keep the original path, or choose **Reset paths** to discard all relinks.

**Save current Studio times** and **Save proposed copy** include the relinks along with the indicated cue changes. **Apply to Studio** only changes timing. Store the downloaded RPP next to the media folder. Studio never opens, copies or checks the audio itself. Reopen the saved project in REAPER to confirm that the files resolve.

The editor supports direct WAVE sources under track items with a `.wav` filename. It keeps nested sources, plug-in state, subprojects and other file types opaque. It rejects new remote or absolute paths, parent traversal, reserved device names and non-WAV destinations. It cannot verify the timeline or availability of a moved recording.

## Verification

The 400-fixture Nightfall rehearsal generated a new project and added 32 cues to each of four external projects. The projects were [empty and VST examples](https://github.com/perlence/rpp/tree/6ea00bb6db76724d3521748b3effa7260f1ebf8e/tests/data), [a seek test with GUIDs and regions](https://github.com/helgoboss/helgobox/blob/1dc1dfe90ad3b087fafcea44b752e0212e323678/resources/test-projects/issue-680-marker-smooth-seek.RPP) and [a 7.47 arrangement template](https://github.com/shadowflower64/yarg-reaper-template/blob/613e156a18f52e0733ab175401f3a38c2b31baea/ProjectTemplates/YARG.rpp). Each project then received 31 revised cue starts. A second writer pass with unchanged cue times reproduced the copies byte for byte. The independent Python `rpp` 0.5 reader verified marker times and the remaining project trees, including four original point markers and three regions. The external examples stay outside the repository. They were checked offline only.

### Native playback rehearsal

Windows REAPER 7.86 x64 completed three separate launches using [ReaScript](https://www.reaper.fm/sdk/reascript/reascripthelp.html) and a private configuration. To repeat this test, install the project dependencies with Node 22 and have Python 3 and a local [REAPER installation](https://www.reaper.fm/download.php) available. Use your own executable path.

```powershell
python scripts/check_reaper_native.py --reaper "C:\Program Files\REAPER (x64)\reaper.exe" --output "$env:TEMP\oa-reaper"
```

The test takes about four minutes. It accepts only generated projects. Each run creates a new directory, points the [REAPER command line](https://github.com/ReaTeam/Doc/blob/master/REAPER-CLI.md) at a private INI and checks for Dummy Audio at 48 kHz before playback. Keep the directory private because the application can record local paths in its settings.

1. REAPER opened the 32-cue Nightfall export, moved cue 2 to eight seconds and removed cue 3. It added a colored marker, a region sharing an ID with a lighting cue and a mono track with 183 seconds of generated silence. Studio read the move and retained the missing cue.
2. Studio revised every start after cue 1 by 125 ms relative to the original show. The independent reader confirmed 30 existing times changed and one marker was restored. REAPER opened this copy and saved it again. The 31 surviving lighting markers retained their GUIDs, colors and lanes.
3. A fresh REAPER process reopened the saved project and played from zero through 182.73 seconds. The transport observed all 32 lighting markers and the extra marker in order. Cue 2 was inside the correct region. Studio read all revised times and produced a byte-identical copy on the next save.

The run directory contains project copies, tab-separated native observations and a `report.json` with process IDs and file hashes. The 400 fixtures stay in Studio. This checks marker timing and native transport on a silent track. It does not measure device latency, exercise plug-ins or audio routing, synchronize a live lighting rig, or validate unrelated third-party sessions.

### Rehearse the private Nightfall audio

Append `--private-wav "D:\Music\Nightfall (3).wav"` to the rehearsal command, substituting the local file path. This mode targets the 182.72-second Nightfall arrangement with 8,770,560 stereo frames of 16-bit PCM at 48 kHz. Use a local, private output directory and a private temporary directory, both outside the repository. The default rehearsal still uses generated silence.

Only Python opens the source WAV, read-only. It creates a temporary PCM copy without the original filename or metadata and pads the end with 280 ms of silence so playback can cross the last instant of the arrangement. REAPER runs against that copy. The master is muted before insertion. The rehearsal verifies the mute after both saves and checks the mute and Dummy Audio throughout playback.

The [take audio accessor](https://www.reaper.fm/sdk/reascript/reascripthelp.html#GetAudioAccessorSamples) reads 1,024 stereo frames at 0.25 seconds, then at one-second intervals through 182.25. Each window's ordered checksum must agree with independent Python reads from the source. The test also checks for stereo track meter activity in at least 180 of 183 observations. Meter readings can be nonzero with the master muted. These checks sample decoded audio and meter activity. They do not compare every audio frame or measure acoustic output.

On Windows REAPER 7.86 x64, the private Nightfall arrangement passed all 183 decoded-window comparisons and showed stereo meter activity at all 183 observation times. The transport crossed all 32 revised lighting markers in order.

The checker removes temporary projects, media and waveform caches on normal exit. Only the report and three observation logs remain in the output folder. Keep these private too. They include a PCM fingerprint, sampled checksums, meter values and marker labels. An interrupted process may leave a temporary folder beginning with `oa-private-audio-`.

### Independent project checks

For a second, multitrack arrangement using the [REAPER scripting API](https://www.reaper.fm/sdk/reascript/reascripthelp.html), run the following with the same prerequisites as the native test above.

```powershell
python scripts/check_reaper_arrangement.py --reaper "C:\Program Files\REAPER (x64)\reaper.exe" --output "$env:TEMP\oa-reaper"
```

The Windows 7.86 x64 rehearsal used six cues from the 400-fixture rig in a twelve-second arrangement. REAPER moved cue 2 to 2.2 seconds, created two generated audio stems with separate gain and pan sends to a music bus, and added three colored regions. The tempo and meter events were 120 BPM in 4/4, 120 BPM in 3/4 and 90 BPM in 6/8. The session had a one-hour ruler offset and a 30 fps non-drop timebase.

After one WAV moved to a new subfolder, Studio preserved the first edit, retimed cue 4 to 6.25 seconds and relinked the moved take. The test checked that every other project byte stayed intact on the Studio write. A second native launch saved the revised project. A third reopened it and observed all six cue crossings, active regions and bus meter activity with Dummy Audio and a muted master. All 14 track, take, marker and region identities survived. Studio re-read the return and reproduced the saved project byte for byte.

The checker requires exact stored marker times for this arrangement. Its 250 ms observation limit catches a stalled test loop. It does not measure frame-accurate sync, external timecode lock or physical latency. The negative probes reject a synthetic incompatible project header, stale media reference and parent traversal. The moved source is repaired before REAPER opens the copy. Native missing-media prompts, third-party plug-ins and arbitrary project versions remain outside this test.

Run `npm test -- reaperExchange` for local coverage. To verify a trusted copy independently, install `rpp==0.5` in a separate Python environment. Extract `show.json` from a production ZIP made at the same revision and run `python scripts/check_reaper_copy.py show.json edited.rpp --original original.rpp`. Omit `--original` when checking only the new project's markers.
