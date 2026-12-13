# Timecode Studio

Disconnect outputs, stop external timecode and press **Y** to align cue starts with music. Edit the fade itself in [Cue timing](cue-timing.md).

## Rehearse a drop

1. Open Nightfall on [400 fixtures](https://eric-rolph.github.io/open-ambilight/?show=sync&cue=9) or [120 pixels](https://eric-rolph.github.io/open-ambilight/?show=sync&rig=strip&cue=9). Choose **Around hit** and click the speaker to hear the loop. Turn on **Preview recorded playbacks** to include recorded fader and button actions.
2. In **Clock**, match the source rate and start label. Changing either relabels events without moving them. **Mark sections** adds markers where the cue section changes, skipping occupied frames. Press **M** to mark the playhead.
3. Select cue 9. Under **Edit**, set **Nudge** to one frame and press **Shift + Left** twice. Plain arrows move the playhead. **To marker** returns the cue to the nearest marker. With a linked recording, **Find attack** searches within 240 ms of the event.
4. Compare **Original** and **Draft**, then **Apply** to keep your edits. The top download button saves a complete draft show. Keep the audio file separately.

## Move a phrase

Shift-click a second cue to select a range. Cue 1 stays at zero. Linked FX and playback actions keep their offsets from the cue where they began. **Ripple later cues** shifts subsequent cues by the last selected cue’s change. Markers stay with the music.

Try *Delay the builds by half a beat* in **Direct** on the website or **AI** with the local launcher. The browser recognizes a limited set of phrases. Review each command before choosing **Preview edits**. Try these individually.

```text
shift drop -2 frames
shift build 0.5 beats
shift 4-6 50 ms
snap peaks beat
move 3 01:00:07:12
```

For several hits, each cue finds its own nearest reference.

- *Snap the selected cues to markers* drafts `snap selected marker`. Each cue needs a distinct target. **Mark sections** marks the beginning of a section. Use **M** for additional hits within it.
- *Align peaks to the nearest attacks* drafts `snap peaks attack`. Link a music file first. This targets drops and finales. If a cue has no clear attack, narrow the selection and retry.

Keep cues in order and clips inside the song. Independent playbacks can cross. Calls on the same executor or exclusive group must stay in order. After a manual clip move, an unlinked cue move or a reload, links follow the new event starts.

## Exchange a clock

Choose 23.976, 24, 25, 29.97 non-drop, 29.97 drop-frame or 30 fps. The editor defaults to 30 fps at `01:00:00:00`. Drop-frame uses `01:00:00;00`.

- **Clock → Save map** exports rate, start and up to 1,024 markers. **Open map** replaces those draft settings. **Event sheet · CSV** lists timecodes, seconds and offsets from the nearest frame.
- **Inspect LTC WAV** checks one channel of a PCM or floating-point WAV. Review labels and breaks. **Use clock at file start** requires three continuous forward frames. Use it only if the file begins at show zero, without pre-roll.
- **Save LTC WAV** writes a separate mono 48 kHz, 16-bit linear timecode track. Try **First 10 s** and inspect it before exporting the show. The one-hour limit includes pre-roll. Use **In view** for longer productions. Keep LTC out of the music and monitor mixes.

## Follow a live clock

1. In **Live → LTC input**, choose a dedicated audio device and channel. A secure page, audio permission and AudioWorklet support are required. Confirm the frame rate and start label. Positive **Trim (ms)** advances the show.
2. Choose **Follow LTC**. Check for **Locked** after two consecutive frames. **Reverse** indicates backward travel. **Holding** keeps the last confirmed position on signal loss. Closing the panel leaves the reader running. Choose **Stop LTC** or leave Live to release it.
3. Rehearse a stop, restart and seek with outputs disconnected. Local music pauses during chase. A separate live music input can still change levels during a hold. **GO** holds a manual look and **Follow** returns to the incoming position.

[MIDI timecode](midi-input.md) is an alternative with forward quarter frames and optional Full Frame locate. Neither input provides video genlock or guarantees frame-accurate fixture response. Check end-to-end delay on the actual system. Stop chase before changing songs in a set.

See [SMPTE ST 12-1](https://pub.smpte.org/latest/st12-1/st0012-1-2014.pdf) for labels and signals and [libltc](https://x42.github.io/libltc/ltc_8h.html) for decoded frame positions and direction.
