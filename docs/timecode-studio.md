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
- **Save LTC WAV** writes a separate mono 16-bit linear timecode track at 44.1, 48 or 96 kHz. Try **First 10 s** and inspect it before exporting the show. The file limit including pre-roll is one hour at 44.1 or 48 kHz and 30 minutes at 96 kHz. Use **In view** for longer productions. Keep LTC out of the music and monitor mixes.
- **User bits** accepts eight hex digits in binary group order 1 through 8. The writer preserves that value in every LTC frame with binary group flags clear. The WAV reader shows the first value and counts changes. Live LTC shows the most recent confirmed groups. Values are raw and do not imply a date or clock reference.
- **Save MTC track · MIDI** exports a Standard MIDI File with one Full Frame locate followed by continuous quarter-frame events over the same range as the WAV. **Include LTC user bits in MIDI** adds a separate addressed SysEx message after the locate. Odd frame counts round up to a complete two-frame cycle. The file uses SMPTE division with four ticks per frame and F7 escape events for F1 messages. Check that your sequencer passes escapes and SysEx unchanged. A file containing positional timecode does not contain GO commands.
- **Save player clock · JSON** creates the input settings for the [independent player's ArtTimeCode chase](independent-player.md#follow-arttimecode). The file always uses the full show start. **Sender IPv4** is the timecode source, **Player IPv4** is the receiver. Both default to loopback. The sender and receiver must agree on the stream. Zero is master. Exporting never transmits packets.

The two wire formats use 24, 25, 29.97 DF and 30 fps. When working at 23.976 or 29.97 NDF choose LTC or deliberately change the show clock. Neither wire format in Studio silently substitutes a different frame rate.

## Test a finite clock

Use the source checkout or extracted operator kit with Python 3.11+. Save a player clock as `clock.json` and run the following command from the extracted directory. It validates settings without opening a socket or MIDI port.

```powershell
python scripts/clock_send.py clock.json --frames 300 --preroll 30
```

A running clock can trigger attached devices. Keep outputs disconnected for rehearsal. To exercise only the local player, load the saved clock file into a player running in rehearsal mode, leave the two loopback addresses at their defaults and run the following command. The player must already be listening. No console or bridge is required.

```powershell
python scripts/clock_send.py clock.json --frames 300 --preroll 30 --interface 127.0.0.2/8 --to 127.0.0.3 --send
```

The helper accepts one on-link unicast destination only. Both addresses must match the file. UDP 6454 on the sender must be free. Timing uses the selected rational rate and monotonic elapsed time. A delayed sender skips up to two missed labels before stopping. A local send count gives no receipt guarantee.

For a MIDI rehearsal, use an isolated environment with `python -m pip install mido python-rtmidi` and a virtual or dedicated port. The same clock file supplies the origin and rate. Select one exact MIDI output name and an even number of frames. This example inspects settings only. Add `--send` to transmit after checking your chosen port.

```powershell
python scripts/clock_send.py clock.json --frames 300 --midi-port "Rehearsal" --device 12 --groups 1234ABCD
```

The sender emits an addressed Full Frame locate and any requested user bits, then waits 250 ms before forward quarter frames. Only the locate and user bits have an address. Every listener on that port receives the running clock. A missed quarter frame aborts the rehearsal. The frame count includes pre-roll, which is expressed in frames on the CLI. The helpers use host scheduling and cannot guarantee hard real-time performance, music synchronization, desk behavior or video genlock. They have no automatic trigger or continuous relay.

References include [Art-Net 4 ArtTimeCode](https://art-net.org.uk/downloads/art-net.pdf#page=65), [MIDI Time Code](https://midi.org/midi-time-code), [Standard MIDI Files](https://midi.org/standard-midi-files), [Mido ports](https://mido.readthedocs.io/en/stable/ports/index.html) and [SMPTE binary groups](https://pub.smpte.org/pub/st12-1/st0012-1-2014.pdf#page=16).

## Follow a live clock

1. In **Live → LTC input**, choose a dedicated audio device and channel. A secure page, audio permission and AudioWorklet support are required. Confirm the frame rate and start label. Positive **Trim (ms)** advances the show.
2. Choose **Follow LTC**. Check for **Locked** after two consecutive frames. **Reverse** indicates backward travel. **Holding** keeps the last confirmed position on signal loss. Closing the panel leaves the reader running. Choose **Stop LTC** or leave Live to release it.
3. Rehearse a stop, restart and seek with outputs disconnected. Local music pauses during chase. A separate live music input can still change levels during a hold. **GO** holds a manual look and **Follow** returns to the incoming position.

[MIDI timecode](midi-input.md) is an alternative with forward or reverse quarter frames and optional Full Frame locate and user bits. Neither input provides video genlock or guarantees frame-accurate fixture response. Check end-to-end delay on the actual system. Stop chase before changing songs in a set.

See [SMPTE ST 12-1](https://pub.smpte.org/latest/st12-1/st0012-1-2014.pdf) for labels and signals and [libltc](https://x42.github.io/libltc/ltc_8h.html) for decoded frame positions and direction.
