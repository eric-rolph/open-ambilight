# MIDI input in Studio

For note velocity, controller learning and visual parameter mapping, see [Signals](signals.md).

In **Live**, open **MIDI input**, select the incoming port and choose one mode. Listening starts only after you select a mode. **Stop listening** releases the input. Leaving Live also stops it. Studio does not send MIDI in any of these modes.

The two options under **Full Frame & Show Control** request separate System Exclusive (SysEx) permission. They require a browser with [Web MIDI and SysEx support](https://developer.mozilla.org/en-US/docs/Web/API/Navigator/requestMIDIAccess). Regular notes, faders and quarter-frame chase use ordinary MIDI permission.

## Following a timecode track

For linear timecode on an audio channel, choose **Live → LTC input**. The [Timecode Studio guide](timecode-studio.md) covers audio input, reverse LTC, WAV files and cue alignment. Use one clock at a time.

For MIDI timecode, check **Show starts at (seconds)**. Studio suggests the saved show clock converted to elapsed seconds, including drop-frame conversion. Without a saved clock the field starts at zero. For a 25 fps show starting at `01:00:00:00`, enter `3600`. A locate to `01:00:12:10` then lands 12.4 seconds into the show.

- **Follow timecode** reads forward and reverse quarter frames. Studio waits for eight consecutive pieces in the same direction. Forward playback compensates for two transmitted frames. In reverse, the final F1 0x piece marks the encoded frame boundary directly. The clock follows the occurrence nearest the show, including a show that crosses midnight.
- **Timecode + Full Frame locate** also accepts a full timecode position while the sender is stopped or seeking. Device ID 127 listens for broadcast locates only. An ID from 0 to 126 accepts both locates addressed to that ID and broadcasts. Quarter frames have no device ID, so use a dedicated port for each clock.

A full position takes effect immediately, without a two-frame advance. **MTC locate** holds that position until the next complete position arrives. When running quarter frames disappear, the timeline holds the last confirmed time and displays **MTC stopped** after 250 ms. Positions before the configured start and beyond the show end clamp to its bounds. Local file playback pauses during chase. If you need audio response, choose a live audio source before starting.

Supported rates are 24, 25, 29.97 drop-frame and 30 non-drop. With Full Frame access, incoming [user bits](https://wearcam.org/ece1766/MIDIspec.htm) addressed to this device or broadcast are retained without triggering playback. Reopen the panel to see eight group digits and the flag value. The reader never advances on an estimated free-running clock. See the [MIDI Association timecode specification](https://midi.org/midi-time-code), [Full Message field layout](https://www.somascape.org/midi/tech/spec.html) and [MTC track and sender guide](timecode-studio.md#test-a-finite-clock).

## Previewing a lighting GO

Disconnect output, select the input port, then expand **Full Frame & Show Control**. Enter the console's destination device ID in decimal from 0 to 111. Leave **List** blank for a packet with no list. For an addressed cue list, enter its exact numeric label, such as 1.2. The limit is 24 characters. Choose **Preview MSC GO**. Stop listening before connecting an output.

Studio recognizes directed **General Lighting** and **Moving Lights** GO, STOP and RESUME messages. Cue addresses use the displayed call number with up to three decimal places. For a stack numbered 1, 1.5 and 2, GO 1.500 selects the second cue and GO 2 selects the third. Timed MIDI exports and markers use those same labels. A list address must match exactly, including any leading or trailing zeros. A packet for list 1.20 does not match list 1.2. STOP and RESUME must address the currently called cue and affect its fade only. Audio and independent effects can continue.

The preview ignores groups, broadcasts, all-equipment formats, GO without a number, missing or ambiguous cue labels, paths and other commands including timed GO, macros and fader changes. Messages are ignored while a dialog is open, the document is hidden or output is active. No MSC message connects a device or enables output.

**Live prep → Control coverage → Protocols → Show control** exports one directed General Lighting GO per timeline cue as a [Standard MIDI File](https://midi.org/standard-midi-files). Type 0, 60 BPM and 1,000 ticks per quarter give millisecond resolution. The first tick is elapsed show time zero, independent of the timecode origin. Check the device number, exact list and marker names before importing into a sequencer. Playback can fire real cues on a connected console.

See the [MIDI Association Show Control specification](https://midi.org/midi-show-control) and [MA Lighting's command and addressing reference](https://help.malighting.com/dot2/en/help/key_ht_usemidiandmsc.html) for the wider protocol. Studio's preview accepts the limited set above.
